import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  canonicalizeTitleForDedup,
  CatalogStore,
  cleanAndDeduplicateFiles,
  detectDuplicateSuffix,
  getExcludeContentRegex,
  isExcludedContent,
  MIX_THRESHOLD_BYTES,
  normalizeArtistName,
  parseTrackFilename,
  validateSeagateRelativePath
} from "../server/catalog.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

test("cleanAndDeduplicateFiles excludes non-MP3 personal files, blocked artists via IQLEX_EXCLUDE_REGEX, and deduplicates exact + name-pattern copies", () => {
  const prevExclude = process.env.IQLEX_EXCLUDE_REGEX;
  process.env.IQLEX_EXCLUDE_REGEX = "hidden-artist|private-demo";
  try {
    const raw = [
      { relativePath: "draft-project.flp", name: "draft-project.flp", extension: ".flp", sizeBytes: 233300 },
      { relativePath: "ez.wav", name: "ez.wav", extension: ".wav", sizeBytes: 17792328 },
      { relativePath: "Spotify\\Spicetify-backup.zip", name: "Spicetify-backup.zip", extension: ".zip", sizeBytes: 20006973 },
      { relativePath: "Soundcloud\\Hidden-Artist\\demo.mp3", name: "demo.mp3", extension: ".mp3", sizeBytes: 2500000 },
      { relativePath: "Private-Demo - Unreleased.mp3", name: "Private-Demo - Unreleased.mp3", extension: ".mp3", sizeBytes: 2600000 },
      {
        relativePath: "00DARKSIDE.mp3",
        name: "00DARKSIDE.mp3",
        extension: ".mp3",
        sizeBytes: 4670538,
        sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      },
      {
        relativePath: "00DARKSIDE-1.mp3",
        name: "00DARKSIDE-1.mp3",
        extension: ".mp3",
        sizeBytes: 4670538,
        sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      },
      {
        relativePath: "#dude (lsd & hadiff).mp3",
        name: "#dude (lsd & hadiff).mp3",
        extension: ".mp3",
        sizeBytes: 2540406
      },
      {
        relativePath: "#dude (lsd & hadiff)-1.mp3",
        name: "#dude (lsd & hadiff)-1.mp3",
        extension: ".mp3",
        sizeBytes: 2540421
      },
      {
        relativePath: "nett\\Nettspend - Gooo (1).mp3",
        name: "Nettspend - Gooo (1).mp3",
        extension: ".mp3",
        sizeBytes: 2644220
      },
      {
        relativePath: "nett\\Nettspend - Gooo.mp3",
        name: "Nettspend - Gooo.mp3",
        extension: ".mp3",
        sizeBytes: 2644204
      }
    ];

    const result = cleanAndDeduplicateFiles(raw);
    assert.equal(result.excludedPersonal.length, 3);
    assert.deepEqual(result.excludedByExtension, { ".flp": 1, ".wav": 1, ".zip": 1 });
    assert.equal(result.exactDuplicates.length, 1);
    assert.equal(result.nameDuplicates.length, 2);
    assert.equal(result.keptFiles.length, 3);

    const keptNames = result.keptFiles.map((f) => f.name).sort();
    assert.deepEqual(keptNames, ["#dude (lsd & hadiff).mp3", "00DARKSIDE.mp3", "Nettspend - Gooo.mp3"]);
  } finally {
    if (prevExclude === undefined) delete process.env.IQLEX_EXCLUDE_REGEX;
    else process.env.IQLEX_EXCLUDE_REGEX = prevExclude;
  }
});

