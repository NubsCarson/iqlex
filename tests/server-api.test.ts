import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createIqPlexServer } from "../server/app.js";
import { getExcludeContentRegex } from "../server/catalog.js";
import { loadEnvFiles } from "../server/env.js";
import { IqSyncService } from "../server/iq-sync.js";
import {
  DEMO_FAMILY_PASSPHRASE,
  DEMO_FAMILY_VAULT_ID,
  GLOBAL_PUBLIC_SERVER_ID
} from "../server/servers.js";
import { getDefaultVideoDir } from "../server/video-stream.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
loadEnvFiles({ rootDir: ROOT_DIR });

function createMockIqSync(): IqSyncService {
  const fmBody = Buffer.from(
    JSON.stringify({
      version: 7,
      name: "NewJeans - Supernatural Official MV Part 1.mp4",
      bytes: 25943622,
      mime: "video/mp4",
      sha256: "e114295145adcea0",
      sourceSig: "4b4sBM1JFHhrZKMHuJ8dPJWzxZRsRLx9uncb4nuttoifQ7hn63D7h6gjRGf7tWbs9baec5nnVd6s1iT4U4bve1VT",
      soltube: "52Lwa96qsbcvbdfz",
      category: "video",
      summary: "NewJeans Supernatural MV",
      torrent: { info_hash: "dc8f27f1", piece_length: 4194304 }
    }),
    "utf8"
  ).toString("base64");

  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    const body = url.includes("H1jcn")
      ? {
          rows: [
            {
              __blockTime: 1797788943,
              __signer: "Axo6KLwdT9ec",
              __txSignature: "4R8SnfdLs8bpg",
              body: fmBody
            }
          ]
        }
      : {
          rows: [
            {
              __blockTime: 1797765876,
              __signer: "Axo6KLwdT9ec",
              __txSignature: "52Lwa96qsbcvbdfz",
              dur: 191,
              res: 1080,
              size: 25943622,
              src: "4b4sBM1JFHhrZKMHuJ8dPJWzxZRsRLx9uncb4nuttoifQ7hn63D7h6gjRGf7tWbs9baec5nnVd6s1iT4U4bve1VT",
              title: "NewJeans 'Supernatural' Official MV (Part.1)",
              poster: "data:image/webp;base64,UklGRhYM"
            },
            {
              __blockTime: 1797765800,
              __txSignature: "stTxIllitNotCute",
              dur: 147,
              res: 1080,
              size: 19815566,
              src: "9neUZt8VhvWBaQZUKUf5KJcgWRWBexD4EDYrqj7Nv5SPNZ5sGqaM7kUyotpnFGQenCjBL2FuGbkHnAR3WXHNRVE",
              title: "ILLIT 'NOT CUTE ANYMORE' Official MV"
            },
            {
              __blockTime: 1796878832,
              __txSignature: "stTxPokemon1998",
              dur: 5115,
              res: 352,
              size: 95421303,
              src: "5U76aZa8RrdssQeV97n2RhW1QaSbSC5pvsJHjgiatYJa48UQEKoq1ZYQxYTSpQhRei5Kq4hskySHTj4xwwW4hvaD",
              title: "Pokemon: The First Movie (1998)"
            },
            {
              __blockTime: 1797765392,
              __txSignature: "stTxToolSchism",
              dur: 447,
              res: 240,
              size: 3020095,
              src: "5HeNsu3jfb9cikWMbcCVdngeZmjnLkfPheRjoqmzwpbMPWB7iNTXf5BW42GWchk3zFutRzNfys7yJC9GjekJNGVa",
              title: "TOOL - Schism"
            }
          ]
        };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };

  return new IqSyncService({ fetcher, ttlMs: 60_000, includeLocalExtras: true });
}

