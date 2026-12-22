import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createIqPlexServer } from "../server/app.js";
import {
  CatalogStore,
  parseTrackFilename,
  resolveLocalMediaFilePath,
  validateLocalMediaRelativePath
} from "../server/catalog.js";
import { loadEnvFiles, parseEnvFile } from "../server/env.js";
import { IqSyncService } from "../server/iq-sync.js";
import { SlidingWindowRateLimiter } from "../server/security.js";
import {
  aesGcmEncrypt,
  DEMO_FAMILY_VAULT_ID,
  deriveKekFromPassphrase,
  GLOBAL_PUBLIC_SERVER_ID
} from "../server/servers.js";
import {
  decryptVaultBytes,
  decryptVaultJson,
  deriveVaultKey,
  encryptVaultBytes,
  encryptVaultJson,
  generateSalt,
  unwrapVaultDekWithPassphrase
} from "../web/src/lib/vault-crypto.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

function createRemoteGatewayMockIqSync(): IqSyncService {
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    const body = url.includes("H1jcn")
      ? { rows: [] }
      : {
          rows: [
            {
              __blockTime: 1797765876,
              __signer: "SignerDemo",
              __txSignature: "stTxGatewayDemo01",
              dur: 191,
              res: 1080,
              size: 1234567,
              src: "4b4sBM1JFHhrZKMHuJ8dPJWzxZRsRLx9uncb4nuttoifQ7hn63D7h6gjRGf7tWbs9baec5nnVd6s1iT4U4bve1VT",
              title: "Demo Remote Music Video (1080p)",
              poster: "data:image/webp;base64,UklGRhYM"
            },
            {
              __blockTime: 1797765800,
              __txSignature: "stTxSpamShort",
              dur: 5,
              res: 480,
              size: 50000,
              src: "shortSpamSig1234567890",
              title: "Too Short Clip"
            }
          ]
        };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };
  return new IqSyncService({ fetcher, ttlMs: 60_000, videoDir: "", includeLocalExtras: true });
}

test(".env / .env.local loader parses quotes, comments, export prefix, and never overrides existing process.env", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "iqlex-env-test-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const parsed = parseEnvFile([
    "# Comment line",
    "PLAIN=hello",
    "export EXPORTED=world",
    'DOUBLE_QUOTED="line1\\nline2"',
    "SINGLE_QUOTED='literal\\nvalue'",
    "WITH_COMMENT=abc123 # inline comment",
    "INVALID KEY=ignored",
    "EMPTY="
  ].join("\n"));

  assert.equal(parsed.PLAIN, "hello");
  assert.equal(parsed.EXPORTED, "world");
  assert.equal(parsed.DOUBLE_QUOTED, "line1\nline2");
  assert.equal(parsed.SINGLE_QUOTED, "literal\\nvalue");
  assert.equal(parsed.WITH_COMMENT, "abc123");
  assert.equal(parsed.EMPTY, "");
  assert.equal(parsed["INVALID KEY"], undefined);

  fs.writeFileSync(
    path.join(tmpDir, ".env"),
    "HOST=0.0.0.0\nPORT=5000\nIQLEX_MEDIA_DIR=/from-env\nIQLEX_PUBLIC_MODE=false\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(tmpDir, ".env.local"),
    "PORT=5001\nIQLEX_MEDIA_DIR=/from-env-local\nIQLEX_API_TOKEN=local-secret\n",
    "utf8"
  );

  const mockEnv: Record<string, string | undefined> = {
    HOST: "127.0.0.1",
    IQLEX_PUBLIC_MODE: "true"
  };

  loadEnvFiles({ rootDir: tmpDir, targetEnv: mockEnv });

  // Existing targetEnv keys MUST NOT be overridden
  assert.equal(mockEnv.HOST, "127.0.0.1");
  assert.equal(mockEnv.IQLEX_PUBLIC_MODE, "true");
  // .env.local overrides .env for unset keys
  assert.equal(mockEnv.PORT, "5001");
  assert.equal(mockEnv.IQLEX_MEDIA_DIR, "/from-env-local");
  assert.equal(mockEnv.IQLEX_API_TOKEN, "local-secret");
});

