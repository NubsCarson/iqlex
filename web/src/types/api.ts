import type {
  ArtistSummary as SharedArtistSummary,
  CatalogTrack as SharedCatalogTrack,
  LibraryOverviewResponse as SharedLibraryOverviewResponse,
  TracksQueryResponse as SharedTracksQueryResponse,
} from '../../../shared/types';

export type {
  AudioCodecId,
  AuditResponse,
  CodecVariantInfo,
  CollectionSlug,
  CollectionSummary,
  EncryptedBlobPreview,
  EncryptedVaultProof,
  OnChainMediaItem,
  OnChainVideosResponse,
  PlexServerItemView,
  PlexServerMode,
  PlexServerView,
  SeagateAuditSummary,
  ServerDetailResponse,
  ServersListResponse,
  ServerUnlockResponse,
  TrackAvailability,
} from '../../../shared/types';

export type CatalogTrack = SharedCatalogTrack & {
  artworkUrl?: string | null;
  year?: number | null;
  album?: string | null;
};

export type ArtistSummary = SharedArtistSummary & {
  artworkUrl?: string | null;
};

export type LibraryOverviewResponse = Omit<
  SharedLibraryOverviewResponse,
  'playableTracks' | 'topArtists'
> & {
  playableTracks: CatalogTrack[];
  topArtists: ArtistSummary[];
};

export type TracksQueryResponse = Omit<
  SharedTracksQueryResponse,
  'tracks' | 'artists'
> & {
  tracks: CatalogTrack[];
  artists: ArtistSummary[];
};

export type NavView = 'home' | 'library' | 'videos' | 'settings' | 'server';

export type ConnectionMode = 'local-server' | 'custom-server' | 'on-chain-static';

export type LibraryTab = 'tracks' | 'artists';

export interface NavigateOptions {
  artist?: string;
  tab?: LibraryTab;
}

export interface SubsonicPingResult {
  ok: boolean;
  status: string;
  version: string;
  serverVersion: string;
  openSubsonic: boolean;
  type: string;
  latencyMs: number;
  checkedAt: string;
  error?: string;
}