test("isExcludedContent blocks all excluded artist/producer/path variants case-insensitively via IQLEX_EXCLUDE_REGEX", () => {
  const prevExclude = process.env.IQLEX_EXCLUDE_REGEX;
  process.env.IQLEX_EXCLUDE_REGEX = "hidden-artist|private-demo|alt-alias";
  try {
    assert.equal(isExcludedContent({ artist: "Hidden-Artist" }), true);
    assert.equal(isExcludedContent({ title: "Track by Private-Demo" }), true);
    assert.equal(isExcludedContent({ producer: "alt-alias beats" }), true);
    assert.equal(isExcludedContent({ featuredArtists: ["Guest", "HIDDEN-ARTIST"] }), true);
    assert.equal(isExcludedContent({ relativePath: "Soundcloud\\private-demo\\cut.mp3" }), true);
    assert.equal(isExcludedContent({ originalFilename: "hidden-artist_cut.mp3" }), true);
    assert.equal(isExcludedContent({ title: "BERETTA", artist: "$NOT", producer: "ETHANCX" }), false);
  } finally {
    if (prevExclude === undefined) delete process.env.IQLEX_EXCLUDE_REGEX;
    else process.env.IQLEX_EXCLUDE_REGEX = prevExclude;
  }
});

test("detectDuplicateSuffix recognizes -1, (1), and - Copy suffixes", () => {
  assert.equal(detectDuplicateSuffix("2016-1").isSuffixed, true);
  assert.equal(detectDuplicateSuffix("2016-1").baseStem, "2016");
  assert.equal(detectDuplicateSuffix("Track Name (2)").isSuffixed, true);
  assert.equal(detectDuplicateSuffix("Track Name (2)").baseStem, "Track Name");
  assert.equal(detectDuplicateSuffix("Song - Copy").isSuffixed, true);
  assert.equal(detectDuplicateSuffix("Song - Copy").baseStem, "Song");
  assert.equal(detectDuplicateSuffix("Freestyle 2").isSuffixed, false);
});

test("parseTrackFilename extracts artist, title, producer, featured artists, collection, and mixes", () => {
  const t1 = parseTrackFilename(
    "nett\\Nettspend & OsamaSon - California Crazy (prod. ok) [FULL CDQ LEAK] [DJ PROSTITUTE EXCLUSIVE].mp3",
    "Nettspend & OsamaSon - California Crazy (prod. ok) [FULL CDQ LEAK] [DJ PROSTITUTE EXCLUSIVE].mp3",
    3423569
  );
  assert.equal(t1.artist, "Nettspend & OsamaSon");
  assert.equal(t1.title, "California Crazy");
  assert.equal(t1.producer, "ok");
  assert.equal(t1.collection, "nett");
  assert.equal(t1.isMix, false);
  assert.equal(t1.playable, true);
  assert.equal(t1.availability, "playable-local");
  assert.equal(t1.defaultStreamUrl, `/api/stream/${t1.id}`);

  const t2 = parseTrackFilename(
    "Soundcloud\\Juice WRLD\\Juice WRLD - Stumblin feat. Lil Yachty.MP3",
    "Juice WRLD - Stumblin feat. Lil Yachty.MP3",
    3637739
  );
  assert.equal(t2.artist, "Juice WRLD");
  assert.equal(t2.title, "Stumblin");
  assert.deepEqual(t2.featuredArtists, ["Lil Yachty"]);
  assert.equal(t2.collection, "soundcloud");

  const t3 = parseTrackFilename(
    "Soundcloud\\Weiland\\weiland-pain.mp3",
    "weiland-pain.mp3",
    1424821
  );
  assert.equal(t3.artist, "Weiland");
  assert.equal(t3.title, "Pain");
  assert.equal(t3.collection, "soundcloud");

  const t4 = parseTrackFilename(
    "$NOT - BERETTA ft. WIFISFUNERAL [PROD. ETHANCX].mp3",
    "$NOT - BERETTA ft. WIFISFUNERAL [PROD. ETHANCX].mp3",
    6471563
  );
  assert.equal(t4.artist, "$NOT");
  assert.equal(t4.title, "BERETTA");
  assert.equal(t4.producer, "ETHANCX");
  assert.deepEqual(t4.featuredArtists, ["WIFISFUNERAL"]);
  assert.equal(t4.collection, "underground-vault");

  const mix = parseTrackFilename(
    "KEN CARSON ALL 10 NEW LEAKS JUNE 9 2022.mp3",
    "KEN CARSON ALL 10 NEW LEAKS JUNE 9 2022.mp3",
    MIX_THRESHOLD_BYTES + 1024
  );
  assert.equal(mix.isMix, true);
  assert.equal(mix.collection, "mixes");
  assert.equal(mix.artist, "Ken Carson");

  // Reversed "Title - KnownArtist" flipping & artist normalization
  const rev1 = parseTrackFilename("again - destroylonely.mp3", "again - destroylonely.mp3", 4_700_000);
  assert.equal(rev1.artist, "Destroy Lonely");
  assert.equal(rev1.title, "again");

  const rev2 = parseTrackFilename(
    "Cash Out - Juice (ft. G Herbo).mp3",
    "Cash Out - Juice (ft. G Herbo).mp3",
    7_000_000
  );
  assert.equal(rev2.artist, "Juice WRLD");
  assert.equal(rev2.title, "Cash Out");
  assert.deepEqual(rev2.featuredArtists, ["G Herbo"]);

  const rev3 = parseTrackFilename(
    "Sensation - Weiland (Prod. Clibbo).mp3",
    "Sensation - Weiland (Prod. Clibbo).mp3",
    4_300_000
  );
  assert.equal(rev3.artist, "Weiland");
  assert.equal(rev3.title, "Sensation");
  assert.equal(rev3.producer, "Clibbo");

  const unk = parseTrackFilename("frmdajump.mp3", "frmdajump.mp3", 6_400_000);
  assert.equal(unk.artist, "Unknown Artist");
  assert.equal(unk.title, "frmdajump");

  assert.equal(normalizeArtistName("k e n  c a r s o n"), "Ken Carson");
  assert.equal(normalizeArtistName("432hz Autumn"), "Autumn!");
  assert.equal(normalizeArtistName("P4RKR_Osquinn"), "osquinn");
  assert.equal(normalizeArtistName("Db BouttaBag"), "DB.Boutabag");
  assert.equal(normalizeArtistName("[4K rip] Nettspend"), "Nettspend");
  assert.equal(canonicalizeTitleForDedup("12_25_2022 Leaks"), canonicalizeTitleForDedup("12_25_22"));
  assert.equal(canonicalizeTitleForDedup("SVJ (Better Quality)"), canonicalizeTitleForDedup("SVJ (ZODIAC Master)"));
});