test("IQLEX_MEDIA_DIR auto-scans local audio files, streams with HTTP 206, and rejects path traversal and symlink escapes", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "iqlex-mediadir-test-"));
  const mediaDir = path.join(tmpDir, "media");
  const outsideDir = path.join(tmpDir, "outside");
  const subDir = path.join(mediaDir, "album-one");
  fs.mkdirSync(subDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const fakeMp3 = Buffer.concat([
    Buffer.from("ID3\x03\x00\x00\x00\x00\x00\x00"),
    Buffer.alloc(4096, 0x55)
  ]);
  const trackFile = path.join(subDir, "Sample Artist - Local Track.mp3");
  fs.writeFileSync(trackFile, fakeMp3);

  const secretOutsideFile = path.join(outsideDir, "secret.mp3");
  fs.writeFileSync(secretOutsideFile, fakeMp3);
  const escapeLink = path.join(mediaDir, "escape-link.mp3");
  fs.symlinkSync(secretOutsideFile, escapeLink);

  // Path validation rejects traversal, absolute paths, control bytes, non-audio extensions
  assert.deepEqual(validateLocalMediaRelativePath("album-one/Sample Artist - Local Track.mp3"), [
    "album-one",
    "Sample Artist - Local Track.mp3"
  ]);
  assert.equal(validateLocalMediaRelativePath("../outside/secret.mp3"), null);
  assert.equal(validateLocalMediaRelativePath("album-one/../../outside/secret.mp3"), null);
  assert.equal(validateLocalMediaRelativePath("/etc/passwd.mp3"), null);
  assert.equal(validateLocalMediaRelativePath("C:\\Windows\\track.mp3"), null);
  assert.equal(validateLocalMediaRelativePath("bad\x00file.mp3"), null);
  assert.equal(validateLocalMediaRelativePath("notes.txt"), null);

  // Symlink escaping IQLEX_MEDIA_DIR MUST be rejected by realpath containment check
  assert.equal(resolveLocalMediaFilePath(mediaDir, "escape-link.mp3"), null);
  assert.equal(resolveLocalMediaFilePath(mediaDir, "../outside/secret.mp3"), null);
  const validResolved = resolveLocalMediaFilePath(mediaDir, "album-one/Sample Artist - Local Track.mp3");
  assert.ok(validResolved);
  assert.equal(validResolved.mimeType, "audio/mpeg");
  assert.equal(validResolved.sizeBytes, fakeMp3.length);

  // Boot server with NO data/seagate-catalog.json, only IQLEX_MEDIA_DIR!
  const { server, store } = createIqPlexServer({
    host: "127.0.0.1",
    port: 0,
    catalogPath: path.join(tmpDir, "missing-catalog.json"),
    playableDir: path.join(tmpDir, "playable"),
    serversPath: path.join(tmpDir, "servers.json"),
    webDistDir: path.join(tmpDir, "no-web"),
    mediaDir,
    videoDir: "",
    iqSync: createRemoteGatewayMockIqSync()
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  // Auto-scanned track should be indexed (symlink outside mediaDir ignored)
  const tracks = store.getAllTracks();
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].artist, "Sample Artist");
  assert.equal(tracks[0].title, "Local Track");

  // Stream via HTTP 206 byte range directly from IQLEX_MEDIA_DIR
  const res = await fetch(`${baseUrl}/api/stream/${tracks[0].id}`, {
    headers: { Range: "bytes=0-255" }
  });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-type"), "audio/mpeg");
  assert.equal(res.headers.get("accept-ranges"), "bytes");
  assert.equal(res.headers.get("content-range"), `bytes 0-255/${fakeMp3.length}`);
  const buf = Buffer.from(await res.arrayBuffer());
  assert.equal(buf.length, 256);
  assert.equal(buf.subarray(0, 3).toString("ascii"), "ID3");

  // Also test CatalogStore with a catalog file containing a traversal relativePath -> rejected!
  const evilCatalogPath = path.join(tmpDir, "evil-catalog.json");
  const evilTrack = {
    ...parseTrackFilename("safe.mp3", "safe.mp3", 4096),
    id: "trk_evil_local",
    relativePath: "../outside/secret.mp3"
  };
  fs.writeFileSync(
    evilCatalogPath,
    JSON.stringify({
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      audit: store.getAudit(),
      collections: [],
      tracks: [evilTrack]
    }),
    "utf8"
  );
  const evilStore = new CatalogStore(evilCatalogPath, path.join(tmpDir, "playable"), {
    mediaDir,
    sshHost: "",
    sshRoot: ""
  });
  assert.equal(await evilStore.resolveOrFetchAudioFile(evilTrack.id), null);
});