test("Full HTTP integration: iqlex branding, artwork endpoint, server-side sort, deduplicated catalog, HTTP 206 audio & H.264 MP4 video streaming, OpenSubsonic, and AES-256-GCM Family Vault", async (t) => {
  const localCatalogPath = path.join(ROOT_DIR, "data", "seagate-catalog.json");
  const localVideoDir = getDefaultVideoDir();
  if (!fs.existsSync(localCatalogPath) || !localVideoDir || !fs.existsSync(localVideoDir)) {
    t.skip("Local media catalog or video directory not present in clean clone");
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "iqlex-test-"));
  const serversPath = path.join(tmpDir, "plex-servers.json");
  const cacheDir = path.join(tmpDir, "cache");

  const fakeOnDemandMp3 = Buffer.concat([Buffer.from("ID3\x03\x00\x00\x00\x00\x00\x00"), Buffer.alloc(4096, 0xcd)]);
  let onDemandFetchCount = 0;

  const { server, store } = createIqPlexServer({
    host: "127.0.0.1",
    port: 0,
    catalogPath: path.join(ROOT_DIR, "data", "seagate-catalog.json"),
    playableDir: path.join(ROOT_DIR, "data", "playable"),
    cacheDir,
    artDir: path.join(ROOT_DIR, "data", "art"),
    videoPostersDir: path.join(ROOT_DIR, "data", "video-posters"),
    webDistDir: path.join(tmpDir, "no-web-dist"),
    serversPath,
    iqSync: createMockIqSync(),
    catalogOptions: {
      remoteFetcher: async (_safeRel, destTmp) => {
        onDemandFetchCount += 1;
        fs.writeFileSync(destTmp, fakeOnDemandMp3);
      }
    }
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 0. Health & fallback HTML branding
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = (await healthRes.json()) as any;
  assert.equal(health.service, "iqlex");
  assert.equal(health.playableTracks, 1556);

  const fallbackHtml = await (await fetch(`${baseUrl}/`)).text();
  assert.match(fallbackHtml, /<title>iqlex<\/title>/);
  assert.match(fallbackHtml, /iqlex Media Server/);

  // 1. /api/library & /api/tracks (with sort) & /api/art/:filename & /api/audit
  const libRes = await fetch(`${baseUrl}/api/library`);
  assert.equal(libRes.status, 200);
  const lib = (await libRes.json()) as any;
  assert.equal(lib.server.name, "iqlex Media Server");
  assert.equal(lib.server.solSpent, 0);
  assert.equal(lib.stats.cleanedTracks, 1556);
  assert.equal(lib.stats.playableTracks, 1556);
  assert.equal(lib.stats.cleanedTracks, lib.stats.playableTracks);
  assert.equal(lib.playableTracks.length, 24, "Home /api/library should return curated slice of 24 tracks");
  assert.ok(lib.playableTracks.every((tr: any) => typeof tr.artworkUrl === "string" && tr.artworkUrl.startsWith("/api/art/")));
  assert.equal(lib.topArtists.length, 24, "Home /api/library should return top 24 named artists");
  assert.ok(lib.topArtists.every((a: any) => a.name !== "Unknown Artist" && typeof a.artworkUrl === "string" && a.artworkUrl.startsWith("/api/art/")));
  assert.equal(lib.stats.onChainVideos, 14);
  assert.equal(lib.featuredVideo.sourceSig, "4b4sBM1JFHhrZKMHuJ8dPJWzxZRsRLx9uncb4nuttoifQ7hn63D7h6gjRGf7tWbs9baec5nnVd6s1iT4U4bve1VT");
  assert.ok(lib.featuredVideo.streamUrl.startsWith("/api/video-stream/"));

  // 1b. GET & HEAD /api/art/:filename returning real image bytes + immutable cache headers
  const sampleArtUrl = lib.playableTracks[0].artworkUrl as string;
  const artRes = await fetch(`${baseUrl}${sampleArtUrl}`);
  assert.equal(artRes.status, 200);
  assert.match(artRes.headers.get("content-type") || "", /^image\/(jpeg|png|webp)$/);
  assert.equal(artRes.headers.get("cache-control"), "public, max-age=31536000, immutable");
  const artBuf = Buffer.from(await artRes.arrayBuffer());
  assert.ok(artBuf.length > 500, "Expected real artwork image bytes");
  assert.ok(
    (artBuf[0] === 0xff && artBuf[1] === 0xd8 && artBuf[2] === 0xff) ||
      artBuf.subarray(0, 4).toString("hex") === "89504e47" ||
      artBuf.subarray(0, 4).toString("ascii") === "RIFF",
    "Artwork bytes must have valid JPEG, PNG, or WebP magic header"
  );
  const artHeadRes = await fetch(`${baseUrl}${sampleArtUrl}`, { method: "HEAD" });
  assert.equal(artHeadRes.status, 200);
  assert.equal(artHeadRes.headers.get("cache-control"), "public, max-age=31536000, immutable");

  // Strict filename validation rejects path traversal and invalid names
  const badArt1 = await fetch(`${baseUrl}/api/art/..%2F..%2Fpackage.json`);
  assert.equal(badArt1.status, 404);
  const badArt2 = await fetch(`${baseUrl}/api/art/not-hex-file.jpg`);
  assert.equal(badArt2.status, 404);

  // 1c. Server-side sort on /api/tracks across ALL 1,556 tracks
  const tracksRes = await fetch(`${baseUrl}/api/tracks?collection=nett`);
  assert.equal(tracksRes.status, 200);
  const tracksJson = (await tracksRes.json()) as any;
  assert.equal(tracksJson.total, 34);
  assert.ok(tracksJson.tracks.every((tr: any) => tr.playable && tr.collection === "nett"));

  const sortDurRes = await fetch(`${baseUrl}/api/tracks?sort=duration&limit=10`);
  const sortDurJson = (await sortDurRes.json()) as any;
  assert.equal(sortDurJson.total, 1556);
  assert.equal(sortDurJson.filters.sort, "duration");
  assert.ok(sortDurJson.tracks[0].durationSec >= 900, "Longest track across full catalog must sort first");
  for (let i = 1; i < sortDurJson.tracks.length; i++) {
    assert.ok(sortDurJson.tracks[i - 1].durationSec >= sortDurJson.tracks[i].durationSec);
  }

  const sortYearRes = await fetch(`${baseUrl}/api/tracks?sort=year&limit=20`);
  const sortYearJson = (await sortYearRes.json()) as any;
  assert.equal(sortYearJson.filters.sort, "year");
  assert.ok(sortYearJson.tracks[0].year >= 2024);
  for (let i = 1; i < sortYearJson.tracks.length; i++) {
    assert.ok((sortYearJson.tracks[i - 1].year ?? -1) >= (sortYearJson.tracks[i].year ?? -1));
  }

  const sortTitleRes = await fetch(`${baseUrl}/api/tracks?sort=title&limit=25`);
  const sortTitleJson = (await sortTitleRes.json()) as any;
  assert.equal(sortTitleJson.filters.sort, "title");
  for (let i = 1; i < sortTitleJson.tracks.length; i++) {
    assert.ok(
      sortTitleJson.tracks[i - 1].title.localeCompare(sortTitleJson.tracks[i].title, undefined, {
        sensitivity: "base"
      }) <= 0
    );
  }

  const sortArtistRes = await fetch(`${baseUrl}/api/tracks?sort=artist&limit=25`);
  const sortArtistJson = (await sortArtistRes.json()) as any;
  assert.equal(sortArtistJson.filters.sort, "artist");
  for (let i = 1; i < sortArtistJson.tracks.length; i++) {
    assert.ok(
      sortArtistJson.tracks[i - 1].artist.localeCompare(sortArtistJson.tracks[i].artist, undefined, {
        sensitivity: "base"
      }) <= 0
    );
  }

  const auditRes = await fetch(`${baseUrl}/api/audit`);
  assert.equal(auditRes.status, 200);
  const auditJson = (await auditRes.json()) as any;
  assert.equal(auditJson.audit.excludedPersonalCount, 57);
  assert.equal(auditJson.audit.sampleExcludedPersonal.length, 0);
  assert.equal(auditJson.audit.cleanedTrackCount, 1556);
  assert.equal(auditJson.audit.playableTrackCount, 1556);
  assert.equal(auditJson.codecComparisonLibrary.dryRun, true);
  assert.equal(auditJson.codecComparisonLibrary.solSpent, 0);

  // 2. HTTP 206 Byte-Range Audio Streaming (pre-encoded + on-demand fallback)
  const preEncodedTrack = store.getPreEncodedTracks()[0];
  const rangeRes = await fetch(`${baseUrl}/api/stream/${preEncodedTrack.id}?codec=opus64`, {
    headers: { Range: "bytes=0-1023" }
  });
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get("accept-ranges"), "bytes");
  assert.equal(rangeRes.headers.get("content-type"), "audio/webm");
  assert.equal(rangeRes.headers.get("x-iqlex-codec"), "opus64");
  assert.match(rangeRes.headers.get("content-range") || "", /^bytes 0-1023\/\d+$/);
  const bytesBuf = Buffer.from(await rangeRes.arrayBuffer());
  assert.equal(bytesBuf.length, 1024);
  assert.equal(bytesBuf.subarray(0, 4).toString("hex"), "1a45dfa3");

  // Default codec when omitted -> orig MP3
  const defaultRes = await fetch(`${baseUrl}/api/stream/${preEncodedTrack.id}`, {
    headers: { Range: "bytes=0-255" }
  });
  assert.equal(defaultRes.status, 206);
  assert.equal(defaultRes.headers.get("content-type"), "audio/mpeg");
  assert.equal(defaultRes.headers.get("x-iqlex-codec"), "orig");
  assert.equal((await defaultRes.arrayBuffer()).byteLength, 256);

  // On-demand uncached track with ?codec=opus64 gracefully falls back to orig MP3 and caches
  const onDemandTrack = store.getAllTracks().find((tr) => !tr.playableSlug)!;
  const onDemandRes = await fetch(`${baseUrl}/api/stream/${onDemandTrack.id}?codec=opus64`, {
    headers: { Range: "bytes=0-511" }
  });
  assert.equal(onDemandRes.status, 206);
  assert.equal(onDemandRes.headers.get("content-type"), "audio/mpeg");
  assert.equal(onDemandRes.headers.get("x-iqlex-codec"), "orig");
  assert.equal(onDemandFetchCount, 1);
  const onDemandBuf = Buffer.from(await onDemandRes.arrayBuffer());
  assert.equal(onDemandBuf.length, 512);
  assert.equal(onDemandBuf.subarray(0, 3).toString("ascii"), "ID3");

  const badRange = await fetch(`${baseUrl}/api/stream/${preEncodedTrack.id}?codec=opus32`, {
    headers: { Range: "bytes=999999999-999999999" }
  });
  assert.equal(badRange.status, 416);

  // 2b. HTTP 206 H.264 MP4 Video Streaming with valid 'ftyp' box + Posters
  const videosRes = await fetch(`${baseUrl}/api/videos`);
  assert.equal(videosRes.status, 200);
  const videosJson = (await videosRes.json()) as any;
  assert.equal(videosJson.videoCount, 14);

  const requiredVideoChecks = [
    { label: "NewJeans Supernatural", match: /newjeans.*supernatural/i },
    { label: "ILLIT NOT CUTE ANYMORE", match: /illit.*not cute anymore/i },
    { label: "Pokemon 1998", match: /pokemon.*first movie.*1998/i },
    { label: "TOOL Schism", match: /tool.*schism/i },
    { label: "Bee Movie", match: /bee movie/i }
  ];

  for (const check of requiredVideoChecks) {
    const item = videosJson.videos.find((v: any) => check.match.test(v.title));
    assert.ok(item, `Missing video in catalog: ${check.label}`);
    assert.equal(item.streamUrl, `/api/video-stream/${encodeURIComponent(item.id)}`);

    const vRes = await fetch(`${baseUrl}${item.streamUrl}`, {
      headers: { Range: "bytes=0-1023" }
    });
    assert.equal(vRes.status, 206, `Expected 206 for ${check.label}`);
    assert.equal(vRes.headers.get("content-type"), "video/mp4");
    assert.equal(vRes.headers.get("accept-ranges"), "bytes");
    assert.equal(vRes.headers.get("x-iqlex-video-source"), "local-h264");
    assert.match(vRes.headers.get("content-range") || "", /^bytes 0-1023\/\d+$/);
    const vBuf = Buffer.from(await vRes.arrayBuffer());
    assert.equal(vBuf.length, 1024);
    assert.equal(
      vBuf.subarray(4, 8).toString("ascii"),
      "ftyp",
      `Expected valid MP4 ftyp header for ${check.label}`
    );

    const headRes = await fetch(`${baseUrl}${item.streamUrl}`, { method: "HEAD" });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get("accept-ranges"), "bytes");

    assert.ok(item.poster && item.poster.startsWith("/api/video-poster/"), `Missing poster URL for ${check.label}`);
    const posterRes = await fetch(`${baseUrl}${item.poster}`);
    assert.equal(posterRes.status, 200, `Expected 200 poster for ${check.label}`);
    assert.match(posterRes.headers.get("content-type") || "", /^image\/(jpeg|webp|png)$/);
    assert.ok((await posterRes.arrayBuffer()).byteLength > 500);
  }

  // Poster traversal check
  const badPoster = await fetch(`${baseUrl}/api/video-poster/..%2F..%2Fpackage.json`);
  assert.equal(badPoster.status, 404);

  // 3. Dry-run Inscribe Quote GET + POST
  const quoteGet = await fetch(`${baseUrl}/api/inscribe/quote?trackId=${preEncodedTrack.id}&codec=opus32`);
  assert.equal(quoteGet.status, 200);
  const quoteGetJson = (await quoteGet.json()) as any;
  assert.equal(quoteGetJson.dryRun, true);
  assert.equal(quoteGetJson.solSpent, 0);
  assert.equal(quoteGetJson.selectedCodec, "opus32");

  const quotePost = await fetch(`${baseUrl}/api/inscribe/quote`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ collection: "nett", codec: "opus48" })
  });
  assert.equal(quotePost.status, 200);
  const quotePostJson = (await quotePost.json()) as any;
  assert.equal(quotePostJson.scope, "collection");
  assert.equal(quotePostJson.dryRun, true);

  // 4. OpenSubsonic JSON & XML
  const pingJsonRes = await fetch(`${baseUrl}/rest/ping?f=json&u=iqlex&v=1.16.1&c=symfonium`);
  assert.equal(pingJsonRes.status, 200);
  const pingJson = (await pingJsonRes.json()) as any;
  assert.equal(pingJson["subsonic-response"].status, "ok");
  assert.equal(pingJson["subsonic-response"].type, "iqlex");
  assert.equal(pingJson["subsonic-response"].openSubsonic, true);

  const pingXmlRes = await fetch(`${baseUrl}/rest/ping.view?u=iqlex&v=1.16.1&c=amperfy`);
  assert.equal(pingXmlRes.status, 200);
  assert.match(pingXmlRes.headers.get("content-type") || "", /application\/xml/);
  const pingXml = await pingXmlRes.text();
  assert.match(pingXml, /<subsonic-response[^>]+status="ok"[^>]+type="iqlex"[^>]+openSubsonic="true"/);

  const albumsRes = await fetch(`${baseUrl}/rest/getAlbumList2?type=newest&f=json`);
  const albumsJson = (await albumsRes.json()) as any;
  assert.ok(albumsJson["subsonic-response"].albumList2.album.length >= 5);

  const searchRes = await fetch(`${baseUrl}/rest/search3?query=Nettspend&f=json`);
  const searchJson = (await searchRes.json()) as any;
  assert.ok(searchJson["subsonic-response"].searchResult3.song.length >= 1);

  const playlistsXml = await (await fetch(`${baseUrl}/rest/getPlaylists`)).text();
  assert.match(playlistsXml, /Playable Now \(Seagate Local\)/);

  // OpenSubsonic /rest/getCoverArt serves real track artwork from data/art/
  const trackWithArt = store.getPreEncodedTracks().find((tr) => Boolean(tr.artworkUrl))!;
  const subCover = await fetch(`${baseUrl}/rest/getCoverArt?id=${trackWithArt.id}`);
  assert.equal(subCover.status, 200);
  assert.match(subCover.headers.get("content-type") || "", /^image\/(jpeg|png|webp)$/);
  assert.ok((await subCover.arrayBuffer()).byteLength > 500);

  // OpenSubsonic /rest/stream local HTTP 206 byte range
  const subStreamLocal = await fetch(`${baseUrl}/rest/stream?id=${preEncodedTrack.id}&maxBitRate=48`, {
    headers: { Range: "bytes=0-511" }
  });
  assert.equal(subStreamLocal.status, 206);
  assert.equal(subStreamLocal.headers.get("x-iqlex-codec"), "opus48");

  // OpenSubsonic /rest/stream video redirects to local /api/video-stream/<id>
  const subStreamVideo = await fetch(`${baseUrl}/rest/stream?id=${lib.featuredVideo.id}`, {
    redirect: "manual"
  });
  assert.equal(subStreamVideo.status, 302);
  assert.equal(
    subStreamVideo.headers.get("location"),
    `/api/video-stream/${encodeURIComponent(lib.featuredVideo.id)}`
  );

  // 5. 2-Mode Servers (Public Shared + AES-256-GCM Private Vault)
  const serversRes = await fetch(`${baseUrl}/api/servers`);
  assert.equal(serversRes.status, 200);
  const serversList = (await serversRes.json()) as any;
  assert.equal(serversList.counts.public, 1);
  assert.equal(serversList.counts.privateEncrypted, 1);
  assert.equal(serversList.servers.find((s: any) => s.id === GLOBAL_PUBLIC_SERVER_ID)?.name, "Global Library");
  assert.equal(serversList.servers.find((s: any) => s.id === DEMO_FAMILY_VAULT_ID)?.name, "Family Vault");

  // Add item to Global Library
  const addPubRes = await fetch(`${baseUrl}/api/servers/${GLOBAL_PUBLIC_SERVER_ID}/items`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ trackId: preEncodedTrack.id, notes: "Community test pick" })
  });
  assert.equal(addPubRes.status, 201);
  const addPubJson = (await addPubRes.json()) as any;
  assert.equal(addPubJson.dryRun, true);
  assert.equal(addPubJson.solSpent, 0);

  // Inspect locked Family Vault -> MUST return items: null & ciphertext proof ONLY
  const lockedVaultRes = await fetch(`${baseUrl}/api/servers/${DEMO_FAMILY_VAULT_ID}`);
  assert.equal(lockedVaultRes.status, 200);
  const lockedVault = (await lockedVaultRes.json()) as any;
  assert.equal(lockedVault.server.locked, true);
  assert.equal(lockedVault.items, null);
  assert.equal(lockedVault.encryptedPreview.cipher, "aes-256-gcm");
  assert.equal(lockedVault.encryptedPreview.kdf, "pbkdf2-sha256");
  assert.ok(lockedVault.encryptedPreview.items.length >= 2);

  // Verify persisted disk JSON for encrypted vault contains ZERO plaintext track titles!
  const diskData = JSON.parse(fs.readFileSync(serversPath, "utf8"));
  const familyDiskRecord = diskData.servers.find((s: any) => s.id === DEMO_FAMILY_VAULT_ID);
  const familyDiskJson = JSON.stringify(familyDiskRecord);
  assert.equal(familyDiskRecord.items.length, 0);
  assert.ok(!familyDiskJson.includes(preEncodedTrack.title), "Encrypted vault on disk must NOT contain plaintext title");

  // Wrong passphrase MUST fail closed (403)
  const wrongUnlock = await fetch(`${baseUrl}/api/servers/${DEMO_FAMILY_VAULT_ID}/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ passphrase: "wrong-password-123" })
  });
  assert.equal(wrongUnlock.status, 403);
  const wrongJson = (await wrongUnlock.json()) as any;
  assert.equal(wrongJson.unlocked, false);

  // Streaming encrypted item while locked MUST fail closed (403)
  const firstEncItemId = lockedVault.encryptedPreview.items[0].itemId;
  const lockedStream = await fetch(`${baseUrl}/api/servers/${DEMO_FAMILY_VAULT_ID}/stream/${firstEncItemId}`);
  assert.equal(lockedStream.status, 403);

  // Unlock with right passphrase -> succeeds and decrypts real Opus audio stream with 206 byte ranges!
  const okUnlock = await fetch(`${baseUrl}/api/servers/${DEMO_FAMILY_VAULT_ID}/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ passphrase: DEMO_FAMILY_PASSPHRASE })
  });
  assert.equal(okUnlock.status, 200);
  const okUnlockJson = (await okUnlock.json()) as any;
  assert.equal(okUnlockJson.unlocked, true);
  assert.ok(okUnlockJson.unlockToken);
  assert.ok(okUnlockJson.items.length >= 2);
  const excludeRe = getExcludeContentRegex();
  if (excludeRe) {
    assert.ok(
      okUnlockJson.items.every((it: any) => !excludeRe.test(`${it.title} ${it.artist}`)),
      "Decrypted Family Vault must contain zero excluded items"
    );
  }

  const decStream = await fetch(
    `${baseUrl}/api/servers/${DEMO_FAMILY_VAULT_ID}/stream/${okUnlockJson.items[0].id}?token=${encodeURIComponent(okUnlockJson.unlockToken)}`,
    { headers: { Range: "bytes=0-511" } }
  );
  assert.equal(decStream.status, 206);
  assert.equal(decStream.headers.get("x-vault-decrypted"), "aes-256-gcm");
  const decBytes = Buffer.from(await decStream.arrayBuffer());
  assert.equal(decBytes.length, 512);
  assert.equal(decBytes.subarray(0, 4).toString("hex"), "1a45dfa3", "Decrypted audio must be valid WebM Opus");

  // Lock vault again -> old token immediately rejected (fail-closed)
  const lockRes = await fetch(`${baseUrl}/api/servers/${DEMO_FAMILY_VAULT_ID}/lock`, {
    method: "POST",
    headers: { "X-Vault-Token": okUnlockJson.unlockToken }
  });
  assert.equal(lockRes.status, 200);

  const postLockStream = await fetch(
    `${baseUrl}/api/servers/${DEMO_FAMILY_VAULT_ID}/stream/${okUnlockJson.items[0].id}?token=${encodeURIComponent(okUnlockJson.unlockToken)}`
  );
  assert.equal(postLockStream.status, 403);

  // Create brand-new private_encrypted server -> add item -> verify no demoPassphraseHint leaked
  const createPriv = await fetch(`${baseUrl}/api/servers`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Secret Studio Vault",
      mode: "private_encrypted",
      passphrase: "ultra-secret-pass-99"
    })
  });
  assert.equal(createPriv.status, 201);
  const privJson = (await createPriv.json()) as any;
  assert.equal(privJson.server.demoPassphraseHint, null);
  assert.ok(privJson.unlockToken);

  const addSecret = await fetch(`${baseUrl}/api/servers/${privJson.server.id}/items`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Vault-Token": privJson.unlockToken
    },
    body: JSON.stringify({
      title: "Unreleased Master Stem",
      artist: "Studio Private",
      notes: "Top secret mixdown"
    })
  });
  assert.equal(addSecret.status, 201);
});