test("cleanAndDeduplicateFiles handles all 4 dedup layers (audioHash, cross-folder filename, normalized title+duration, exclusions)", () => {
  const raw = [
    // Layer 1: exact ID3-stripped audioHash (invisible char + .mp3.mp3 losers)
    {
      relativePath: "Ken Carson - Camera feat. Destroy Lonely).mp3",
      name: "Ken Carson - Camera feat. Destroy Lonely).mp3",
      sizeBytes: 9701560,
      audioBytes: 9604800,
      audioHash: "hash_camera",
      bitrateKbps: 320,
      exactDurationSec: 240.1,
      artFile: "fd33fa36129b.jpg"
    },
    {
      relativePath: "Scene.mp3.mp3",
      name: "Scene.mp3.mp3",
      sizeBytes: 9646052,
      audioBytes: 9604800,
      audioHash: "hash_camera",
      bitrateKbps: 320,
      exactDurationSec: 240.1
    },
    {
      relativePath: "\u200e-10.mp3",
      name: "\u200e-10.mp3",
      sizeBytes: 6447269,
      audioBytes: 6405120,
      audioHash: "hash_frmdajump",
      bitrateKbps: 320,
      exactDurationSec: 160.1
    },
    {
      relativePath: "frmdajump.mp3",
      name: "frmdajump.mp3",
      sizeBytes: 6474957,
      audioBytes: 6405120,
      audioHash: "hash_frmdajump",
      bitrateKbps: 320,
      exactDurationSec: 160.1
    },
    // Layer 2: case-insensitive cross-folder filename (320k root beats 128k SoundCloud & inherits artist)
    {
      relativePath: "Cold Summer.mp3",
      name: "Cold Summer.mp3",
      sizeBytes: 6166270,
      audioBytes: 6068160,
      audioHash: "hash_cs_320",
      bitrateKbps: 320,
      exactDurationSec: 151.68,
      artFile: "3275e1e8a909.jpg"
    },
    {
      relativePath: "Soundcloud\\Juice WRLD\\Cold Summer.MP3",
      name: "Cold Summer.MP3",
      sizeBytes: 2427506,
      audioBytes: 2427506,
      audioHash: "hash_cs_128",
      bitrateKbps: 128,
      exactDurationSec: 151.69
    },
    // Layer 3: normalized (artist, canonicalTitle) + close duration (Carti 12_25_2022 Leaks vs 12_25_22)
    {
      relativePath: "Playboi Carti - 12_25_2022 Leaks.mp3",
      name: "Playboi Carti - 12_25_2022 Leaks.mp3",
      sizeBytes: 37448838,
      audioBytes: 37412160,
      audioHash: "hash_carti_1",
      bitrateKbps: 320,
      exactDurationSec: 935.28,
      id3Year: 2022
    },
    {
      relativePath: "Playboi Carti-12_25_22.mp3",
      name: "Playboi Carti-12_25_22.mp3",
      sizeBytes: 37452412,
      audioBytes: 37414080,
      audioHash: "hash_carti_2",
      bitrateKbps: 320,
      exactDurationSec: 935.33,
      id3Year: 2022
    },
    // Distinct duration same title MUST NOT be merged
    {
      relativePath: "Weiland - Temptation (ft. Yeat).mp3",
      name: "Weiland - Temptation (ft. Yeat).mp3",
      sizeBytes: 8142720,
      audioBytes: 8142720,
      audioHash: "hash_temp_full",
      bitrateKbps: 320,
      exactDurationSec: 203.54
    },
    {
      relativePath: "Weiland - Temptation (Yeat Only).mp3",
      name: "Weiland - Temptation (Yeat Only).mp3",
      sizeBytes: 2924160,
      audioBytes: 2924160,
      audioHash: "hash_temp_short",
      bitrateKbps: 320,
      exactDurationSec: 73.08
    }
  ];

  const res = cleanAndDeduplicateFiles(raw);
  assert.equal(res.exactDuplicates.length, 2);
  assert.equal(res.nameDuplicates.length, 2);
  assert.equal(res.keptFiles.length, 6);

  const keptPaths = res.keptFiles.map((f) => f.relativePath);
  assert.ok(keptPaths.includes("Ken Carson - Camera feat. Destroy Lonely).mp3"));
  assert.ok(!keptPaths.includes("Scene.mp3.mp3"));
  assert.ok(keptPaths.includes("frmdajump.mp3"));
  assert.ok(!keptPaths.includes("\u200e-10.mp3"));
  assert.ok(keptPaths.includes("Cold Summer.mp3"));
  assert.equal(res.keptFiles.find((f) => f.relativePath === "Cold Summer.mp3")?.inheritedArtist, "Juice WRLD");
  assert.equal(keptPaths.filter((p) => p.includes("12_25")).length, 1);
  assert.equal(keptPaths.filter((p) => p.includes("Temptation")).length, 2);
});

