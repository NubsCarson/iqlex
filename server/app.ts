import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import type {
  AuditResponse,
  LibraryOverviewResponse,
  PlexServerMode,
  TracksQueryResponse
} from "../shared/types.js";
import { CatalogStore, type CatalogStoreOptions } from "./catalog.js";
import { IqSyncService } from "./iq-sync.js";
import { quoteFromCatalog } from "./quote.js";
import { PlexServerManager } from "./servers.js";
import {
  extractClientIp,
  isSubsonicAuthEnabled,
  parseBooleanEnv,
  setSecurityHeaders,
  SlidingWindowRateLimiter,
  type SubsonicAuthConfig,
  verifyApiToken
} from "./security.js";
import { streamAudioFileWithRanges } from "./streaming.js";
import {
  handleSubsonicRequest,
  SUBSONIC_API_VERSION,
  SUBSONIC_SERVER_VERSION
} from "./subsonic.js";
import {
  DEFAULT_VIDEO_POSTERS_DIR,
  getDefaultVideoDir,
  getDefaultVideoPostersDir,
  handleVideoPosterRequest,
  handleVideoStreamRequest
} from "./video-stream.js";

export interface IqPlexServerOptions {
  host?: string;
  port?: number;
  catalogPath: string;
  playableDir: string;
  cacheDir?: string;
  artDir?: string;
  mediaDir?: string;
  webDistDir: string;
  serversPath?: string;
  iqSync?: IqSyncService;
  videoDir?: string;
  videoReadyDir?: string;
  videoPostersDir?: string;
  videoReadyPostersDir?: string;
  catalogOptions?: CatalogStoreOptions;
  apiToken?: string;
  subsonicAuth?: SubsonicAuthConfig;
  publicMode?: boolean;
  writeRpm?: number;
  rateLimitWindowMs?: number;
  trustProxy?: boolean;
  videoStreamFetcher?: typeof fetch;
}

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".webm": "audio/webm",
  ".mp4": "video/mp4"
};

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, HEAD, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Range, Authorization, X-Vault-Token, X-API-Token"
  );
  res.setHeader(
    "Access-Control-Expose-Headers",
    "Content-Range, Accept-Ranges, Content-Length, Retry-After, X-Iqlex-Codec, X-Iqlex-Server, X-Iqlex-Video-Source, X-Vault-Decrypted"
  );
}

function extractVaultToken(req: IncomingMessage, url: URL, configuredApiToken = ""): string | null {
  const headerToken = req.headers["x-vault-token"];
  if (typeof headerToken === "string" && headerToken.trim()) {
    return headerToken.trim();
  }
  const queryToken = url.searchParams.get("token");
  if (queryToken && queryToken.trim()) {
    return queryToken.trim();
  }
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
    const bearer = auth.slice(7).trim();
    if (bearer && (!configuredApiToken || bearer !== configuredApiToken)) {
      return bearer;
    }
  }
  return null;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-cache"
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > 1024 * 1024) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        resolve(typeof parsed === "object" && parsed !== null ? parsed : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function tryServeStaticSpa(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  webDistDir: string
): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  if (!fs.existsSync(webDistDir)) return false;

  const resolvedDist = path.resolve(webDistDir);
  const decodedPath = decodeURIComponent(pathname);
  const relPath = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
  let targetFile = path.resolve(resolvedDist, relPath);

  if (!targetFile.startsWith(resolvedDist + path.sep) && targetFile !== resolvedDist) {
    return false;
  }

  const existsAsFile = fs.existsSync(targetFile) && fs.statSync(targetFile).isFile();
  if (!existsAsFile) {
    // SPA fallback for client routes (skip obvious static asset paths with extensions)
    if (path.extname(relPath)) return false;
    targetFile = path.join(resolvedDist, "index.html");
    if (!fs.existsSync(targetFile)) return false;
  }

  const ext = path.extname(targetFile).toLowerCase();
  const mime = MIME_BY_EXT[ext] || "application/octet-stream";
  const stat = fs.statSync(targetFile);
  res.writeHead(200, {
    "Content-Type": mime,
    "Content-Length": stat.size,
    "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable"
  });

  if (req.method === "HEAD") {
    res.end();
    return true;
  }

  const stream = fs.createReadStream(targetFile);
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
  return true;
}

