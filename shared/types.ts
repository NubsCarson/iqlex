export type AudioCodecId = "orig" | "opus64" | "opus48" | "opus32";

export type QuoteCodecId = "orig" | "opus96" | "opus64" | "opus48" | "opus32" | "neural6k";

export type CollectionSlug =
  | "nett"
  | "soundcloud"
  | "beats"
  | "underground-vault"
  | "mixes";

export type TrackAvailability = "playable-local" | "local-index" | "on-chain";

export interface CodecVariantInfo {
  codec: AudioCodecId;
  label: string;
  mimeType: string;
  extension: string;
  bitrateKbps: number;
  sizeBytes: number;
  streamUrl: string;
}

export interface CatalogTrack {
  id: string;
  title: string;
  artist: string;
  producer: string | null;
  featuredArtists: string[];
  collection: CollectionSlug;
  collectionName: string;
  originalFilename: string;
  relativePath: string;
  sizeBytes: number;
  durationSec: number;
  estimatedBitrateKbps: number;
  isMix: boolean;
  playable: boolean;
  availability: TrackAvailability;
  playableSlug: string | null;
  codecs: CodecVariantInfo[];
  defaultStreamUrl: string | null;
  tags: string[];
  artworkUrl?: string | null;
  year?: number | null;
  album?: string | null;
}

export interface CollectionSummary {
  slug: CollectionSlug;
  name: string;
  description: string;
  trackCount: number;
  playableCount: number;
  totalSizeBytes: number;
  totalDurationSec: number;
  topArtists: string[];
}

export interface ArtistSummary {
  name: string;
  trackCount: number;
  playableCount: number;
  totalSizeBytes: number;
  collections: CollectionSlug[];
  artworkUrl?: string | null;
}

export interface ExcludedFileEntry {
  filename: string;
  relativePath: string;
  extension: string;
  sizeBytes: number;
  reason:
    | "non-mp3-personal"
    | "name-pattern-duplicate"
    | "exact-size-hash-duplicate"
    | "exact-audio-hash-duplicate"
    | "cross-folder-filename-duplicate"
    | "normalized-title-duplicate";
  duplicateOf?: string;
}

export interface SeagateAuditSummary {
  sourceHost: string;
  sourceRoot: string;
  readOnlyVerified: boolean;
  scannedAt: string;
  totalRawFiles: number;
  totalRawBytes: number;
  totalMp3Files: number;
  excludedPersonalCount: number;
  excludedPersonalBytes: number;
  excludedByExtension: Record<string, number>;
  deduplicatedNamePatternCount: number;
  deduplicatedExactCount: number;
  totalDeduplicatedCount: number;
  totalDeduplicatedBytes: number;
  mixesCount: number;
  mixesBytes: number;
  cleanedTrackCount: number;
  cleanedTotalBytes: number;
  cleanedTotalDurationSec: number;
  playableTrackCount: number;
  playableEncodesCount: number;
  sampleExcludedPersonal: ExcludedFileEntry[];
  sampleDuplicates: ExcludedFileEntry[];
  sampleMixes: Array<{
    id: string;
    title: string;
    artist: string;
    sizeBytes: number;
    durationSec: number;
  }>;
}

export interface SeagateCatalogFile {
  schemaVersion: 1;
  generatedAt: string;
  audit: SeagateAuditSummary;
  collections: CollectionSummary[];
  tracks: CatalogTrack[];
}

export interface OnChainMediaItem {
  id: string;
  sourceSig: string;
  title: string;
  rawName: string;
  artist: string | null;
  category: "video" | "audio" | "models" | "application" | "other";
  mimeType: string;
  sizeBytes: number;
  durationSec: number | null;
  resolution: number | null;
  poster: string | null;
  summary: string | null;
  sha256: string | null;
  infoHash: string | null;
  pieceLength: number | null;
  manifestVersion: number | null;
  signer: string | null;
  blockTime: number | null;
  foreverMagnetTx: string | null;
  soltubeTx: string | null;
  sources: Array<"forever-magnet" | "soltube">;
  streamUrl: string;
  solscanUrl: string;
  foreverMagnetUrl: string | null;
  featured: boolean;
}

export interface OnChainVideosResponse {
  syncedAt: string;
  cached: boolean;
  staleFallback: boolean;
  ttlSeconds: number;
  totalCount: number;
  videoCount: number;
  featured: OnChainMediaItem | null;
  videos: OnChainMediaItem[];
  otherAssetsCount: number;
  boards: {
    foreverMagnet: string;
    soltube: string;
  };
}

