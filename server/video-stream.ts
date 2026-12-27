import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import { fileURLToPath } from "node:url";
import type { OnChainMediaItem } from "../shared/types.js";
import {
  buildGatewayMediaUrl,
  isValidSourceSig,
  resolveIqGatewayUrls
} from "../shared/iq-gateway.js";
import { parseByteRangeHeader } from "./streaming.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname.endsWith(path.join("dist", "server"))
  ? path.resolve(__dirname, "..", "..")
  : path.resolve(__dirname, "..");

export function getDefaultVideoDir(): string {
  return (process.env.IQLEX_VIDEO_DIR || "").trim();
}

export function getDefaultVideoPostersDir(videoDir = getDefaultVideoDir()): string {
  const clean = videoDir.trim();
  return clean ? path.join(clean, "posters") : "";
}

export const DEFAULT_SOLTUBE_READY_DIR = process.env.IQLEX_VIDEO_DIR || "";
export const DEFAULT_SOLTUBE_POSTERS_DIR = DEFAULT_SOLTUBE_READY_DIR
  ? path.join(DEFAULT_SOLTUBE_READY_DIR, "posters")
  : "";
export const DEFAULT_VIDEO_POSTERS_DIR = path.join(ROOT_DIR, "data", "video-posters");

export interface LocalVideoEntry {
  slug: string;
  id: string;
  sourceSig: string;
  filename: string;
  title: string;
  artist: string;
  mediaKind: "movie" | "episode" | "mv";
  posterSlug: string;
  summary: string;
  durationSec: number;
  resolution: number;
  sourceSigPrefixes: string[];
  titlePatterns: RegExp[];
  extraLocalOnly: boolean;
  featuredRank: number;
}