test("validateSeagateRelativePath enforces strict root containment and rejects traversal/injection", () => {
  assert.equal(
    validateSeagateRelativePath("[4K rip] Nettspend - nothing like uuu.mp3"),
    "[4K rip] Nettspend - nothing like uuu.mp3"
  );
  assert.equal(
    validateSeagateRelativePath("nett\\Nettspend - Gen 5 [Prod_Sophitia].mp3"),
    "nett\\Nettspend - Gen 5 [Prod_Sophitia].mp3"
  );
  assert.equal(validateSeagateRelativePath("../secret.mp3"), null);
  assert.equal(validateSeagateRelativePath("nett\\..\\..\\Windows\\win.mp3"), null);
  assert.equal(validateSeagateRelativePath("/etc/passwd.mp3"), null);
  assert.equal(validateSeagateRelativePath("\\leading\\slash.mp3"), null);
  assert.equal(validateSeagateRelativePath("C:\\Windows\\System32\\cmd.mp3"), null);
  assert.equal(validateSeagateRelativePath("D:\\audio\\track.mp3"), null);
  assert.equal(validateSeagateRelativePath("track\x00.mp3"), null);
  assert.equal(validateSeagateRelativePath("track\nwhoami.mp3"), null);
  assert.equal(validateSeagateRelativePath("nett\\script.ps1"), null);
});

