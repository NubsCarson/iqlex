import {
  DEFAULT_IQ_GATEWAY_URL,
  FALLBACK_IQ_GATEWAY_URL,
  fetchStaticOnChainVideos,
  normalizeHttpUrl,
  resolveIqGatewayUrls,
  SOLTUBE_BOARD_ID,
} from '../../../shared/iq-gateway';
import type {
  ArtistSummary,
  AudioCodecId,
  AuditResponse,
  CatalogTrack,
  LibraryOverviewResponse,
  OnChainMediaItem,
  OnChainVideosResponse,
  PlexServerItemView,
  PlexServerMode,
  PlexServerView,
  ServerDetailResponse,
  ServersListResponse,
  ServerUnlockResponse,
  SubsonicPingResult,
  TracksQueryResponse,
} from '@/types/api';

const SERVER_URL_STORAGE_KEY = 'iqlex.serverUrl';
let activeApiBaseUrl = '';

export { DEFAULT_IQ_GATEWAY_URL, FALLBACK_IQ_GATEWAY_URL, normalizeHttpUrl, SOLTUBE_BOARD_ID };

export function isStaticPagesBuild(): boolean {
  return import.meta.env.VITE_STATIC_PAGES === '1';
}

export function getStoredServerUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return normalizeHttpUrl(window.localStorage.getItem(SERVER_URL_STORAGE_KEY)) ?? '';
  } catch {
    return '';
  }
}

export function saveStoredServerUrl(rawUrl: string): string {
  const normalized = normalizeHttpUrl(rawUrl);
  if (!normalized) {
    throw new Error('Enter a valid http:// or https:// server URL.');
  }
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(SERVER_URL_STORAGE_KEY, normalized);
  }
  activeApiBaseUrl = normalized;
  return normalized;
}

export function clearStoredServerUrl(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(SERVER_URL_STORAGE_KEY);
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }
  activeApiBaseUrl = '';
}

export function setActiveApiBaseUrl(url: string): void {
  activeApiBaseUrl = url ? (normalizeHttpUrl(url) ?? '') : '';
}

export function resolveApiUrl(pathOrUrl: string, baseUrl = activeApiBaseUrl): string {
  if (!baseUrl || !pathOrUrl) return pathOrUrl;
  if (
    pathOrUrl.startsWith('http://') ||
    pathOrUrl.startsWith('https://') ||
    pathOrUrl.startsWith('data:') ||
    pathOrUrl.startsWith('blob:')
  ) {
    return pathOrUrl;
  }
  return pathOrUrl.startsWith('/') ? `${baseUrl}${pathOrUrl}` : `${baseUrl}/${pathOrUrl}`;
}

function normalizeTrackUrls(track: CatalogTrack): CatalogTrack {
  if (!activeApiBaseUrl) return track;
  return {
    ...track,
    artworkUrl: track.artworkUrl ? resolveApiUrl(track.artworkUrl) : track.artworkUrl,
    defaultStreamUrl: track.defaultStreamUrl
      ? resolveApiUrl(track.defaultStreamUrl)
      : track.defaultStreamUrl,
    codecs: track.codecs.map((c) => ({
      ...c,
      streamUrl: resolveApiUrl(c.streamUrl),
    })),
  };
}

function normalizeArtistUrls(artist: ArtistSummary): ArtistSummary {
  if (!activeApiBaseUrl || !artist.artworkUrl) return artist;
  return {
    ...artist,
    artworkUrl: resolveApiUrl(artist.artworkUrl),
  };
}

function normalizeVideoUrls(video: OnChainMediaItem): OnChainMediaItem {
  if (!activeApiBaseUrl) return video;
  return {
    ...video,
    poster: video.poster ? resolveApiUrl(video.poster) : video.poster,
    streamUrl: resolveApiUrl(video.streamUrl),
  };
}

function normalizeServerItemUrls(item: PlexServerItemView): PlexServerItemView {
  if (!activeApiBaseUrl) return item;
  return {
    ...item,
    poster: item.poster ? resolveApiUrl(item.poster) : item.poster,
    streamUrl: item.streamUrl ? resolveApiUrl(item.streamUrl) : item.streamUrl,
  };
}

