import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadEnvFiles } from "../server/env.js";
import {
  decodeForeverMagnetBody,
  IqSyncService,
  isSpamOrBrokenVideo,
  parseAndMergeOnChainRows,
  type RawForeverMagnetRow,
  type RawSolTubeRow
} from "../server/iq-sync.js";
import { getDefaultVideoDir } from "../server/video-stream.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
loadEnvFiles({ rootDir: ROOT_DIR });

function b64Json(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
}

test("decodeForeverMagnetBody handles base64 JSON, raw JSON, and invalid strings", () => {
  const sample = { version: 7, name: "Test.mp4", sourceSig: "sig123" };
  assert.deepEqual(decodeForeverMagnetBody(b64Json(sample)), sample);
  assert.deepEqual(decodeForeverMagnetBody(JSON.stringify(sample)), sample);
  assert.equal(decodeForeverMagnetBody("not-valid-base64!!!"), null);
  assert.equal(decodeForeverMagnetBody(undefined), null);
});

test("parseAndMergeOnChainRows deduplicates by sourceSig and title, filters spam/short clips, and rewrites streamUrl to /api/video-stream", () => {
  const fmRows: RawForeverMagnetRow[] = [
    {
      __blockTime: 1797788943,
      __signer: "SignerA",
      __txSignature: "fmTxNewJeans",
      body: b64Json({
        version: 7,
        name: "NewJeans - Supernatural Official MV Part 1.mp4",
        bytes: 36930885,
        mime: "video/mp4",
        sha256: "e1142951",
        sourceSig: "4b4sBM1JFHhrZKMHuJ8dPJWzxZRsRLx9uncb4nuttoifQ7hn63D7h6gjRGf7tWbs9baec5nnVd6s1iT4U4bve1VT",
        soltube: "stTxNewJeans",
        category: "video",
        summary: "NewJeans Supernatural MV",
        torrent: { info_hash: "dc8f27", piece_length: 4194304 }
      })
    },
    {
      __blockTime: 1796800000,
      __signer: "SignerA",
      __txSignature: "fmTxPokemonOld",
      body: b64Json({
        version: 7,
        name: "Pokemon - The First Movie 1998.mp4",
        bytes: 95421303,
        mime: "video/mp4",
        sha256: "pokeOld",
        sourceSig: "5U76aZa8RrdssQeV97n2RhW1QaSbSC5pvsJHjgiatYJa48UQEKoq1ZYQxYTSpQhRei5Kq4hskySHTj4xwwW4hvaD",
        category: "video"
      })
    },
    {
      __blockTime: 1796900000,
      __signer: "SignerA",
      __txSignature: "fmTxPokemonNew",
      body: b64Json({
        version: 7,
        name: "Pokemon - The First Movie (1998).mp4",
        bytes: 95421303,
        mime: "video/mp4",
        sha256: "pokeNew",
        sourceSig: "5U76aZa8RrdssQeV97n2RhW1QaSbSC5pvsJHjgiatYJa48UQEKoq1ZYQxYTSpQhRei5Kq4hskySHTj4xwwW4hvaD",
        category: "video"
      })
    },
    {
      __blockTime: 1797000000,
      __signer: "SignerA",
      __txSignature: "fmTxModel",
      body: b64Json({
        version: 7,
        name: "Kokoro-82M.onnx",
        bytes: 92361116,
        mime: "application/octet-stream",
        sourceSig: "sigModelKokoro",
        category: "models"
      })
    }
  ];

  const stRows: RawSolTubeRow[] = [
    {
      __blockTime: 1797765876,
      __signer: "SignerA",
      __txSignature: "stTxNewJeans",
      dur: 191,
      res: 1080,
      size: 36930885,
      src: "4b4sBM1JFHhrZKMHuJ8dPJWzxZRsRLx9uncb4nuttoifQ7hn63D7h6gjRGf7tWbs9baec5nnVd6s1iT4U4bve1VT",
      title: "NewJeans 'Supernatural' Official MV (Part.1)",
      poster: "data:image/webp;base64,UklGRhYM"
    },
    {
      __blockTime: 1796878832,
      __signer: "SignerA",
      __txSignature: "stTxPokemon",
      dur: 5115,
      res: 352,
      size: 95421303,
      src: "5U76aZa8RrdssQeV97n2RhW1QaSbSC5pvsJHjgiatYJa48UQEKoq1ZYQxYTSpQhRei5Kq4hskySHTj4xwwW4hvaD",
      title: "Pokemon: The First Movie (1998)",
      poster: "data:image/webp;base64,UklGRpKM"
    },
    // Duplicate 720p & 360p Caramelldansen should deduplicate into ONE entry
    {
      __blockTime: 1796800101,
      __txSignature: "stTxCaramel720",
      dur: 175,
      res: 720,
      size: 26642898,
      src: "4o9oihBRp9ebCp3sGHqKSYTRwMPV93hCdERAakAfGkwjBeKUNtU5PuYzhfRBGY8YQbp1vND3ret1Dri6r3jywr5H",
      title: "Caramella Girls - Caramelldansen HD (Swedish Original)"
    },
    {
      __blockTime: 1796800100,
      __txSignature: "stTxCaramel360",
      dur: 175,
      res: 360,
      size: 4910216,
      src: "45bN2hD9K1rV56ZXGXba7NNvg3UN4oiUDqX7u6tGmEb4PB9fBMXQbNEoaJNcxTMTRck9y9HMX88fiisigKKH5GzW",
      title: "Caramella Girls - Caramelldansen HD (Swedish Original)"
    },
    // Spam / broken / short / unverified non-local rows that must be filtered out
    { __txSignature: "spam1", dur: 9, res: 480, size: 858157, src: "sigSpam1", title: "FixTheAudioItDoesNotWorkLostWhenUploaded" },
    { __txSignature: "spam2", dur: 84, res: 480, size: 6810613, src: "sigSpam2", title: "mdk" },
    { __txSignature: "spam3", dur: 21, res: 480, size: 1259261, src: "sigSpam3", title: "Clussy_under_5MB" },
    { __txSignature: "spam4", dur: 12, res: 480, size: 500000, src: "sigSpam4", title: "Random Short Clip" },
    { __txSignature: "spam5", dur: 21, res: 480, size: 1200000, src: "4X52wFGZZHpy75dead", title: "ukraineCrashedUFO" },
    { __txSignature: "spam6", dur: 31, res: 480, size: 1900000, src: "4fbFq4s33MWNpwdead", title: "holdingFacility" },
    { __txSignature: "spam7", dur: 47, res: 480, size: 2800000, src: "5JDb43GeUkNCnBdead", title: "MSRBmyDEfNW4Z2qC (2)" },
    { __txSignature: "unverified1", dur: 120, res: 720, size: 5000000, src: "sigUnverifiedRandom999", title: "Unverified External Stream" }
  ];

  const hasLocalDir = Boolean(getDefaultVideoDir() && fs.existsSync(getDefaultVideoDir()));
  const { videos, allItems } = parseAndMergeOnChainRows(fmRows, stRows);

  if (hasLocalDir) {
    assert.equal(videos.length, 3, "Expected 3 clean deduplicated local-verified videos (NewJeans, Pokemon 1998, Caramelldansen)");
    assert.equal(allItems.length, 4, "Expected 3 videos + 1 non-video model asset");
  } else {
    assert.ok(videos.length >= 3, "Expected clean deduplicated remote gateway videos");
    assert.equal(allItems.length, videos.length + 1);
  }

  const nj = videos.find((v) => v.sourceSig.startsWith("4b4sBM1JFHhrZK"));
  assert.ok(nj);
  assert.deepEqual(nj.sources.sort(), ["forever-magnet", "soltube"]);
  assert.equal(nj.durationSec, 191);
  assert.equal(nj.resolution, 1080);
  assert.equal(nj.streamUrl, `/api/video-stream/${encodeURIComponent(nj.id)}`);
  assert.equal(nj.featured, true);

  const poke = videos.find((v) => v.sourceSig.startsWith("5U76aZa8RrdssQ"));
  assert.ok(poke);
  assert.equal(poke.foreverMagnetTx, "fmTxPokemonNew");
  assert.equal(poke.soltubeTx, "stTxPokemon");
  assert.equal(poke.durationSec, 5115);
  assert.equal(poke.streamUrl, `/api/video-stream/${encodeURIComponent(poke.id)}`);

  const caramelMatches = videos.filter((v) => /caramelldansen/i.test(v.title));
  assert.equal(caramelMatches.length, 1, "Duplicate Caramelldansen rows must deduplicate to 1");

  assert.equal(isSpamOrBrokenVideo("IMG_3998", 6), true);
  assert.equal(isSpamOrBrokenVideo("Ultimate Muscle Roller Legend", 109), true);
  assert.equal(isSpamOrBrokenVideo("Bee Movie (2007)", 5441), false);
});

