import path from "node:path";
import { fileURLToPath } from "node:url";
import { createIqPlexServer } from "./app.js";
import { loadEnvFiles } from "./env.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resolve project root cleanly whether running from server/index.ts (tsx) or dist/server/index.js
const ROOT_DIR = __dirname.endsWith(path.join("dist", "server"))
  ? path.resolve(__dirname, "..", "..")
  : path.resolve(__dirname, "..");

// Load .env then .env.local before reading process.env configuration
loadEnvFiles({ rootDir: ROOT_DIR });

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number.parseInt(process.env.PORT || "4185", 10) || 4185;
const DATA_DIR = (process.env.IQLEX_DATA_DIR || "").trim()
  ? path.resolve((process.env.IQLEX_DATA_DIR || "").trim())
  : path.join(ROOT_DIR, "data");

const { server, store, iqSync } = createIqPlexServer({
  host: HOST,
  port: PORT,
  catalogPath: path.join(DATA_DIR, "seagate-catalog.json"),
  playableDir: path.join(DATA_DIR, "playable"),
  cacheDir: path.join(DATA_DIR, "cache"),
  artDir: path.join(DATA_DIR, "art"),
  videoPostersDir: path.join(DATA_DIR, "video-posters"),
  serversPath: path.join(DATA_DIR, "plex-servers.json"),
  webDistDir: path.join(ROOT_DIR, "web", "dist")
});

server.listen(PORT, HOST, () => {
  const audit = store.getAudit();
  console.log(
    `[iqlex] Local Media Server listening at http://${HOST}:${PORT} (${audit.cleanedTrackCount} cleaned tracks, ${store.getAllTracks().length} playable)`
  );
  console.log(`[iqlex] OpenSubsonic endpoint ready at http://${HOST}:${PORT}/rest/ping?f=json`);
  // Warm video catalog in the background without blocking startup
  iqSync
    .getVideos()
    .then((res) => {
      console.log(
        `[iqlex] Synced ${res.videoCount} verified videos (total assets=${res.totalCount}, staleFallback=${res.staleFallback})`
      );
    })
    .catch(() => {
      console.log("[iqlex] Initial video warm sync deferred.");
    });
});

function shutdown(signal: string): void {
  console.log(`[iqlex] Received ${signal}, shutting down cleanly...`);
  server.close(() => process.exit(0));
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
