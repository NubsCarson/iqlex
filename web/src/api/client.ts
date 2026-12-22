import type {
  AudioCodecId,
  AuditResponse,
  LibraryOverviewResponse,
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

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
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

export function fetchLibraryOverview(): Promise<LibraryOverviewResponse> {
  return fetchJson<LibraryOverviewResponse>('/api/library');
}

export interface TrackQueryParams {
  q?: string;
  artist?: string;
  sort?: string;
  mixesOnly?: boolean;
  limit?: number;
  offset?: number;
}

export function fetchTracks(params: TrackQueryParams = {}): Promise<TracksQueryResponse> {
  const sp = new URLSearchParams();
  if (params.q) sp.set('q', params.q);
  if (params.artist) sp.set('artist', params.artist);
  if (params.sort) sp.set('sort', params.sort);
  if (params.mixesOnly) sp.set('mixesOnly', 'true');
  if (params.limit != null) sp.set('limit', String(params.limit));
  if (params.offset != null) sp.set('offset', String(params.offset));
  const qs = sp.toString();
  return fetchJson<TracksQueryResponse>(`/api/tracks${qs ? `?${qs}` : ''}`);
}

export function fetchVideos(refresh = false): Promise<OnChainVideosResponse> {
  if (refresh) {
    return fetchJson<OnChainVideosResponse>('/api/videos/refresh', { method: 'POST' });
  }
  return fetchJson<OnChainVideosResponse>('/api/videos');
}

export function fetchAudit(): Promise<AuditResponse> {
  return fetchJson<AuditResponse>('/api/audit');
}

export function buildStreamUrl(trackId: string, codec: AudioCodecId = 'orig'): string {
  return `/api/stream/${encodeURIComponent(trackId)}?codec=${encodeURIComponent(codec)}`;
}

export function fetchServers(): Promise<ServersListResponse> {
  return fetchJson<ServersListResponse>('/api/servers');
}

export function fetchServerDetail(
  serverId: string,
  unlockToken?: string,
): Promise<ServerDetailResponse> {
  const headers: Record<string, string> = {};
  if (unlockToken) headers['X-Vault-Token'] = unlockToken;
  return fetchJson<ServerDetailResponse>(`/api/servers/${encodeURIComponent(serverId)}`, {
    headers,
  });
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

export function unlockPlexServer(
  serverId: string,
  passphrase: string,
): Promise<ServerUnlockResponse> {
  return fetchJson<ServerUnlockResponse>(`/api/servers/${encodeURIComponent(serverId)}/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passphrase }),
  });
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
  return `/api/servers/${encodeURIComponent(serverId)}/stream/${encodeURIComponent(itemId)}?${sp.toString()}`;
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
