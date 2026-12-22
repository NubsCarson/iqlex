import crypto from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type {
  EncryptedBlobPreview,
  EncryptedVaultProof,
  PlexServerItemView,
  PlexServerMode,
  PlexServerView,
  ServerDetailResponse,
  ServersListResponse,
  ServerUnlockResponse
} from "../shared/types.js";
import type { CatalogStore } from "./catalog.js";
import { isExcludedContent, sanitizeAsciiDashes } from "./catalog.js";
import type { IqSyncService } from "./iq-sync.js";
import { parseBooleanEnv } from "./security.js";
import { parseByteRangeHeader, streamAudioFileWithRanges } from "./streaming.js";

export const DEMO_FAMILY_VAULT_ID = "srv_family_vault";
export const DEMO_FAMILY_PASSPHRASE = "solana-family-2026";
export const GLOBAL_PUBLIC_SERVER_ID = "srv_global_public";

const PBKDF2_ITERATIONS = 120_000;
const KEY_LEN_BYTES = 32; // AES-256

interface PlainServerItemRecord {
  id: string;
  kind: "track" | "video" | "custom";
  title: string;
  artist: string;
  collectionName: string | null;
  sourceTrackId: string | null;
  sourceVideoSig: string | null;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  poster: string | null;
  notes: string | null;
  playable: boolean;
  externalStreamUrl: string | null;
  addedAt: string;
  addedBy: string;
}

interface EncryptedItemDiskRecord {
  id: string;
  cipher: "aes-256-gcm";
  metaIvHex: string;
  metaAuthTagHex: string;
  metaCiphertextB64: string;
  payloadIvHex: string;
  payloadAuthTagHex: string;
  payloadCiphertextB64: string;
  encryptedPayloadBytes: number;
  addedAt: string;
}

interface EncryptedVaultEnvelope {
  cipher: "aes-256-gcm";
  kdf: "pbkdf2-sha256";
  iterations: number;
  saltHex: string;
  keyWrapIvHex: string;
  keyWrapTagHex: string;
  wrappedDekB64: string;
  items: EncryptedItemDiskRecord[];
}

interface StoredPlexServer {
  id: string;
  name: string;
  description: string;
  mode: PlexServerMode;
  owner: string;
  createdAt: string;
  updatedAt: string;
  isPreseeded: boolean;
  demoPassphraseHint: string | null;
  items: PlainServerItemRecord[];
  vault: EncryptedVaultEnvelope | null;
}

interface PersistedServersFile {
  schemaVersion: 1;
  servers: StoredPlexServer[];
}

interface UnlockedSession {
  serverId: string;
  dek: Buffer;
  createdAt: number;
}

export function deriveKekFromPassphrase(passphrase: string, salt: Buffer, iterations = PBKDF2_ITERATIONS): Buffer {
  return crypto.pbkdf2Sync(passphrase, salt, iterations, KEY_LEN_BYTES, "sha256");
}

export function aesGcmEncrypt(key: Buffer, plaintext: Buffer, aad?: string): {
  iv: Buffer;
  authTag: Buffer;
  ciphertext: Buffer;
} {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  if (aad) cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return { iv, authTag, ciphertext };
}

