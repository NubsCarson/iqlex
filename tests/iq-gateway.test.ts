import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createIqPlexServer } from "../server/app.js";
import { IqSyncService } from "../server/iq-sync.js";
import {
  buildDirectGatewayMediaCandidates,
  DEFAULT_IQ_GATEWAY_URL,
  FALLBACK_IQ_GATEWAY_URL,
  fetchStaticOnChainVideos,
  normalizeHttpUrl,
  parseSolTubeRowsForStaticMode,
  resolveIqGatewayUrls,
  SOLTUBE_BOARD_ID,
  type RawSolTubeRow
} from "../shared/iq-gateway.js";

test("normalizeHttpUrl and resolveIqGatewayUrls honor overrides, deduplicate, and reject invalid URLs", () => {
  assert.equal(normalizeHttpUrl("https://media.example.com///"), "https://media.example.com");
  assert.equal(normalizeHttpUrl("http://127.0.0.1:4185/"), "http://127.0.0.1:4185");
  assert.equal(normalizeHttpUrl("https://example.com/iq/"), "https://example.com/iq");
  assert.equal(normalizeHttpUrl("javascript:alert(1)"), null);
  assert.equal(normalizeHttpUrl("ftp://files.example.com"), null);
  assert.equal(normalizeHttpUrl("   "), null);
  assert.equal(normalizeHttpUrl("not-a-url"), null);

  assert.deepEqual(resolveIqGatewayUrls(undefined), [
    DEFAULT_IQ_GATEWAY_URL,
    FALLBACK_IQ_GATEWAY_URL
  ]);
  assert.deepEqual(resolveIqGatewayUrls(""), [
    DEFAULT_IQ_GATEWAY_URL,
    FALLBACK_IQ_GATEWAY_URL
  ]);
  assert.deepEqual(resolveIqGatewayUrls("invalid-gateway"), [
    DEFAULT_IQ_GATEWAY_URL,
    FALLBACK_IQ_GATEWAY_URL
  ]);
  assert.deepEqual(resolveIqGatewayUrls("https://custom.gateway.example/"), [
    "https://custom.gateway.example",
    FALLBACK_IQ_GATEWAY_URL
  ]);
  assert.deepEqual(resolveIqGatewayUrls("https://gateway.iqlabs.dev/"), [
    FALLBACK_IQ_GATEWAY_URL
  ]);
});