async function fetchJson<T>(pathOrUrl: string, init?: RequestInit): Promise<T> {
  const res = await fetch(resolveApiUrl(pathOrUrl), {
    headers: {
      Accept: 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  if (!res.ok) {
    let message = res.statusText;
    try {
      const parsed = (await res.json()) as { error?: string; message?: string };
      if (parsed.error || parsed.message) message = parsed.error ?? parsed.message ?? message;
    } catch {
      const text = await res.text().catch(() => '');
      if (text) message = text;
    }
    throw new Error(message || `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export async function probeIqlexHealth(
  baseUrl = '',
  timeoutMs = 3500,
): Promise<{ ok: true; cleanedTracks: number; playableTracks: number } | { ok: false; error: string }> {
  const normalizedBase = baseUrl ? normalizeHttpUrl(baseUrl) : '';
  if (baseUrl && !normalizedBase) {
    return { ok: false, error: 'Enter a valid http:// or https:// server URL.' };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(resolveApiUrl('/api/health', normalizedBase ?? ''), {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      return { ok: false, error: `Server returned HTTP ${res.status} (expected iqlex /api/health JSON).` };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      service?: string;
      cleanedTracks?: number;
      playableTracks?: number;
    };
    if (data.ok !== true || data.service !== 'iqlex') {
      return { ok: false, error: 'Endpoint responded, but it is not an iqlex Media Server.' };
    }
    return {
      ok: true,
      cleanedTracks: typeof data.cleanedTracks === 'number' ? data.cleanedTracks : 0,
      playableTracks: typeof data.playableTracks === 'number' ? data.playableTracks : 0,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, error: 'Connection timed out waiting for /api/health.' };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach iqlex server.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export function fetchStaticOnChainCatalog(): Promise<OnChainVideosResponse & { gatewayUrl: string }> {
  const gatewayUrls = resolveIqGatewayUrls(import.meta.env.VITE_IQ_GATEWAY_URL);
  return fetchStaticOnChainVideos({ gatewayUrls });
}

export function buildStaticOnChainOverview(
  videosRes: OnChainVideosResponse & { gatewayUrl: string },
): LibraryOverviewResponse {
  let gatewayHost = 'gateway.solanainternet.com';
  try {
    gatewayHost = new URL(videosRes.gatewayUrl).host;
  } catch {
    // keep default label
  }
  return {
    server: {
      name: 'iqlex On-Chain IQ Mode',
      version: '1.0.0',
      host: gatewayHost,
      port: 443,
      mode: 'on-chain-static',
      solSpent: 0,
    },
    stats: {
      cleanedTracks: 0,
      playableTracks: 0,
      collections: 0,
      artists: 0,
      mixes: 0,
      onChainVideos: videosRes.videoCount,
      cleanedTotalBytes: 0,
      cleanedTotalDurationSec: 0,
      excludedPersonalFiles: 0,
      deduplicatedFiles: 0,
    },
    featuredVideo: videosRes.featured,
    onChainVideosPreview: videosRes.videos.slice(0, 12),
    playableTracks: [],
    collections: [],
    topArtists: [],
    subsonic: {
      baseUrl: 'http://127.0.0.1:4185/rest',
      pingUrl: 'http://127.0.0.1:4185/rest/ping?f=json',
      apiVersion: '1.16.1',
      serverVersion: '1.0.0',
      openSubsonic: true,
      authMode: 'self-hosted-required',
      compatibleClients: ['Symfonium', 'Amperfy', 'Finamp', 'Substreamer', 'VLC'],
    },
  };
}

export async function fetchLibraryOverview(): Promise<LibraryOverviewResponse> {
  const data = await fetchJson<LibraryOverviewResponse>('/api/library');
  if (!activeApiBaseUrl) return data;
  return {
    ...data,
    featuredVideo: data.featuredVideo ? normalizeVideoUrls(data.featuredVideo) : null,
    onChainVideosPreview: data.onChainVideosPreview.map(normalizeVideoUrls),
    playableTracks: data.playableTracks.map(normalizeTrackUrls),
    topArtists: data.topArtists.map(normalizeArtistUrls),
    subsonic: {
      ...data.subsonic,
      baseUrl: `${activeApiBaseUrl}/rest`,
      pingUrl: `${activeApiBaseUrl}/rest/ping?f=json`,
    },
  };
}

export interface TrackQueryParams {
  q?: string;
  artist?: string;
  sort?: string;
  mixesOnly?: boolean;
  limit?: number;
  offset?: number;
}

export async function fetchTracks(params: TrackQueryParams = {}): Promise<TracksQueryResponse> {
  const sp = new URLSearchParams();
  if (params.q) sp.set('q', params.q);
  if (params.artist) sp.set('artist', params.artist);
  if (params.sort) sp.set('sort', params.sort);
  if (params.mixesOnly) sp.set('mixesOnly', 'true');
  if (params.limit != null) sp.set('limit', String(params.limit));
  if (params.offset != null) sp.set('offset', String(params.offset));
  const qs = sp.toString();
  const data = await fetchJson<TracksQueryResponse>(`/api/tracks${qs ? `?${qs}` : ''}`);
  if (!activeApiBaseUrl) return data;
  return {
    ...data,
    tracks: data.tracks.map(normalizeTrackUrls),
    artists: data.artists.map(normalizeArtistUrls),
  };
}

export async function fetchVideos(refresh = false): Promise<OnChainVideosResponse> {
  const data = refresh
    ? await fetchJson<OnChainVideosResponse>('/api/videos/refresh', { method: 'POST' })
    : await fetchJson<OnChainVideosResponse>('/api/videos');
  if (!activeApiBaseUrl) return data;
  return {
    ...data,
    featured: data.featured ? normalizeVideoUrls(data.featured) : null,
    videos: data.videos.map(normalizeVideoUrls),
  };
}

export function fetchAudit(): Promise<AuditResponse> {
  return fetchJson<AuditResponse>('/api/audit');
}

export function buildStreamUrl(trackId: string, codec: AudioCodecId = 'orig'): string {
  return resolveApiUrl(`/api/stream/${encodeURIComponent(trackId)}?codec=${encodeURIComponent(codec)}`);
}

export function fetchServers(): Promise<ServersListResponse> {
  return fetchJson<ServersListResponse>('/api/servers');
}

export async function fetchServerDetail(
  serverId: string,
  unlockToken?: string,
): Promise<ServerDetailResponse> {
  const headers: Record<string, string> = {};
  if (unlockToken) headers['X-Vault-Token'] = unlockToken;
  const data = await fetchJson<ServerDetailResponse>(`/api/servers/${encodeURIComponent(serverId)}`, {
    headers,
  });
  if (!activeApiBaseUrl || !data.items) return data;
  return {
    ...data,
    items: data.items.map(normalizeServerItemUrls),
  };
}

export function createPlexServer(payload: {
  name: string;
  description?: string;
  mode: PlexServerMode;
  passphrase?: string;
  owner?: string;
}): Promise<{ server: PlexServerView; unlockToken?: string; shareUrl: string }> {
  return fetchJson<{ server: PlexServerView; unlockToken?: string; shareUrl: string }>(
    '/api/servers',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
}

export function addServerItem(
  serverId: string,
  payload: {
    kind?: 'track' | 'video' | 'custom';
    trackId?: string;
    videoSourceSig?: string;
    title?: string;
    artist?: string;
    streamUrl?: string;
    notes?: string;
    addedBy?: string;
    passphrase?: string;
  },
  unlockToken?: string,
): Promise<{ item: PlexServerItemView; server: PlexServerView }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (unlockToken) headers['X-Vault-Token'] = unlockToken;
  return fetchJson<{ item: PlexServerItemView; server: PlexServerView }>(
    `/api/servers/${encodeURIComponent(serverId)}/items`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    },
  );
}

export async function unlockPlexServer(
  serverId: string,
  passphrase: string,
): Promise<ServerUnlockResponse> {
  const data = await fetchJson<ServerUnlockResponse>(
    `/api/servers/${encodeURIComponent(serverId)}/unlock`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase }),
    },
  );
  if (!activeApiBaseUrl) return data;
  return {
    ...data,
    items: data.items.map(normalizeServerItemUrls),
  };
}

export function lockPlexServer(
  serverId: string,
  unlockToken?: string,
): Promise<{ locked: true; server: PlexServerView }> {
  const headers: Record<string, string> = {};
  if (unlockToken) headers['X-Vault-Token'] = unlockToken;
  return fetchJson<{ locked: true; server: PlexServerView }>(
    `/api/servers/${encodeURIComponent(serverId)}/lock`,
    {
      method: 'POST',
      headers,
    },
  );
}

export function buildServerStreamUrl(
  serverId: string,
  itemId: string,
  codec: AudioCodecId = 'orig',
  unlockToken?: string,
): string {
  const sp = new URLSearchParams();
  sp.set('codec', codec);
  if (unlockToken) sp.set('token', unlockToken);
  return resolveApiUrl(
    `/api/servers/${encodeURIComponent(serverId)}/stream/${encodeURIComponent(itemId)}?${sp.toString()}`,
  );
}

export async function pingOpenSubsonic(): Promise<SubsonicPingResult> {
  const start = performance.now();
  try {
    const data = await fetchJson<{
      'subsonic-response'?: {
        status?: string;
        version?: string;
        serverVersion?: string;
        openSubsonic?: boolean;
        type?: string;
      };
    }>('/rest/ping.view?u=iqlex&p=local&v=1.16.1&c=iqlex-web&f=json');
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    const sub = data['subsonic-response'];
    return {
      ok: sub?.status === 'ok',
      status: sub?.status ?? 'error',
      version: sub?.version ?? '1.16.1',
      serverVersion: sub?.serverVersion ?? '1.0.0',
      openSubsonic: Boolean(sub?.openSubsonic),
      type: sub?.type ?? 'iqlex',
      latencyMs,
      checkedAt: new Date().toLocaleTimeString('en-US', { hour12: false }),
    };
  } catch (err) {
    return {
      ok: false,
      status: 'offline',
      version: '1.16.1',
      serverVersion: 'unknown',
      openSubsonic: false,
      type: 'iqlex',
      latencyMs: Math.max(1, Math.round(performance.now() - start)),
      checkedAt: new Date().toLocaleTimeString('en-US', { hour12: false }),
      error: err instanceof Error ? err.message : 'Unable to reach /rest/ping',
    };
  }
}

export async function fetchOpenSubsonicAlbumsSample(): Promise<
  Array<{ id: string; name: string; artist: string; songCount: number; duration: number }>
> {
  try {
    const data = await fetchJson<{
      'subsonic-response'?: {
        albumList2?: {
          album?: Array<{
            id: string;
            name: string;
            artist: string;
            songCount: number;
            duration: number;
          }>;
        };
      };
    }>('/rest/getAlbumList2.view?type=alphabeticalByName&size=6&u=iqlex&p=local&v=1.16.1&c=iqlex-web&f=json');
    return data['subsonic-response']?.albumList2?.album ?? [];
  } catch {
    return [];
  }
}
