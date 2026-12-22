import fs from "node:fs";
import type { OnChainMediaItem, OnChainVideosResponse } from "../shared/types.js";
import { isExcludedContent, sanitizeAsciiDashes } from "./catalog.js";
import {
  buildLocalVideoItem,
  GATEWAY_MEDIA_BASE_URL,
  getDefaultVideoDir,
  LOCAL_VIDEO_LIBRARY,
  matchLocalVideoEntry,
  resolveLocalVideoFileForEntry
} from "./video-stream.js";

export const FOREVER_MAGNET_BOARD_ID = "H1jcnTCaMhN6fsT81QyvpBLiNfXeeGn8j2LGTNHsd3f4";
export const SOLTUBE_BOARD_ID = "DUBycn9gVgKcptCKSWmVAUjBRuaVW9T5h8ja6ZsAouXz";

export const FOREVER_MAGNET_TABLE_URL = `https://gateway.solanainternet.com/table/${FOREVER_MAGNET_BOARD_ID}/rows?limit=100`;
export const SOLTUBE_TABLE_URL = `https://gateway.solanainternet.com/table/${SOLTUBE_BOARD_ID}/rows?limit=50`;
export { GATEWAY_MEDIA_BASE_URL };

const SPAM_OR_BROKEN_VIDEO_REGEX =
  /FixTheAudioItDoesNotWorkLostWhenUploaded|IMG_3998|\bmdk\b|Clussy|Epstein|Putin|-4260487735806557476|no_copyright_law|^\s*meow\s*$|^\s*Dog\s*$|^\s*Fox\s*$|Elephant game|Nearly_Indestructable|Cats on a hamster wheel|Monkey martial arts|President of the Republic of Kazakhstan|Ultimate Muscle Roller Legend|supernaturalShit|Terry_AI|catrave|\bnipah\b|Rick Roll Link|BpwfovrRmBhLaVH1|ZZQzvuS9ja7|8d315989bc114fd|Most Realistic Elephant|Odd Outer Atoll|High IQ Dreams|IQ Miku|ukraineCrashedUFO|holdingFacility|MSRBmyDEfNW4Z2qC/i;

export interface RawForeverMagnetRow {
  __blockTime?: number;
  __signer?: string;
  __txSignature?: string;
  body?: string;
}

