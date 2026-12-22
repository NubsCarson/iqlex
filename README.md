# iqlex

Self-hosted local and on-chain media server with a Plex-inspired web UI, HTTP 206 byte-range streaming, OpenSubsonic API compatibility, and AES-256-GCM passphrase-locked private vaults.

Zero runtime npm dependencies on the backend. Boots cleanly out of the box with or without a pre-scanned local music folder.

## Features

- **Local Media Streaming (HTTP 206)**: Point `IQLEX_MEDIA_DIR` at any local folder (or mount `-v ~/Music:/media:ro` in Docker) to index and stream MP3, FLAC, M4A, OGG, Opus, and WebM tracks directly with range seeking.
- **OpenSubsonic v1.16.1 API (`/rest/*`)**: Connect Symfonium, Amperfy, Finamp, Substreamer, or VLC directly to your server with JSON/XML responses, album artwork, search, playlists, and optional standard Subsonic auth.
- **Verified On-Chain Video Streaming**: Syncs public Solana IQ gateway video catalogs (Forever Magnet and SolTube) and streams verified remote gateway videos cleanly even on a fresh clone with zero local MP4 files.
- **2-Mode Media Servers**:
  - **Shared Library (`public`)**: Open community catalog combining local picks and synced on-chain media.
  - **Private Vault (`private_encrypted`)**: Fail-closed passphrase-locked vaults using PBKDF2-SHA256 (120,000 iterations) key wrapping and AES-256-GCM authenticated encryption for both metadata and media payloads, plus a browser WebCrypto helper (`web/src/lib/vault-crypto.ts`) for client-side zero-knowledge operations.
- **Dry-Run Inscription Quotes**: Local-only cost estimator for Solana Code-In chunking across MP3, Opus 96/64/48/32 kbps, and neural tiers (zero transactions broadcast, 0 SOL spent).

## Docker Quickstart

Mount your music folder read-only at `/media` and persist server state in the `iqlex_data` volume:

```bash
mkdir -p media
# Copy or mount your music library into ./media
docker compose up --build -d
```

Or run directly with `docker run`:

```bash
docker build -t iqlex .
docker run -d --name iqlex \
  -p 4185:4185 \
  -v ~/Music:/media:ro \
  -v iqlex_data:/app/data \
  -e IQLEX_PUBLIC_MODE=false \
  iqlex
```

Open `http://127.0.0.1:4185` in your browser, or verify health at `http://127.0.0.1:4185/api/health`.

## Local Development

Requires Node.js 22+ (and optional `ffmpeg` / `python3` + Pillow for ID3 artwork extraction).

```bash
# 1. Install backend and web UI dependencies
npm install
cd web && npm install && cd ..

# 2. Configure optional local environment overrides
cp .env.example .env.local

# 3. Build backend and web UI
npm run build
cd web && npm run typecheck && npm run build && cd ..

# 4. Run tests
npm test

# 5. Start the server (defaults to http://127.0.0.1:4185)
npm start
```

For hot-reload development:

```bash
# Terminal 1: backend API + OpenSubsonic
npm run dev

# Terminal 2: Vite frontend dev server
cd web && npm run dev
```

### Scanning a Local Music Folder

If `data/seagate-catalog.json` does not exist yet and `IQLEX_MEDIA_DIR` is set, iqlex automatically indexes your mounted folder on startup.

To generate a persistent deduplicated catalog with extracted ID3 metadata and normalized cover artwork:

```bash
npm run build
IQLEX_MEDIA_DIR=/path/to/your/music npm run scan
```

## OpenSubsonic Clients

Point any Subsonic or OpenSubsonic client to your server URL (most apps append `/rest` automatically):

| Client | Platform | Server URL | Notes |
| --- | --- | --- | --- |
| **Symfonium** | Android | `http://<host>:4185` | Enable "Prefer OpenSubsonic extensions" |
| **Amperfy** | iOS / macOS | `http://<host>:4185` | Supports CarPlay and Lock Screen controls |
| **Finamp / Substreamer** | iOS / Android / Desktop | `http://<host>:4185/rest` | Standard OpenSubsonic v1.16.1 endpoints |
| **VLC** | Desktop / Mobile / TV | `http://<host>:4185/api/stream/<trackId>` | Direct HTTP 206 byte-range playback |