test("Persisted data/plex-servers.json has iqlex names, working solana-family-2026 vault, and zero excluded content", async (t) => {
  const realServersPath = path.join(ROOT_DIR, "data", "plex-servers.json");
  if (!fs.existsSync(realServersPath)) {
    t.skip("Local data/plex-servers.json not present in clean clone");
    return;
  }

  const rawText = fs.readFileSync(realServersPath, "utf8");
  const excludeRe = getExcludeContentRegex();
  if (excludeRe) {
    assert.equal(excludeRe.test(rawText), false, "data/plex-servers.json must contain zero excluded content");
  }

  const { server } = createIqPlexServer({
    host: "127.0.0.1",
    port: 0,
    catalogPath: path.join(ROOT_DIR, "data", "seagate-catalog.json"),
    playableDir: path.join(ROOT_DIR, "data", "playable"),
    serversPath: realServersPath,
    webDistDir: path.join(ROOT_DIR, "web", "dist"),
    iqSync: createMockIqSync()
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const list = (await (await fetch(`${baseUrl}/api/servers`)).json()) as any;
  assert.deepEqual(
    list.servers.map((s: any) => s.name),
    ["Global Library", "Family Vault"]
  );

  const unlock = (await (
    await fetch(`${baseUrl}/api/servers/${DEMO_FAMILY_VAULT_ID}/unlock`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ passphrase: DEMO_FAMILY_PASSPHRASE })
    })
  ).json()) as any;
  assert.equal(unlock.unlocked, true);
  assert.equal(unlock.items.length, 2);
  for (const item of unlock.items) {
    if (excludeRe) {
      assert.equal(excludeRe.test(`${item.title} ${item.artist}`), false);
    }
  }
});

