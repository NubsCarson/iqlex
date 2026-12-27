import type { OnChainMediaItem, OnChainVideosResponse } from "./types.js";

export const DEFAULT_IQ_GATEWAY_URL = "https://gateway.solanainternet.com";
export const FALLBACK_IQ_GATEWAY_URL = "https://gateway.iqlabs.dev";
export const FOREVER_MAGNET_BOARD_ID = "H1jcnTCaMhN6fsT81QyvpBLiNfXeeGn8j2LGTNHsd3f4";
export const SOLTUBE_BOARD_ID = "DUBycn9gVgKcptCKSWmVAUjBRuaVW9T5h8ja6ZsAouXz";

const VALID_SOURCE_SIG_REGEX = /^[A-Za-z0-9]{16,128}$/;

const SPAM_OR_BROKEN_VIDEO_REGEX =
  /FixTheAudioItDoesNotWorkLostWhenUploaded|IMG_3998|\bmdk\b|Clussy|Epstein|Putin|-4260487735806557476|no_copyright_law|^\s*meow\s*$|^\s*Dog\s*$|^\s*Fox\s*$|Elephant game|Nearly_Indestructable|Cats on a hamster wheel|Monkey martial arts|President of the Republic of Kazakhstan|Ultimate Muscle Roller Legend|supernaturalShit|Terry_AI|catrave|\bnipah\b|Rick Roll Link|BpwfovrRmBhLaVH1|ZZQzvuS9ja7|8d315989bc114fd|Most Realistic Elephant|Odd Outer Atoll|High IQ Dreams|IQ Miku|ukraineCrashedUFO|holdingFacility|MSRBmyDEfNW4Z2qC/i;

export interface RawForeverMagnetRow {
  __blockTime?: number;
  __signer?: string;
  __txSignature?: string;
  body?: string;
}

export interface RawSolTubeRow {
  __blockTime?: number;
  __signer?: string;
  __txSignature?: string;
  dur?: number;
  poster?: string;
  res?: number;
  size?: number;
  src?: string;
  title?: string;
  who?: string;
}

export function sanitizeAsciiDashes(str: string): string {
  return str.replace(/[\u2013\u2014]/g, "-");
}

export function normalizeHttpUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

export function resolveIqGatewayUrls(overrideUrl?: string | null): string[] {
  const primary = normalizeHttpUrl(overrideUrl) ?? DEFAULT_IQ_GATEWAY_URL;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const candidate of [primary, FALLBACK_IQ_GATEWAY_URL]) {
    if (!seen.has(candidate)) {
      seen.add(candidate);
      out.push(candidate);
    }
  }
  return out;
}

export function buildGatewayTableUrl(gatewayUrl: string, boardId: string, limit: number): string {
  return `${gatewayUrl}/table/${boardId}/rows?limit=${limit}`;
}

export function buildGatewayMediaUrl(gatewayUrl: string, sourceSig: string): string {
  return `${gatewayUrl}/media/${encodeURIComponent(sourceSig)}`;
}

export function buildGatewayTxUrl(gatewayUrl: string, tx: string): string {
  return `${gatewayUrl}/tx/${encodeURIComponent(tx)}`;
}

export function isValidSourceSig(sourceSig: string): boolean {
  return VALID_SOURCE_SIG_REGEX.test(sourceSig);
}

