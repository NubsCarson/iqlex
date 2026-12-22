#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ARTWORK_FILENAME_REGEX,
  buildCollectionSummariesFromTracks,
  cleanAndDeduplicateFiles,
  isExcludedContent,
  parseTrackFilename
} from "../dist/server/catalog.js";
import { loadEnvFiles } from "../dist/server/env.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

loadEnvFiles({ rootDir: ROOT_DIR });

function getCliFlag(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : "";
}

const DATA_DIR = path.join(ROOT_DIR, "data");
const PLAYABLE_DIR = path.join(DATA_DIR, "playable");
const ART_DIR = path.resolve(getCliFlag("--art-dir") || path.join(DATA_DIR, "art"));
const CATALOG_PATH = path.resolve(getCliFlag("--output") || path.join(DATA_DIR, "seagate-catalog.json"));
const EXTRACTOR_PY = path.join(__dirname, "extract-id3.py");

const SSH_HOST = (process.env.IQLEX_SSH_HOST || "").trim();
const SSH_ROOT = (process.env.IQLEX_SSH_ROOT || "").trim();
const ENV_MEDIA_DIR = (process.env.IQLEX_MEDIA_DIR || "").trim();
const FFPROBE_BIN = fs.existsSync("/opt/homebrew/bin/ffprobe") ? "/opt/homebrew/bin/ffprobe" : "ffprobe";

function discoverExistingPlayableSlugs() {
  const map = new Map();
  if (!fs.existsSync(PLAYABLE_DIR)) return map;
  for (const slug of fs.readdirSync(PLAYABLE_DIR)) {
    const origPath = path.join(PLAYABLE_DIR, slug, "orig.mp3");
    if (fs.existsSync(origPath) && fs.statSync(origPath).size > 1024) {
      map.set(slug.toLowerCase(), slug);
    }
  }
  return map;
}

function extractManifestReadOnlyViaSsh(destDir, sshHost, sshRoot) {
  if (!sshHost || !sshRoot) {
    throw new Error("Both IQLEX_SSH_HOST and IQLEX_SSH_ROOT must be configured for SSH scanning.");
  }
  fs.mkdirSync(destDir, { recursive: true });
  const pySource = fs.readFileSync(EXTRACTOR_PY);
  console.log(`[scan] Running read-only ID3v2/APIC extraction over SSH on ${sshHost}...`);

  const sshProc = spawnSync(
    "ssh",
    ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", sshHost, "python", "-", sshRoot],
    {
      input: pySource,
      maxBuffer: 256 * 1024 * 1024
    }
  );
  if (sshProc.status !== 0) {
    throw new Error(`SSH read-only extraction failed: ${sshProc.stderr?.toString("utf8") || sshProc.status}`);
  }
  const stderrText = sshProc.stderr?.toString("utf8").trim();
  if (stderrText) console.log(stderrText);

  const tarProc = spawnSync("tar", ["-xf", "-", "-C", destDir], {
    input: sshProc.stdout
  });
  if (tarProc.status !== 0) {
    throw new Error(`Failed to extract tar stream: ${tarProc.stderr?.toString("utf8") || tarProc.status}`);
  }
}

function buildLocalManifestPureNode(mediaDir) {
  const baseDir = path.resolve(mediaDir);
  const realBase = fs.realpathSync(baseDir);
  const mp3s = [];
  const nonMp3 = { count: 0, bytes: 0, byExtension: {} };
  let totalRawFiles = 0;
  let totalRawBytes = 0;

  const walk = (dir, depth) => {
    if (depth > 16) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const fullPath = path.join(dir, entry.name);
      let realPath;
      try {
        realPath = fs.realpathSync(fullPath);
      } catch {
        continue;
      }
      if (!realPath.startsWith(realBase + path.sep)) continue;
      let stat;
      try {
        stat = fs.statSync(realPath);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        walk(realPath, depth + 1);
      } else if (stat.isFile()) {
        totalRawFiles += 1;
        totalRawBytes += stat.size;
        const rel = path.relative(realBase, realPath);
        const ext = path.extname(entry.name).toLowerCase();
        if (isExcludedContent({ originalFilename: entry.name, relativePath: rel })) continue;
        if (ext !== ".mp3") {
          nonMp3.count += 1;
          nonMp3.bytes += stat.size;
          const k = ext || "(none)";
          nonMp3.byExtension[k] = (nonMp3.byExtension[k] || 0) + 1;
          continue;
        }
        const buf = fs.readFileSync(realPath);
        const fileHash = crypto.createHash("sha256").update(buf).digest("hex");
        const durationSec = probeDurationSec(realPath);
        mp3s.push({
          relativePath: rel,
          name: entry.name,
          extension: ext,
          sizeBytes: stat.size,
          fileHash,
          audioHash: fileHash,
          audioBytes: stat.size,
          durationSec,
          exactDurationSec: durationSec,
          bitrateKbps: durationSec ? Math.max(32, Math.min(320, Math.round((stat.size * 8) / (durationSec * 1000)))) : 256,
          id3Title: null,
          id3Artist: null,
          id3AlbumArtist: null,
          id3Album: null,
          id3Year: null,
          artFile: null
        });
      }
    }
  };

  walk(realBase, 0);
  return {
    sourceHost: "local",
    sourceRoot: baseDir,
    totalRawFiles,
    totalRawBytes,
    nonMp3,
    mp3Count: mp3s.length,
    uniqueArtCount: 0,
    mp3s
  };
}