export const LOCAL_VIDEO_LIBRARY: LocalVideoEntry[] = [
  {
    slug: "newjeans-supernatural-pt1",
    id: "iq_4b4sBM1JFHhrZK",
    sourceSig: "4b4sBM1JFHhrZKMHuJ8dPJWzxZRsRLx9uncb4nuttoifQ7hn63D7h6gjRGf7tWbs9baec5nnVd6s1iT4U4bve1VT",
    filename: "newjeans-supernatural-pt1__1080p-h264.mp4",
    title: "NewJeans 'Supernatural' Official MV (Part.1)",
    artist: "NewJeans",
    mediaKind: "mv",
    posterSlug: "newjeans-supernatural-pt1",
    summary: "NewJeans Supernatural Official MV Part 1 in 1080p H.264.",
    durationSec: 191,
    resolution: 1080,
    sourceSigPrefixes: ["4b4sBM1JFHhrZK"],
    titlePatterns: [/newjeans.*supernatural/i],
    extraLocalOnly: false,
    featuredRank: 140
  },
  {
    slug: "illit-not-cute-anymore",
    id: "iq_9neUZt8VhvWBaQ",
    sourceSig: "9neUZt8VhvWBaQZUKUf5KJcgWRWBexD4EDYrqj7Nv5SPNZ5sGqaM7kUyotpnFGQenCjBL2FuGbkHnAR3WXHNRVE",
    filename: "illit-not-cute-anymore__1080p-h264.mp4",
    title: "ILLIT 'NOT CUTE ANYMORE' Official MV",
    artist: "ILLIT",
    mediaKind: "mv",
    posterSlug: "illit-not-cute-anymore",
    summary: "ILLIT NOT CUTE ANYMORE Official MV in 1080p H.264.",
    durationSec: 147,
    resolution: 1080,
    sourceSigPrefixes: ["9neUZt8VhvWBaQ"],
    titlePatterns: [/illit.*not cute anymore/i],
    extraLocalOnly: false,
    featuredRank: 130
  },
  {
    slug: "pokemon-first-movie-1998",
    id: "iq_5U76aZa8RrdssQ",
    sourceSig: "5U76aZa8RrdssQeV97n2RhW1QaSbSC5pvsJHjgiatYJa48UQEKoq1ZYQxYTSpQhRei5Kq4hskySHTj4xwwW4hvaD",
    filename: "pokemon-first-movie-1998__352p-h264.mp4",
    title: "Pokemon: The First Movie (1998)",
    artist: "Pokemon",
    mediaKind: "movie",
    posterSlug: "pokemon-first-movie-1998",
    summary: "Full-length Pokemon: The First Movie (1998) in H.264.",
    durationSec: 5115,
    resolution: 352,
    sourceSigPrefixes: ["5U76aZa8RrdssQ"],
    titlePatterns: [/pokemon.*first movie.*1998/i],
    extraLocalOnly: false,
    featuredRank: 125
  },
  {
    slug: "bee-movie-2007",
    id: "vid_bee_movie_2007",
    sourceSig: "local_bee_movie_2007",
    filename: "bee-movie-2007__480p-h264.mp4",
    title: "Bee Movie (2007)",
    artist: "DreamWorks Animation",
    mediaKind: "movie",
    posterSlug: "bee-movie-2007",
    summary: "Full-length Bee Movie (2007) in 480p H.264.",
    durationSec: 5441,
    resolution: 480,
    sourceSigPrefixes: ["local_bee_movie_2007"],
    titlePatterns: [/bee movie/i],
    extraLocalOnly: true,
    featuredRank: 120
  },
  {
    slug: "illit-youre-under-arrest",
    id: "iq_2A4ey3od2ViCGp",
    sourceSig: "2A4ey3od2ViCGpvGAiqSjhxcQ4qmhEXCrD5PR84g2hLuDKaKdhRSd3CRE1fgHEL4Hf6NETq56wYszuLxrjhWLbsb",
    filename: "illit-youre-under-arrest__1080p-h264.mp4",
    title: "ILLIT - You're Under Arrest (Official MV)",
    artist: "ILLIT",
    mediaKind: "mv",
    posterSlug: "illit-youre-under-arrest",
    summary: "ILLIT You're Under Arrest Official MV in 1080p H.264.",
    durationSec: 189,
    resolution: 1080,
    sourceSigPrefixes: ["2A4ey3od2ViCGp"],
    titlePatterns: [/illit.*you'?re under arrest/i, /illit.*under arrest/i],
    extraLocalOnly: false,
    featuredRank: 115
  },
  {
    slug: "pokemon-s01e01",
    id: "vid_pokemon_s01e01",
    sourceSig: "local_pokemon_s01e01",
    filename: "pokemon-s01e01-i-choose-you__universal.mp4",
    title: "Pokemon S01E01 - I Choose You!",
    artist: "Pokemon",
    mediaKind: "episode",
    posterSlug: "pokemon-s01e01",
    summary: "Pokemon Season 1 Episode 1 - I Choose You! in H.264.",
    durationSec: 1368,
    resolution: 360,
    sourceSigPrefixes: ["local_pokemon_s01e01"],
    titlePatterns: [/pokemon.*s01e01/i, /i choose you/i],
    extraLocalOnly: true,
    featuredRank: 112
  },
  {
    slug: "ncis-s01e01",
    id: "vid_ncis_s01e01",
    sourceSig: "local_ncis_s01e01",
    filename: "ncis-s01e01-yankee-white__540p-h264.mp4",
    title: "NCIS S01E01 - Yankee White",
    artist: "NCIS",
    mediaKind: "episode",
    posterSlug: "ncis-s01e01",
    summary: "NCIS Season 1 Episode 1 - Yankee White in 540p H.264.",
    durationSec: 2665,
    resolution: 540,
    sourceSigPrefixes: ["local_ncis_s01e01"],
    titlePatterns: [/ncis.*s01e01/i, /yankee white/i],
    extraLocalOnly: true,
    featuredRank: 108
  },
  {
    slug: "tool-schism",
    id: "iq_5HeNsu3jfb9cik",
    sourceSig: "5HeNsu3jfb9cikWMbcCVdngeZmjnLkfPheRjoqmzwpbMPWB7iNTXf5BW42GWchk3zFutRzNfys7yJC9GjekJNGVa",
    filename: "tool-schism__h264-universal.mp4",
    title: "TOOL - Schism",
    artist: "TOOL",
    mediaKind: "mv",
    posterSlug: "tool-schism",
    summary: "TOOL Schism Official Music Video in universal H.264.",
    durationSec: 447,
    resolution: 240,
    sourceSigPrefixes: ["5HeNsu3jfb9cik"],
    titlePatterns: [/tool.*schism/i],
    extraLocalOnly: false,
    featuredRank: 105
  },
  {
    slug: "ken-carson-overseas",
    id: "vid_ken_carson_overseas",
    sourceSig: "local_ken_carson_overseas",
    filename: "ken-carson-overseas__h264-universal.mp4",
    title: "Ken Carson - Overseas",
    artist: "Ken Carson",
    mediaKind: "mv",
    posterSlug: "ken-carson-overseas",
    summary: "Ken Carson Overseas Official MV in universal H.264.",
    durationSec: 143,
    resolution: 360,
    sourceSigPrefixes: ["local_ken_carson_overseas"],
    titlePatterns: [/ken carson.*overseas/i],
    extraLocalOnly: true,
    featuredRank: 100
  },
  {
    slug: "nettspend-nothing-like-u",
    id: "vid_nettspend_nothing_like_u",
    sourceSig: "local_nettspend_nothing_like_u",
    filename: "nettspend-nothing-like-u__h264-universal.mp4",
    title: "Nettspend - Nothing Like Uuu",
    artist: "Nettspend",
    mediaKind: "mv",
    posterSlug: "nettspend-nothing-like-u",
    summary: "Nettspend Nothing Like Uuu Official MV in universal H.264.",
    durationSec: 122,
    resolution: 360,
    sourceSigPrefixes: ["local_nettspend_nothing_like_u"],
    titlePatterns: [/nettspend.*nothing like u/i],
    extraLocalOnly: true,
    featuredRank: 98
  },
  {
    slug: "ken-carson-wheredoistart",
    id: "vid_ken_carson_wheredoistart",
    sourceSig: "local_ken_carson_wheredoistart",
    filename: "ken-carson-wheredoistart__h264-universal.mp4",
    title: "Ken Carson - wheredoistart",
    artist: "Ken Carson",
    mediaKind: "mv",
    posterSlug: "ken-carson-wheredoistart",
    summary: "Ken Carson wheredoistart Official MV in universal H.264.",
    durationSec: 163,
    resolution: 360,
    sourceSigPrefixes: ["local_ken_carson_wheredoistart"],
    titlePatterns: [/ken carson.*wheredoistart/i],
    extraLocalOnly: true,
    featuredRank: 95
  },
  {
    slug: "nettspend-stressed",
    id: "vid_nettspend_stressed",
    sourceSig: "local_nettspend_stressed",
    filename: "nettspend-stressed__h264-universal.mp4",
    title: "Nettspend - Stressed",
    artist: "Nettspend",
    mediaKind: "mv",
    posterSlug: "nettspend-stressed",
    summary: "Nettspend Stressed Official MV in universal H.264.",
    durationSec: 110,
    resolution: 360,
    sourceSigPrefixes: ["local_nettspend_stressed"],
    titlePatterns: [/nettspend.*stressed/i],
    extraLocalOnly: true,
    featuredRank: 92
  },
  {
    slug: "tool-parabola",
    id: "iq_4zRwQsmeQmjeVt",
    sourceSig: "4zRwQsmeQmjeVtUvH93u9gHGxxFxLK4WNxoskyNv11vGeE1dE3P9md5SxLKHRoJcqPcLX9tVg9qhihdhHdRvfsN1",
    filename: "tool-parabola__h264-universal.mp4",
    title: "TOOL - Parabola",
    artist: "TOOL",
    mediaKind: "mv",
    posterSlug: "tool-parabola",
    summary: "TOOL Parabola Official Music Video in universal H.264.",
    durationSec: 608,
    resolution: 180,
    sourceSigPrefixes: ["4zRwQsmeQmjeVt"],
    titlePatterns: [/tool.*parabola/i],
    extraLocalOnly: false,
    featuredRank: 90
  },
  {
    slug: "caramelldansen",
    id: "iq_4o9oihBRp9ebCp",
    sourceSig: "4o9oihBRp9ebCp3sGHqKSYTRwMPV93hCdERAakAfGkwjBeKUNtU5PuYzhfRBGY8YQbp1vND3ret1Dri6r3jywr5H",
    filename: "caramelldansen-hd-h264-5mb.mp4",
    title: "Caramella Girls - Caramelldansen HD (Swedish Original)",
    artist: "Caramella Girls",
    mediaKind: "mv",
    posterSlug: "caramelldansen",
    summary: "Caramella Girls Caramelldansen HD in universal H.264.",
    durationSec: 175,
    resolution: 360,
    sourceSigPrefixes: ["4o9oihBRp9ebCp", "45bN2hD9K1rV56"],
    titlePatterns: [/caramelldansen/i],
    extraLocalOnly: false,
    featuredRank: 85
  }
];

export interface ResolvedVideoFile {
  filePath: string;
  sizeBytes: number;
  filename: string;
  mimeType: "video/mp4";
  entry: LocalVideoEntry;
}

export interface ResolvedPosterFile {
  filePath: string;
  mimeType: string;
  sizeBytes: number;
}

export interface VideoStreamLookup {
  findMediaByIdOrSig(idOrSig: string): OnChainMediaItem | undefined;
  getVideos(options?: { forceRefresh?: boolean; includeAll?: boolean }): Promise<unknown>;
}

export function matchLocalVideoEntry(
  sourceSig?: string | null,
  title?: string | null,
  idOrSlug?: string | null
): LocalVideoEntry | null {
  const cleanId = (idOrSlug || "").trim();
  const cleanSig = (sourceSig || "").trim();
  const cleanTitle = (title || "").trim();

  if (cleanId) {
    const idWithoutIq = cleanId.startsWith("iq_") ? cleanId.slice(3) : cleanId;
    for (const entry of LOCAL_VIDEO_LIBRARY) {
      if (
        entry.id === cleanId ||
        entry.slug === cleanId ||
        entry.sourceSig === cleanId ||
        entry.sourceSigPrefixes.some(
          (prefix) => cleanId.startsWith(prefix) || idWithoutIq.startsWith(prefix) || prefix.startsWith(idWithoutIq) && idWithoutIq.length >= 10
        )
      ) {
        return entry;
      }
    }
  }

  if (cleanSig) {
    for (const entry of LOCAL_VIDEO_LIBRARY) {
      if (
        entry.sourceSig === cleanSig ||
        entry.sourceSigPrefixes.some((prefix) => cleanSig.startsWith(prefix))
      ) {
        return entry;
      }
    }
  }

  if (cleanTitle) {
    for (const entry of LOCAL_VIDEO_LIBRARY) {
      if (entry.titlePatterns.some((rx) => rx.test(cleanTitle))) {
        return entry;
      }
    }
  }

  return null;
}

export function resolveLocalVideoFileForEntry(
  entry: LocalVideoEntry,
  readyDir?: string
): ResolvedVideoFile | null {
  const effectiveDir = (readyDir !== undefined ? readyDir : getDefaultVideoDir()).trim();
  if (!effectiveDir) return null;
  const baseDir = path.resolve(effectiveDir);
  const candidate = path.resolve(baseDir, entry.filename);
  if (!candidate.startsWith(baseDir + path.sep)) return null;
  if (!fs.existsSync(candidate)) return null;
  const stat = fs.statSync(candidate);
  if (!stat.isFile() || stat.size <= 1024) return null;
  return {
    filePath: candidate,
    sizeBytes: stat.size,
    filename: entry.filename,
    mimeType: "video/mp4",
    entry
  };
}

export function resolveLocalVideoFile(
  idOrSig: string,
  item?: OnChainMediaItem | null,
  readyDir?: string
): ResolvedVideoFile | null {
  const entry = matchLocalVideoEntry(
    item?.sourceSig || idOrSig,
    item?.title || null,
    idOrSig
  );
  if (!entry) return null;
  return resolveLocalVideoFileForEntry(entry, readyDir);
}

export function buildLocalVideoItem(
  entry: LocalVideoEntry,
  readyDir?: string
): OnChainMediaItem | null {
  const resolved = resolveLocalVideoFileForEntry(entry, readyDir);
  if (!resolved) return null;

  const stat = fs.statSync(resolved.filePath);
  const blockTime = Math.floor(stat.mtimeMs / 1000);
  const isLocalOnly = entry.extraLocalOnly || entry.sourceSig.startsWith("local_");

  return {
    id: entry.id,
    sourceSig: entry.sourceSig,
    title: entry.title,
    rawName: entry.filename,
    artist: entry.artist,
    category: "video",
    mimeType: "video/mp4",
    sizeBytes: resolved.sizeBytes,
    durationSec: entry.durationSec,
    resolution: entry.resolution,
    poster: `/api/video-poster/${encodeURIComponent(entry.posterSlug)}`,
    summary: entry.summary,
    sha256: null,
    infoHash: null,
    pieceLength: null,
    manifestVersion: null,
    signer: null,
    blockTime,
    foreverMagnetTx: null,
    soltubeTx: null,
    sources: isLocalOnly ? [] : ["soltube"],
    streamUrl: `/api/video-stream/${encodeURIComponent(entry.id)}`,
    solscanUrl: isLocalOnly ? "" : `https://solscan.io/tx/${entry.sourceSig}`,
    foreverMagnetUrl: null,
    featured: entry.featuredRank >= 90
  };
}

export function buildLocalVideoItems(
  readyDir?: string,
  onlyExtras = false
): OnChainMediaItem[] {
  const effectiveDir = (readyDir !== undefined ? readyDir : getDefaultVideoDir()).trim();
  if (!effectiveDir) return [];
  const items: OnChainMediaItem[] = [];
  for (const entry of LOCAL_VIDEO_LIBRARY) {
    if (onlyExtras && !entry.extraLocalOnly) continue;
    const built = buildLocalVideoItem(entry, effectiveDir);
    if (built) items.push(built);
  }
  return items;
}

const POSTER_CANDIDATE_EXTS: Array<[string, string]> = [
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".png", "image/png"]
];