When `IQLEX_SUBSONIC_USER` and `IQLEX_SUBSONIC_PASS` are unset, localhost access is zero-config open (any username/password works). When configured, standard Subsonic plaintext (`p`), hex-encoded (`p=enc:...`), and salted MD5 token (`t` + `s`) authentication is enforced.

## 2-Mode Servers: Shared and Encrypted

- **Shared Libraries (`public`)**: Anyone with access to the server can browse, play, and add tracks or videos.
- **Private Encrypted Vaults (`private_encrypted`)**:
  - Each vault generates a random 16-byte salt and random 256-bit Data Encryption Key (DEK).
  - The passphrase derives a 256-bit Key Encryption Key (KEK) via PBKDF2-SHA256 (`120,000` iterations) which wraps the DEK with AES-256-GCM and AAD binding.
  - Every item's metadata JSON and raw media payload are individually encrypted with AES-256-GCM and unique 12-byte IVs before touching disk.
  - Locked vaults fail closed: `GET /api/servers/:id` returns `items: null` and ciphertext proofs only, and wrong passphrases return HTTP `403`.

## Environment Variables

`server/env.ts` loads `.env` followed by `.env.local` at startup without overriding existing shell environment variables.

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind address (`0.0.0.0` in Docker or for LAN access) |
| `PORT` | `4185` | HTTP listen port |
| `IQLEX_MEDIA_DIR` | *(empty)* | Local music directory for auto-scan and direct HTTP 206 streaming |
| `IQLEX_VIDEO_DIR` | *(empty)* | Optional local directory of H.264 MP4 files; empty streams remote gateway videos |
| `IQLEX_SSH_HOST` | *(empty)* | Optional read-only SSH media host; disabled when empty |
| `IQLEX_SSH_ROOT` | *(empty)* | Optional remote media root path on `IQLEX_SSH_HOST` |
| `IQLEX_EXCLUDE_REGEX` | *(empty)* | Optional case-insensitive regex to exclude matching files during scans |
| `IQLEX_API_TOKEN` | *(empty)* | When set, requires `Authorization: Bearer <token>` or `X-API-Token: <token>` on write routes (`POST /api/servers`, `POST /api/servers/:id/items`, `POST /api/videos/refresh`) |
| `IQLEX_SUBSONIC_USER` | *(empty)* | Optional OpenSubsonic username for `/rest/*` |
| `IQLEX_SUBSONIC_PASS` | *(empty)* | Optional OpenSubsonic password for `/rest/*` |
| `IQLEX_PUBLIC_MODE` | `false` | When `true`, suppresses `demoPassphraseHint` from all API responses |
| `IQLEX_WRITE_RPM` | `60` | Per-IP sliding-window rate limit (requests per minute) on `POST /api/*` |
| `IQLEX_TRUST_PROXY` | `false` | Set `true` only behind a trusted reverse proxy to honor `X-Forwarded-For` |

## Security Model

- **HTTP Security Headers**: Every response sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `X-Frame-Options: SAMEORIGIN`.
- **Optional Fail-Closed Authentication**:
  - `IQLEX_API_TOKEN` uses constant-time `crypto.timingSafeEqual` verification and returns HTTP `401` when missing or invalid.
  - `IQLEX_SUBSONIC_USER` + `IQLEX_SUBSONIC_PASS` fail closed if either variable is configured, returning standard Subsonic error code `40` ("Wrong username or password") on invalid credentials.
  - `IQLEX_PUBLIC_MODE=true` ensures demo vault passphrase hints are never exposed in public deployments.
- **Write Rate Limiting**: All `POST /api/*` endpoints enforce an in-memory sliding-window per-IP rate limiter (`IQLEX_WRITE_RPM`, default `60`/min) returning HTTP `429` with a `Retry-After` header.
- **Path Traversal & Symlink Containment**: All local audio, artwork, poster, and static SPA file resolvers reject `..`, null bytes, control characters, drive prefixes, disallowed file extensions, and symlinks that escape the configured root directory.
- **Non-Root Container**: The production Docker image runs as the unprivileged `node` user with a built-in `/api/health` healthcheck.

## License

Released under the [MIT License](LICENSE).
