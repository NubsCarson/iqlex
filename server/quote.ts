import crypto from "node:crypto";
import type {
  CatalogTrack,
  CodecQuoteTier,
  ForeverMagnetV7ManifestPreview,
  InscribeQuoteResponse,
  QuoteCodecId
} from "../shared/types.js";
import type { CatalogStore } from "./catalog.js";

export const SOL_PER_MIB = 0.0022;
export const CHUNK_SIZE_BYTES = 850;
export const SOL_USD_REFERENCE = 140;
export const IQ_CODE_IN_PROGRAM_ID = "9KLLchQVJpGkw4jPuUmnvqESdR7mtNCYr3qS4iQLabs";
export const MAGNET_PIECE_LENGTH = 4 * 1024 * 1024;

interface CodecSpec {
  codec: QuoteCodecId;
  label: string;
  bitrateKbps: number;
  container: string;
  mimeType: string;
  experimental: boolean;
  notes: string;
}

const CODEC_SPECS: CodecSpec[] = [
  {
    codec: "orig",
    label: "Original MP3",
    bitrateKbps: 256,
    container: "mp3",
    mimeType: "audio/mpeg",
    experimental: false,
    notes: "Unmodified source MP3 bytes from local audio archive."
  },
  {
    codec: "opus96",
    label: "Opus 96 kbps",
    bitrateKbps: 96,
    container: "webm",
    mimeType: "audio/webm",
    experimental: false,
    notes: "Transparent archival stereo quality at ~60% smaller footprint."
  },
  {
    codec: "opus64",
    label: "Opus 64 kbps",
    bitrateKbps: 64,
    container: "webm",
    mimeType: "audio/webm",
    experimental: false,
    notes: "Recommended sweet spot for Solana permanent music streaming."
  },
  {
    codec: "opus48",
    label: "Opus 48 kbps",
    bitrateKbps: 48,
    container: "webm",
    mimeType: "audio/webm",
    experimental: false,
    notes: "Mobile-friendly ultra-efficient streaming bitrate."
  },
  {
    codec: "opus32",
    label: "Opus 32 kbps",
    bitrateKbps: 32,
    container: "webm",
    mimeType: "audio/webm",
    experimental: false,
    notes: "High-compression archival tier (~85% SOL savings)."
  },
  {
    codec: "neural6k",
    label: "EnCodec Neural 6 kbps",
    bitrateKbps: 6,
    container: "ecdc",
    mimeType: "application/octet-stream",
    experimental: true,
    notes: "Experimental neural audio codec estimate (6 kbps quantized tokens)."
  }
];

const VALID_QUOTE_CODECS: Set<QuoteCodecId> = new Set(CODEC_SPECS.map((c) => c.codec));

export function normalizeQuoteCodec(raw?: string): QuoteCodecId {
  const lower = (raw || "opus64").toLowerCase() as QuoteCodecId;
  return VALID_QUOTE_CODECS.has(lower) ? lower : "opus64";
}

function estimateBytesForSpec(
  spec: CodecSpec,
  originalBytes: number,
  totalDurationSec: number,
  measuredByCodec?: Partial<Record<QuoteCodecId, number>>
): { bytes: number; measured: boolean } {
  if (measuredByCodec && typeof measuredByCodec[spec.codec] === "number" && measuredByCodec[spec.codec]! > 0) {
    return { bytes: measuredByCodec[spec.codec]!, measured: true };
  }
  if (spec.codec === "orig") {
    return { bytes: Math.max(1, Math.round(originalBytes)), measured: true };
  }
  // Estimate from duration + 3% WebM/container framing overhead, never exceeding original MP3 size
  const rawEstimate = Math.round(totalDurationSec * ((spec.bitrateKbps * 1000) / 8) * 1.03);
  const clamped = Math.max(2048, Math.min(originalBytes, rawEstimate));
  return { bytes: clamped, measured: false };
}

function computeTier(
  spec: CodecSpec,
  estimatedBytes: number,
  usesMeasuredBytes: boolean,
  origSolCost: number,
  origBitrateKbps?: number
): CodecQuoteTier {
  const estimatedMiB = estimatedBytes / (1024 * 1024);
  const chunkCount = Math.max(1, Math.ceil(estimatedBytes / CHUNK_SIZE_BYTES));
  const solCost = Number((estimatedMiB * SOL_PER_MIB).toFixed(6));
  const usdEstimate = Number((solCost * SOL_USD_REFERENCE).toFixed(4));
  const savingsSol = Number(Math.max(0, origSolCost - solCost).toFixed(6));
  const savingsPercent =
    origSolCost > 0 ? Number(Math.max(0, ((origSolCost - solCost) / origSolCost) * 100).toFixed(1)) : 0;

  return {
    codec: spec.codec,
    label: spec.label,
    bitrateKbps: spec.codec === "orig" && origBitrateKbps ? origBitrateKbps : spec.bitrateKbps,
    container: spec.container,
    mimeType: spec.mimeType,
    experimental: spec.experimental,
    estimatedBytes,
    estimatedMiB: Number(estimatedMiB.toFixed(4)),
    chunkCount,
    solCost,
    usdEstimate,
    savingsPercent,
    savingsSol,
    usesMeasuredBytes,
    notes: spec.notes
  };
}

export interface QuoteInput {
  scope: "track" | "collection" | "library" | "custom";
  targetId: string;
  targetName: string;
  trackCount: number;
  totalDurationSec: number;
  originalBytes: number;
  origBitrateKbps?: number;
  measuredByCodec?: Partial<Record<QuoteCodecId, number>>;
  selectedCodec?: string;
}