test("prebuilt data/seagate-catalog.json has zero excluded content, all tracks playable, and valid pre-encoded transcodes", (t) => {
  const catalogPath = path.join(ROOT_DIR, "data", "seagate-catalog.json");
  const playableDir = path.join(ROOT_DIR, "data", "playable");
  if (!fs.existsSync(catalogPath)) {
    t.skip("Local data/seagate-catalog.json not present in clean clone");
    return;
  }

  const rawCatalogText = fs.readFileSync(catalogPath, "utf8");
  const configuredExclude = getExcludeContentRegex();
  if (configuredExclude) {
    assert.equal(
      configuredExclude.test(rawCatalogText),
      false,
      "data/seagate-catalog.json must contain zero excluded artist references"
    );
  }

  const store = new CatalogStore(catalogPath, playableDir);
  const audit = store.getAudit();
  const allTracks = store.getAllTracks();
  assert.equal(audit.totalRawFiles, 1931);
  assert.equal(audit.excludedPersonalCount, 57);
  assert.equal(audit.sampleExcludedPersonal.length, 0, "sampleExcludedPersonal must remain permanently empty");
  assert.equal(allTracks.length, 1556, `Expected 1556 clean deduplicated tracks, got ${allTracks.length}`);
  assert.equal(audit.cleanedTrackCount, allTracks.length);
  assert.equal(audit.playableTrackCount, allTracks.length);
  assert.ok(audit.totalDeduplicatedCount >= 280, "Expected >=280 multi-layer duplicates removed");
  assert.ok(audit.mixesCount >= 10, "Expected >15MB mixes bucketed");

  // Verify real embedded cover art & release year coverage
  const withArt = allTracks.filter((t) => typeof t.artworkUrl === "string" && t.artworkUrl.startsWith("/api/art/"));
  assert.ok(withArt.length / allTracks.length >= 0.95, `Expected >=95% artwork coverage, got ${withArt.length}/${allTracks.length}`);
  const withYear = allTracks.filter((t) => typeof t.year === "number" && t.year >= 1990 && t.year <= 2030);
  assert.ok(withYear.length >= 1400, `Expected >=1400 tracks with release year, got ${withYear.length}`);

  // Verify zero hidden duplicates on all reported problem tracks
  assert.equal(
    allTracks.filter((t) => /12[\s_/-]*25/i.test(t.title) || /12[\s_/-]*25/i.test(t.relativePath)).length,
    1,
    "Playboi Carti 12 25 tracks must collapse to 1"
  );
  assert.equal(
    allTracks.filter((t) => /\bsvj\b/i.test(t.title) || /\bsvj\b/i.test(t.relativePath)).length,
    1,
    "Destroy Lonely SVJ tracks must collapse to 1"
  );
  assert.equal(
    allTracks.filter((t) => /mobster bay|london tipton/i.test(t.relativePath)).length,
    1,
    "Mobster Bay - London Tipton must collapse to 1"
  );
  assert.equal(
    allTracks.filter((t) => /cold summer/i.test(t.relativePath)).length,
    1,
    "Cold Summer must collapse to 1"
  );
  assert.equal(
    allTracks.filter((t) => /^void$/i.test(t.title)).length,
    1,
    "Void must collapse to 1"
  );
  assert.equal(
    allTracks.filter((t) => /hldmyhnd/i.test(t.relativePath)).length,
    1,
    "hldmyhnd must collapse to 1"
  );
  assert.equal(
    allTracks.filter((t) => /camera|scene\.mp3/i.test(t.relativePath)).length,
    1,
    "Ken Carson Camera / Scene.mp3.mp3 must collapse to 1"
  );
  assert.equal(
    allTracks.filter((t) => /frmdajump|\u200e-10/i.test(t.relativePath)).length,
    1,
    "frmdajump / invisible-char duplicate must collapse to 1"
  );
  assert.equal(
    allTracks.filter((t) => /waytoohigh|\u200e-8/i.test(t.relativePath)).length,
    1,
    "waytoohigh / invisible-char duplicate must collapse to 1"
  );

  // Verify clean artist normalization (no Underground Vault fake artist, no case splits)
  assert.equal(allTracks.filter((t) => t.artist === "Underground Vault").length, 0);
  const artistNames = store.getArtists().map((a) => a.name);
  assert.equal(new Set(artistNames.map((n) => n.toLowerCase())).size, artistNames.length, "Zero case-split artist names");
  assert.equal(allTracks.find((t) => /again - destroylonely/i.test(t.relativePath))?.artist, "Destroy Lonely");
  assert.equal(allTracks.find((t) => /met gala/i.test(t.relativePath))?.artist, "Destroy Lonely");
  assert.equal(allTracks.find((t) => /crash.{1,2}d dat bitch/i.test(t.relativePath))?.artist, "Yeat");
  assert.equal(allTracks.find((t) => /violence - juice/i.test(t.relativePath))?.artist, "Juice WRLD");
  assert.equal(allTracks.find((t) => /icey - playboi/i.test(t.relativePath))?.artist, "Playboi Carti");
  assert.equal(allTracks.find((t) => /sensation - weiland/i.test(t.relativePath))?.artist, "Weiland");
  assert.equal(allTracks.find((t) => /hyakkimaru/i.test(t.relativePath))?.artist, "SoFaygo");
  assert.equal(allTracks.find((t) => /take my time - db/i.test(t.relativePath))?.artist, "DB.Boutabag");
  assert.equal(allTracks.find((t) => /cash out - juice/i.test(t.relativePath))?.artist, "Juice WRLD");

  // Verify top 24 named artists exclude Unknown Artist and carry real artworkUrl
  const topNamed = store.getTopNamedArtists(24);
  assert.equal(topNamed.length, 24);
  assert.ok(topNamed.every((a) => a.name !== "Unknown Artist" && Boolean(a.artworkUrl)));

  for (const col of store.getCollections()) {
    assert.equal(col.playableCount, col.trackCount, `Collection ${col.slug} playableCount must equal trackCount`);
    if (configuredExclude) {
      assert.equal(configuredExclude.test(col.description), false);
      assert.equal(col.topArtists.some((a) => configuredExclude.test(a)), false);
    }
  }

  for (const track of allTracks) {
    assert.equal(track.playable, true, `Track ${track.id} must be playable`);
    assert.equal(track.availability, "playable-local");
    assert.equal(track.defaultStreamUrl, `/api/stream/${track.id}`);
    assert.ok(track.codecs.some((c) => c.codec === "orig"), `Track ${track.id} must expose orig codec`);
    assert.equal(isExcludedContent(track), false);
  }

  const preEncoded = store.getPreEncodedTracks();
  assert.equal(preEncoded.length, 9, "Expected 9 pre-encoded playable track bundles");

  for (const track of preEncoded) {
    assert.equal(track.codecs.length, 4, `Expected 4 codec variants for ${track.title}`);
    for (const codec of ["orig", "opus64", "opus48", "opus32"] as const) {
      const resolved = store.resolvePlayableAudioFile(track.id, codec);
      assert.ok(resolved, `Missing ${codec} file for ${track.id}`);
      assert.ok(resolved.sizeBytes > 10_000, `Unexpected tiny audio file for ${track.id} (${codec})`);
      if (codec !== "orig") {
        const fd = fs.openSync(resolved.filePath, "r");
        const header = Buffer.alloc(4);
        fs.readSync(fd, header, 0, 4, 0);
        fs.closeSync(fd);
        assert.equal(header.toString("hex"), "1a45dfa3", `Invalid WebM magic bytes for ${resolved.filePath}`);
      }
    }
  }
});