test("IqSyncService merges verified local H.264 catalog, caches within TTL, and falls back cleanly on error", async () => {
  let calls = 0;
  let shouldFail = false;

  const mockFetcher: typeof fetch = async (input) => {
    calls += 1;
    if (shouldFail) {
      throw new Error("Simulated offline gateway");
    }
    const url = String(input);
    const body = url.includes("H1jcn")
      ? { rows: [] }
      : {
          rows: [
            {
              __blockTime: 1797765392,
              __txSignature: "stTxTool",
              dur: 446,
              res: 468,
              size: 16214740,
              src: "5HeNsu3jfb9cikWMbcCVdngeZmjnLkfPheRjoqmzwpbMPWB7iNTXf5BW42GWchk3zFutRzNfys7yJC9GjekJNGVa",
              title: "TOOL - Schism",
              poster: "data:image/webp;base64,AAAA"
            }
          ]
        };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };

  const hasLocalDir = Boolean(getDefaultVideoDir() && fs.existsSync(getDefaultVideoDir()));
  const svc = new IqSyncService({ ttlMs: 60_000, fetcher: mockFetcher, includeLocalExtras: true });

  const first = await svc.getVideos();
  assert.equal(first.cached, false);
  assert.equal(first.staleFallback, false);
  if (hasLocalDir) {
    assert.equal(first.videoCount, 14, "Expected all 14 verified local H.264 movies/episodes/MVs");
  } else {
    assert.equal(first.videoCount, 1, "Expected 1 remote gateway video when IQLEX_VIDEO_DIR is empty");
  }
  assert.equal(calls, 2);

  // Every video item must point to local /api/video-stream/...
  for (const v of first.videos) {
    assert.ok(v.streamUrl.startsWith("/api/video-stream/"), `Expected local video streamUrl, got ${v.streamUrl}`);
  }
  if (hasLocalDir) {
    assert.ok(first.videos.some((v) => /bee movie/i.test(v.title)));
    assert.ok(first.videos.some((v) => /pokemon s01e01/i.test(v.title)));
    assert.ok(first.videos.some((v) => /ncis s01e01/i.test(v.title)));
  }

  const second = await svc.getVideos();
  assert.equal(second.cached, true);
  assert.equal(calls, 2, "Second call within TTL should hit memory cache");

  shouldFail = true;
  const third = await svc.getVideos({ forceRefresh: true });
  assert.equal(third.staleFallback, true);
  assert.equal(third.videoCount, first.videoCount, "Stale cache should be preserved on refresh failure");
});
