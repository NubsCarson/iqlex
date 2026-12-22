import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Disc3,
  HardDrive,
  Laptop,
  Radio,
  RefreshCw,
  Server,
  ShieldCheck,
  Smartphone,
  Tv,
  XCircle,
} from 'lucide-react';
import { fetchOpenSubsonicAlbumsSample, pingOpenSubsonic } from '@/api/client';
import { formatBytes, formatDuration, formatLongDuration, formatNumber } from '@/lib/format';
import type {
  AuditResponse,
  LibraryOverviewResponse,
  SubsonicPingResult,
} from '@/types/api';

interface SettingsViewProps {
  overview: LibraryOverviewResponse;
  videosCount: number;
  auditData: AuditResponse | null;
}

type SettingsTab = 'apps' | 'server';

const CLIENT_GUIDES = [
  {
    name: 'Symfonium',
    platform: 'Android',
    icon: Smartphone,
    badge: 'Recommended Android',
    steps: [
      'Open Symfonium -> Manage Media Providers -> Add Media Provider -> Subsonic.',
      'Enter Server URL: http://127.0.0.1:4185 (or your LAN IP:4185 on Wi-Fi).',
      'Username: iqlex | Password: local.',
      'Enable "Prefer OpenSubsonic extensions" and tap Sync to browse your library.',
    ],
  },
  {
    name: 'Amperfy',
    platform: 'iOS & macOS',
    icon: Smartphone,
    badge: 'Recommended Apple',
    steps: [
      'Install Amperfy from the App Store and choose Subsonic API on first launch.',
      'Set Server URL to http://127.0.0.1:4185 (Amperfy appends /rest automatically).',
      'Enter Username: iqlex and Password: local, then tap Connect.',
      'Stream with native Lock Screen and CarPlay controls.',
    ],
  },
  {
    name: 'Finamp',
    platform: 'iOS / Android / Desktop',
    icon: Laptop,
    badge: 'Cross-Platform',
    steps: [
      'Point your Subsonic-compatible client to http://127.0.0.1:4185/rest.',
      'Uses standard OpenSubsonic v1.16.1 endpoints (/rest/getArtists, /rest/getAlbumList2, /rest/stream).',
      'Supports HTTP 206 byte-range seeking for instant scrubbing and offline caching.',
    ],
  },
  {
    name: 'VLC Media Player',
    platform: 'macOS / Windows / Apple TV',
    icon: Tv,
    badge: 'Direct Stream',
    steps: [
      'In VLC, open File -> Open Network (Cmd+N) and paste any /rest/stream or /api/stream/:trackId URL.',
      'Supports HTTP 206 partial content ranges for seamless seeking across audio and video.',
      'Works across desktop, mobile, and living-room TV apps on the same network.',
    ],
  },
];