test("Clean-clone boot works with missing data/seagate-catalog.json, empty IQLEX_VIDEO_DIR, and streams remote gateway videos", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "iqlex-clean-clone-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const fakeGatewayMp4 = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x18]),
    Buffer.from("ftypisom"),
    Buffer.alloc(2048, 0x22)
  ]);

  const mockGatewayFetcher: typeof fetch = async (_input, init) => {
    const range = (init?.headers as Record<string, string> | undefined)?.Range;
    if (range === "bytes=0-511") {
      return new Response(fakeGatewayMp4.subarray(0, 512), {
        status: 206,
        headers: {
          "content-type": "video/mp4",
          "accept-ranges": "bytes",
          "content-length": "512",
          "content-range": `bytes 0-511/${fakeGatewayMp4.length}`
        }
      });
    }
    return new Response(fakeGatewayMp4, {
      status: 200,
      headers: {
        "content-type": "video/mp4",
        "accept-ranges": "bytes",
        "content-length": String(fakeGatewayMp4.length)
      }
    });
  };

  const { server } = createIqPlexServer({
    host: "127.0.0.1",
    port: 0,
    catalogPath: path.join(tmpDir, "nonexistent", "seagate-catalog.json"),
    playableDir: path.join(tmpDir, "playable"),
    serversPath: path.join(tmpDir, "servers.json"),
    webDistDir: path.join(tmpDir, "no-web-dist"),
    mediaDir: "",
    videoDir: "",
    iqSync: createRemoteGatewayMockIqSync(),
    videoStreamFetcher: mockGatewayFetcher
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  // Security headers present on /api/health, /rest/ping, and fallback HTML
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
  assert.equal(healthRes.headers.get("referrer-policy"), "no-referrer");
  assert.equal(healthRes.headers.get("x-frame-options"), "SAMEORIGIN");
  const health = (await healthRes.json()) as any;
  assert.equal(health.ok, true);
  assert.equal(health.cleanedTracks, 0);
  assert.equal(health.playableTracks, 0);

  const homeRes = await fetch(`${baseUrl}/`);
  assert.equal(homeRes.status, 200);
  assert.equal(homeRes.headers.get("x-content-type-options"), "nosniff");
  assert.equal(homeRes.headers.get("referrer-policy"), "no-referrer");
  assert.equal(homeRes.headers.get("x-frame-options"), "SAMEORIGIN");

  // /api/servers works out of the box with empty catalog
  const serversRes = await fetch(`${baseUrl}/api/servers`);
  assert.equal(serversRes.status, 200);
  const serversJson = (await serversRes.json()) as any;
  assert.equal(serversJson.counts.public, 1);
  assert.equal(serversJson.counts.privateEncrypted, 1);

  // /api/videos returns verified remote on-chain gateway video (spam filtered out)
  const videosRes = await fetch(`${baseUrl}/api/videos`);
  assert.equal(videosRes.status, 200);
  const videosJson = (await videosRes.json()) as any;
  assert.equal(videosJson.videoCount, 1);
  const vid = videosJson.videos[0];
  assert.equal(vid.title, "Demo Remote Music Video (1080p)");

  // /api/video-stream/:id proxies remote gateway video with HTTP 206 without crashing!
  const streamRes = await fetch(`${baseUrl}${vid.streamUrl}`, {
    headers: { Range: "bytes=0-511" }
  });
  assert.equal(streamRes.status, 206);
  assert.equal(streamRes.headers.get("content-type"), "video/mp4");
  assert.equal(streamRes.headers.get("x-iqlex-video-source"), "gateway-proxy");
  const vidBuf = Buffer.from(await streamRes.arrayBuffer());
  assert.equal(vidBuf.length, 512);
  assert.equal(vidBuf.subarray(4, 8).toString("ascii"), "ftyp");
});