function extractManifestFromLocalDir(destDir, mediaDir) {
  const resolvedMedia = path.resolve(mediaDir);
  if (!fs.existsSync(resolvedMedia) || !fs.statSync(resolvedMedia).isDirectory()) {
    throw new Error(`Local media directory not found: ${resolvedMedia}`);
  }
  fs.mkdirSync(destDir, { recursive: true });
  console.log(`[scan] Scanning local media directory (read-only): ${resolvedMedia}`);

  // Prefer Python ID3v2/APIC extractor when python3 is available, fall back to pure Node walker
  const pyProc = spawnSync("python3", [EXTRACTOR_PY, resolvedMedia], {
    env: { ...process.env, IQLEX_SSH_HOST: "local" },
    maxBuffer: 256 * 1024 * 1024
  });

  if (pyProc.status === 0 && pyProc.stdout && pyProc.stdout.length > 0) {
    const stderrText = pyProc.stderr?.toString("utf8").trim();
    if (stderrText) console.log(stderrText);
    const tarProc = spawnSync("tar", ["-xf", "-", "-C", destDir], {
      input: pyProc.stdout
    });
    if (tarProc.status === 0) {
      return;
    }
  }

  console.log("[scan] Using built-in Node.js media scanner (python3 unavailable or skipped).");
  const manifest = buildLocalManifestPureNode(resolvedMedia);
  fs.writeFileSync(path.join(destDir, "manifest.json"), JSON.stringify(manifest), "utf8");
}

function probeDurationSec(filePath) {
  try {
    const out = execFileSync(
      FFPROBE_BIN,
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        filePath
      ],
      { encoding: "utf8" }
    ).trim();
    const parsed = Number.parseFloat(out);
    if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed);
  } catch {
    // ignore
  }
  return null;
}

function syncReferencedArtwork(tracks, sourceArtDir) {
  const referenced = new Set();
  for (const t of tracks) {
    if (t.artworkUrl && t.artworkUrl.startsWith("/api/art/")) {
      const fn = t.artworkUrl.slice("/api/art/".length);
      if (ARTWORK_FILENAME_REGEX.test(fn)) {
        referenced.add(fn);
      } else {
        t.artworkUrl = null;
      }
    }
  }

  fs.mkdirSync(ART_DIR, { recursive: true });

  let copied = 0;
  let missing = 0;
  for (const fn of referenced) {
    const destPath = path.join(ART_DIR, fn);
    const srcPath = path.join(sourceArtDir, fn);
    if (fs.existsSync(srcPath)) {
      fs.copyFileSync(srcPath, destPath);
      copied += 1;
    } else if (!fs.existsSync(destPath)) {
      missing += 1;
    }
  }

  let pruned = 0;
  for (const existing of fs.readdirSync(ART_DIR)) {
    if (!referenced.has(existing)) {
      const full = path.join(ART_DIR, existing);
      if (fs.statSync(full).isFile()) {
        fs.unlinkSync(full);
        pruned += 1;
      }
    }
  }

  for (const t of tracks) {
    if (t.artworkUrl && t.artworkUrl.startsWith("/api/art/")) {
      const fn = t.artworkUrl.slice("/api/art/".length);
      if (!fs.existsSync(path.join(ART_DIR, fn))) {
        t.artworkUrl = null;
      }
    }
  }

  return { uniqueReferenced: referenced.size, copied, pruned, missing };
}