export function resolveVideoPosterFile(
  slug: string,
  dataPostersDir = DEFAULT_VIDEO_POSTERS_DIR,
  readyPostersDir?: string
): ResolvedPosterFile | null {
  const cleanSlug = slug.trim().replace(/\.(jpg|jpeg|webp|png)$/i, "");
  if (!cleanSlug || !/^[a-z0-9][a-z0-9_-]{0,120}$/i.test(cleanSlug)) {
    return null;
  }

  const resolvedReadyPosters =
    readyPostersDir !== undefined ? readyPostersDir.trim() : getDefaultVideoPostersDir();
  const dirs = [dataPostersDir.trim(), resolvedReadyPosters]
    .filter(Boolean)
    .map((dir) => path.resolve(dir));
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const [ext, mimeType] of POSTER_CANDIDATE_EXTS) {
      const candidate = path.resolve(dir, `${cleanSlug}${ext}`);
      if (!candidate.startsWith(dir + path.sep)) continue;
      if (!fs.existsSync(candidate)) continue;
      const stat = fs.statSync(candidate);
      if (stat.isFile() && stat.size > 0) {
        return {
          filePath: candidate,
          mimeType,
          sizeBytes: stat.size
        };
      }
    }
  }
  return null;
}

export function streamLocalVideoWithRanges(
  req: IncomingMessage,
  res: ServerResponse,
  video: ResolvedVideoFile
): void {
  const totalSize = video.sizeBytes;
  const rangeHeader = req.headers.range;
  const isHead = req.method === "HEAD";

  const commonHeaders: Record<string, string | number> = {
    "Content-Type": video.mimeType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=3600",
    "X-Iqlex-Video-Source": "local-h264",
    "Content-Disposition": `inline; filename="${video.filename.replace(/"/g, "")}"`
  };

  if (rangeHeader) {
    const parsed = parseByteRangeHeader(rangeHeader, totalSize);
    if (parsed === "invalid") {
      res.writeHead(416, {
        ...commonHeaders,
        "Content-Range": `bytes */${totalSize}`
      });
      res.end();
      return;
    }

    const chunkLength = parsed.end - parsed.start + 1;
    res.writeHead(206, {
      ...commonHeaders,
      "Content-Range": `bytes ${parsed.start}-${parsed.end}/${totalSize}`,
      "Content-Length": chunkLength
    });

    if (isHead) {
      res.end();
      return;
    }

    const stream = fs.createReadStream(video.filePath, {
      start: parsed.start,
      end: parsed.end
    });
    stream.on("error", () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    res.on("close", () => stream.destroy());
    stream.pipe(res);
    return;
  }

  res.writeHead(200, {
    ...commonHeaders,
    "Content-Length": totalSize
  });

  if (isHead) {
    res.end();
    return;
  }

  const stream = fs.createReadStream(video.filePath);
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

export async function proxyGatewayVideoStream(
  req: IncomingMessage,
  res: ServerResponse,
  sourceSig: string,
  options: { timeoutMs?: number; fetcher?: typeof fetch; gatewayUrls?: string[] } = {}
): Promise<boolean> {
  if (!isValidSourceSig(sourceSig)) {
    return false;
  }

  const timeoutMs = options.timeoutMs ?? 15_000;
  const fetcher = options.fetcher ?? fetch;
  const gateways =
    options.gatewayUrls && options.gatewayUrls.length > 0
      ? options.gatewayUrls
      : resolveIqGatewayUrls(process.env.IQ_GATEWAY_URL);

  const forwardHeaders: Record<string, string> = {};
  if (typeof req.headers.range === "string" && req.headers.range.trim()) {
    forwardHeaders.Range = req.headers.range;
  }

  for (const gatewayUrl of gateways) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const upstream = await fetcher(buildGatewayMediaUrl(gatewayUrl, sourceSig), {
        method: req.method === "HEAD" ? "HEAD" : "GET",
        headers: forwardHeaders,
        signal: controller.signal
      });

      const contentType = upstream.headers.get("content-type") || "video/mp4";
      if (
        (upstream.status !== 200 && upstream.status !== 206) ||
        contentType.includes("application/json") ||
        contentType.includes("text/html")
      ) {
        clearTimeout(timer);
        upstream.body?.cancel().catch(() => {});
        continue;
      }

      const responseHeaders: Record<string, string> = {
        "Content-Type": contentType.startsWith("video/") ? contentType : "video/mp4",
        "Accept-Ranges": upstream.headers.get("accept-ranges") || "bytes",
        "Cache-Control": "public, max-age=1800",
        "X-Iqlex-Video-Source": "gateway-proxy",
        "X-Iqlex-Gateway": gatewayUrl
      };
      const contentLength = upstream.headers.get("content-length");
      if (contentLength) responseHeaders["Content-Length"] = contentLength;
      const contentRange = upstream.headers.get("content-range");
      if (contentRange) responseHeaders["Content-Range"] = contentRange;

      res.writeHead(upstream.status, responseHeaders);

      if (req.method === "HEAD" || !upstream.body) {
        clearTimeout(timer);
        res.end();
        return true;
      }

      const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream);
      nodeStream.on("error", () => {
        clearTimeout(timer);
        if (!res.writableEnded) res.end();
      });
      nodeStream.on("end", () => clearTimeout(timer));
      res.on("close", () => {
        clearTimeout(timer);
        controller.abort();
        nodeStream.destroy();
      });
      nodeStream.pipe(res);
      return true;
    } catch {
      clearTimeout(timer);
    }
  }

  return false;
}