export function buildDryRunQuote(input: QuoteInput): InscribeQuoteResponse {
  const selectedCodec = normalizeQuoteCodec(input.selectedCodec);
  const origBytes = Math.max(1, Math.round(input.originalBytes));
  const origSol = Number(((origBytes / (1024 * 1024)) * SOL_PER_MIB).toFixed(6));

  const tiers = CODEC_SPECS.map((spec) => {
    const { bytes, measured } = estimateBytesForSpec(
      spec,
      origBytes,
      Math.max(1, input.totalDurationSec),
      input.measuredByCodec
    );
    return computeTier(spec, bytes, measured, origSol, input.origBitrateKbps);
  });

  const selectedTier = tiers.find((t) => t.codec === selectedCodec) || tiers[2];
  const manifestName =
    input.scope === "track"
      ? `${input.targetName}.${selectedTier.container}`
      : `${input.targetName} (${input.trackCount} tracks - ${selectedTier.label}).tar.${selectedTier.container}`;

  const previewDigest = crypto
    .createHash("sha256")
    .update(`dry-run-v7:${input.scope}:${input.targetId}:${selectedTier.codec}:${selectedTier.estimatedBytes}`)
    .digest("hex");
  const infoHash = crypto.createHash("sha1").update(previewDigest).digest("hex");

  const manifestPreview: ForeverMagnetV7ManifestPreview = {
    version: 7,
    name: manifestName,
    bytes: selectedTier.estimatedBytes,
    mime: selectedTier.mimeType,
    sha256: previewDigest,
    sourceSig: "DRY_RUN_PREVIEW_ONLY_NO_SOL_SPENT",
    category: input.scope === "track" ? "audio" : "collection",
    summary: `LOCAL DRY-RUN preview for ${input.targetName} (${selectedTier.label}, ${selectedTier.chunkCount} IQ Code-In chunks, est. ${selectedTier.solCost} SOL). Zero transactions broadcast.`,
    codec: selectedTier.codec,
    dryRun: true,
    torrent: {
      info_hash: infoHash,
      piece_length: MAGNET_PIECE_LENGTH,
      piece_count: Math.max(1, Math.ceil(selectedTier.estimatedBytes / MAGNET_PIECE_LENGTH))
    }
  };

  return {
    dryRun: true,
    solSpent: 0,
    broadcast: false,
    warning: "STRICTLY LOCAL DRY-RUN ESTIMATE ONLY. Zero Solana transactions are signed or broadcast and 0 SOL is spent.",
    scope: input.scope,
    targetId: input.targetId,
    targetName: input.targetName,
    trackCount: input.trackCount,
    totalDurationSec: input.totalDurationSec,
    originalBytes: origBytes,
    selectedCodec,
    pricing: {
      solPerMiB: SOL_PER_MIB,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
      solUsdReference: SOL_USD_REFERENCE,
      programId: IQ_CODE_IN_PROGRAM_ID
    },
    selectedTier,
    tiers,
    manifestPreview
  };
}

export function quoteFromTrack(track: CatalogTrack, selectedCodec?: string): InscribeQuoteResponse {
  const measuredByCodec: Partial<Record<QuoteCodecId, number>> = {};
  for (const variant of track.codecs) {
    measuredByCodec[variant.codec] = variant.sizeBytes;
  }
  return buildDryRunQuote({
    scope: "track",
    targetId: track.id,
    targetName: `${track.artist} - ${track.title}`,
    trackCount: 1,
    totalDurationSec: track.durationSec,
    originalBytes: track.sizeBytes,
    origBitrateKbps: track.estimatedBitrateKbps,
    measuredByCodec,
    selectedCodec
  });
}

export function quoteFromCatalog(
  store: CatalogStore,
  params: {
    trackId?: string;
    collection?: string;
    scope?: string;
    codec?: string;
    bytes?: number;
    durationSec?: number;
    title?: string;
  }
): InscribeQuoteResponse | { error: string; status: number } {
  if (params.trackId) {
    const track = store.getTrackById(params.trackId);
    if (!track) {
      return { error: `Track not found: ${params.trackId}`, status: 404 };
    }
    return quoteFromTrack(track, params.codec);
  }

  if (params.collection && params.collection !== "all") {
    const colInfo = store.getCollections().find((c) => c.slug === params.collection);
    if (!colInfo) {
      return { error: `Collection not found: ${params.collection}`, status: 404 };
    }
    return buildDryRunQuote({
      scope: "collection",
      targetId: colInfo.slug,
      targetName: colInfo.name,
      trackCount: colInfo.trackCount,
      totalDurationSec: colInfo.totalDurationSec,
      originalBytes: colInfo.totalSizeBytes,
      selectedCodec: params.codec
    });
  }

  if (typeof params.bytes === "number" && params.bytes > 0) {
    const duration =
      typeof params.durationSec === "number" && params.durationSec > 0
        ? params.durationSec
        : Math.max(30, Math.round(params.bytes / 32000));
    return buildDryRunQuote({
      scope: "custom",
      targetId: "custom",
      targetName: params.title || "Custom Audio Upload",
      trackCount: 1,
      totalDurationSec: duration,
      originalBytes: params.bytes,
      selectedCodec: params.codec
    });
  }

  const audit = store.getAudit();
  return buildDryRunQuote({
    scope: "library",
    targetId: "local-cleaned-library",
    targetName: "Cleaned Local Music Library",
    trackCount: audit.cleanedTrackCount,
    totalDurationSec: audit.cleanedTotalDurationSec,
    originalBytes: Math.max(1, audit.cleanedTotalBytes),
    selectedCodec: params.codec
  });
}