test("IqSyncService uses IQ_GATEWAY_URL env override and automatically fails over to fallback gateway", async () => {
  const prevGateway = process.env.IQ_GATEWAY_URL;
  process.env.IQ_GATEWAY_URL = "https://primary.gateway.test/";
  const attemptedUrls: string[] = [];

  try {
    const fetcher: typeof fetch = async (input) => {
      const url = String(input);
      attemptedUrls.push(url);
      if (url.startsWith("https://primary.gateway.test/")) {
        return new Response("upstream unavailable", { status: 503 });
      }
      if (url.startsWith(`${FALLBACK_IQ_GATEWAY_URL}/table/${SOLTUBE_BOARD_ID}/rows`)) {
        return new Response(
          JSON.stringify({
            rows: [
              {
                __blockTime: 1797765876,
                __txSignature: "stTxFallback01",
                dur: 191,
                res: 1080,
                size: 36930885,
                src: "4b4sBM1JFHhrZKMHuJ8dPJWzxZRsRLx9uncb4nuttoifQ7hn63D7h6gjRGf7tWbs9baec5nnVd6s1iT4U4bve1VT",
                title: "NewJeans 'Supernatural' Official MV (Part.1)",
                poster: "data:image/webp;base64,UklGRhYM"
              }
            ]
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ rows: [] }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    };

    const svc = new IqSyncService({
      fetcher,
      ttlMs: 60_000,
      videoDir: "",
      includeLocalExtras: false
    });
    const res = await svc.getVideos();

    assert.equal(res.staleFallback, false);
    assert.equal(res.videoCount, 1);
    assert.equal(res.videos[0].title, "NewJeans 'Supernatural' Official MV (Part.1)");
    assert.ok(
      attemptedUrls.some((u) => u.startsWith("https://primary.gateway.test/table/")),
      "Expected primary IQ_GATEWAY_URL to be tried first"
    );
    assert.ok(
      attemptedUrls.some((u) => u.startsWith(`${FALLBACK_IQ_GATEWAY_URL}/table/${SOLTUBE_BOARD_ID}/rows`)),
      "Expected automatic failover to fallback gateway"
    );
  } finally {
    if (prevGateway === undefined) delete process.env.IQ_GATEWAY_URL;
    else process.env.IQ_GATEWAY_URL = prevGateway;
  }
});

test("proxyGatewayVideoStream honors IQ_GATEWAY_URL env override and fails over cleanly on primary error", async (t) => {
  const prevGateway = process.env.IQ_GATEWAY_URL;
  process.env.IQ_GATEWAY_URL = "https://primary.media.test/";
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "iqlex-gw-stream-"));
  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevGateway === undefined) delete process.env.IQ_GATEWAY_URL;
    else process.env.IQ_GATEWAY_URL = prevGateway;
  });

  const sampleSig =
    "4b4sBM1JFHhrZKMHuJ8dPJWzxZRsRLx9uncb4nuttoifQ7hn63D7h6gjRGf7tWbs9baec5nnVd6s1iT4U4bve1VT";
  const fakeMp4 = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x18]),
    Buffer.from("ftypisom"),
    Buffer.alloc(1024, 0x33)
  ]);
  const mediaRequests: string[] = [];

  const mockVideoFetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    mediaRequests.push(url);
    if (url.startsWith("https://primary.media.test/")) {
      return new Response("<html>502 Bad Gateway</html>", {
        status: 502,
        headers: { "content-type": "text/html" }
      });
    }
    const range = (init?.headers as Record<string, string> | undefined)?.Range;
    if (range === "bytes=0-255") {
      return new Response(fakeMp4.subarray(0, 256), {
        status: 206,
        headers: {
          "content-type": "video/mp4",
          "accept-ranges": "bytes",
          "content-length": "256",
          "content-range": `bytes 0-255/${fakeMp4.length}`
        }
      });
    }
    return new Response(fakeMp4, {
      status: 200,
      headers: { "content-type": "video/mp4", "content-length": String(fakeMp4.length) }
    });
  };

  const iqSync = new IqSyncService({
    videoDir: "",
    includeLocalExtras: false,
    fetcher: async () =>
      new Response(JSON.stringify({ rows: [] }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
  });

  const { server } = createIqPlexServer({
    host: "127.0.0.1",
    port: 0,
    catalogPath: path.join(tmpDir, "missing.json"),
    playableDir: path.join(tmpDir, "playable"),
    serversPath: path.join(tmpDir, "servers.json"),
    webDistDir: path.join(tmpDir, "no-web"),
    mediaDir: "",
    videoDir: "",
    iqSync,
    videoStreamFetcher: mockVideoFetcher
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const res = await fetch(`http://127.0.0.1:${port}/api/video-stream/${sampleSig}`, {
    headers: { Range: "bytes=0-255" }
  });

  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-type"), "video/mp4");
  assert.equal(res.headers.get("x-iqlex-video-source"), "gateway-proxy");
  assert.equal(res.headers.get("x-iqlex-gateway"), FALLBACK_IQ_GATEWAY_URL);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.length, 256);
  assert.equal(bytes.subarray(4, 8).toString("ascii"), "ftyp");
  assert.deepEqual(mediaRequests, [
    `https://primary.media.test/media/${sampleSig}`,
    `${FALLBACK_IQ_GATEWAY_URL}/media/${sampleSig}`
  ]);
});

test("fetchStaticOnChainVideos parses SolTube PDA rows, filters spam/dedupes, and fails over cleanly when primary gateway errors", async () => {
  const sampleRows: RawSolTubeRow[] = [
    {
      __blockTime: 1797765876,
      __txSignature: "stTxNewJeans",
      dur: 191,
      res: 1080,
      size: 36930885,
      src: "4b4sBM1JFHhrZKMHuJ8dPJWzxZRsRLx9uncb4nuttoifQ7hn63D7h6gjRGf7tWbs9baec5nnVd6s1iT4U4bve1VT",
      title: "NewJeans 'Supernatural' Official MV (Part.1)",
      poster: "data:image/webp;base64,UklGRhYM"
    },
    {
      __blockTime: 1796800101,
      __txSignature: "stTxCaramel720",
      dur: 175,
      res: 720,
      size: 26642898,
      src: "4o9oihBRp9ebCp3sGHqKSYTRwMPV93hCdERAakAfGkwjBeKUNtU5PuYzhfRBGY8YQbp1vND3ret1Dri6r3jywr5H",
      title: "Caramella Girls - Caramelldansen HD (720p)"
    },
    {
      __blockTime: 1796800100,
      __txSignature: "stTxCaramel360",
      dur: 175,
      res: 360,
      size: 4910216,
      src: "45bN2hD9K1rV56ZXGXba7NNvg3UN4oiUDqX7u6tGmEb4PB9fBMXQbNEoaJNcxTMTRck9y9HMX88fiisigKKH5GzW",
      title: "Caramella Girls - Caramelldansen HD (360p)",
      poster: "data:image/webp;base64,CARAMEL"
    },
    // Spam, short, and invalid-signature rows must be dropped
    { __txSignature: "spam1", dur: 9, res: 480, size: 100000, src: "45bN2hD9K1rV56ZXGXba7NNvg3UN4oiUDqX7u6tGmEb4PB9fBM", title: "Short clip" },
    { __txSignature: "spam2", dur: 90, res: 480, size: 500000, src: "bad/sig/with/slashes", title: "Valid Looking Title" },
    { __txSignature: "spam3", dur: 84, res: 480, size: 6810613, src: "5HeNsu3jfb9cikWMbcCVdngeZmjnLkfPheRjoqmzwpbMPWB7iN", title: "Ultimate Muscle Roller Legend" }
  ];

  // Direct parser check
  const parsed = parseSolTubeRowsForStaticMode(sampleRows, DEFAULT_IQ_GATEWAY_URL);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].title, "NewJeans 'Supernatural' Official MV (Part.1)");
  assert.equal(
    parsed[0].streamUrl,
    `${DEFAULT_IQ_GATEWAY_URL}/media/4b4sBM1JFHhrZKMHuJ8dPJWzxZRsRLx9uncb4nuttoifQ7hn63D7h6gjRGf7tWbs9baec5nnVd6s1iT4U4bve1VT`
  );
  assert.equal(parsed[1].resolution, 720);
  assert.equal(parsed[1].poster, "data:image/webp;base64,CARAMEL", "Dedup should preserve poster from alternate copy");

  // Full loader check with primary gateway failure -> fallback gateway success
  const requested: string[] = [];
  const res = await fetchStaticOnChainVideos({
    fetcher: async (input) => {
      const url = String(input);
      requested.push(url);
      if (url.startsWith(DEFAULT_IQ_GATEWAY_URL)) {
        throw new Error("Simulated primary gateway timeout");
      }
      return new Response(JSON.stringify({ rows: sampleRows }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
  });

  assert.deepEqual(requested, [
    `${DEFAULT_IQ_GATEWAY_URL}/table/${SOLTUBE_BOARD_ID}/rows?limit=50`,
    `${FALLBACK_IQ_GATEWAY_URL}/table/${SOLTUBE_BOARD_ID}/rows?limit=50`
  ]);
  assert.equal(res.gatewayUrl, FALLBACK_IQ_GATEWAY_URL);
  assert.equal(res.videoCount, 2);
  assert.equal(res.boards.soltube, SOLTUBE_BOARD_ID);
  assert.equal(
    res.videos[0].streamUrl,
    `${FALLBACK_IQ_GATEWAY_URL}/media/4b4sBM1JFHhrZKMHuJ8dPJWzxZRsRLx9uncb4nuttoifQ7hn63D7h6gjRGf7tWbs9baec5nnVd6s1iT4U4bve1VT`
  );

  // Direct media failover candidates vs local proxy URL
  const directCandidates = buildDirectGatewayMediaCandidates(
    res.videos[0].streamUrl,
    res.videos[0].sourceSig
  );
  assert.deepEqual(directCandidates, [
    `${FALLBACK_IQ_GATEWAY_URL}/media/${res.videos[0].sourceSig}`,
    `${DEFAULT_IQ_GATEWAY_URL}/media/${res.videos[0].sourceSig}`
  ]);

  const localCandidates = buildDirectGatewayMediaCandidates(
    "/api/video-stream/iq_4b4sBM1JFHhrZK",
    res.videos[0].sourceSig
  );
  assert.deepEqual(localCandidates, ["/api/video-stream/iq_4b4sBM1JFHhrZK"]);
});