export function cleanVideoTitle(raw: string): string {
  return sanitizeAsciiDashes(raw)
    .replace(/\.(mp4|webm|mkv|mov)$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeVideoDedupKey(title: string): string {
  return cleanVideoTitle(title)
    .toLowerCase()
    .replace(/\((?:360p|480p|540p|720p|1080p|hd|sd|h\.?264|av1)\)/gi, "")
    .replace(/['"`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function isSpamOrBrokenVideoBase(title: string, durationSec: number | null): boolean {
  if (SPAM_OR_BROKEN_VIDEO_REGEX.test(title)) return true;
  if (durationSec !== null && durationSec > 0 && durationSec < 20) return true;
  return false;
}

export function extractArtistFromMediaTitle(title: string): string | null {
  const clean = cleanVideoTitle(title);
  const dash = clean.match(/^(.+?)\s+-\s+(.+)$/);
  if (dash && dash[1].length <= 40) {
    return dash[1].trim();
  }
  const knownMatch = clean.match(
    /^(NewJeans|ILLIT|TOOL|Pokemon|Caramella Girls|Ken Carson|Nettspend|NCIS)\b/i
  );
  if (knownMatch) {
    return knownMatch[1];
  }
  return null;
}

export function scoreVideoByTitle(item: OnChainMediaItem): number {
  let score = 0;
  const lower = item.title.toLowerCase();
  if (lower.includes("pokemon") && lower.includes("1998")) score += 125;
  if (lower.includes("newjeans") && lower.includes("supernatural")) score += 140;
  if (lower.includes("illit") && lower.includes("not cute")) score += 130;
  if (lower.includes("illit") && lower.includes("under arrest")) score += 115;
  if (lower.includes("tool") && lower.includes("schism")) score += 105;
  if (lower.includes("tool") && lower.includes("parabola")) score += 90;
  if (lower.includes("caramelldansen")) score += 85;
  if (item.sources.includes("forever-magnet") && item.sources.includes("soltube")) score += 15;
  if (item.poster) score += 5;
  if ((item.resolution || 0) >= 720) score += 5;
  if ((item.durationSec || 0) >= 60) score += 5;
  return score;
}

export async function fetchGatewayTableRows<T>(
  boardId: string,
  limit: number,
  options: {
    gatewayUrls?: string[];
    timeoutMs?: number;
    fetcher?: typeof fetch;
  } = {}
): Promise<{ rows: T[]; gatewayUrl: string }> {
  const gateways =
    options.gatewayUrls && options.gatewayUrls.length > 0
      ? options.gatewayUrls
      : resolveIqGatewayUrls();
  const timeoutMs = options.timeoutMs ?? 10_000;
  const fetcher = options.fetcher ?? fetch;
  const errors: string[] = [];

  for (const gatewayUrl of gateways) {
    const url = buildGatewayTableUrl(gatewayUrl, boardId, limit);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetcher(url, {
        signal: controller.signal,
        headers: { accept: "application/json" }
      });
      if (!res.ok) {
        errors.push(`${gatewayUrl}: HTTP ${res.status}`);
        continue;
      }
      const parsed = (await res.json()) as { rows?: unknown };
      if (!parsed || !Array.isArray(parsed.rows)) {
        errors.push(`${gatewayUrl}: missing rows array`);
        continue;
      }
      return { rows: parsed.rows as T[], gatewayUrl };
    } catch (err) {
      errors.push(`${gatewayUrl}: ${err instanceof Error ? err.message : "request failed"}`);
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(`All IQ gateways failed for table ${boardId} (${errors.join("; ")})`);
}

export function parseSolTubeRowsForStaticMode(
  rows: RawSolTubeRow[],
  gatewayUrl: string
): OnChainMediaItem[] {
  const bySourceSig = new Map<string, OnChainMediaItem>();

  for (const row of rows) {
    if (!row.src || typeof row.src !== "string") continue;
    const sourceSig = row.src.trim();
    if (!isValidSourceSig(sourceSig)) continue;

    const cleanTitle = cleanVideoTitle(row.title || sourceSig);
    const durationSec = typeof row.dur === "number" && row.dur > 0 ? row.dur : null;
    if (isSpamOrBrokenVideoBase(cleanTitle, durationSec)) continue;

    const tx = row.__txSignature || null;
    const blockTime = typeof row.__blockTime === "number" ? row.__blockTime : null;
    const resolution = typeof row.res === "number" && row.res > 0 ? row.res : null;
    const sizeBytes = typeof row.size === "number" && row.size > 0 ? row.size : 0;
    const poster = row.poster && row.poster.startsWith("data:image/") ? row.poster : null;

    const existing = bySourceSig.get(sourceSig);
    if (existing) {
      if ((blockTime ?? 0) >= (existing.blockTime ?? 0)) {
        if (cleanTitle) existing.title = cleanTitle;
        if (durationSec) existing.durationSec = durationSec;
        if (resolution) existing.resolution = resolution;
        if (sizeBytes > 0) existing.sizeBytes = sizeBytes;
        if (poster) existing.poster = poster;
        if (tx) existing.soltubeTx = tx;
        existing.blockTime = blockTime ?? existing.blockTime;
      }
      continue;
    }

    const id = `iq_${sourceSig.slice(0, 14)}`;
    bySourceSig.set(sourceSig, {
      id,
      sourceSig,
      title: cleanTitle,
      rawName: sanitizeAsciiDashes(row.title || sourceSig),
      artist: extractArtistFromMediaTitle(cleanTitle),
      category: "video",
      mimeType: "video/mp4",
      sizeBytes,
      durationSec,
      resolution,
      poster,
      summary: "Verified on-chain IQ video stream.",
      sha256: null,
      infoHash: null,
      pieceLength: null,
      manifestVersion: null,
      signer: row.__signer || row.who || null,
      blockTime,
      foreverMagnetTx: null,
      soltubeTx: tx,
      sources: ["soltube"],
      streamUrl: buildGatewayMediaUrl(gatewayUrl, sourceSig),
      solscanUrl: `https://solscan.io/tx/${tx || sourceSig}`,
      foreverMagnetUrl: null,
      featured: false
    });
  }

  // Deduplicate identical titles (e.g. 360p and 720p uploads), keeping higher resolution / poster
  const deduped = new Map<string, OnChainMediaItem>();
  for (const item of bySourceSig.values()) {
    const key = normalizeVideoDedupKey(item.title) || item.sourceSig;
    const prev = deduped.get(key);
    if (!prev) {
      deduped.set(key, item);
      continue;
    }
    const prevRank = (prev.resolution || 0) + (prev.poster ? 50 : 0) + (prev.sizeBytes > 0 ? 10 : 0);
    const nextRank = (item.resolution || 0) + (item.poster ? 50 : 0) + (item.sizeBytes > 0 ? 10 : 0);
    if (nextRank > prevRank) {
      if (!item.poster && prev.poster) item.poster = prev.poster;
      deduped.set(key, item);
    } else if (!prev.poster && item.poster) {
      prev.poster = item.poster;
    }
  }

  const videos = [...deduped.values()];
  for (const item of videos) {
    item.featured = scoreVideoByTitle(item) >= 80;
  }

  videos.sort((a, b) => {
    const scoreDiff = scoreVideoByTitle(b) - scoreVideoByTitle(a);
    if (scoreDiff !== 0) return scoreDiff;
    return (b.blockTime ?? 0) - (a.blockTime ?? 0) || a.title.localeCompare(b.title);
  });

  return videos;
}

export async function fetchStaticOnChainVideos(
  options: {
    gatewayUrls?: string[];
    timeoutMs?: number;
    fetcher?: typeof fetch;
    limit?: number;
  } = {}
): Promise<OnChainVideosResponse & { gatewayUrl: string }> {
  const { rows, gatewayUrl } = await fetchGatewayTableRows<RawSolTubeRow>(
    SOLTUBE_BOARD_ID,
    options.limit ?? 50,
    {
      gatewayUrls: options.gatewayUrls,
      timeoutMs: options.timeoutMs,
      fetcher: options.fetcher
    }
  );
  const videos = parseSolTubeRowsForStaticMode(rows, gatewayUrl);
  const featured = videos.find((v) => v.featured) || videos[0] || null;

  return {
    syncedAt: new Date().toISOString(),
    cached: false,
    staleFallback: false,
    ttlSeconds: 300,
    totalCount: videos.length,
    videoCount: videos.length,
    featured,
    videos,
    otherAssetsCount: 0,
    boards: {
      foreverMagnet: FOREVER_MAGNET_BOARD_ID,
      soltube: SOLTUBE_BOARD_ID
    },
    gatewayUrl
  };
}

export function buildDirectGatewayMediaCandidates(
  streamUrl: string,
  sourceSig: string,
  gatewayUrls?: string[]
): string[] {
  const candidates = [streamUrl];
  if (!isValidSourceSig(sourceSig)) {
    return candidates;
  }
  const gateways =
    gatewayUrls && gatewayUrls.length > 0 ? gatewayUrls : resolveIqGatewayUrls();
  const isDirectGatewayStream = gateways.some((gw) => streamUrl.startsWith(`${gw}/media/`));
  if (!isDirectGatewayStream) {
    return candidates;
  }
  for (const gw of gateways) {
    const alt = buildGatewayMediaUrl(gw, sourceSig);
    if (!candidates.includes(alt)) {
      candidates.push(alt);
    }
  }
  return candidates;
}