test("Hardening: IQLEX_API_TOKEN, OpenSubsonic auth (plaintext/hex/MD5), IQLEX_PUBLIC_MODE, and write rate limiting (429)", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "iqlex-hardening-test-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const API_TOKEN = "super-secret-api-token-2026";
  const SUB_USER = "listener";
  const SUB_PASS = "p@ssw0rd!42";

  const { server } = createIqPlexServer({
    host: "127.0.0.1",
    port: 0,
    catalogPath: path.join(tmpDir, "missing-catalog.json"),
    playableDir: path.join(tmpDir, "playable"),
    serversPath: path.join(tmpDir, "servers.json"),
    webDistDir: path.join(tmpDir, "no-web-dist"),
    mediaDir: "",
    videoDir: "",
    iqSync: createRemoteGatewayMockIqSync(),
    apiToken: API_TOKEN,
    subsonicAuth: { username: SUB_USER, password: SUB_PASS },
    publicMode: true,
    writeRpm: 12
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  // 1. IQLEX_PUBLIC_MODE=true suppresses demoPassphraseHint on all server responses
  const listRes = await fetch(`${baseUrl}/api/servers`);
  assert.equal(listRes.status, 200);
  const listJson = (await listRes.json()) as any;
  const familyInList = listJson.servers.find((s: any) => s.id === DEMO_FAMILY_VAULT_ID);
  assert.ok(familyInList);
  assert.equal(familyInList.demoPassphraseHint, null);

  const detailRes = await fetch(`${baseUrl}/api/servers/${DEMO_FAMILY_VAULT_ID}`);
  const detailJson = (await detailRes.json()) as any;
  assert.equal(detailJson.server.demoPassphraseHint, null);

  // /api/library reports subsonic authMode = subsonic-auth
  const libJson = (await (await fetch(`${baseUrl}/api/library`)).json()) as any;
  assert.equal(libJson.subsonic.authMode, "subsonic-auth");

  // 2. IQLEX_API_TOKEN enforcement on write routes
  // 2a. Missing token -> 401
  const noTokCreate = await fetch(`${baseUrl}/api/servers`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Blocked Server", mode: "public" })
  });
  assert.equal(noTokCreate.status, 401);

  const badTokItems = await fetch(`${baseUrl}/api/servers/${GLOBAL_PUBLIC_SERVER_ID}/items`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Authorization: "Bearer wrong-token"
    },
    body: JSON.stringify({ title: "Nope", artist: "Nobody" })
  });
  assert.equal(badTokItems.status, 401);

  const noTokRefresh = await fetch(`${baseUrl}/api/videos/refresh`, { method: "POST" });
  assert.equal(noTokRefresh.status, 401);

  // 2b. Valid Authorization: Bearer <token> -> 201 / 200
  const okBearerCreate = await fetch(`${baseUrl}/api/servers`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Authorization: `Bearer ${API_TOKEN}`
    },
    body: JSON.stringify({ name: "Authorized Server", mode: "public" })
  });
  assert.equal(okBearerCreate.status, 201);

  // 2c. Valid X-API-Token header -> 201 / 200
  const okHeaderItem = await fetch(`${baseUrl}/api/servers/${GLOBAL_PUBLIC_SERVER_ID}/items`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-API-Token": API_TOKEN
    },
    body: JSON.stringify({ title: "Authorized Custom Track", artist: "Verified" })
  });
  assert.equal(okHeaderItem.status, 201);

  const okHeaderRefresh = await fetch(`${baseUrl}/api/videos/refresh`, {
    method: "POST",
    headers: { "X-API-Token": API_TOKEN }
  });
  assert.equal(okHeaderRefresh.status, 200);

  // 3. OpenSubsonic authentication (plaintext, hex enc:, salted MD5, and rejection with code 40)
  // 3a. Missing credentials -> error code 40 (JSON & XML)
  const subNoAuthJson = (await (await fetch(`${baseUrl}/rest/ping?f=json`)).json()) as any;
  assert.equal(subNoAuthJson["subsonic-response"].status, "failed");
  assert.equal(subNoAuthJson["subsonic-response"].error.code, 40);
  assert.equal(subNoAuthJson["subsonic-response"].error.message, "Wrong username or password");

  const subNoAuthXml = await (await fetch(`${baseUrl}/rest/ping.view`)).text();
  assert.match(subNoAuthXml, /status="failed"/);
  assert.match(subNoAuthXml, /code="40"/);
  assert.match(subNoAuthXml, /Wrong username or password/);

  // 3b. Wrong password -> error code 40
  const subWrongPass = (await (
    await fetch(`${baseUrl}/rest/ping?f=json&u=${SUB_USER}&p=wrongpass`)
  ).json()) as any;
  assert.equal(subWrongPass["subsonic-response"].status, "failed");
  assert.equal(subWrongPass["subsonic-response"].error.code, 40);

  // 3c. Plaintext u + p -> ok
  const subPlainOk = (await (
    await fetch(`${baseUrl}/rest/ping?f=json&u=${SUB_USER}&p=${encodeURIComponent(SUB_PASS)}`)
  ).json()) as any;
  assert.equal(subPlainOk["subsonic-response"].status, "ok");

  // 3d. Hex-encoded p=enc:<hex> -> ok
  const hexPass = `enc:${Buffer.from(SUB_PASS, "utf8").toString("hex")}`;
  const subHexOk = (await (
    await fetch(`${baseUrl}/rest/ping?f=json&u=${SUB_USER}&p=${encodeURIComponent(hexPass)}`)
  ).json()) as any;
  assert.equal(subHexOk["subsonic-response"].status, "ok");

  // 3e. Standard Subsonic salted MD5 t=MD5(pass+salt)&s=salt -> ok
  const salt = "c19b2d";
  const md5Token = crypto.createHash("md5").update(`${SUB_PASS}${salt}`, "utf8").digest("hex");
  const subMd5Ok = (await (
    await fetch(`${baseUrl}/rest/ping?f=json&u=${SUB_USER}&t=${md5Token}&s=${salt}`)
  ).json()) as any;
  assert.equal(subMd5Ok["subsonic-response"].status, "ok");

  // 3f. Wrong MD5 token -> error code 40
  const subMd5Bad = (await (
    await fetch(`${baseUrl}/rest/ping?f=json&u=${SUB_USER}&t=00000000000000000000000000000000&s=${salt}`)
  ).json()) as any;
  assert.equal(subMd5Bad["subsonic-response"].status, "failed");
  assert.equal(subMd5Bad["subsonic-response"].error.code, 40);

  // 4. Sliding-window write rate limiter -> HTTP 429 + Retry-After when exceeded
  // We have already used 6 POST /api/* calls above out of writeRpm=12; exhaust the rest:
  let hit429 = false;
  for (let i = 0; i < 10; i++) {
    const r = await fetch(`${baseUrl}/api/videos/refresh`, {
      method: "POST",
      headers: { "X-API-Token": API_TOKEN }
    });
    if (r.status === 429) {
      hit429 = true;
      const retryAfter = Number.parseInt(r.headers.get("retry-after") || "0", 10);
      assert.ok(retryAfter >= 1 && retryAfter <= 60, `Expected valid Retry-After header, got ${retryAfter}`);
      const body = (await r.json()) as any;
      assert.match(body.error, /Too many write requests/i);
      break;
    }
  }
  assert.equal(hit429, true, "Expected write rate limiter to trigger HTTP 429");

  // GET endpoints must NOT be blocked by the write rate limiter
  const getAfterLimit = await fetch(`${baseUrl}/api/health`);
  assert.equal(getAfterLimit.status, 200);
});

