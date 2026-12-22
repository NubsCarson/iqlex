import crypto from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { CatalogTrack, CollectionSummary, OnChainMediaItem } from "../shared/types.js";
import type { CatalogStore, ResolvedArtworkFile } from "./catalog.js";
import type { IqSyncService } from "./iq-sync.js";
import { type SubsonicAuthConfig, verifySubsonicCredentials } from "./security.js";
import { streamAudioFileWithRanges } from "./streaming.js";

export const SUBSONIC_API_VERSION = "1.16.1";
export const SUBSONIC_SERVER_TYPE = "iqlex";
export const SUBSONIC_SERVER_VERSION = "1.0.0";
const IGNORED_ARTICLES = "The El La Los Las Le Les";
const CREATED_ISO = "2026-01-01T00:00:00Z";

interface SubsonicChild {
  id: string;
  parent: string;
  isDir: boolean;
  title: string;
  album: string;
  artist: string;
  genre: string;
  size: number;
  contentType: string;
  suffix: string;
  duration: number;
  bitRate: number;
  path: string;
  isVideo: boolean;
  albumId: string;
  artistId: string;
  type: "music" | "video";
  created: string;
  coverArt?: string;
  year?: number;
}

interface SubsonicAlbum {
  id: string;
  name: string;
  artist: string;
  artistId: string;
  songCount: number;
  duration: number;
  created: string;
  genre: string;
  coverArt?: string;
}

function makeArtistId(name: string): string {
  const hash = crypto.createHash("sha256").update(name.toLowerCase()).digest("hex").slice(0, 10);
  return `art_${hash}`;
}

function escapeXml(value: unknown): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function serializeXmlElement(tag: string, value: unknown): string {
  if (value === null || value === undefined) return "";

  if (Array.isArray(value)) {
    return value.map((item) => serializeXmlElement(tag, item)).join("");
  }

  if (typeof value !== "object") {
    return `<${tag}>${escapeXml(value)}</${tag}>`;
  }

  const obj = value as Record<string, unknown>;
  const attrs: string[] = [];
  const children: string[] = [];

  for (const [key, val] of Object.entries(obj)) {
    if (val === null || val === undefined) continue;
    if (Array.isArray(val) || typeof val === "object") {
      children.push(serializeXmlElement(key, val));
    } else {
      attrs.push(`${key}="${escapeXml(val)}"`);
    }
  }

  const attrStr = attrs.length > 0 ? " " + attrs.join(" ") : "";
  if (children.length === 0) {
    return `<${tag}${attrStr}/>`;
  }
  return `<${tag}${attrStr}>${children.join("")}</${tag}>`;
}

export function formatSubsonicResponse(
  payload: Record<string, unknown>,
  format: string,
  options: { status?: "ok" | "failed"; callback?: string } = {}
): { contentType: string; body: string } {
  const status = options.status ?? "ok";
  const envelope: Record<string, unknown> = {
    status,
    version: SUBSONIC_API_VERSION,
    type: SUBSONIC_SERVER_TYPE,
    serverVersion: SUBSONIC_SERVER_VERSION,
    openSubsonic: true,
    ...payload
  };

  const lowerFmt = format.toLowerCase();
  if (lowerFmt === "json" || lowerFmt === "jsonp") {
    const json = JSON.stringify({ "subsonic-response": envelope });
    if (lowerFmt === "jsonp" && options.callback && /^[A-Za-z0-9_.$]+$/.test(options.callback)) {
      return {
        contentType: "application/javascript; charset=utf-8",
        body: `${options.callback}(${json});`
      };
    }
    return {
      contentType: "application/json; charset=utf-8",
      body: json
    };
  }

  const xmlBody = serializeXmlElement("subsonic-response", {
    xmlns: "http://subsonic.org/restapi",
    ...envelope
  });
  return {
    contentType: "application/xml; charset=utf-8",
    body: `<?xml version="1.0" encoding="UTF-8"?>\n${xmlBody}`
  };
}

function trackToSubsonicChild(track: CatalogTrack): SubsonicChild {
  const preferredCodec = track.codecs.find((c) => c.codec === "orig") || track.codecs[0];
  return {
    id: track.id,
    parent: `alb_${track.collection}`,
    isDir: false,
    title: track.title,
    album: track.album || track.collectionName,
    artist: track.artist,
    genre: track.collectionName,
    size: preferredCodec ? preferredCodec.sizeBytes : track.sizeBytes,
    contentType: preferredCodec ? preferredCodec.mimeType : "audio/mpeg",
    suffix: preferredCodec ? preferredCodec.extension : "mp3",
    duration: track.durationSec,
    bitRate: preferredCodec ? preferredCodec.bitrateKbps : track.estimatedBitrateKbps,
    path: track.relativePath.replace(/\\/g, "/"),
    isVideo: false,
    albumId: `alb_${track.collection}`,
    artistId: makeArtistId(track.artist),
    type: "music",
    created: CREATED_ISO,
    coverArt: track.artworkUrl ? track.id : undefined,
    year: track.year ?? undefined
  };
}

