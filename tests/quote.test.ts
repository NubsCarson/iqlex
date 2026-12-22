import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CatalogStore, parseTrackFilename } from "../server/catalog.js";
import {
  buildDryRunQuote,
  CHUNK_SIZE_BYTES,
  quoteFromTrack,
  SOL_PER_MIB
} from "../server/quote.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

test("buildDryRunQuote computes exact Solana Code-In chunk count, SOL cost, and Forever Magnet v7 manifest", () => {
  const bytes = 4 * 1024 * 1024; // exactly 4 MiB
  const quote = buildDryRunQuote({
    scope: "custom",
    targetId: "test_4mib",
    targetName: "Test Track",
    trackCount: 1,
    totalDurationSec: 180,
    originalBytes: bytes,
    selectedCodec: "opus32"
  });

  assert.equal(quote.dryRun, true);
  assert.equal(quote.solSpent, 0);
  assert.equal(quote.broadcast, false);
  assert.equal(quote.selectedCodec, "opus32");
  assert.equal(quote.tiers.length, 6);

  const origTier = quote.tiers.find((t) => t.codec === "orig")!;
  assert.equal(origTier.estimatedBytes, bytes);
  assert.equal(origTier.chunkCount, Math.ceil(bytes / CHUNK_SIZE_BYTES));
  assert.equal(origTier.solCost, Number((4 * SOL_PER_MIB).toFixed(6)));

  // Costs should decrease monotonically from orig -> opus96 -> opus64 -> opus48 -> opus32 -> neural6k
  const orderedCosts = quote.tiers.map((t) => t.solCost);
  for (let i = 1; i < orderedCosts.length; i++) {
    assert.ok(
      orderedCosts[i] <= orderedCosts[i - 1],
      `Expected monotonic SOL decrease at index ${i}: ${orderedCosts.join(", ")}`
    );
  }

  const neuralTier = quote.tiers.find((t) => t.codec === "neural6k")!;
  assert.equal(neuralTier.experimental, true);
  assert.ok(neuralTier.savingsPercent > 90);

  assert.equal(quote.manifestPreview.version, 7);
  assert.equal(quote.manifestPreview.dryRun, true);
  assert.equal(quote.manifestPreview.codec, "opus32");
  assert.equal(quote.manifestPreview.bytes, quote.selectedTier.estimatedBytes);
  assert.ok(quote.manifestPreview.torrent.info_hash.length === 40);
});

test("quoteFromTrack uses actual ffmpeg-measured disk bytes for playable tracks", () => {
  const catalogPath = path.join(ROOT_DIR, "data", "seagate-catalog.json");
  let track = fs.existsSync(catalogPath)
    ? new CatalogStore(catalogPath, path.join(ROOT_DIR, "data", "playable")).getPlayableTracks()[0]
    : undefined;

  if (!track) {
    track = {
      ...parseTrackFilename("Artist - Sample Track.mp3", "Artist - Sample Track.mp3", 4_200_000, {
        durationSec: 180,
        bitrateKbps: 192
      }),
      codecs: [
        {
          codec: "orig",
          label: "MP3",
          mimeType: "audio/mpeg",
          extension: "mp3",
          bitrateKbps: 192,
          sizeBytes: 4_200_000,
          streamUrl: "/api/stream/sample?codec=orig"
        },
        {
          codec: "opus64",
          label: "Opus 64 kbps",
          mimeType: "audio/webm",
          extension: "webm",
          bitrateKbps: 64,
          sizeBytes: 1_450_000,
          streamUrl: "/api/stream/sample?codec=opus64"
        },
        {
          codec: "opus32",
          label: "Opus 32 kbps",
          mimeType: "audio/webm",
          extension: "webm",
          bitrateKbps: 32,
          sizeBytes: 740_000,
          streamUrl: "/api/stream/sample?codec=opus32"
        }
      ]
    };
  }
  assert.ok(track);

  const quote = quoteFromTrack(track, "opus64");
  const opus64 = quote.tiers.find((t) => t.codec === "opus64")!;
  const opus32 = quote.tiers.find((t) => t.codec === "opus32")!;
  const orig = quote.tiers.find((t) => t.codec === "orig")!;

  assert.equal(orig.usesMeasuredBytes, true);
  assert.equal(opus64.usesMeasuredBytes, true);
  assert.equal(opus32.usesMeasuredBytes, true);
  assert.ok(opus32.estimatedBytes < opus64.estimatedBytes);
  assert.ok(opus64.estimatedBytes < orig.estimatedBytes);
  assert.ok(opus32.savingsPercent > 50);
});