export async function handleVideoStreamRequest(
  req: IncomingMessage,
  res: ServerResponse,
  idOrSig: string,
  iqSync: VideoStreamLookup,
  options: {
    videoDir?: string;
    readyDir?: string;
    timeoutMs?: number;
    fetcher?: typeof fetch;
    gatewayUrls?: string[];
  } = {}
): Promise<boolean> {
  const readyDir = (
    options.videoDir ??
    options.readyDir ??
    getDefaultVideoDir()
  ).trim();

  let item = iqSync.findMediaByIdOrSig(idOrSig);
  if (!item) {
    // Check local library directly first when a local video directory is configured
    if (readyDir) {
      const directLocal = resolveLocalVideoFile(idOrSig, null, readyDir);
      if (directLocal) {
        streamLocalVideoWithRanges(req, res, directLocal);
        return true;
      }
    }
    try {
      await iqSync.getVideos();
      item = iqSync.findMediaByIdOrSig(idOrSig);
    } catch {
      // ignore sync error
    }
  }

  if (readyDir) {
    const localVideo = resolveLocalVideoFile(idOrSig, item, readyDir);
    if (localVideo) {
      streamLocalVideoWithRanges(req, res, localVideo);
      return true;
    }
  }

  const gatewaySig = item?.sourceSig || idOrSig;
  if (!gatewaySig.startsWith("local_") && !gatewaySig.startsWith("vid_")) {
    const proxied = await proxyGatewayVideoStream(req, res, gatewaySig, {
      timeoutMs: options.timeoutMs,
      fetcher: options.fetcher,
      gatewayUrls: options.gatewayUrls
    });
    if (proxied) return true;
  }

  return false;
}

export function handleVideoPosterRequest(
  req: IncomingMessage,
  res: ServerResponse,
  slug: string,
  options: { dataPostersDir?: string; readyPostersDir?: string; videoDir?: string } = {}
): boolean {
  const readyPostersDir =
    options.readyPostersDir !== undefined
      ? options.readyPostersDir
      : options.videoDir !== undefined
        ? getDefaultVideoPostersDir(options.videoDir)
        : getDefaultVideoPostersDir();
  const poster = resolveVideoPosterFile(
    slug,
    options.dataPostersDir ?? DEFAULT_VIDEO_POSTERS_DIR,
    readyPostersDir
  );
  if (!poster) return false;

  res.writeHead(200, {
    "Content-Type": poster.mimeType,
    "Content-Length": poster.sizeBytes,
    "Cache-Control": "public, max-age=86400"
  });

  if (req.method === "HEAD") {
    res.end();
    return true;
  }

  const stream = fs.createReadStream(poster.filePath);
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
  return true;
}