function onChainVideoToSubsonicChild(item: OnChainMediaItem): SubsonicChild {
  const created = item.blockTime
    ? new Date(item.blockTime * 1000).toISOString()
    : CREATED_ISO;
  return {
    id: item.id,
    parent: "alb_onchain",
    isDir: false,
    title: item.title,
    album: "Solana On-Chain Videos & MVs",
    artist: item.artist || "Solana On-Chain",
    genre: "On-Chain Video",
    size: item.sizeBytes,
    contentType: item.mimeType || "video/mp4",
    suffix: "mp4",
    duration: item.durationSec || 180,
    bitRate: item.durationSec ? Math.max(128, Math.round((item.sizeBytes * 8) / (item.durationSec * 1000))) : 1200,
    path: `solana/${item.sourceSig}.mp4`,
    isVideo: true,
    albumId: "alb_onchain",
    artistId: makeArtistId(item.artist || "Solana On-Chain"),
    type: "video",
    created
  };
}

function collectionToSubsonicAlbum(col: CollectionSummary): SubsonicAlbum {
  return {
    id: `alb_${col.slug}`,
    name: col.name,
    artist: col.topArtists[0] || "Various Artists",
    artistId: makeArtistId(col.topArtists[0] || "Various Artists"),
    songCount: col.trackCount,
    duration: col.totalDurationSec,
    created: CREATED_ISO,
    genre: col.name,
    coverArt: `alb_${col.slug}`
  };
}

function sendSubsonic(
  res: ServerResponse,
  payload: Record<string, unknown>,
  format: string,
  options: { status?: "ok" | "failed"; httpStatus?: number; callback?: string } = {}
): void {
  const formatted = formatSubsonicResponse(payload, format, options);
  res.writeHead(options.httpStatus ?? 200, {
    "Content-Type": formatted.contentType,
    "Cache-Control": "no-cache"
  });
  res.end(formatted.body);
}

function sendSubsonicError(
  res: ServerResponse,
  code: number,
  message: string,
  format: string,
  callback?: string,
  httpStatus = 200
): void {
  sendSubsonic(
    res,
    { error: { code, message } },
    format,
    { status: "failed", httpStatus, callback }
  );
}

function pickSubsonicCodec(formatParam: string, maxBitRateParam: number): string {
  const fmt = formatParam.toLowerCase();
  if (fmt === "raw" || fmt === "mp3") return "orig";
  if (maxBitRateParam > 0 && maxBitRateParam <= 36) return "opus32";
  if (maxBitRateParam > 0 && maxBitRateParam <= 52) return "opus48";
  if (maxBitRateParam > 0 && maxBitRateParam <= 96) return "opus64";
  return "orig";
}

