# iqlex

Live site (Static On-Chain IQ Mode): **https://nubscarson.github.io/iqlex/**

Hybrid on-chain and self-hosted media server with a Plex-inspired web UI, 100% static IQ Git Pages mode, HTTP 206 byte-range streaming, OpenSubsonic API compatibility, and AES-256-GCM passphrase-locked private vaults.

Zero runtime npm dependencies on the backend. Works out of the box either as a static web app (no backend required) or as a self-hosted local/Docker media server.

## Modes of Operation

### 1. IQ Git Pages / GitHub Pages (Static On-Chain Mode, Zero Backend Required)

Try it live at **https://nubscarson.github.io/iqlex/** (automatically tested, built, and deployed via [`.github/workflows/pages.yml`](.github/workflows/pages.yml) on push to `main`).

Build a 100% static bundle with relative asset paths (`base: './'`):

```bash
npm run build:pages
```

Deploy `web/dist/` to GitHub Pages, IQ Git Pages, or any static host:

- Automatically detects static hosting (`VITE_STATIC_PAGES=1` or no reachable `/api/health` backend) and enters **On-Chain IQ Mode**.
- Fetches live verified SolTube on-chain videos directly from `https://gateway.solanainternet.com` with automatic failover to `https://gateway.iqlabs.dev` using table PDA `DUBycn9gVgKcptCKSWmVAUjBRuaVW9T5h8ja6ZsAouXz`, and streams directly from `/media/<sig>` with gateway failover.
- Open **Settings -> Server Connection** at any time to optionally connect your own self-hosted `iqlex` server URL (persisted in `localStorage`) and unlock your personal music library, encrypted vaults, and OpenSubsonic endpoints, just like Plex Web or Jellyfin Web.

### 2. Self-Hosted Docker Mode

Mount your music folder read-only at `/music` and persist server state in `/data`:

```bash
mkdir -p music
# Copy or mount your music library into ./music
docker compose up --build -d
```

Or run directly with `docker run`:

```bash
docker build -t iqlex .
docker run -d --name iqlex \
  -p 4185:4185 \
  -v ~/Music:/music:ro \
  -v iqlex_data:/data \
  -e IQLEX_PUBLIC_MODE=false \
  iqlex
```

Open `http://127.0.0.1:4185` in your browser, or verify health at `http://127.0.0.1:4185/api/health`.

### 3. Self-Hosted Local Node Mode

Requires Node.js 22+ (and optional `ffmpeg` / `python3` + Pillow for ID3 artwork extraction).

```bash
# 1. Install backend and web UI dependencies
npm install
npm --prefix web install

# 2. Configure optional local environment overrides
cp .env.example .env.local

# 3. Build backend and web UI
npm run build
npm --prefix web run build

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
npm --prefix web run dev
```

To index a local music folder into a deduplicated catalog with extracted ID3 metadata and cover art:

```bash
npm run build
IQLEX_MEDIA_DIR=/path/to/your/music npm run scan
```

## OpenSubsonic Clients

Point any Subsonic or OpenSubsonic client to your self-hosted server URL (most apps append `/rest` automatically):

| Client | Platform | Server URL | Notes |
| --- | --- | --- | --- |
| **Symfonium** | Android | `http://<host>:4185` | Enable "Prefer OpenSubsonic extensions" |
| **Amperfy** | iOS / macOS | `http://<host>:4185` | Supports CarPlay and Lock Screen controls |
| **Finamp / Substreamer** | iOS / Android / Desktop | `http://<host>:4185/rest` | Standard OpenSubsonic v1.16.1 endpoints |
| **VLC** | Desktop / Mobile / TV | `http://<host>:4185/api/stream/<trackId>` | Direct HTTP 206 byte-range playback |

When `IQLEX_SUBSONIC_USER` and `IQLEX_SUBSONIC_PASS` are unset, localhost access is open by default. When configured, standard Subsonic plaintext (`p`), hex-encoded (`p=enc:...`), and salted MD5 (`t` + `s`) authentication is enforced.

## 2-Mode Servers & Security Model

- **Shared Libraries (`public`)**: Community catalog combining local picks and synced on-chain media.
- **Private Encrypted Vaults (`private_encrypted`)**: Random 16-byte salt + 256-bit DEK wrapped via PBKDF2-SHA256 (`120,000` iterations) and AES-256-GCM. Metadata and media payloads are stored as ciphertext on disk and fail closed with HTTP `403` on wrong passphrases.
- **Hardening**: Security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: SAMEORIGIN`), constant-time `IQLEX_API_TOKEN` write auth, per-IP sliding-window write rate limiting (`IQLEX_WRITE_RPM`), symlink/path traversal containment, and a non-root production container (`USER node`).

## Environment Variables

`server/env.ts` loads `.env` then `.env.local` at startup without overriding existing shell variables.

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind address (`0.0.0.0` in Docker or for LAN access) |
| `PORT` | `4185` | HTTP listen port |
| `IQ_GATEWAY_URL` | `https://gateway.solanainternet.com` | Primary IQ Gateway base URL (automatic failover to `https://gateway.iqlabs.dev`) |
| `IQLEX_DATA_DIR` | `./data` (`/data` in Docker) | Persistent directory for catalog JSON, cache, artwork, and vaults |
| `IQLEX_MEDIA_DIR` | *(empty)* (`/music` in Docker) | Local music directory for auto-scan and HTTP 206 streaming |
| `IQLEX_VIDEO_DIR` | *(empty)* | Optional local H.264 MP4 directory; empty streams remote gateway videos |
| `IQLEX_SSH_HOST` | *(empty)* | Optional read-only SSH media host (disabled when empty) |
| `IQLEX_SSH_ROOT` | *(empty)* | Optional remote media root path on `IQLEX_SSH_HOST` |
| `IQLEX_EXCLUDE_REGEX` | *(empty)* | Optional case-insensitive regex to exclude matching files during scans |
| `IQLEX_API_TOKEN` | *(empty)* | Optional `Bearer` / `X-API-Token` secret for `POST` write endpoints |
| `IQLEX_SUBSONIC_USER` | *(empty)* | Optional OpenSubsonic username for `/rest/*` |
| `IQLEX_SUBSONIC_PASS` | *(empty)* | Optional OpenSubsonic password for `/rest/*` |
| `IQLEX_PUBLIC_MODE` | `false` | When `true`, suppresses `demoPassphraseHint` from API responses |
| `IQLEX_WRITE_RPM` | `60` | Per-IP sliding-window rate limit (req/min) on `POST /api/*` |
| `IQLEX_TRUST_PROXY` | `false` | Set `true` only behind a trusted reverse proxy to honor `X-Forwarded-For` |

## License

Released under the [MIT License](LICENSE).