export function SettingsView({ overview, videosCount, auditData }: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>('apps');
  const [ping, setPing] = useState<SubsonicPingResult | null>(null);
  const [pinging, setPinging] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [albums, setAlbums] = useState<
    Array<{ id: string; name: string; artist: string; songCount: number; duration: number }>
  >([]);

  const { subsonic, stats, server } = overview;

  const runPing = async () => {
    setPinging(true);
    const [pingRes, albumRes] = await Promise.all([
      pingOpenSubsonic(),
      fetchOpenSubsonicAlbumsSample(),
    ]);
    setPing(pingRes);
    setAlbums(albumRes);
    setPinging(false);
  };

  useEffect(() => {
    void runPing();
  }, []);

  const copyServerUrl = async () => {
    try {
      await navigator.clipboard.writeText(subsonic.baseUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Plex Settings Header + 2 Tabs */}
      <div className="flex flex-col gap-3 border-b border-white/[0.08] pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[18px] font-bold text-white">Settings</h1>

          {tab === 'apps' && (
            <button
              type="button"
              onClick={() => void runPing()}
              disabled={pinging}
              className="plex-btn inline-flex h-8 items-center gap-1.5 rounded-[4px] px-3 text-xs font-medium text-white disabled:opacity-50"
            >
              <RefreshCw
                className={`size-3.5 ${pinging ? 'animate-spin text-[#ebaf00]' : ''}`}
                aria-hidden="true"
              />
              <span>Test Connection</span>
            </button>
          )}
        </div>

        <div
          className="flex items-center gap-5 text-[13px]"
          role="tablist"
          aria-label="Settings sections"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'apps'}
            onClick={() => setTab('apps')}
            className={`shrink-0 border-b-2 pb-1.5 font-medium transition-colors ${
              tab === 'apps'
                ? 'border-[#ebaf00] text-[#ebaf00]'
                : 'border-transparent text-white/60 hover:text-white'
            }`}
          >
            Remote &amp; Native Apps
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'server'}
            onClick={() => setTab('server')}
            className={`shrink-0 border-b-2 pb-1.5 font-medium transition-colors ${
              tab === 'server'
                ? 'border-[#ebaf00] text-[#ebaf00]'
                : 'border-transparent text-white/60 hover:text-white'
            }`}
          >
            Server Info
          </button>
        </div>
      </div>

      {tab === 'apps' ? (
        <div className="flex flex-col gap-6">
          {/* OpenSubsonic Connection Card */}
          <section className="plex-panel grid gap-5 rounded-[6px] p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="flex min-w-0 flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                {ping?.ok ? (
                  <span className="inline-flex items-center gap-2 rounded-[4px] border border-emerald-400/25 bg-emerald-500/12 px-2.5 py-1 text-xs font-medium text-emerald-300">
                    <span className="status-ping-dot" aria-hidden="true" />
                    <span>OpenSubsonic Online · {ping.latencyMs} ms</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#ebaf00]/30 bg-[#ebaf00]/12 px-2.5 py-1 text-xs font-medium text-[#ebaf00]">
                    {ping ? (
                      <XCircle className="size-3.5" aria-hidden="true" />
                    ) : (
                      <Radio className="size-3.5" aria-hidden="true" />
                    )}
                    <span>{ping ? `Status: ${ping.status}` : 'Checking /rest/ping...'}</span>
                  </span>
                )}
                <span className="plex-inset rounded-[4px] px-2.5 py-1 font-mono text-xs text-white/60">
                  OpenSubsonic v{ping?.version ?? subsonic.apiVersion}
                </span>
              </div>

              <div>
                <p className="text-[11px] font-semibold tracking-wider text-white/45 uppercase">
                  OpenSubsonic Endpoint URL
                </p>
                <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <code className="min-w-0 flex-1 break-all rounded-[4px] border border-[#ebaf00]/30 bg-black/45 px-3 py-2.5 font-mono text-xs font-semibold text-[#ebaf00] sm:text-sm">
                    {subsonic.baseUrl}
                  </code>
                  <button
                    type="button"
                    onClick={copyServerUrl}
                    className="plex-btn-gold inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-[4px] px-3.5 text-xs"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="size-3.5" aria-hidden="true" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="size-3.5" aria-hidden="true" />
                        <span>Copy URL</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="plex-inset rounded-[4px] p-3">
                  <p className="text-[11px] text-white/45">API Version</p>
                  <p className="mt-0.5 font-mono text-sm font-semibold text-white">
                    {ping?.version ?? subsonic.apiVersion}
                  </p>
                </div>
                <div className="plex-inset rounded-[4px] p-3">
                  <p className="text-[11px] text-white/45">Server</p>
                  <p className="mt-0.5 font-mono text-sm font-semibold text-white">
                    iqlex {ping?.serverVersion ?? subsonic.serverVersion}
                  </p>
                </div>
                <div className="plex-inset rounded-[4px] p-3">
                  <p className="text-[11px] text-white/45">Auth Mode</p>
                  <p className="mt-0.5 font-mono text-sm font-semibold text-white">
                    {subsonic.authMode === 'subsonic-auth' ? 'Subsonic Auth' : 'iqlex / local'}
                  </p>
                </div>
              </div>
            </div>

            {/* Live OpenSubsonic Albums Sample */}
            <div className="plex-inset flex min-w-0 flex-col gap-3 rounded-[6px] p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[11px] font-semibold tracking-wider text-[#ebaf00] uppercase">
                  Library Feed
                </h2>
                {ping?.checkedAt && (
                  <span className="font-mono text-[10px] text-white/40 tabular-nums">
                    {ping.checkedAt}
                  </span>
                )}
              </div>

              {albums.length === 0 ? (
                <p className="py-6 text-center text-xs text-white/45">
                  Waiting for OpenSubsonic album list response...
                </p>
              ) : (
                <ul role="list" className="flex flex-col gap-1.5">
                  {albums.map((a) => (
                    <li
                      key={a.id}
                      className="flex items-center justify-between gap-2 rounded-[4px] border border-white/[0.06] bg-white/[0.04] px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <Disc3 className="size-3.5 shrink-0 text-[#ebaf00]" aria-hidden="true" />
                        <span className="truncate font-medium text-[#eeeeee]">{a.name}</span>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-white/45 tabular-nums">
                        {a.songCount} · {formatDuration(a.duration)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              <p className="mt-auto flex items-center gap-1.5 text-[11px] text-emerald-300">
                <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                <span>HTTP 206 byte-range streaming active</span>
              </p>
            </div>
          </section>

          {/* Setup Guides Grid */}
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {CLIENT_GUIDES.map((client) => {
              const Icon = client.icon;
              return (
                <article
                  key={client.name}
                  className="plex-surface flex min-w-0 flex-col gap-3 rounded-[6px] p-4 sm:p-5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-[4px] border border-[#ebaf00]/25 bg-[#ebaf00]/12 text-[#ebaf00]">
                        <Icon className="size-4" aria-hidden="true" />
                      </span>
                      <div>
                        <h2 className="text-[15px] font-bold text-white">{client.name}</h2>
                        <p className="text-xs text-white/45">{client.platform}</p>
                      </div>
                    </div>
                    <span className="plex-inset shrink-0 rounded-[4px] px-2 py-0.5 text-[10px] font-semibold text-white/70">
                      {client.badge}
                    </span>
                  </div>

                  <ol className="flex list-decimal flex-col gap-1.5 pl-4 text-xs leading-relaxed text-white/65">
                    {client.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                </article>
              );
            })}
          </section>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {/* Server Overview Card */}
          <section className="plex-panel flex flex-col gap-5 rounded-[6px] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex size-10 items-center justify-center rounded-[6px] border border-[#ebaf00]/30 bg-[#ebaf00]/12 text-[#ebaf00]">
                  <Server className="size-5" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-[16px] font-bold text-white">iqlex Media Server</h2>
                  <p className="text-xs text-white/50">
                    Version {server.version} · {server.host}:{server.port}
                  </p>
                </div>
              </div>

              <span className="inline-flex items-center gap-2 rounded-[4px] border border-emerald-400/25 bg-emerald-500/12 px-2.5 py-1 text-xs font-medium text-emerald-300">
                <span className="status-ping-dot" aria-hidden="true" />
                <span>Online</span>
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <div className="plex-inset rounded-[4px] p-3.5">
                <p className="text-[11px] text-white/45">Music Tracks</p>
                <p className="mt-1 text-lg font-bold text-white tabular-nums">
                  {formatNumber(stats.cleanedTracks)}
                </p>
              </div>
              <div className="plex-inset rounded-[4px] p-3.5">
                <p className="text-[11px] text-white/45">Movies &amp; MVs</p>
                <p className="mt-1 text-lg font-bold text-white tabular-nums">
                  {formatNumber(videosCount)}
                </p>
              </div>
              <div className="plex-inset rounded-[4px] p-3.5">
                <p className="text-[11px] text-white/45">Artists</p>
                <p className="mt-1 text-lg font-bold text-white tabular-nums">
                  {formatNumber(stats.artists)}
                </p>
              </div>
              <div className="plex-inset rounded-[4px] p-3.5">
                <p className="text-[11px] text-white/45">Total Playtime</p>
                <p className="mt-1 text-lg font-bold text-white tabular-nums">
                  {formatLongDuration(stats.cleanedTotalDurationSec)}
                </p>
              </div>
              <div className="plex-inset rounded-[4px] p-3.5">
                <p className="text-[11px] text-white/45">Library Size</p>
                <p className="mt-1 text-lg font-bold text-white tabular-nums">
                  {formatBytes(stats.cleanedTotalBytes)}
                </p>
              </div>
            </div>
          </section>

          {/* Read-Only Media Source Card */}
          <section className="plex-panel flex flex-col gap-3 rounded-[6px] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <HardDrive className="size-4 text-[#ebaf00]" aria-hidden="true" />
                <span>Library Storage</span>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-emerald-400/25 bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                <ShieldCheck className="size-3" aria-hidden="true" />
                <span>Read-Only Mount</span>
              </span>
            </div>

            <div className="plex-inset flex flex-col gap-2 rounded-[4px] p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2">
                <span className="text-white/50">Library Path</span>
                <code className="font-mono text-white/85">
                  {auditData?.audit.sourceRoot || 'Local Media Library'}
                </code>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2">
                <span className="text-white/50">Artists Indexed</span>
                <span className="font-mono text-white/85 tabular-nums">
                  {formatNumber(stats.artists)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-white/50">Streaming Protocol</span>
                <span className="font-mono text-white/85">HTTP 206 Byte-Range + OpenSubsonic</span>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