export function aesGcmDecrypt(
  key: Buffer,
  iv: Buffer,
  authTag: Buffer,
  ciphertext: Buffer,
  aad?: string
): Buffer {
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  if (aad) decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function createEncryptedVaultEnvelope(serverId: string, passphrase: string): {
  envelope: EncryptedVaultEnvelope;
  dek: Buffer;
} {
  const salt = crypto.randomBytes(16);
  const kek = deriveKekFromPassphrase(passphrase, salt, PBKDF2_ITERATIONS);
  const dek = crypto.randomBytes(KEY_LEN_BYTES);
  const wrapped = aesGcmEncrypt(kek, dek, `iqlex-vault-dek:${serverId}`);

  return {
    dek,
    envelope: {
      cipher: "aes-256-gcm",
      kdf: "pbkdf2-sha256",
      iterations: PBKDF2_ITERATIONS,
      saltHex: salt.toString("hex"),
      keyWrapIvHex: wrapped.iv.toString("hex"),
      keyWrapTagHex: wrapped.authTag.toString("hex"),
      wrappedDekB64: wrapped.ciphertext.toString("base64"),
      items: []
    }
  };
}

function unwrapVaultDek(serverId: string, vault: EncryptedVaultEnvelope, passphrase: string): Buffer | null {
  const salt = Buffer.from(vault.saltHex, "hex");
  const kek = deriveKekFromPassphrase(passphrase, salt, vault.iterations);
  const iv = Buffer.from(vault.keyWrapIvHex, "hex");
  const tag = Buffer.from(vault.keyWrapTagHex, "hex");
  const wrappedDek = Buffer.from(vault.wrappedDekB64, "base64");
  for (const prefix of ["iqlex-vault-dek", "iq-plex-vault-dek"]) {
    try {
      return aesGcmDecrypt(kek, iv, tag, wrappedDek, `${prefix}:${serverId}`);
    } catch {
      // try legacy AAD prefix
    }
  }
  return null;
}

function encryptVaultItem(
  serverId: string,
  dek: Buffer,
  metadata: PlainServerItemRecord,
  payloadBytes: Buffer
): EncryptedItemDiskRecord {
  const metaBuf = Buffer.from(JSON.stringify(metadata), "utf8");
  const encMeta = aesGcmEncrypt(dek, metaBuf, `iqlex-item-meta:${serverId}:${metadata.id}`);
  const encPayload = aesGcmEncrypt(dek, payloadBytes, `iqlex-item-payload:${serverId}:${metadata.id}`);

  return {
    id: metadata.id,
    cipher: "aes-256-gcm",
    metaIvHex: encMeta.iv.toString("hex"),
    metaAuthTagHex: encMeta.authTag.toString("hex"),
    metaCiphertextB64: encMeta.ciphertext.toString("base64"),
    payloadIvHex: encPayload.iv.toString("hex"),
    payloadAuthTagHex: encPayload.authTag.toString("hex"),
    payloadCiphertextB64: encPayload.ciphertext.toString("base64"),
    encryptedPayloadBytes: encPayload.ciphertext.length,
    addedAt: metadata.addedAt
  };
}

function decryptVaultItemMetadata(
  serverId: string,
  dek: Buffer,
  record: EncryptedItemDiskRecord
): PlainServerItemRecord {
  const iv = Buffer.from(record.metaIvHex, "hex");
  const tag = Buffer.from(record.metaAuthTagHex, "hex");
  const ct = Buffer.from(record.metaCiphertextB64, "base64");
  let lastErr: unknown;
  for (const prefix of ["iqlex-item-meta", "iq-plex-item-meta"]) {
    try {
      const plain = aesGcmDecrypt(dek, iv, tag, ct, `${prefix}:${serverId}:${record.id}`);
      return JSON.parse(plain.toString("utf8")) as PlainServerItemRecord;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

function decryptVaultItemPayload(
  serverId: string,
  dek: Buffer,
  record: EncryptedItemDiskRecord
): Buffer {
  const iv = Buffer.from(record.payloadIvHex, "hex");
  const tag = Buffer.from(record.payloadAuthTagHex, "hex");
  const ct = Buffer.from(record.payloadCiphertextB64, "base64");
  let lastErr: unknown;
  for (const prefix of ["iqlex-item-payload", "iq-plex-item-payload"]) {
    try {
      return aesGcmDecrypt(dek, iv, tag, ct, `${prefix}:${serverId}:${record.id}`);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

function makeSampleHex(b64: string, maxBytes = 24): string {
  return Buffer.from(b64, "base64").subarray(0, maxBytes).toString("hex");
}

function buildVaultProof(vault: EncryptedVaultEnvelope): EncryptedVaultProof {
  const items: EncryptedBlobPreview[] = vault.items.map((item) => ({
    itemId: item.id,
    cipher: item.cipher,
    kdf: vault.kdf,
    iterations: vault.iterations,
    ivHex: item.payloadIvHex,
    authTagHex: item.payloadAuthTagHex,
    metadataCiphertextSampleHex: makeSampleHex(item.metaCiphertextB64, 24),
    payloadCiphertextSampleHex: makeSampleHex(item.payloadCiphertextB64, 32),
    encryptedPayloadBytes: item.encryptedPayloadBytes
  }));

  return {
    cipher: vault.cipher,
    kdf: vault.kdf,
    iterations: vault.iterations,
    saltHex: vault.saltHex,
    keyWrapIvHex: vault.keyWrapIvHex,
    keyWrapTagHex: vault.keyWrapTagHex,
    wrappedDekSampleHex: makeSampleHex(vault.wrappedDekB64, 32),
    encryptedItemCount: vault.items.length,
    totalEncryptedBytes: vault.items.reduce((sum, x) => sum + x.encryptedPayloadBytes, 0),
    items
  };
}

export function streamBufferWithRanges(
  req: IncomingMessage,
  res: ServerResponse,
  buf: Buffer,
  mimeType: string,
  extraHeaders: Record<string, string> = {}
): void {
  const totalSize = buf.length;
  const rangeHeader = req.headers.range;
  const isHead = req.method === "HEAD";

  const commonHeaders: Record<string, string | number> = {
    "Content-Type": mimeType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    ...extraHeaders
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
    const slice = buf.subarray(parsed.start, parsed.end + 1);
    res.writeHead(206, {
      ...commonHeaders,
      "Content-Range": `bytes ${parsed.start}-${parsed.end}/${totalSize}`,
      "Content-Length": slice.length
    });
    res.end(isHead ? undefined : slice);
    return;
  }

  res.writeHead(200, {
    ...commonHeaders,
    "Content-Length": totalSize
  });
  res.end(isHead ? undefined : buf);
}

export interface AddServerItemInput {
  kind?: "track" | "video" | "custom";
  trackId?: string;
  videoSourceSig?: string;
  title?: string;
  artist?: string;
  streamUrl?: string;
  mimeType?: string;
  durationSec?: number;
  sizeBytes?: number;
  notes?: string;
  addedBy?: string;
  passphrase?: string;
}

export class PlexServerManager {
  private readonly persistPath: string;
  private readonly store: CatalogStore;
  private readonly iqSync: IqSyncService;
  private readonly baseOrigin: string;
  private readonly explicitPublicMode?: boolean;
  private servers: StoredPlexServer[] = [];
  private readonly unlockedSessions = new Map<string, UnlockedSession>();

  constructor(options: {
    persistPath: string;
    store: CatalogStore;
    iqSync: IqSyncService;
    baseOrigin: string;
    publicMode?: boolean;
  }) {
    this.persistPath = options.persistPath;
    this.store = options.store;
    this.iqSync = options.iqSync;
    this.baseOrigin = options.baseOrigin;
    this.explicitPublicMode = options.publicMode;
    this.loadOrSeed();
  }

  private isPublicMode(): boolean {
    if (this.explicitPublicMode !== undefined) return this.explicitPublicMode;
    return parseBooleanEnv(process.env.IQLEX_PUBLIC_MODE);
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
    const data: PersistedServersFile = {
      schemaVersion: 1,
      servers: this.servers
    };
    fs.writeFileSync(this.persistPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  }

  private loadOrSeed(): void {
    if (fs.existsSync(this.persistPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.persistPath, "utf8")) as PersistedServersFile;
        if (parsed && Array.isArray(parsed.servers) && parsed.servers.length > 0) {
          let migrated = false;
          this.servers = parsed.servers
            .map((srv) => {
              const normalizedMode: PlexServerMode =
                srv.mode === "private_encrypted" ? "private_encrypted" : "public";
              if (srv.mode !== normalizedMode) migrated = true;
              const cleanItems = (srv.items || []).filter(
                (item) =>
                  !isExcludedContent({
                    title: item.title,
                    artist: item.artist,
                    originalFilename: item.notes
                  }) &&
                  (!item.sourceTrackId || Boolean(this.store.getTrackById(item.sourceTrackId)))
              );
              return { ...srv, mode: normalizedMode, items: cleanItems };
            });
          if (migrated) this.save();
          return;
        }
      } catch {
        // Re-seed cleanly if file is malformed
      }
    }

    const now = new Date().toISOString();
    const preEncoded = this.store.getPreEncodedTracks();
    const playable = preEncoded.length > 0 ? preEncoded : this.store.getPlayableTracks();

    // 1. Global Library
    const publicServer: StoredPlexServer = {
      id: GLOBAL_PUBLIC_SERVER_ID,
      name: "Global Library",
      description:
        "Shared community library combining verified movies, music videos, and curated audio tracks.",
      mode: "public",
      owner: "community",
      createdAt: now,
      updatedAt: now,
      isPreseeded: true,
      demoPassphraseHint: null,
      items: playable.slice(0, 6).map((t) => ({
        id: `itm_pub_${t.id}`,
        kind: "track",
        title: t.title,
        artist: t.artist,
        collectionName: t.collectionName,
        sourceTrackId: t.id,
        sourceVideoSig: null,
        mimeType: "audio/mpeg",
        sizeBytes: t.codecs.find((c) => c.codec === "orig")?.sizeBytes || t.sizeBytes,
        durationSec: t.durationSec,
        poster: t.artworkUrl ?? null,
        notes: t.producer ? `Prod. ${t.producer}` : "Shared library pick.",
        playable: true,
        externalStreamUrl: null,
        addedAt: now,
        addedBy: "community"
      })),
      vault: null
    };

    // 2. Private Encrypted Family Vault (REAL AES-256-GCM encrypted metadata + real audio payload!)
    const { envelope: vaultEnvelope, dek } = createEncryptedVaultEnvelope(
      DEMO_FAMILY_VAULT_ID,
      DEMO_FAMILY_PASSPHRASE
    );

    const familySeedTracks = playable.slice(0, 2);
    for (const track of familySeedTracks) {
      const audioFile =
        this.store.resolvePlayableAudioFile(track.id, "opus32") ||
        this.store.resolvePlayableAudioFile(track.id, "opus64") ||
        this.store.resolvePlayableAudioFile(track.id, "orig");
      const rawBytes = audioFile
        ? fs.readFileSync(audioFile.filePath)
        : Buffer.from(`Encrypted family sample for ${track.title}`, "utf8");

      const itemMeta: PlainServerItemRecord = {
        id: `itm_enc_${track.id}`,
        kind: "track",
        title: track.title,
        artist: track.artist,
        collectionName: "Family Vault",
        sourceTrackId: track.id,
        sourceVideoSig: null,
        mimeType: audioFile ? audioFile.mimeType : "audio/webm",
        sizeBytes: rawBytes.length,
        durationSec: track.durationSec,
        poster: track.artworkUrl ?? null,
        notes: "Encrypted end-to-end with AES-256-GCM + PBKDF2-SHA256.",
        playable: true,
        externalStreamUrl: null,
        addedAt: now,
        addedBy: "family-admin"
      };
      vaultEnvelope.items.push(encryptVaultItem(DEMO_FAMILY_VAULT_ID, dek, itemMeta, rawBytes));
    }

    // If no playable tracks exist in test environments, still seed 1 genuine encrypted sample item
    if (vaultEnvelope.items.length === 0) {
      const samplePayload = Buffer.from("iqlex Family Vault encrypted audio payload", "utf8");
      const sampleMeta: PlainServerItemRecord = {
        id: "itm_enc_demo_01",
        kind: "custom",
        title: "Family Archive Memo (Demo)",
        artist: "Family Vault",
        collectionName: "Family Vault",
        sourceTrackId: null,
        sourceVideoSig: null,
        mimeType: "audio/webm",
        sizeBytes: samplePayload.length,
        durationSec: 12,
        poster: null,
        notes: "Encrypted with AES-256-GCM.",
        playable: true,
        externalStreamUrl: null,
        addedAt: now,
        addedBy: "family-admin"
      };
      vaultEnvelope.items.push(encryptVaultItem(DEMO_FAMILY_VAULT_ID, dek, sampleMeta, samplePayload));
    }

    const familyVault: StoredPlexServer = {
      id: DEMO_FAMILY_VAULT_ID,
      name: "Family Vault",
      description:
        "Passphrase-locked private family library. All metadata and audio payloads are stored exclusively as AES-256-GCM ciphertext.",
      mode: "private_encrypted",
      owner: "family",
      createdAt: now,
      updatedAt: now,
      isPreseeded: true,
      demoPassphraseHint: DEMO_FAMILY_PASSPHRASE,
      items: [],
      vault: vaultEnvelope
    };

    this.servers = [publicServer, familyVault];
    this.save();
  }

  private getSessionForToken(serverId: string, token?: string | null): UnlockedSession | null {
    if (!token) return null;
    const sess = this.unlockedSessions.get(token);
    if (!sess || sess.serverId !== serverId) return null;
    return sess;
  }

  private toServerView(server: StoredPlexServer, unlockToken?: string | null): PlexServerView {
    const isEncrypted = server.mode === "private_encrypted";
    const isUnlocked = !isEncrypted || Boolean(this.getSessionForToken(server.id, unlockToken));
    const baseItemCount = isEncrypted
      ? server.vault?.items.length || 0
      : server.mode === "public"
        ? server.items.length + this.iqSync.getCachedVideos().length
        : server.items.length;

    return {
      id: server.id,
      name: server.name,
      description: server.description,
      mode: server.mode,
      owner: server.owner,
      shareUrl: `${this.baseOrigin}/?server=${server.id}`,
      createdAt: server.createdAt,
      updatedAt: server.updatedAt,
      itemCount: baseItemCount,
      isPreseeded: server.isPreseeded,
      encrypted: isEncrypted,
      locked: isEncrypted && !isUnlocked,
      demoPassphraseHint: this.isPublicMode() ? null : server.demoPassphraseHint,
      dryRun: true,
      solSpent: 0
    };
  }

  private toItemView(
    server: StoredPlexServer,
    item: PlainServerItemRecord,
    unlockToken?: string | null
  ): PlexServerItemView {
    const encrypted = server.mode === "private_encrypted";
    let streamUrl: string | null = null;
    if (encrypted) {
      streamUrl = unlockToken
        ? `/api/servers/${server.id}/stream/${item.id}?token=${encodeURIComponent(unlockToken)}`
        : `/api/servers/${server.id}/stream/${item.id}`;
    } else if (item.sourceTrackId && item.playable) {
      streamUrl = `/api/servers/${server.id}/stream/${item.id}`;
    } else if (item.externalStreamUrl) {
      streamUrl = item.externalStreamUrl;
    }

    const resolvedPoster =
      item.poster ||
      (item.sourceTrackId ? this.store.getTrackById(item.sourceTrackId)?.artworkUrl ?? null : null);

    return {
      id: item.id,
      kind: item.kind,
      title: item.title,
      artist: item.artist,
      collectionName: item.collectionName,
      sourceTrackId: item.sourceTrackId,
      sourceVideoSig: item.sourceVideoSig,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
      durationSec: item.durationSec,
      poster: resolvedPoster,
      notes: item.notes,
      playable: item.playable,
      encrypted,
      streamUrl,
      addedAt: item.addedAt,
      addedBy: item.addedBy
    };
  }

  listServers(tokensByServer?: Map<string, string>): ServersListResponse {
    const views = this.servers.map((s) => this.toServerView(s, tokensByServer?.get(s.id)));
    return {
      servers: views,
      counts: {
        public: views.filter((s) => s.mode === "public").length,
        privateEncrypted: views.filter((s) => s.mode === "private_encrypted").length
      }
    };
  }

  async getServerDetail(
    serverId: string,
    unlockToken?: string | null
  ): Promise<ServerDetailResponse | null> {
    const server = this.servers.find((s) => s.id === serverId);
    if (!server) return null;

    if (server.mode === "private_encrypted") {
      const vault = server.vault;
      if (!vault) {
        return {
          server: this.toServerView(server, null),
          items: null,
          encryptedPreview: null
        };
      }
      const encryptedPreview = buildVaultProof(vault);
      const session = this.getSessionForToken(server.id, unlockToken);
      if (!session) {
        // FAIL-CLOSED: locked vault NEVER exposes decrypted item metadata
        return {
          server: this.toServerView(server, null),
          items: null,
          encryptedPreview
        };
      }

      const decryptedItems = vault.items.map((rec) => {
        const meta = decryptVaultItemMetadata(server.id, session.dek, rec);
        return this.toItemView(server, meta, unlockToken);
      });

      return {
        server: this.toServerView(server, unlockToken),
        items: decryptedItems,
        encryptedPreview
      };
    }

    const items: PlexServerItemView[] = server.items.map((item) => this.toItemView(server, item));

    // For Global Public DB, seamlessly include live synced Solana videos as part of the shared catalog
    if (server.mode === "public") {
      const videoRes = await this.iqSync.getVideos();
      const existingSigs = new Set(server.items.map((i) => i.sourceVideoSig).filter(Boolean));
      for (const v of videoRes.videos) {
        if (existingSigs.has(v.sourceSig)) continue;
        items.push({
          id: v.id,
          kind: "video",
          title: v.title,
          artist: v.artist || "Solana IQ Gateway",
          collectionName: "Live Solana On-Chain",
          sourceTrackId: null,
          sourceVideoSig: v.sourceSig,
          mimeType: v.mimeType,
          sizeBytes: v.sizeBytes,
          durationSec: v.durationSec || 180,
          poster: v.poster,
          notes: v.summary,
          playable: true,
          encrypted: false,
          streamUrl: v.streamUrl,
          addedAt: v.blockTime ? new Date(v.blockTime * 1000).toISOString() : server.createdAt,
          addedBy: "solana-mainnet"
        });
      }
    }

    return {
      server: this.toServerView(server, null),
      items,
      encryptedPreview: null
    };
  }

  createServer(input: {
    name: string;
    description?: string;
    mode: PlexServerMode;
    passphrase?: string;
    owner?: string;
  }): { server: PlexServerView; unlockToken?: string; shareUrl: string } | { error: string; status: number } {
    const cleanName = sanitizeAsciiDashes((input.name || "").trim());
    if (!cleanName || cleanName.length < 2) {
      return { error: "Server name must be at least 2 characters.", status: 400 };
    }
    const rawMode = String(input.mode || "public");
    const mode: PlexServerMode | null =
      rawMode === "private_encrypted"
        ? "private_encrypted"
        : rawMode === "public" || rawMode === "personal"
          ? "public"
          : null;
    if (!mode) {
      return { error: `Invalid server mode: ${String(input.mode)}`, status: 400 };
    }

    const now = new Date().toISOString();
    const id = `srv_${crypto.randomBytes(6).toString("hex")}`;

    if (mode === "private_encrypted") {
      const passphrase = (input.passphrase || "").trim();
      if (passphrase.length < 4) {
        return {
          error: "Private encrypted vaults require a passphrase of at least 4 characters.",
          status: 400
        };
      }
      const { envelope, dek } = createEncryptedVaultEnvelope(id, passphrase);
      const created: StoredPlexServer = {
        id,
        name: cleanName,
        description: sanitizeAsciiDashes(
          (input.description || "Private AES-256-GCM encrypted media vault.").trim()
        ),
        mode,
        owner: sanitizeAsciiDashes((input.owner || "local-owner").trim()),
        createdAt: now,
        updatedAt: now,
        isPreseeded: false,
        demoPassphraseHint: null, // User-created vaults NEVER store or leak passphrase hints
        items: [],
        vault: envelope
      };
      this.servers.push(created);
      this.save();

      const unlockToken = `vtk_${crypto.randomBytes(18).toString("hex")}`;
      this.unlockedSessions.set(unlockToken, { serverId: id, dek, createdAt: Date.now() });
      const view = this.toServerView(created, unlockToken);
      return { server: view, unlockToken, shareUrl: view.shareUrl };
    }

    const created: StoredPlexServer = {
      id,
      name: cleanName,
      description: sanitizeAsciiDashes(
        (input.description || "Shared public iqlex media library.").trim()
      ),
      mode,
      owner: sanitizeAsciiDashes((input.owner || "community").trim()),
      createdAt: now,
      updatedAt: now,
      isPreseeded: false,
      demoPassphraseHint: null,
      items: [],
      vault: null
    };
    this.servers.push(created);
    this.save();
    const view = this.toServerView(created, null);
    return { server: view, shareUrl: view.shareUrl };
  }

  unlockServer(
    serverId: string,
    passphrase: string
  ): ServerUnlockResponse | { error: string; status: number } {
    const server = this.servers.find((s) => s.id === serverId);
    if (!server) return { error: `Server not found: ${serverId}`, status: 404 };
    if (server.mode !== "private_encrypted" || !server.vault) {
      return { error: "This server is not an encrypted private vault.", status: 400 };
    }
    if (!passphrase || typeof passphrase !== "string") {
      return { error: "Passphrase is required.", status: 400 };
    }

    const dek = unwrapVaultDek(server.id, server.vault, passphrase);
    if (!dek) {
      return {
        error: "Invalid passphrase (AES-256-GCM key unwrap authentication failed).",
        status: 403
      };
    }

    const unlockToken = `vtk_${crypto.randomBytes(18).toString("hex")}`;
    this.unlockedSessions.set(unlockToken, { serverId: server.id, dek, createdAt: Date.now() });

    const items = server.vault.items.map((rec) => {
      const meta = decryptVaultItemMetadata(server.id, dek, rec);
      return this.toItemView(server, meta, unlockToken);
    });

    return {
      unlocked: true,
      unlockToken,
      server: this.toServerView(server, unlockToken),
      items,
      encryptedPreview: buildVaultProof(server.vault)
    };
  }

  lockServer(serverId: string, unlockToken?: string | null): { locked: true; server: PlexServerView } | null {
    const server = this.servers.find((s) => s.id === serverId);
    if (!server) return null;

    if (unlockToken) {
      this.unlockedSessions.delete(unlockToken);
    } else {
      for (const [tok, sess] of this.unlockedSessions.entries()) {
        if (sess.serverId === serverId) {
          this.unlockedSessions.delete(tok);
        }
      }
    }

    return {
      locked: true,
      server: this.toServerView(server, null)
    };
  }

  async addItemToServer(
    serverId: string,
    input: AddServerItemInput,
    unlockToken?: string | null
  ): Promise<
    | { item: PlexServerItemView; server: PlexServerView; dryRun: true; solSpent: 0 }
    | { error: string; status: number }
  > {
    const server = this.servers.find((s) => s.id === serverId);
    if (!server) return { error: `Server not found: ${serverId}`, status: 404 };

    const now = new Date().toISOString();
    let plainItem: PlainServerItemRecord;
    let payloadBuffer: Buffer | null = null;

    if (input.trackId) {
      const track = this.store.getTrackById(input.trackId);
      if (!track) return { error: `Track not found: ${input.trackId}`, status: 404 };
      const audioFile =
        server.mode === "private_encrypted"
          ? await this.store.resolveOrFetchAudioFile(track.id, "opus32")
          : this.store.resolvePlayableAudioFile(track.id, "orig");
      if (audioFile) {
        payloadBuffer = fs.readFileSync(audioFile.filePath);
      }
      plainItem = {
        id: `itm_${crypto.randomBytes(6).toString("hex")}`,
        kind: "track",
        title: track.title,
        artist: track.artist,
        collectionName: track.collectionName,
        sourceTrackId: track.id,
        sourceVideoSig: null,
        mimeType: audioFile ? audioFile.mimeType : "audio/mpeg",
        sizeBytes: audioFile ? audioFile.sizeBytes : track.sizeBytes,
        durationSec: track.durationSec,
        poster: track.artworkUrl ?? null,
        notes: sanitizeAsciiDashes(input.notes || (track.producer ? `Prod. ${track.producer}` : "")).trim() || null,
        playable: true,
        externalStreamUrl: null,
        addedAt: now,
        addedBy: sanitizeAsciiDashes(input.addedBy || "local-user")
      };
    } else if (input.videoSourceSig) {
      let video = this.iqSync.findMediaByIdOrSig(input.videoSourceSig);
      if (!video) {
        await this.iqSync.getVideos();
        video = this.iqSync.findMediaByIdOrSig(input.videoSourceSig);
      }
      if (!video) return { error: `Video not found: ${input.videoSourceSig}`, status: 404 };
      plainItem = {
        id: `itm_${crypto.randomBytes(6).toString("hex")}`,
        kind: "video",
        title: video.title,
        artist: video.artist || "iqlex Video",
        collectionName: "Movies & MVs",
        sourceTrackId: null,
        sourceVideoSig: video.sourceSig,
        mimeType: video.mimeType,
        sizeBytes: video.sizeBytes,
        durationSec: video.durationSec || 180,
        poster: video.poster,
        notes: sanitizeAsciiDashes(input.notes || video.summary || "").trim() || null,
        playable: true,
        externalStreamUrl: video.streamUrl,
        addedAt: now,
        addedBy: sanitizeAsciiDashes(input.addedBy || "local-user")
      };
    } else {
      const title = sanitizeAsciiDashes((input.title || "").trim());
      if (!title) {
        return { error: "Provide trackId, videoSourceSig, or custom title.", status: 400 };
      }
      const artist = sanitizeAsciiDashes((input.artist || "Local Library").trim());
      if (isExcludedContent({ title, artist })) {
        return { error: "Excluded content cannot be added to a server library.", status: 400 };
      }
      plainItem = {
        id: `itm_${crypto.randomBytes(6).toString("hex")}`,
        kind: input.kind || "custom",
        title,
        artist,
        collectionName: server.name,
        sourceTrackId: null,
        sourceVideoSig: null,
        mimeType: input.mimeType || "audio/webm",
        sizeBytes: input.sizeBytes || 1024,
        durationSec: input.durationSec || 120,
        poster: null,
        notes: input.notes ? sanitizeAsciiDashes(input.notes.trim()) : null,
        playable: Boolean(input.streamUrl) || server.mode === "private_encrypted",
        externalStreamUrl: input.streamUrl || null,
        addedAt: now,
        addedBy: sanitizeAsciiDashes(input.addedBy || "local-user")
      };
    }

    if (server.mode === "private_encrypted") {
      if (!server.vault) return { error: "Vault container missing.", status: 500 };
      let dek: Buffer | null = this.getSessionForToken(server.id, unlockToken)?.dek || null;
      if (!dek && input.passphrase) {
        dek = unwrapVaultDek(server.id, server.vault, input.passphrase);
      }
      if (!dek) {
        return {
          error: "Vault is locked. Unlock with the correct passphrase before adding items.",
          status: 403
        };
      }

      const rawBytes =
        payloadBuffer ||
        Buffer.from(`Encrypted local vault payload for ${plainItem.artist} - ${plainItem.title}`, "utf8");
      plainItem.sizeBytes = rawBytes.length;
      plainItem.playable = true;

      const encRecord = encryptVaultItem(server.id, dek, plainItem, rawBytes);
      server.vault.items.push(encRecord);
      server.updatedAt = now;
      this.save();

      return {
        item: this.toItemView(server, plainItem, unlockToken),
        server: this.toServerView(server, unlockToken),
        dryRun: true,
        solSpent: 0
      };
    }

    server.items.unshift(plainItem);
    server.updatedAt = now;
    this.save();

    return {
      item: this.toItemView(server, plainItem, null),
      server: this.toServerView(server, null),
      dryRun: true,
      solSpent: 0
    };
  }

  async streamServerItem(
    req: IncomingMessage,
    res: ServerResponse,
    serverId: string,
    itemId: string,
    codec?: string,
    unlockToken?: string | null
  ): Promise<{ handled: true } | { error: string; status: number }> {
    const server = this.servers.find((s) => s.id === serverId);
    if (!server) return { error: `Server not found: ${serverId}`, status: 404 };

    if (server.mode === "private_encrypted") {
      if (!server.vault) return { error: "Vault container missing.", status: 500 };
      const session = this.getSessionForToken(server.id, unlockToken);
      if (!session) {
        return {
          error: "Vault is locked. Provide a valid unlock token to decrypt and stream.",
          status: 403
        };
      }
      const encItem = server.vault.items.find((i) => i.id === itemId);
      if (!encItem) return { error: `Encrypted item not found: ${itemId}`, status: 404 };

      const meta = decryptVaultItemMetadata(server.id, session.dek, encItem);
      const plainBytes = decryptVaultItemPayload(server.id, session.dek, encItem);
      streamBufferWithRanges(req, res, plainBytes, meta.mimeType || "audio/webm", {
        "X-Vault-Decrypted": "aes-256-gcm",
        "X-Iqlex-Server": server.id
      });
      return { handled: true };
    }

    const item = server.items.find((i) => i.id === itemId);
    if (!item) return { error: `Item not found: ${itemId}`, status: 404 };

    if (item.sourceTrackId) {
      const audio = await this.store.resolveOrFetchAudioFile(item.sourceTrackId, codec);
      if (audio) {
        streamAudioFileWithRanges(req, res, audio, {
          "X-Iqlex-Server": server.id
        });
        return { handled: true };
      }
    }

    if (item.externalStreamUrl) {
      res.writeHead(302, { Location: item.externalStreamUrl, "Cache-Control": "no-cache" });
      res.end();
      return { handled: true };
    }

    return { error: `Item stream unavailable: ${itemId}`, status: 404 };
  }
}