export interface DecodedForeverMagnetBody {
  version?: number;
  name?: string;
  bytes?: number;
  mime?: string;
  sha256?: string;
  sourceSig?: string;
  soltube?: string;
  category?: string;
  summary?: string;
  torrent?: {
    info_hash?: string;
    piece_length?: number;
    pieces?: string;
  };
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

export function decodeForeverMagnetBody(rawBody: string | undefined): DecodedForeverMagnetBody | null {
  if (!rawBody || typeof rawBody !== "string") return null;
  try {
    const trimmed = rawBody.trim();
    if (trimmed.startsWith("{")) {
      return JSON.parse(trimmed) as DecodedForeverMagnetBody;
    }
    const decoded = Buffer.from(trimmed, "base64").toString("utf8");
    return JSON.parse(decoded) as DecodedForeverMagnetBody;
  } catch {
    return null;
  }
}

function cleanVideoTitle(raw: string): string {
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

export function isSpamOrBrokenVideo(title: string, durationSec: number | null): boolean {
  if (isExcludedContent({ title })) return true;
  if (SPAM_OR_BROKEN_VIDEO_REGEX.test(title)) return true;
  if (durationSec !== null && durationSec > 0 && durationSec < 20) return true;
  return false;
}

function extractArtistFromMediaTitle(title: string): string | null {
  const clean = cleanVideoTitle(title);
  const dash = clean.match(/^(.+?)\s+-\s+(.+)$/);
  if (dash && dash[1].length <= 40) {
    return dash[1].trim();
  }
  const parenMatch = clean.match(/^(NewJeans|ILLIT|TOOL|Pokemon|Caramella Girls|Ken Carson|Nettspend|NCIS)\b/i);
  if (parenMatch) {
    return parenMatch[1];
  }
  return null;
}

function normalizeCategory(
  rawCategory: string | undefined,
  mimeType: string
): OnChainMediaItem["category"] {
  const cat = (rawCategory || "").toLowerCase();
  if (cat === "video" || mimeType.startsWith("video/")) return "video";
  if (cat === "audio" || mimeType.startsWith("audio/")) return "audio";
  if (cat === "models") return "models";
  if (cat === "application") return "application";
  return "other";
}

function scoreFeaturedMedia(item: OnChainMediaItem): number {
  const localMatch = matchLocalVideoEntry(item.sourceSig, item.title, item.id);
  let score = localMatch ? localMatch.featuredRank : 0;

  if (!localMatch) {
    const lower = item.title.toLowerCase();
    if (lower.includes("pokemon") && lower.includes("1998")) score += 125;
    if (lower.includes("newjeans") && lower.includes("supernatural")) score += 140;
    if (lower.includes("illit") && lower.includes("not cute")) score += 130;
    if (lower.includes("illit") && lower.includes("under arrest")) score += 115;
    if (lower.includes("tool") && lower.includes("schism")) score += 105;
    if (lower.includes("tool") && lower.includes("parabola")) score += 90;
    if (lower.includes("caramelldansen")) score += 85;
  }

  if (item.sources.includes("forever-magnet") && item.sources.includes("soltube")) score += 15;
  if (item.poster) score += 5;
  if ((item.resolution || 0) >= 720) score += 5;
  if ((item.durationSec || 0) >= 60) score += 5;
  return score;
}

function enrichItemWithLocalVideo(item: OnChainMediaItem, readyDir: string): void {
  if (item.category === "video" || item.category === "audio") {
    item.streamUrl = `/api/video-stream/${encodeURIComponent(item.id)}`;
  }

  const localEntry = matchLocalVideoEntry(item.sourceSig, item.title, item.id);
  if (!localEntry) return;

  const localFile = resolveLocalVideoFileForEntry(localEntry, readyDir);
  if (!localFile) return;

  item.mimeType = "video/mp4";
  item.sizeBytes = localFile.sizeBytes;
  item.durationSec = localEntry.durationSec;
  item.resolution = localEntry.resolution;
  if (!item.artist) item.artist = localEntry.artist;
  item.poster = `/api/video-poster/${encodeURIComponent(localEntry.posterSlug)}`;
  item.streamUrl = `/api/video-stream/${encodeURIComponent(item.id)}`;
}

export interface ParseOnChainOptions {
  videoDir?: string;
  readyDir?: string;
}

export function parseAndMergeOnChainRows(
  fmRows: RawForeverMagnetRow[],
  stRows: RawSolTubeRow[],
  options: ParseOnChainOptions = {}
): { videos: OnChainMediaItem[]; allItems: OnChainMediaItem[] } {
  const readyDir = (
    options.videoDir ??
    options.readyDir ??
    getDefaultVideoDir()
  ).trim();
  const hasLocalVideoDir = Boolean(readyDir && fs.existsSync(readyDir));
  const bySourceSig = new Map<string, OnChainMediaItem>();

  // 1. Ingest Forever Magnet rows (deduplicating by sourceSig)
  for (const row of fmRows) {
    const body = decodeForeverMagnetBody(row.body);
    if (!body || !body.sourceSig) continue;

    const sourceSig = body.sourceSig.trim();
    const mimeType = body.mime || "application/octet-stream";
    const category = normalizeCategory(body.category, mimeType);
    const rawName = sanitizeAsciiDashes(body.name || sourceSig);
    const title = cleanVideoTitle(rawName);
    const tx = row.__txSignature || null;
    const blockTime = typeof row.__blockTime === "number" ? row.__blockTime : null;

    const existing = bySourceSig.get(sourceSig);
    if (existing) {
      const isNewer = (blockTime ?? 0) >= (existing.blockTime ?? 0);
      if (isNewer) {
        existing.title = title || existing.title;
        existing.rawName = rawName || existing.rawName;
        existing.summary = body.summary ? sanitizeAsciiDashes(body.summary) : existing.summary;
        existing.foreverMagnetTx = tx || existing.foreverMagnetTx;
        existing.soltubeTx = body.soltube || existing.soltubeTx;
        existing.blockTime = blockTime ?? existing.blockTime;
        existing.sha256 = body.sha256 || existing.sha256;
        existing.infoHash = body.torrent?.info_hash || existing.infoHash;
        existing.pieceLength = body.torrent?.piece_length ?? existing.pieceLength;
        existing.manifestVersion = body.version ?? existing.manifestVersion;
        if (tx) {
          existing.solscanUrl = `https://solscan.io/tx/${tx}`;
          existing.foreverMagnetUrl = `https://gateway.solanainternet.com/tx/${tx}`;
        }
      }
      continue;
    }

    const id = `iq_${sourceSig.slice(0, 14)}`;
    const item: OnChainMediaItem = {
      id,
      sourceSig,
      title,
      rawName,
      artist: extractArtistFromMediaTitle(title),
      category,
      mimeType,
      sizeBytes: typeof body.bytes === "number" ? body.bytes : 0,
      durationSec: null,
      resolution: null,
      poster: null,
      summary: body.summary ? sanitizeAsciiDashes(body.summary) : null,
      sha256: body.sha256 || null,
      infoHash: body.torrent?.info_hash || null,
      pieceLength: body.torrent?.piece_length ?? null,
      manifestVersion: body.version ?? null,
      signer: row.__signer || null,
      blockTime,
      foreverMagnetTx: tx,
      soltubeTx: body.soltube || null,
      sources: ["forever-magnet"],
      streamUrl:
        category === "video" || category === "audio"
          ? `/api/video-stream/${encodeURIComponent(id)}`
          : `${GATEWAY_MEDIA_BASE_URL}/${sourceSig}`,
      solscanUrl: `https://solscan.io/tx/${tx || sourceSig}`,
      foreverMagnetUrl: tx ? `https://gateway.solanainternet.com/tx/${tx}` : null,
      featured: false
    };
    bySourceSig.set(sourceSig, item);
  }

  // 2. Merge SolTube rows by sourceSig
  for (const row of stRows) {
    if (!row.src || typeof row.src !== "string") continue;
    const sourceSig = row.src.trim();
    const cleanTitle = cleanVideoTitle(row.title || sourceSig);
    const tx = row.__txSignature || null;
    const blockTime = typeof row.__blockTime === "number" ? row.__blockTime : null;

    const existing = bySourceSig.get(sourceSig);
    if (existing) {
      if (!existing.sources.includes("soltube")) {
        existing.sources.push("soltube");
      }
      if (cleanTitle) existing.title = cleanTitle;
      if (!existing.artist) existing.artist = extractArtistFromMediaTitle(existing.title);
      if (typeof row.dur === "number" && row.dur > 0) existing.durationSec = row.dur;
      if (typeof row.res === "number" && row.res > 0) existing.resolution = row.res;
      if (typeof row.size === "number" && row.size > 0 && existing.sizeBytes === 0) {
        existing.sizeBytes = row.size;
      }
      if (row.poster && row.poster.startsWith("data:image/")) {
        existing.poster = row.poster;
      }
      if (tx && !existing.soltubeTx) existing.soltubeTx = tx;
      if (!existing.signer && (row.__signer || row.who)) {
        existing.signer = row.__signer || row.who || null;
      }
      if (existing.category === "other") {
        existing.category = "video";
        existing.mimeType = "video/mp4";
      }
      continue;
    }

    const id = `iq_${sourceSig.slice(0, 14)}`;
    const item: OnChainMediaItem = {
      id,
      sourceSig,
      title: cleanTitle,
      rawName: sanitizeAsciiDashes(row.title || sourceSig),
      artist: extractArtistFromMediaTitle(cleanTitle),
      category: "video",
      mimeType: "video/mp4",
      sizeBytes: typeof row.size === "number" ? row.size : 0,
      durationSec: typeof row.dur === "number" ? row.dur : null,
      resolution: typeof row.res === "number" ? row.res : null,
      poster: row.poster && row.poster.startsWith("data:image/") ? row.poster : null,
      summary: "Verified H.264 video stream.",
      sha256: null,
      infoHash: null,
      pieceLength: null,
      manifestVersion: null,
      signer: row.__signer || row.who || null,
      blockTime,
      foreverMagnetTx: null,
      soltubeTx: tx,
      sources: ["soltube"],
      streamUrl: `/api/video-stream/${encodeURIComponent(id)}`,
      solscanUrl: `https://solscan.io/tx/${tx || sourceSig}`,
      foreverMagnetUrl: null,
      featured: false
    };
    bySourceSig.set(sourceSig, item);
  }

  // 3. Separate non-video assets and retain verified videos:
  //    - When a local video directory is configured & present, prefer verified instant-play local H.264 items.
  //    - When no local video directory is configured (fresh open-source clone), retain clean verified remote gateway videos.
  const otherAssets: OnChainMediaItem[] = [];
  const rawVideos: OnChainMediaItem[] = [];

  for (const item of bySourceSig.values()) {
    if (item.category === "video" || item.category === "audio") {
      if (isSpamOrBrokenVideo(item.title, item.durationSec)) {
        continue;
      }
      if (hasLocalVideoDir) {
        const localEntry = matchLocalVideoEntry(item.sourceSig, item.title, item.id);
        if (!localEntry || !resolveLocalVideoFileForEntry(localEntry, readyDir)) {
          continue;
        }
      } else if (item.sourceSig.startsWith("local_") || item.sourceSig.startsWith("vid_")) {
        continue;
      }
      rawVideos.push(item);
    } else {
      otherAssets.push(item);
    }
  }

  // Deduplicate videos by local slug or normalized title (e.g. 360p & 720p Caramelldansen -> 1 entry)
  const dedupedVideos = new Map<string, OnChainMediaItem>();
  for (const item of rawVideos) {
    const localEntry = matchLocalVideoEntry(item.sourceSig, item.title, item.id);
    const dedupKey = localEntry
      ? `local:${localEntry.slug}`
      : `title:${normalizeVideoDedupKey(item.title) || item.sourceSig}`;

    const prev = dedupedVideos.get(dedupKey);
    if (!prev) {
      dedupedVideos.set(dedupKey, item);
      continue;
    }

    const prevRank =
      (prev.sources.includes("forever-magnet") ? 1000 : 0) +
      (prev.resolution || 0) +
      (prev.poster ? 50 : 0);
    const nextRank =
      (item.sources.includes("forever-magnet") ? 1000 : 0) +
      (item.resolution || 0) +
      (item.poster ? 50 : 0);

    if (nextRank > prevRank) {
      for (const src of prev.sources) {
        if (!item.sources.includes(src)) item.sources.push(src);
      }
      if (!item.poster && prev.poster) item.poster = prev.poster;
      dedupedVideos.set(dedupKey, item);
    } else {
      for (const src of item.sources) {
        if (!prev.sources.includes(src)) prev.sources.push(src);
      }
      if (!prev.poster && item.poster) prev.poster = item.poster;
    }
  }

  const videos = [...dedupedVideos.values()];
  for (const item of videos) {
    enrichItemWithLocalVideo(item, readyDir);
    item.featured = scoreFeaturedMedia(item) >= 80;
  }

  const sortMedia = (a: OnChainMediaItem, b: OnChainMediaItem) => {
    const scoreDiff = scoreFeaturedMedia(b) - scoreFeaturedMedia(a);
    if (scoreDiff !== 0) return scoreDiff;
    return (b.blockTime ?? 0) - (a.blockTime ?? 0) || a.title.localeCompare(b.title);
  };

  videos.sort(sortMedia);
  const allItems = [...videos, ...otherAssets];
  allItems.sort(sortMedia);

  return { videos, allItems };
}

export function mergeVerifiedLocalVideos(
  videos: OnChainMediaItem[],
  allItems: OnChainMediaItem[],
  readyDir?: string
): { videos: OnChainMediaItem[]; allItems: OnChainMediaItem[] } {
  const effectiveReadyDir = (readyDir !== undefined ? readyDir : getDefaultVideoDir()).trim();
  if (!effectiveReadyDir || !fs.existsSync(effectiveReadyDir)) {
    return { videos: [...videos], allItems: [...allItems] };
  }
  const existingLocalSlugs = new Set<string>();
  const existingTitles = new Set<string>();

  for (const item of videos) {
    const match = matchLocalVideoEntry(item.sourceSig, item.title, item.id);
    if (match) existingLocalSlugs.add(match.slug);
    existingTitles.add(normalizeVideoDedupKey(item.title));
  }

  const mergedVideos = [...videos];
  const mergedAll = [...allItems];

  for (const entry of LOCAL_VIDEO_LIBRARY) {
    if (existingLocalSlugs.has(entry.slug)) continue;
    const normTitle = normalizeVideoDedupKey(entry.title);
    if (existingTitles.has(normTitle)) continue;

    const built = buildLocalVideoItem(entry, effectiveReadyDir);
    if (!built) continue;

    mergedVideos.push(built);
    mergedAll.push(built);
    existingLocalSlugs.add(entry.slug);
    existingTitles.add(normTitle);
  }

  const sortMedia = (a: OnChainMediaItem, b: OnChainMediaItem) => {
    const scoreDiff = scoreFeaturedMedia(b) - scoreFeaturedMedia(a);
    if (scoreDiff !== 0) return scoreDiff;
    return (b.blockTime ?? 0) - (a.blockTime ?? 0) || a.title.localeCompare(b.title);
  };

  mergedVideos.sort(sortMedia);
  mergedAll.sort(sortMedia);

  return { videos: mergedVideos, allItems: mergedAll };
}

export interface IqSyncOptions {
  ttlMs?: number;
  fetcher?: typeof fetch;
  foreverMagnetUrl?: string;
  soltubeUrl?: string;
  videoDir?: string;
  readyDir?: string;
  includeLocalExtras?: boolean;
}

export class IqSyncService {
  private readonly ttlMs: number;
  private readonly fetcher: typeof fetch;
  private readonly foreverMagnetUrl: string;
  private readonly soltubeUrl: string;
  private readonly explicitVideoDir?: string;
  private readonly includeLocalExtras: boolean;

  private cachedVideos: OnChainMediaItem[] = [];
  private cachedAllItems: OnChainMediaItem[] = [];
  private lastSyncedAtMs = 0;
  private inflight: Promise<void> | null = null;

  constructor(options: IqSyncOptions = {}) {
    this.ttlMs = options.ttlMs ?? 5 * 60 * 1000;
    this.fetcher = options.fetcher ?? fetch;
    this.foreverMagnetUrl = options.foreverMagnetUrl ?? FOREVER_MAGNET_TABLE_URL;
    this.soltubeUrl = options.soltubeUrl ?? SOLTUBE_TABLE_URL;
    this.explicitVideoDir =
      options.videoDir !== undefined
        ? options.videoDir
        : options.readyDir !== undefined
          ? options.readyDir
          : undefined;
    this.includeLocalExtras = options.includeLocalExtras ?? true;
  }

  private getEffectiveVideoDir(): string {
    return (
      this.explicitVideoDir !== undefined ? this.explicitVideoDir : getDefaultVideoDir()
    ).trim();
  }

  private async fetchJsonWithTimeout(url: string, timeoutMs = 10000): Promise<{ rows?: unknown[] }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await this.fetcher(url, {
        signal: controller.signal,
        headers: { accept: "application/json" }
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching ${url}`);
      }
      return (await res.json()) as { rows?: unknown[] };
    } finally {
      clearTimeout(timer);
    }
  }

  private async performSync(): Promise<void> {
    const [fmRes, stRes] = await Promise.allSettled([
      this.fetchJsonWithTimeout(this.foreverMagnetUrl),
      this.fetchJsonWithTimeout(this.soltubeUrl)
    ]);

    const fmRows =
      fmRes.status === "fulfilled" && Array.isArray(fmRes.value.rows)
        ? (fmRes.value.rows as RawForeverMagnetRow[])
        : [];
    const stRows =
      stRes.status === "fulfilled" && Array.isArray(stRes.value.rows)
        ? (stRes.value.rows as RawSolTubeRow[])
        : [];

    const effectiveVideoDir = this.getEffectiveVideoDir();

    if (fmRes.status === "rejected" && stRes.status === "rejected") {
      if (this.cachedVideos.length === 0 && this.includeLocalExtras) {
        const localOnly = mergeVerifiedLocalVideos([], [], effectiveVideoDir);
        this.cachedVideos = localOnly.videos;
        this.cachedAllItems = localOnly.allItems;
      }
      throw new Error("Both Forever Magnet and SolTube gateway requests failed");
    }

    const parsed = parseAndMergeOnChainRows(fmRows, stRows, { videoDir: effectiveVideoDir });
    const finalCatalog = this.includeLocalExtras
      ? mergeVerifiedLocalVideos(parsed.videos, parsed.allItems, effectiveVideoDir)
      : parsed;

    this.cachedVideos = finalCatalog.videos;
    this.cachedAllItems = finalCatalog.allItems;
    this.lastSyncedAtMs = Date.now();
  }

  async getVideos(options: { forceRefresh?: boolean; includeAll?: boolean } = {}): Promise<OnChainVideosResponse> {
    const now = Date.now();
    const isFresh = this.lastSyncedAtMs > 0 && now - this.lastSyncedAtMs < this.ttlMs;
    let cached = isFresh && !options.forceRefresh;
    let staleFallback = false;

    if (!cached) {
      try {
        if (!this.inflight) {
          this.inflight = this.performSync().finally(() => {
            this.inflight = null;
          });
        }
        await this.inflight;
      } catch {
        staleFallback = true;
        cached = this.lastSyncedAtMs > 0;
      }
    }

    const list = options.includeAll ? this.cachedAllItems : this.cachedVideos;
    const featured = this.cachedVideos.find((v) => v.featured) || this.cachedVideos[0] || null;

    return {
      syncedAt: this.lastSyncedAtMs ? new Date(this.lastSyncedAtMs).toISOString() : new Date().toISOString(),
      cached,
      staleFallback,
      ttlSeconds: Math.round(this.ttlMs / 1000),
      totalCount: this.cachedAllItems.length,
      videoCount: this.cachedVideos.length,
      featured,
      videos: list,
      otherAssetsCount: Math.max(0, this.cachedAllItems.length - this.cachedVideos.length),
      boards: {
        foreverMagnet: FOREVER_MAGNET_BOARD_ID,
        soltube: SOLTUBE_BOARD_ID
      }
    };
  }

  getCachedVideos(): OnChainMediaItem[] {
    return this.cachedVideos;
  }

  findMediaByIdOrSig(idOrSig: string): OnChainMediaItem | undefined {
    const direct = this.cachedAllItems.find(
      (item) => item.id === idOrSig || item.sourceSig === idOrSig
    );
    if (direct) return direct;

    const entry = matchLocalVideoEntry(idOrSig, null, idOrSig);
    if (entry) {
      const matchedCached = this.cachedAllItems.find(
        (item) =>
          item.id === entry.id ||
          item.sourceSig === entry.sourceSig ||
          entry.sourceSigPrefixes.some((prefix) => item.sourceSig.startsWith(prefix))
      );
      if (matchedCached) return matchedCached;
    }
    return undefined;
  }
}