test("SlidingWindowRateLimiter recovers cleanly after window elapses", () => {
  let now = 100_000;
  const limiter = new SlidingWindowRateLimiter({
    maxRequests: 2,
    windowMs: 10_000,
    nowFn: () => now
  });

  assert.equal(limiter.check("1.2.3.4").allowed, true);
  now += 2_000;
  assert.equal(limiter.check("1.2.3.4").allowed, true);
  now += 1_000;
  const blocked = limiter.check("1.2.3.4");
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSec, 7);

  // Different IP is unaffected
  assert.equal(limiter.check("5.6.7.8").allowed, true);

  // Advance past the oldest timestamp window (100_000 + 10_000 = 110_000)
  now = 110_001;
  assert.equal(limiter.check("1.2.3.4").allowed, true);
});

test("web/src/lib/vault-crypto.ts PBKDF2-SHA256 + AES-256-GCM round-trips and interoperates with server vault format", async () => {
  const salt = generateSalt();
  const key = await deriveVaultKey("client-zero-knowledge-pass", salt, 10_000);
  const aad = "iqlex-item-meta:srv_demo:itm_01";

  const sampleMeta = { id: "itm_01", title: "Private Demo", artist: "Zero Knowledge" };
  const encryptedJson = await encryptVaultJson(key, sampleMeta, aad);
  assert.equal(encryptedJson.cipher, "aes-256-gcm");
  assert.equal(encryptedJson.ivHex.length, 24);
  assert.equal(encryptedJson.authTagHex.length, 32);

  const decryptedJson = await decryptVaultJson<typeof sampleMeta>(key, encryptedJson, aad);
  assert.deepEqual(decryptedJson, sampleMeta);

  // Wrong AAD must fail authentication
  await assert.rejects(() => decryptVaultJson(key, encryptedJson, "iqlex-item-meta:wrong:itm_01"));

  // Raw bytes round-trip
  const rawPayload = new Uint8Array([1, 2, 3, 4, 250, 251, 252, 253]);
  const encBytes = await encryptVaultBytes(key, rawPayload, "payload-aad");
  const decBytes = await decryptVaultBytes(key, encBytes, "payload-aad");
  assert.deepEqual(decBytes, rawPayload);

  // Interoperability with server-side PBKDF2 + AES-256-GCM key wrapping
  const serverId = "srv_interop_test";
  const passphrase = "shared-vault-secret";
  const srvSalt = crypto.randomBytes(16);
  const srvKek = deriveKekFromPassphrase(passphrase, srvSalt, 12_000);
  const srvDek = crypto.randomBytes(32);
  const wrapped = aesGcmEncrypt(srvKek, srvDek, `iqlex-vault-dek:${serverId}`);

  const unwrappedClientDek = await unwrapVaultDekWithPassphrase(
    passphrase,
    {
      saltHex: srvSalt.toString("hex"),
      iterations: 12_000,
      keyWrapIvHex: wrapped.iv.toString("hex"),
      keyWrapTagHex: wrapped.authTag.toString("hex"),
      wrappedDekB64: wrapped.ciphertext.toString("base64")
    },
    serverId
  );

  const srvItemEnc = aesGcmEncrypt(
    srvDek,
    Buffer.from("hello from node crypto", "utf8"),
    `iqlex-item-payload:${serverId}:itm_99`
  );
  const clientDecrypted = await decryptVaultBytes(
    unwrappedClientDek,
    {
      cipher: "aes-256-gcm",
      ivHex: srvItemEnc.iv.toString("hex"),
      authTagHex: srvItemEnc.authTag.toString("hex"),
      ciphertextB64: srvItemEnc.ciphertext.toString("base64")
    },
    `iqlex-item-payload:${serverId}:itm_99`
  );
  assert.equal(new TextDecoder().decode(clientDecrypted), "hello from node crypto");
});