test("Repository source, docs, config, and local data JSON files contain zero literal em-dashes or en-dashes", () => {
  const walkFiles = (dirPath: string): string[] => {
    const out: string[] = [];
    if (!fs.existsSync(dirPath)) return out;
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") continue;
        out.push(...walkFiles(full));
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
    return out;
  };

  const dirs = ["server", "shared", "scripts", "tests", path.join("web", "src")];
  for (const dir of dirs) {
    for (const fullPath of walkFiles(path.join(ROOT_DIR, dir))) {
      const content = fs.readFileSync(fullPath, "utf8");
      assert.ok(
        !/[\u2013\u2014]/.test(content),
        `Found forbidden em-dash or en-dash in ${path.relative(ROOT_DIR, fullPath)}`
      );
    }
  }

  for (const topFile of ["README.md", "LICENSE", ".env.example", "Dockerfile", "docker-compose.yml", ".gitignore", ".dockerignore"]) {
    const fullPath = path.join(ROOT_DIR, topFile);
    if (!fs.existsSync(fullPath)) continue;
    const content = fs.readFileSync(fullPath, "utf8");
    assert.ok(
      !/[\u2013\u2014]/.test(content),
      `Found forbidden em-dash or en-dash in ${topFile}`
    );
  }

  for (const dataFile of ["seagate-catalog.json", "plex-servers.json"]) {
    const fullPath = path.join(ROOT_DIR, "data", dataFile);
    if (!fs.existsSync(fullPath)) continue;
    const content = fs.readFileSync(fullPath, "utf8");
    assert.ok(
      !/[\u2013\u2014]/.test(content),
      `Found literal em-dash or en-dash in data/${dataFile}`
    );
  }
});