export interface LibraryOverviewResponse {
  server: {
    name: string;
    version: string;
    host: string;
    port: number;
    mode: "local-only" | "on-chain-static";
    solSpent: 0;
  };
  stats: {
    cleanedTracks: number;
    playableTracks: number;
    collections: number;
    artists: number;
    mixes: number;
    onChainVideos: number;
    cleanedTotalBytes: number;
    cleanedTotalDurationSec: number;
    excludedPersonalFiles: number;
    deduplicatedFiles: number;
  };
  featuredVideo: OnChainMediaItem | null;
  onChainVideosPreview: OnChainMediaItem[];
  playableTracks: CatalogTrack[];
  collections: CollectionSummary[];
  topArtists: ArtistSummary[];
  subsonic: {
    baseUrl: string;
    pingUrl: string;
    apiVersion: string;
    serverVersion: string;
    openSubsonic: boolean;
    authMode: string;
    compatibleClients: string[];
  };
}

export interface TracksQueryResponse {
  total: number;
  offset: number;
  limit: number;
  filters: {
    q: string;
    collection: string;
    artist: string;
    playableOnly: boolean;
    mixesOnly: boolean;
    sort?: string;
  };
  tracks: CatalogTrack[];
  collections: CollectionSummary[];
  artists: ArtistSummary[];
}

export interface CodecQuoteTier {
  codec: QuoteCodecId;
  label: string;
  bitrateKbps: number;
  container: string;
  mimeType: string;
  experimental: boolean;
  estimatedBytes: number;
  estimatedMiB: number;
  chunkCount: number;
  solCost: number;
  usdEstimate: number;
  savingsPercent: number;
  savingsSol: number;
  usesMeasuredBytes: boolean;
  notes: string;
}

export interface ForeverMagnetV7ManifestPreview {
  version: 7;
  name: string;
  bytes: number;
  mime: string;
  sha256: string;
  sourceSig: string;
  category: "audio" | "collection";
  summary: string;
  codec: QuoteCodecId;
  dryRun: true;
  torrent: {
    info_hash: string;
    piece_length: number;
    piece_count: number;
  };
}

export interface InscribeQuoteResponse {
  dryRun: true;
  solSpent: 0;
  broadcast: false;
  warning: string;
  scope: "track" | "collection" | "library" | "custom";
  targetId: string;
  targetName: string;
  trackCount: number;
  totalDurationSec: number;
  originalBytes: number;
  selectedCodec: QuoteCodecId;
  pricing: {
    solPerMiB: number;
    chunkSizeBytes: number;
    solUsdReference: number;
    programId: string;
  };
  selectedTier: CodecQuoteTier;
  tiers: CodecQuoteTier[];
  manifestPreview: ForeverMagnetV7ManifestPreview;
}

export interface AuditResponse {
  audit: SeagateAuditSummary;
  collections: CollectionSummary[];
  codecComparisonLibrary: InscribeQuoteResponse;
}

export type PlexServerMode = "public" | "private_encrypted";

export interface EncryptedBlobPreview {
  itemId: string;
  cipher: "aes-256-gcm";
  kdf: "pbkdf2-sha256";
  iterations: number;
  ivHex: string;
  authTagHex: string;
  metadataCiphertextSampleHex: string;
  payloadCiphertextSampleHex: string;
  encryptedPayloadBytes: number;
}

export interface EncryptedVaultProof {
  cipher: "aes-256-gcm";
  kdf: "pbkdf2-sha256";
  iterations: number;
  saltHex: string;
  keyWrapIvHex: string;
  keyWrapTagHex: string;
  wrappedDekSampleHex: string;
  encryptedItemCount: number;
  totalEncryptedBytes: number;
  items: EncryptedBlobPreview[];
}

export interface PlexServerItemView {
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
  encrypted: boolean;
  streamUrl: string | null;
  addedAt: string;
  addedBy: string;
}

export interface PlexServerView {
  id: string;
  name: string;
  description: string;
  mode: PlexServerMode;
  owner: string;
  shareUrl: string;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
  isPreseeded: boolean;
  encrypted: boolean;
  locked: boolean;
  demoPassphraseHint: string | null;
  dryRun: true;
  solSpent: 0;
}

export interface ServersListResponse {
  servers: PlexServerView[];
  counts: {
    public: number;
    privateEncrypted: number;
  };
}

export interface ServerDetailResponse {
  server: PlexServerView;
  items: PlexServerItemView[] | null;
  encryptedPreview: EncryptedVaultProof | null;
}

export interface ServerUnlockResponse {
  unlocked: true;
  unlockToken: string;
  server: PlexServerView;
  items: PlexServerItemView[];
  encryptedPreview: EncryptedVaultProof;
}