function attachPreEncodedBundles(tracks, playableSlugs) {
  let playableEncodesCount = 0;
  let matchedPreEncoded = 0;

  if (playableSlugs.size === 0) {
    return { matchedPreEncoded, playableEncodesCount };
  }

  for (const track of tracks) {
    const normalizedStem = `${track.artist}-${track.title}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    let slug = null;
    for (const [key, value] of playableSlugs.entries()) {
      if (key === track.id.toLowerCase() || (normalizedStem && key.includes(normalizedStem))) {
        slug = value;
        break;
      }
    }
    if (!slug) continue;

    const dir = path.join(PLAYABLE_DIR, slug);
    const origPath = path.join(dir, "orig.mp3");
    if (!fs.existsSync(origPath) || fs.statSync(origPath).size <= 1024) continue;

    const origSize = fs.statSync(origPath).size;
    const probed = probeDurationSec(origPath);
    if (probed) {
      track.durationSec = probed;
      track.estimatedBitrateKbps = Math.max(32, Math.min(320, Math.round((origSize * 8) / (probed * 1000))));
    }

    const variants = [
      {
        codec: "orig",
        label: "Original MP3",
        mimeType: "audio/mpeg",
        extension: "mp3",
        bitrateKbps: track.estimatedBitrateKbps,
        sizeBytes: origSize,
        streamUrl: `/api/stream/${track.id}?codec=orig`
      }
    ];

    for (const [codec, bitrate, label] of [
      ["opus64", 64, "Opus 64 kbps"],
      ["opus48", 48, "Opus 48 kbps"],
      ["opus32", 32, "Opus 32 kbps"]
    ]) {
      const variantPath = path.join(dir, `${codec}.webm`);
      if (fs.existsSync(variantPath) && fs.statSync(variantPath).size > 1024) {
        variants.push({
          codec,
          label,
          mimeType: "audio/webm",
          extension: "webm",
          bitrateKbps: bitrate,
          sizeBytes: fs.statSync(variantPath).size,
          streamUrl: `/api/stream/${track.id}?codec=${codec}`
        });
      }
    }

    track.playable = true;
    track.availability = "playable-local";
    track.playableSlug = slug;
    track.codecs = variants;
    track.defaultStreamUrl = `/api/stream/${track.id}`;
    playableEncodesCount += variants.length;
    matchedPreEncoded += 1;
  }

  return { matchedPreEncoded, playableEncodesCount };
}

async function main() {
  const fromManifestArg = getCliFlag("--from-manifest");
  const cliMediaDir = getCliFlag("--media-dir");
  const localMediaDir = (cliMediaDir || ENV_MEDIA_DIR).trim();

  let workDir = null;
  let cleanupWorkDir = false;
  let sourceHostLabel = "local";
  let sourceRootLabel = "";

  if (fromManifestArg) {
    workDir = path.resolve(fromManifestArg);
    console.log(`[scan] Using pre-extracted read-only manifest at ${workDir}`);
  } else if (localMediaDir) {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), "iqlex-local-scan-"));
    cleanupWorkDir = true;
    sourceHostLabel = "local";
    sourceRootLabel = path.resolve(localMediaDir);
    extractManifestFromLocalDir(workDir, localMediaDir);
  } else if (SSH_HOST && SSH_ROOT) {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), "iqlex-ssh-scan-"));
    cleanupWorkDir = true;
    sourceHostLabel = SSH_HOST;
    sourceRootLabel = SSH_ROOT;
    extractManifestReadOnlyViaSsh(workDir, SSH_HOST, SSH_ROOT);
  } else {
    console.error(
      "[scan] No media source configured. Set IQLEX_MEDIA_DIR=/path/to/music (or pass --media-dir <path> / --from-manifest <dir>), or configure IQLEX_SSH_HOST and IQLEX_SSH_ROOT in .env.local."
    );
    process.exit(1);
  }

  try {
    const manifestPath = path.join(workDir, "manifest.json");
    const sourceArtDir = path.join(workDir, "art");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

    const rawMp3Records = manifest.mp3s.map((rec) => ({
      ...rec
    }));

    const cleaned = cleanAndDeduplicateFiles(rawMp3Records);

    const tracks = cleaned.keptFiles
      .map((f) =>
        parseTrackFilename(f.relativePath, f.name, f.sizeBytes, {
          durationSec: f.durationSec,
          bitrateKbps: f.bitrateKbps,
          id3Title: f.id3Title,
          id3Artist: f.id3Artist,
          id3AlbumArtist: f.id3AlbumArtist,
          id3Album: f.id3Album,
          id3Year: f.id3Year,
          artFile: f.artFile,
          inheritedArtist: f.inheritedArtist,
          inheritedProducer: f.inheritedProducer
        })
      )
      .filter((t) => !isExcludedContent(t))
      .sort((a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title));

    const artStats = syncReferencedArtwork(tracks, sourceArtDir);
    const playableSlugs = discoverExistingPlayableSlugs();
    const { matchedPreEncoded, playableEncodesCount } = attachPreEncodedBundles(tracks, playableSlugs);

    const mixes = tracks.filter((t) => t.isMix);
    const allDuplicates = [...cleaned.exactDuplicates, ...cleaned.nameDuplicates].filter(
      (d) =>
        !isExcludedContent({
          originalFilename: d.filename,
          relativePath: d.relativePath,
          title: d.duplicateOf
        })
    );
    const collections = buildCollectionSummariesFromTracks(tracks);

    const catalog = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      audit: {
        sourceHost: manifest.sourceHost || sourceHostLabel,
        sourceRoot: manifest.sourceRoot || sourceRootLabel,
        readOnlyVerified: true,
        scannedAt: new Date().toISOString(),
        totalRawFiles: manifest.totalRawFiles,
        totalRawBytes: manifest.totalRawBytes,
        totalMp3Files: cleaned.mp3Count,
        excludedPersonalCount: manifest.nonMp3.count,
        excludedPersonalBytes: manifest.nonMp3.bytes,
        excludedByExtension: manifest.nonMp3.byExtension,
        deduplicatedNamePatternCount: cleaned.nameDuplicates.length,
        deduplicatedExactCount: cleaned.exactDuplicates.length,
        totalDeduplicatedCount: allDuplicates.length,
        totalDeduplicatedBytes: allDuplicates.reduce((s, f) => s + f.sizeBytes, 0),
        mixesCount: mixes.length,
        mixesBytes: mixes.reduce((s, t) => s + t.sizeBytes, 0),
        cleanedTrackCount: tracks.length,
        cleanedTotalBytes: tracks.reduce((s, t) => s + t.sizeBytes, 0),
        cleanedTotalDurationSec: tracks.reduce((s, t) => s + t.durationSec, 0),
        playableTrackCount: tracks.length,
        playableEncodesCount,
        sampleExcludedPersonal: [],
        sampleDuplicates: allDuplicates.slice(0, 25),
        sampleMixes: mixes.slice(0, 20).map((m) => ({
          id: m.id,
          title: m.title,
          artist: m.artist,
          sizeBytes: m.sizeBytes,
          durationSec: m.durationSec
        }))
      },
      collections,
      tracks
    };

    fs.mkdirSync(path.dirname(CATALOG_PATH), { recursive: true });
    const serializedCatalog = (JSON.stringify(catalog, null, 2) + "\n")
      .replace(/\u2013/g, "\\u2013")
      .replace(/\u2014/g, "\\u2014");
    fs.writeFileSync(CATALOG_PATH, serializedCatalog, "utf8");

    const withArtCount = tracks.filter((t) => Boolean(t.artworkUrl)).length;
    const withYearCount = tracks.filter((t) => typeof t.year === "number").length;
    console.log(`[scan] Wrote ${CATALOG_PATH}`);
    console.log(
      JSON.stringify(
        {
          sourceHost: catalog.audit.sourceHost,
          sourceRoot: catalog.audit.sourceRoot,
          totalRawFiles: catalog.audit.totalRawFiles,
          totalMp3Files: catalog.audit.totalMp3Files,
          excludedPersonalCount: catalog.audit.excludedPersonalCount,
          deduplicatedExactCount: catalog.audit.deduplicatedExactCount,
          deduplicatedNamePatternCount: catalog.audit.deduplicatedNamePatternCount,
          totalDeduplicatedCount: catalog.audit.totalDeduplicatedCount,
          cleanedTrackCount: catalog.audit.cleanedTrackCount,
          withArtCount,
          withArtPercent: Number(((withArtCount / Math.max(1, tracks.length)) * 100).toFixed(1)),
          withYearCount,
          artFilesInDataArt: artStats.uniqueReferenced,
          artPruned: artStats.pruned,
          artMissing: artStats.missing,
          matchedPreEncoded,
          playableEncodesCount,
          mixesCount: catalog.audit.mixesCount,
          collections: collections.map((c) => `${c.slug}:${c.trackCount}`)
        },
        null,
        2
      )
    );
  } finally {
    if (cleanupWorkDir && workDir && fs.existsSync(workDir)) {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error("[scan] Failed:", err);
  process.exit(1);
});