export function createIqPlexServer(options: IqPlexServerOptions): {
  server: http.Server;
  store: CatalogStore;
  iqSync: IqSyncService;
  servers: PlexServerManager;
} {
  const host = options.host ?? "127.0.0.1";
  const configuredPort = options.port ?? 4185;
  const resolveVideoDir = (): string =>
    (options.videoDir ?? options.videoReadyDir ?? getDefaultVideoDir()).trim();
  const videoPostersDir = options.videoPostersDir ?? DEFAULT_VIDEO_POSTERS_DIR;
  const resolveVideoReadyPostersDir = (): string =>
    options.videoReadyPostersDir !== undefined
      ? options.videoReadyPostersDir
      : getDefaultVideoPostersDir(resolveVideoDir());
  const store = new CatalogStore(options.catalogPath, options.playableDir, {
    cacheDir: options.cacheDir,
    artDir: options.artDir,
    mediaDir: options.mediaDir,
    ...options.catalogOptions
  });
  const explicitVideoDir =
    options.videoDir !== undefined
      ? options.videoDir
      : options.videoReadyDir !== undefined
        ? options.videoReadyDir
        : undefined;
  const iqSync =
    options.iqSync ??
    new IqSyncService(explicitVideoDir !== undefined ? { videoDir: explicitVideoDir } : {});
  const serversPath =
    options.serversPath ?? path.join(path.dirname(options.catalogPath), "plex-servers.json");
  const servers = new PlexServerManager({
    persistPath: serversPath,
    store,
    iqSync,
    baseOrigin: `http://${host}:${configuredPort}`,
    publicMode: options.publicMode
  });

  const envRpm = Number.parseInt(process.env.IQLEX_WRITE_RPM || "", 10);
  const writeRpm =
    typeof options.writeRpm === "number" && options.writeRpm > 0
      ? options.writeRpm
      : Number.isFinite(envRpm) && envRpm > 0
        ? envRpm
        : 60;
  const writeRateLimiter = new SlidingWindowRateLimiter({
    maxRequests: writeRpm,
    windowMs: options.rateLimitWindowMs ?? 60_000
  });
  const trustProxy = options.trustProxy ?? parseBooleanEnv(process.env.IQLEX_TRUST_PROXY);

  const getConfiguredApiToken = (): string =>
    (options.apiToken !== undefined ? options.apiToken : process.env.IQLEX_API_TOKEN || "").trim();

  const requireWriteApiToken = (req: IncomingMessage, res: ServerResponse): boolean => {
    const token = getConfiguredApiToken();
    if (!token) return true;
    if (verifyApiToken(req, token)) return true;
    res.setHeader("WWW-Authenticate", 'Bearer realm="iqlex"');
    sendJson(res, 401, { error: "Unauthorized: valid API token required" });
    return false;
  };

  const server = http.createServer(async (req, res) => {
    setSecurityHeaders(res);
    setCorsHeaders(res);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      const reqHost = req.headers.host || `${host}:${configuredPort}`;
      const url = new URL(req.url || "/", `http://${reqHost}`);
      const pathname = url.pathname;

      // Sliding-window rate limit on write endpoints (POST /api/*)
      if (req.method === "POST" && pathname.startsWith("/api/")) {
        const clientIp = extractClientIp(req, trustProxy);
        const rl = writeRateLimiter.check(clientIp);
        res.setHeader("X-RateLimit-Limit", String(rl.limit));
        res.setHeader("X-RateLimit-Remaining", String(rl.remaining));
        if (!rl.allowed) {
          res.setHeader("Retry-After", String(rl.retryAfterSec));
          sendJson(res, 429, {
            error: "Too many write requests. Please retry later.",
            retryAfterSec: rl.retryAfterSec
          });
          return;
        }
      }

      // 1. OpenSubsonic REST API (/rest/*)
      if (pathname.startsWith("/rest/")) {
        await handleSubsonicRequest(req, res, url, store, iqSync, options.subsonicAuth);
        return;
      }

      // 2. REST API for Web UI (/api/*)
      if (pathname === "/api/health" && req.method === "GET") {
        sendJson(res, 200, {
          ok: true,
          service: "iqlex",
          mode: "local-only",
          solSpent: 0,
          cleanedTracks: store.getAudit().cleanedTrackCount,
          playableTracks: store.getAllTracks().length
        });
        return;
      }

      if (pathname === "/api/library" && req.method === "GET") {
        const videoRes = await iqSync.getVideos();
        const audit = store.getAudit();
        const collections = store.getCollections();
        const artists = store.getArtists();
        const featuredPlayableTracks = store.getFeaturedPlayableTracks(24);
        const totalPlayableTracks = store.getAllTracks().length;

        const addr = server.address();
        const activePort = typeof addr === "object" && addr ? addr.port : configuredPort;
        const baseOrigin = `http://${host}:${activePort}`;

        const payload: LibraryOverviewResponse = {
          server: {
            name: "iqlex Media Server",
            version: SUBSONIC_SERVER_VERSION,
            host,
            port: activePort,
            mode: "local-only",
            solSpent: 0
          },
          stats: {
            cleanedTracks: audit.cleanedTrackCount,
            playableTracks: totalPlayableTracks,
            collections: collections.length,
            artists: artists.length,
            mixes: audit.mixesCount,
            onChainVideos: videoRes.videoCount,
            cleanedTotalBytes: audit.cleanedTotalBytes,
            cleanedTotalDurationSec: audit.cleanedTotalDurationSec,
            excludedPersonalFiles: audit.excludedPersonalCount,
            deduplicatedFiles: audit.totalDeduplicatedCount
          },
          featuredVideo: videoRes.featured,
          onChainVideosPreview: videoRes.videos.slice(0, 12),
          playableTracks: featuredPlayableTracks,
          collections,
          topArtists: store.getTopNamedArtists(24),
          subsonic: {
            baseUrl: `${baseOrigin}/rest`,
            pingUrl: `${baseOrigin}/rest/ping?f=json`,
            apiVersion: SUBSONIC_API_VERSION,
            serverVersion: SUBSONIC_SERVER_VERSION,
            openSubsonic: true,
            authMode: isSubsonicAuthEnabled(options.subsonicAuth) ? "subsonic-auth" : "local-open",
            compatibleClients: ["Symfonium", "Amperfy", "Finamp", "Substreamer", "VLC"]
          }
        };

        sendJson(res, 200, payload);
        return;
      }

      if (pathname === "/api/tracks" && req.method === "GET") {
        const q = url.searchParams.get("q") || "";
        const collection = url.searchParams.get("collection") || "";
        const artist = url.searchParams.get("artist") || "";
        const playableOnly =
          url.searchParams.get("playableOnly") === "true" ||
          url.searchParams.get("playableOnly") === "1";
        const mixesOnly =
          url.searchParams.get("mixesOnly") === "true" ||
          url.searchParams.get("mixesOnly") === "1";
        const sort = url.searchParams.get("sort") || "default";
        const limit = Number.parseInt(url.searchParams.get("limit") || "120", 10) || 120;
        const offset = Number.parseInt(url.searchParams.get("offset") || "0", 10) || 0;

        const queried = store.queryTracks({
          q,
          collection,
          artist,
          playableOnly,
          mixesOnly,
          sort,
          limit,
          offset
        });

        const payload: TracksQueryResponse = {
          total: queried.total,
          offset: queried.offset,
          limit: queried.limit,
          filters: {
            q,
            collection,
            artist,
            playableOnly,
            mixesOnly,
            sort: queried.sort
          },
          tracks: queried.tracks,
          collections: store.getCollections(),
          artists: store.getArtists()
        };

        sendJson(res, 200, payload);
        return;
      }

      if (
        (pathname === "/api/videos" && req.method === "GET") ||
        (pathname === "/api/videos/refresh" && req.method === "POST")
      ) {
        if (pathname === "/api/videos/refresh" && req.method === "POST") {
          if (!requireWriteApiToken(req, res)) return;
        }
        const forceRefresh =
          pathname === "/api/videos/refresh" ||
          url.searchParams.get("refresh") === "1" ||
          url.searchParams.get("refresh") === "true";
        const includeAll =
          url.searchParams.get("includeAll") === "1" ||
          url.searchParams.get("includeAll") === "true";

        const videoRes = await iqSync.getVideos({ forceRefresh, includeAll });
        sendJson(res, 200, videoRes);
        return;
      }

      if (pathname === "/api/audit" && req.method === "GET") {
        const libraryQuote = quoteFromCatalog(store, { scope: "library", codec: "opus64" });
        if ("error" in libraryQuote) {
          sendJson(res, libraryQuote.status, { error: libraryQuote.error });
          return;
        }
        const payload: AuditResponse = {
          audit: store.getAudit(),
          collections: store.getCollections(),
          codecComparisonLibrary: libraryQuote
        };
        sendJson(res, 200, payload);
        return;
      }

      if (
        pathname.startsWith("/api/art/") &&
        (req.method === "GET" || req.method === "HEAD")
      ) {
        let filename = "";
        try {
          filename = decodeURIComponent(pathname.slice("/api/art/".length));
        } catch {
          sendJson(res, 404, { error: "Invalid artwork filename" });
          return;
        }
        const art = store.resolveArtworkFile(filename);
        if (!art) {
          sendJson(res, 404, { error: `Artwork not found: ${filename}` });
          return;
        }
        res.writeHead(200, {
          "Content-Type": art.mimeType,
          "Content-Length": art.sizeBytes,
          "Cache-Control": "public, max-age=31536000, immutable"
        });
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        const stream = fs.createReadStream(art.filePath);
        stream.on("error", () => {
          if (!res.headersSent) res.writeHead(500);
          res.end();
        });
        stream.pipe(res);
        return;
      }

      if (
        pathname.startsWith("/api/stream/") &&
        (req.method === "GET" || req.method === "HEAD")
      ) {
        const trackId = decodeURIComponent(pathname.slice("/api/stream/".length));
        const codec = url.searchParams.get("codec") || undefined;
        const resolved = await store.resolveOrFetchAudioFile(trackId, codec);
        if (!resolved) {
          sendJson(res, 404, {
            error: `Audio stream unavailable for track ${trackId} (codec=${codec || "orig"})`
          });
          return;
        }
        streamAudioFileWithRanges(req, res, resolved);
        return;
      }

      if (
        pathname.startsWith("/api/video-stream/") &&
        (req.method === "GET" || req.method === "HEAD")
      ) {
        const idOrSig = decodeURIComponent(pathname.slice("/api/video-stream/".length));
        const handled = await handleVideoStreamRequest(req, res, idOrSig, iqSync, {
          videoDir: resolveVideoDir(),
          fetcher: options.videoStreamFetcher
        });
        if (!handled && !res.headersSent) {
          sendJson(res, 404, {
            error: `Video stream not found for ${idOrSig}`
          });
        }
        return;
      }

      if (
        pathname.startsWith("/api/video-poster/") &&
        (req.method === "GET" || req.method === "HEAD")
      ) {
        const slug = decodeURIComponent(pathname.slice("/api/video-poster/".length));
        const handled = handleVideoPosterRequest(req, res, slug, {
          dataPostersDir: videoPostersDir,
          readyPostersDir: resolveVideoReadyPostersDir()
        });
        if (!handled && !res.headersSent) {
          sendJson(res, 404, {
            error: `Video poster not found for ${slug}`
          });
        }
        return;
      }

      if (pathname === "/api/inscribe/quote" && (req.method === "GET" || req.method === "POST")) {
        let params: {
          trackId?: string;
          collection?: string;
          scope?: string;
          codec?: string;
          bytes?: number;
          durationSec?: number;
          title?: string;
        };

        if (req.method === "POST") {
          const body = await readJsonBody(req);
          params = {
            trackId: typeof body.trackId === "string" ? body.trackId : undefined,
            collection: typeof body.collection === "string" ? body.collection : undefined,
            scope: typeof body.scope === "string" ? body.scope : undefined,
            codec: typeof body.codec === "string" ? body.codec : undefined,
            bytes: typeof body.bytes === "number" ? body.bytes : undefined,
            durationSec: typeof body.durationSec === "number" ? body.durationSec : undefined,
            title: typeof body.title === "string" ? body.title : undefined
          };
        } else {
          const bytesRaw = url.searchParams.get("bytes");
          const durRaw = url.searchParams.get("durationSec");
          params = {
            trackId: url.searchParams.get("trackId") || undefined,
            collection: url.searchParams.get("collection") || undefined,
            scope: url.searchParams.get("scope") || undefined,
            codec: url.searchParams.get("codec") || undefined,
            bytes: bytesRaw ? Number.parseInt(bytesRaw, 10) : undefined,
            durationSec: durRaw ? Number.parseInt(durRaw, 10) : undefined,
            title: url.searchParams.get("title") || undefined
          };
        }

        const result = quoteFromCatalog(store, params);
        if ("error" in result) {
          sendJson(res, result.status, { error: result.error });
          return;
        }
        sendJson(res, 200, result);
        return;
      }

      // 2b. 2-Mode Plex Servers API (/api/servers*)
      if (pathname === "/api/servers" && req.method === "GET") {
        const token = extractVaultToken(req, url, getConfiguredApiToken());
        const tokenMap = new Map<string, string>();
        if (token) {
          for (const s of servers.listServers().servers) {
            if (s.encrypted) tokenMap.set(s.id, token);
          }
        }
        sendJson(res, 200, servers.listServers(tokenMap));
        return;
      }

      if (pathname === "/api/servers" && req.method === "POST") {
        if (!requireWriteApiToken(req, res)) return;
        const body = await readJsonBody(req);
        const created = servers.createServer({
          name: typeof body.name === "string" ? body.name : "",
          description: typeof body.description === "string" ? body.description : undefined,
          mode: body.mode as PlexServerMode,
          passphrase: typeof body.passphrase === "string" ? body.passphrase : undefined,
          owner: typeof body.owner === "string" ? body.owner : undefined
        });
        if ("error" in created) {
          sendJson(res, created.status, { error: created.error });
          return;
        }
        sendJson(res, 201, created);
        return;
      }

      const serverStreamMatch = pathname.match(/^\/api\/servers\/([^/]+)\/stream\/([^/]+)$/);
      if (serverStreamMatch && (req.method === "GET" || req.method === "HEAD")) {
        const serverId = decodeURIComponent(serverStreamMatch[1]);
        const itemId = decodeURIComponent(serverStreamMatch[2]);
        const codec = url.searchParams.get("codec") || undefined;
        const token = extractVaultToken(req, url, getConfiguredApiToken());
        const result = await servers.streamServerItem(req, res, serverId, itemId, codec, token);
        if ("error" in result) {
          sendJson(res, result.status, { error: result.error });
        }
        return;
      }

      const serverUnlockMatch = pathname.match(/^\/api\/servers\/([^/]+)\/unlock$/);
      if (serverUnlockMatch && req.method === "POST") {
        const serverId = decodeURIComponent(serverUnlockMatch[1]);
        const body = await readJsonBody(req);
        const passphrase = typeof body.passphrase === "string" ? body.passphrase : "";
        const result = servers.unlockServer(serverId, passphrase);
        if ("error" in result) {
          sendJson(res, result.status, { unlocked: false, error: result.error });
          return;
        }
        sendJson(res, 200, result);
        return;
      }

      const serverLockMatch = pathname.match(/^\/api\/servers\/([^/]+)\/lock$/);
      if (serverLockMatch && req.method === "POST") {
        const serverId = decodeURIComponent(serverLockMatch[1]);
        const token = extractVaultToken(req, url, getConfiguredApiToken());
        const result = servers.lockServer(serverId, token);
        if (!result) {
          sendJson(res, 404, { error: `Server not found: ${serverId}` });
          return;
        }
        sendJson(res, 200, result);
        return;
      }

      const serverItemsMatch = pathname.match(/^\/api\/servers\/([^/]+)\/items$/);
      if (serverItemsMatch && req.method === "POST") {
        if (!requireWriteApiToken(req, res)) return;
        const serverId = decodeURIComponent(serverItemsMatch[1]);
        const token = extractVaultToken(req, url, getConfiguredApiToken());
        const body = await readJsonBody(req);
        const result = await servers.addItemToServer(
          serverId,
          {
            kind:
              body.kind === "track" || body.kind === "video" || body.kind === "custom"
                ? body.kind
                : undefined,
            trackId: typeof body.trackId === "string" ? body.trackId : undefined,
            videoSourceSig: typeof body.videoSourceSig === "string" ? body.videoSourceSig : undefined,
            title: typeof body.title === "string" ? body.title : undefined,
            artist: typeof body.artist === "string" ? body.artist : undefined,
            streamUrl: typeof body.streamUrl === "string" ? body.streamUrl : undefined,
            mimeType: typeof body.mimeType === "string" ? body.mimeType : undefined,
            durationSec: typeof body.durationSec === "number" ? body.durationSec : undefined,
            sizeBytes: typeof body.sizeBytes === "number" ? body.sizeBytes : undefined,
            notes: typeof body.notes === "string" ? body.notes : undefined,
            addedBy: typeof body.addedBy === "string" ? body.addedBy : undefined,
            passphrase: typeof body.passphrase === "string" ? body.passphrase : undefined
          },
          token
        );
        if ("error" in result) {
          sendJson(res, result.status, { error: result.error });
          return;
        }
        sendJson(res, 201, result);
        return;
      }

      const serverDetailMatch = pathname.match(/^\/api\/servers\/([^/]+)$/);
      if (serverDetailMatch && req.method === "GET") {
        const serverId = decodeURIComponent(serverDetailMatch[1]);
        const token = extractVaultToken(req, url, getConfiguredApiToken());
        const detail = await servers.getServerDetail(serverId, token);
        if (!detail) {
          sendJson(res, 404, { error: `Server not found: ${serverId}` });
          return;
        }
        sendJson(res, 200, detail);
        return;
      }

      if (pathname.startsWith("/api/")) {
        sendJson(res, 404, { error: `API route not found: ${pathname}` });
        return;
      }

      // 3. Static web/dist SPA fallback
      if (tryServeStaticSpa(req, res, pathname, options.webDistDir)) {
        return;
      }

      // Helpful fallback HTML when web/dist is not yet built
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>iqlex</title></head><body style="font-family:system-ui;background:#0b0c10;color:#e5e7eb;padding:32px;"><h1>iqlex Media Server (Local Backend Ready)</h1><p>API endpoints are live on /api/* and OpenSubsonic is live on /rest/*. Build web/dist to serve the full UI here.</p><ul><li><a style="color:#60a5fa" href="/api/library">/api/library</a></li><li><a style="color:#60a5fa" href="/api/videos">/api/videos</a></li><li><a style="color:#60a5fa" href="/api/audit">/api/audit</a></li><li><a style="color:#60a5fa" href="/rest/ping?f=json">/rest/ping?f=json</a></li></ul></body></html>`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Internal server error";
      const status = message === "Invalid JSON body" ? 400 : 500;
      if (!res.headersSent) {
        sendJson(res, status, { error: message });
      } else {
        res.end();
      }
    }
  });

  return { server, store, iqSync, servers };
}