test("Tracked source and open-source packaging files contain zero hardcoded personal paths, hostnames, or private identifiers", () => {
  const walkSourceFiles = (dirPath: string): string[] => {
    const out: string[] = [];
    if (!fs.existsSync(dirPath)) return out;
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") continue;
        out.push(...walkSourceFiles(full));
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
    return out;
  };

  const filesToScan: string[] = [
    ...walkSourceFiles(path.join(ROOT_DIR, "server")),
    ...walkSourceFiles(path.join(ROOT_DIR, "shared")),
    ...walkSourceFiles(path.join(ROOT_DIR, "scripts")),
    ...walkSourceFiles(path.join(ROOT_DIR, "tests")),
    ...walkSourceFiles(path.join(ROOT_DIR, "web", "src"))
  ];
  for (const topFile of [
    "README.md",
    "LICENSE",
    ".env.example",
    ".gitignore",
    ".dockerignore",
    "Dockerfile",
    "docker-compose.yml",
    "package.json"
  ]) {
    const full = path.join(ROOT_DIR, topFile);
    if (fs.existsSync(full)) filesToScan.push(full);
  }

  // Strictly forbidden everywhere in tracked files
  const strictPersonalRegex = /\/Users\/nubs|\bnubs\b|nubscarson|win-gpu|wingpu|10\.0\.0\.248|E:\\\\?music|\bgage\b|(?<!ken[\s_-]?)carson/i;
  // Excluded content filter tokens allowed ONLY on intentional exclusion regex / test assertion lines
  const exclusionFilterRegex = /deadside|layt0n|layton|l4yt0n/i;

  for (const fullPath of filesToScan) {
    const rel = path.relative(ROOT_DIR, fullPath).replace(/\\/g, "/");
    // Skip this test's own regex definition lines
    const lines = fs.readFileSync(fullPath, "utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (rel === "tests/oss-hardening.test.ts" && (line.includes("strictPersonalRegex") || line.includes("exclusionFilterRegex"))) {
        continue;
      }
      assert.equal(
        strictPersonalRegex.test(line),
        false,
        `Found forbidden personal string in ${rel}:${i + 1}: ${line.trim()}`
      );
      if (exclusionFilterRegex.test(line)) {
        const isAllowedExclusionLine =
          (rel === "server/catalog.ts" && line.includes("EXCLUDED_CONTENT_REGEX")) ||
          rel === "tests/catalog.test.ts";
        assert.equal(
          isAllowedExclusionLine,
          true,
          `Found unexpected excluded-content token outside intentional regex/test in ${rel}:${i + 1}: ${line.trim()}`
        );
      }
    }
  }
});