export async function handleSubsonicRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  store: CatalogStore,
  iqSync: IqSyncService,
  authConfig?: SubsonicAuthConfig
): Promise<boolean> {
  if (!url.pathname.startsWith("/rest/")) return false;

  const rawOp = url.pathname.slice("/rest/".length).replace(/\.view$/i, "").replace(/\/+$/, "");
  const op = rawOp.toLowerCase();
  const params = url.searchParams;
  const format = params.get("f") || "xml";
  const callback = params.get("callback") || undefined;

  if (!verifySubsonicCredentials(params, authConfig)) {
    sendSubsonicError(res, 40, "Wrong username or password", format, callback);
    return true;
  }

  if (op === "ping") {
    sendSubsonic(res, {}, format, { callback });
    return true;
  }

  if (op === "getlicense") {
    sendSubsonic(
      res,
      {
        license: {
          valid: true,
          email: "local@iqlex.local",
          licenseExpires: "2099-12-31T23:59:59Z"
        }
      },
      format,
      { callback }
    );
    return true;
  }

  if (op === "getopensubsonicextensions") {
    sendSubsonic(
      res,
      {
        openSubsonicExtensions: [
          { name: "transcodeOffset", versions: [1] }
        ]
      },
      format,
      { callback }
    );
    return true;
  }

  if (op === "getmusicfolders") {
    sendSubsonic(
      res,
      {
        musicFolders: {
          musicFolder: [
            { id: 1, name: "Local Music Library" },
            { id: 2, name: "Solana On-Chain Media" }
          ]
        }
      },
      format,
      { callback }
    );
    return true;
  }

  if (op === "getindexes" || op === "getartists") {
    const artists = store.getArtists();
    const groups = new Map<string, Array<{ id: string; name: string; albumCount: number }>>();

    for (const a of artists) {
      const first = a.name.trim().charAt(0).toUpperCase();
      const bucket = /[A-Z]/.test(first) ? first : "#";
      const list = groups.get(bucket) || [];
      list.push({
        id: makeArtistId(a.name),
        name: a.name,
        albumCount: Math.max(1, a.collections.length)
      });
      groups.set(bucket, list);
    }

    const index = [...groups.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, artist]) => ({ name, artist }));

    if (op === "getindexes") {
      sendSubsonic(
        res,
        {
          indexes: {
            lastModified: Date.parse(store.getCatalog().generatedAt) || Date.now(),
            ignoredArticles: IGNORED_ARTICLES,
            index
          }
        },
        format,
        { callback }
      );
    } else {
      sendSubsonic(
        res,
        {
          artists: {
            ignoredArticles: IGNORED_ARTICLES,
            index
          }
        },
        format,
        { callback }
      );
    }
    return true;
  }

  if (op === "getartist") {
    const id = params.get("id") || "";
    const artist = store.getArtists().find((a) => makeArtistId(a.name) === id);
    if (!artist) {
      sendSubsonicError(res, 70, `Artist not found: ${id}`, format, callback);
      return true;
    }
    const albums = store
      .getCollections()
      .filter((c) => artist.collections.includes(c.slug))
      .map(collectionToSubsonicAlbum);

    sendSubsonic(
      res,
      {
        artist: {
          id,
          name: artist.name,
          albumCount: albums.length,
          album: albums
        }
      },
      format,
      { callback }
    );
    return true;
  }

  if (op === "getalbumlist2" || op === "getalbumlist") {
    const type = (params.get("type") || "newest").toLowerCase();
    const size = Math.min(500, Math.max(1, Number.parseInt(params.get("size") || "20", 10) || 20));
    const offset = Math.max(0, Number.parseInt(params.get("offset") || "0", 10) || 0);

    const albums: SubsonicAlbum[] = store.getCollections().map(collectionToSubsonicAlbum);
    const onChainVideos = iqSync.getCachedVideos();
    if (onChainVideos.length > 0) {
      albums.unshift({
        id: "alb_onchain",
        name: "Solana On-Chain Videos & MVs",
        artist: "Solana IQ Gateway",
        artistId: makeArtistId("Solana IQ Gateway"),
        songCount: onChainVideos.length,
        duration: onChainVideos.reduce((s, v) => s + (v.durationSec || 180), 0),
        created: CREATED_ISO,
        genre: "On-Chain Video"
      });
    }

    if (type === "alphabeticalbyname") {
      albums.sort((a, b) => a.name.localeCompare(b.name));
    } else if (type === "alphabeticalbyartist") {
      albums.sort((a, b) => a.artist.localeCompare(b.artist));
    } else if (type === "random") {
      albums.sort((a, b) => b.songCount - a.songCount);
    }

    const sliced = albums.slice(offset, offset + size);
    const key = op === "getalbumlist2" ? "albumList2" : "albumList";
    sendSubsonic(res, { [key]: { album: sliced } }, format, { callback });
    return true;
  }

  if (op === "getalbum") {
    const id = params.get("id") || "";
    if (id === "alb_onchain") {
      const videoRes = await iqSync.getVideos();
      const songs = videoRes.videos.map(onChainVideoToSubsonicChild);
      sendSubsonic(
        res,
        {
          album: {
            id: "alb_onchain",
            name: "Solana On-Chain Videos & MVs",
            artist: "Solana IQ Gateway",
            artistId: makeArtistId("Solana IQ Gateway"),
            songCount: songs.length,
            duration: songs.reduce((s, x) => s + x.duration, 0),
            created: CREATED_ISO,
            song: songs
          }
        },
        format,
        { callback }
      );
      return true;
    }

    const slug = id.startsWith("alb_") ? id.slice(4) : id;
    const col = store.getCollections().find((c) => c.slug === slug);
    if (!col) {
      sendSubsonicError(res, 70, `Album not found: ${id}`, format, callback);
      return true;
    }
    const tracks = store.getTracksByCollection(col.slug);
    const songs = tracks.map(trackToSubsonicChild);
    sendSubsonic(
      res,
      {
        album: {
          ...collectionToSubsonicAlbum(col),
          song: songs
        }
      },
      format,
      { callback }
    );
    return true;
  }

  if (op === "getsong") {
    const id = params.get("id") || "";
    const track = store.getTrackById(id);
    if (track) {
      sendSubsonic(res, { song: trackToSubsonicChild(track) }, format, { callback });
      return true;
    }
    const onChain = iqSync.findMediaByIdOrSig(id);
    if (onChain) {
      sendSubsonic(res, { song: onChainVideoToSubsonicChild(onChain) }, format, { callback });
      return true;
    }
    sendSubsonicError(res, 70, `Song not found: ${id}`, format, callback);
    return true;
  }

  if (op === "search3" || op === "search2") {
    const query = (params.get("query") || "").replace(/^"|"$/g, "").trim().toLowerCase();
    const artistCount = Math.min(100, Math.max(0, Number.parseInt(params.get("artistCount") || "20", 10) || 20));
    const artistOffset = Math.max(0, Number.parseInt(params.get("artistOffset") || "0", 10) || 0);
    const albumCount = Math.min(100, Math.max(0, Number.parseInt(params.get("albumCount") || "20", 10) || 20));
    const albumOffset = Math.max(0, Number.parseInt(params.get("albumOffset") || "0", 10) || 0);
    const songCount = Math.min(200, Math.max(0, Number.parseInt(params.get("songCount") || "20", 10) || 20));
    const songOffset = Math.max(0, Number.parseInt(params.get("songOffset") || "0", 10) || 0);

    const matchedArtists = store
      .getArtists()
      .filter((a) => !query || a.name.toLowerCase().includes(query))
      .slice(artistOffset, artistOffset + artistCount)
      .map((a) => ({
        id: makeArtistId(a.name),
        name: a.name,
        albumCount: Math.max(1, a.collections.length)
      }));

    const matchedAlbums = store
      .getCollections()
      .filter(
        (c) =>
          !query ||
          c.name.toLowerCase().includes(query) ||
          c.slug.toLowerCase().includes(query)
      )
      .slice(albumOffset, albumOffset + albumCount)
      .map(collectionToSubsonicAlbum);

    const localMatches = store
      .queryTracks({ q: query, limit: songCount + songOffset, offset: 0 })
      .tracks.map(trackToSubsonicChild);

    const videoMatches = iqSync
      .getCachedVideos()
      .filter(
        (v) =>
          !query ||
          v.title.toLowerCase().includes(query) ||
          (v.artist || "").toLowerCase().includes(query)
      )
      .map(onChainVideoToSubsonicChild);

    const combinedSongs = [...videoMatches, ...localMatches].slice(songOffset, songOffset + songCount);

    const resultKey = op === "search3" ? "searchResult3" : "searchResult2";
    sendSubsonic(
      res,
      {
        [resultKey]: {
          artist: matchedArtists,
          album: matchedAlbums,
          song: combinedSongs
        }
      },
      format,
      { callback }
    );
    return true;
  }

  if (op === "getcoverart") {
    const id = (params.get("id") || "").trim();
    if (!id) {
      sendSubsonicError(res, 10, "Required parameter 'id' is missing.", format, callback, 400);
      return true;
    }

    let art: ResolvedArtworkFile | null = store.resolveTrackArtworkFile(id);
    if (!art && id.startsWith("art_")) {
      const artist = store.getArtists().find((a) => makeArtistId(a.name) === id);
      if (artist) art = store.resolveArtistArtworkFile(artist.name);
    }
    if (!art && id.startsWith("alb_")) {
      art = store.resolveCollectionArtworkFile(id.slice(4));
    }
    if (!art) {
      art = store.resolveArtworkFile(id);
    }

    if (!art) {
      sendSubsonicError(res, 70, `Cover art not found for id: ${id}`, format, callback, 404);
      return true;
    }

    res.writeHead(200, {
      "Content-Type": art.mimeType,
      "Content-Length": art.sizeBytes,
      "Cache-Control": "public, max-age=31536000, immutable"
    });
    if (req.method === "HEAD") {
      res.end();
      return true;
    }
    const stream = fs.createReadStream(art.filePath);
    stream.on("error", () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
    return true;
  }

  if (op === "stream" || op === "download") {
    const id = params.get("id") || "";
    if (!id) {
      sendSubsonicError(res, 10, "Required parameter 'id' is missing.", format, callback, 400);
      return true;
    }

    const formatParam = params.get("format") || "";
    const maxBitRateParam = Number.parseInt(params.get("maxBitRate") || "0", 10) || 0;
    const codec = pickSubsonicCodec(formatParam, maxBitRateParam);

    const localAudio = await store.resolveOrFetchAudioFile(id, codec);
    if (localAudio) {
      streamAudioFileWithRanges(req, res, localAudio);
      return true;
    }

    // Check video catalog (redirect 302 to local /api/video-stream/<id>)
    let onChain = iqSync.findMediaByIdOrSig(id);
    if (!onChain && (id.startsWith("iq_") || id.startsWith("vid_"))) {
      await iqSync.getVideos();
      onChain = iqSync.findMediaByIdOrSig(id);
    }
    if (onChain) {
      res.writeHead(302, {
        Location: onChain.streamUrl,
        "Cache-Control": "no-cache"
      });
      res.end();
      return true;
    }

    sendSubsonicError(
      res,
      70,
      `Media stream unavailable locally for id: ${id}`,
      format,
      callback,
      404
    );
    return true;
  }

  if (op === "getplaylists") {
    const playable = store.getPlayableTracks();
    const videos = iqSync.getCachedVideos();
    const playlists = [
      {
        id: "pl_playable",
        name: "Playable Now (Seagate Local)",
        comment: "All cleaned Seagate library tracks available via instant local streaming and on-demand LAN cache.",
        owner: "local",
        public: true,
        songCount: playable.length,
        duration: playable.reduce((s, t) => s + t.durationSec, 0),
        created: CREATED_ISO,
        changed: store.getCatalog().generatedAt
      },
      {
        id: "pl_onchain",
        name: "Solana On-Chain Videos & MVs",
        comment: "Live Forever Magnet and SolTube media synced from Solana.",
        owner: "solana-iq",
        public: true,
        songCount: videos.length,
        duration: videos.reduce((s, v) => s + (v.durationSec || 180), 0),
        created: CREATED_ISO,
        changed: new Date().toISOString()
      },
      ...store.getCollections().map((col) => ({
        id: `pl_col_${col.slug}`,
        name: col.name,
        comment: col.description,
        owner: "local",
        public: true,
        songCount: col.trackCount,
        duration: col.totalDurationSec,
        created: CREATED_ISO,
        changed: store.getCatalog().generatedAt
      }))
    ];

    sendSubsonic(res, { playlists: { playlist: playlists } }, format, { callback });
    return true;
  }

  if (op === "getplaylist") {
    const id = params.get("id") || "";
    if (id === "pl_playable") {
      const entries = store.getPlayableTracks().map(trackToSubsonicChild);
      sendSubsonic(
        res,
        {
          playlist: {
            id,
            name: "Playable Now (Seagate Local)",
            owner: "local",
            public: true,
            songCount: entries.length,
            duration: entries.reduce((s, e) => s + e.duration, 0),
            created: CREATED_ISO,
            entry: entries
          }
        },
        format,
        { callback }
      );
      return true;
    }

    if (id === "pl_onchain") {
      const videoRes = await iqSync.getVideos();
      const entries = videoRes.videos.map(onChainVideoToSubsonicChild);
      sendSubsonic(
        res,
        {
          playlist: {
            id,
            name: "Solana On-Chain Videos & MVs",
            owner: "solana-iq",
            public: true,
            songCount: entries.length,
            duration: entries.reduce((s, e) => s + e.duration, 0),
            created: CREATED_ISO,
            entry: entries
          }
        },
        format,
        { callback }
      );
      return true;
    }

    if (id.startsWith("pl_col_")) {
      const slug = id.slice("pl_col_".length);
      const col = store.getCollections().find((c) => c.slug === slug);
      if (col) {
        const entries = store.getTracksByCollection(slug).map(trackToSubsonicChild);
        sendSubsonic(
          res,
          {
            playlist: {
              id,
              name: col.name,
              owner: "local",
              public: true,
              songCount: entries.length,
              duration: entries.reduce((s, e) => s + e.duration, 0),
              created: CREATED_ISO,
              entry: entries
            }
          },
          format,
          { callback }
        );
        return true;
      }
    }

    sendSubsonicError(res, 70, `Playlist not found: ${id}`, format, callback);
    return true;
  }

  sendSubsonicError(res, 0, `Unsupported OpenSubsonic endpoint: ${rawOp}`, format, callback);
  return true;
}