test("CatalogStore.resolveOrFetchAudioFile caches on disk, deduplicates concurrent fetches, falls back to orig, and rejects traversal", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "iqlex-cache-test-"));
  const cacheDir = path.join(tmpDir, "cache");
  const playableDir = path.join(tmpDir, "playable");
  const catalogPath = path.join(tmpDir, "catalog.json");
  fs.mkdirSync(playableDir, { recursive: true });

  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const validTrack = parseTrackFilename("nett\\Test Artist - Live Track.mp3", "Test Artist - Live Track.mp3", 4096);
  const badTrack = {
    ...parseTrackFilename("nett\\Bad.mp3", "Bad.mp3", 4096),
    id: "trk_badtraversal1",
    relativePath: "..\\..\\Windows\\evil.mp3"
  };

  fs.writeFileSync(
    catalogPath,
    JSON.stringify({
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      audit: {
        sourceHost: "local-host",
        sourceRoot: "/media",
        readOnlyVerified: true,
        scannedAt: new Date().toISOString(),
        totalRawFiles: 2,
        totalRawBytes: 8192,
        totalMp3Files: 2,
        excludedPersonalCount: 0,
        excludedPersonalBytes: 0,
        excludedByExtension: {},
        deduplicatedNamePatternCount: 0,
        deduplicatedExactCount: 0,
        totalDeduplicatedCount: 0,
        totalDeduplicatedBytes: 0,
        mixesCount: 0,
        mixesBytes: 0,
        cleanedTrackCount: 2,
        cleanedTotalBytes: 8192,
        cleanedTotalDurationSec: 30,
        playableTrackCount: 2,
        playableEncodesCount: 0,
        sampleExcludedPersonal: [],
        sampleDuplicates: [],
        sampleMixes: []
      },
      collections: [],
      tracks: [validTrack, badTrack]
    }),
    "utf8"
  );

  let fetchCalls = 0;
  const fakeMp3 = Buffer.concat([Buffer.from("ID3\x03\x00\x00\x00\x00\x00\x00"), Buffer.alloc(4096, 0xaa)]);

  const store = new CatalogStore(catalogPath, playableDir, {
    cacheDir,
    remoteFetcher: async (_safeRel, destTmp) => {
      fetchCalls += 1;
      await new Promise((r) => setTimeout(r, 35));
      fs.writeFileSync(destTmp, fakeMp3);
    }
  });

  // Path traversal MUST be rejected before remoteFetcher is ever called
  const rejected = await store.resolveOrFetchAudioFile(badTrack.id, "orig");
  assert.equal(rejected, null);
  assert.equal(fetchCalls, 0);

  // Parallel requests (including ?codec=opus64 fallback) must share ONE singleflight fetch
  const [r1, r2, r3] = await Promise.all([
    store.resolveOrFetchAudioFile(validTrack.id),
    store.resolveOrFetchAudioFile(validTrack.id, "opus64"),
    store.resolveOrFetchAudioFile(validTrack.id, "orig")
  ]);

  assert.equal(fetchCalls, 1, "Concurrent requests for the same trackId must trigger only 1 remote fetch");
  assert.ok(r1 && r2 && r3);
  assert.equal(r1.codec, "orig");
  assert.equal(r2.codec, "orig");
  assert.equal(r1.mimeType, "audio/mpeg");
  assert.equal(r1.sizeBytes, fakeMp3.length);
  assert.equal(fs.existsSync(path.join(cacheDir, validTrack.id, "orig.mp3")), true);

  // Subsequent call hits disk cache directly without invoking remoteFetcher
  const cachedRes = await store.resolveOrFetchAudioFile(validTrack.id, "opus32");
  assert.ok(cachedRes);
  assert.equal(cachedRes.codec, "orig");
  assert.equal(fetchCalls, 1, "Cached track must be served from local disk cache");
});
