import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Film,
  Globe,
  Home,
  Link2,
  Loader2,
  Lock,
  Menu,
  Music2,
  Plus,
  RefreshCw,
  Search,
  Unlock,
  User,
  Wrench,
  X,
} from 'lucide-react';
import {
  buildStaticOnChainOverview,
  clearStoredServerUrl,
  DEFAULT_IQ_GATEWAY_URL,
  fetchAudit,
  fetchLibraryOverview,
  fetchServers,
  fetchStaticOnChainCatalog,
  fetchVideos,
  getStoredServerUrl,
  isStaticPagesBuild,
  probeIqlexHealth,
  saveStoredServerUrl,
  setActiveApiBaseUrl,
} from '@/api/client';
import { CommandPalette } from '@/components/CommandPalette';
import { PlayerDock } from '@/components/PlayerDock';
import { IqlexWordmark } from '@/components/PlexBrandLogo';
import { QueueDrawer } from '@/components/QueueDrawer';
import { AddToServerModal, CreateServerModal } from '@/components/ServerModals';
import { VideoTheaterModal } from '@/components/VideoTheaterModal';
import { PlayerProvider, usePlayer } from '@/context/PlayerContext';
import type {
  AuditResponse,
  CatalogTrack,
  ConnectionMode,
  LibraryOverviewResponse,
  LibraryTab,
  NavigateOptions,
  NavView,
  OnChainMediaItem,
  OnChainVideosResponse,
  PlexServerView,
} from '@/types/api';
import { HomeView } from '@/views/HomeView';
import { LibraryView } from '@/views/LibraryView';
import { ServerView } from '@/views/ServerView';
import { SettingsView } from '@/views/SettingsView';
import { VideosView } from '@/views/VideosView';

const VIEW_TITLES: Record<NavView, string> = {
  home: 'Home | iqlex',
  library: 'Music | iqlex',
  videos: 'Movies & MVs | iqlex',
  settings: 'Settings | iqlex',
  server: 'Server | iqlex',
};

function PlexAppShell() {
  const { currentTrack, seedQueue, playTrack, pause } = usePlayer();

  const [view, setView] = useState<NavView>(() => {
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('server')) {
      return 'server';
    }
    return 'home';
  });
  const [libraryArtist, setLibraryArtist] = useState('');
  const [libraryTab, setLibraryTab] = useState<LibraryTab>('tracks');
  const [activeServerId, setActiveServerId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const fromUrl = new URLSearchParams(window.location.search).get('server');
      if (fromUrl) return fromUrl;
    }
    return 'srv_global_public';
  });
  const [unlockTokens, setUnlockTokens] = useState<Record<string, string>>({});
  const [serverRefreshTick, setServerRefreshTick] = useState(0);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [connectionMode, setConnectionMode] = useState<ConnectionMode>(
    isStaticPagesBuild() ? 'on-chain-static' : 'local-server',
  );
  const [customServerUrl, setCustomServerUrl] = useState<string>(() => getStoredServerUrl());
  const [activeGatewayUrl, setActiveGatewayUrl] = useState<string>(DEFAULT_IQ_GATEWAY_URL);

  const [overview, setOverview] = useState<LibraryOverviewResponse | null>(null);
  const [videosData, setVideosData] = useState<OnChainVideosResponse | null>(null);
  const [auditData, setAuditData] = useState<AuditResponse | null>(null);
  const [servers, setServers] = useState<PlexServerView[]>([]);

  const [bootError, setBootError] = useState<string | null>(null);
  const [syncingVideos, setSyncingVideos] = useState(false);

  const [activeVideo, setActiveVideo] = useState<OnChainMediaItem | null>(null);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [createServerOpen, setCreateServerOpen] = useState(false);
  const [addModalState, setAddModalState] = useState<{
    open: boolean;
    serverId?: string;
    track?: CatalogTrack | null;
    video?: OnChainMediaItem | null;
  }>({ open: false });

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const mobileDrawerRef = useRef<HTMLDialogElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const connSeqRef = useRef(0);

  const backendConnected = connectionMode !== 'on-chain-static';

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (view === 'server') {
      const srv = servers.find((s) => s.id === activeServerId);
      document.title = srv ? `${srv.name} | iqlex` : VIEW_TITLES.server;
    } else {
      document.title = VIEW_TITLES[view];
    }
  }, [activeServerId, servers, view]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const dialog = mobileDrawerRef.current;
    if (!dialog) return;
    if (mobileNavOpen && !dialog.open) {
      dialog.showModal();
    } else if (!mobileNavOpen && dialog.open) {
      dialog.close();
    }
  }, [mobileNavOpen]);

  const reloadServers = useCallback(async () => {
    if (!backendConnected) return;
    try {
      const res = await fetchServers();
      setServers(res.servers);
    } catch {
      // Non-fatal if /api/servers is temporarily unavailable
    }
  }, [backendConnected]);

  const loadBackendData = useCallback(
    async (mode: 'local-server' | 'custom-server', baseUrl: string, seq: number) => {
      setActiveApiBaseUrl(baseUrl);
      const [libRes, vidRes, audRes, srvRes] = await Promise.all([
        fetchLibraryOverview(),
        fetchVideos(false),
        fetchAudit().catch(() => null),
        fetchServers().catch(() => ({
          servers: [],
          counts: { public: 0, privateEncrypted: 0 },
        })),
      ]);
      if (connSeqRef.current !== seq) return;
      setConnectionMode(mode);
      setBootError(null);
      setOverview(libRes);
      setVideosData(vidRes);
      setAuditData(audRes);
      setServers(srvRes.servers);
      setUnlockTokens({});
      seedQueue(libRes.playableTracks);
    },
    [seedQueue],
  );

  const loadStaticOnChainData = useCallback(async (seq: number) => {
    setActiveApiBaseUrl('');
    const staticVideos = await fetchStaticOnChainCatalog();
    if (connSeqRef.current !== seq) return;
    setConnectionMode('on-chain-static');
    setActiveGatewayUrl(staticVideos.gatewayUrl);
    setBootError(null);
    setOverview(buildStaticOnChainOverview(staticVideos));
    setVideosData(staticVideos);
    setAuditData(null);
    setServers([]);
    setUnlockTokens({});
    setView((prev) => (prev === 'server' ? 'home' : prev));
  }, []);

  const bootstrapConnection = useCallback(async () => {
    const seq = ++connSeqRef.current;
    setBootError(null);
    const storedUrl = getStoredServerUrl();
    setCustomServerUrl(storedUrl);

    if (storedUrl) {
      const health = await probeIqlexHealth(storedUrl, 4000);
      if (connSeqRef.current !== seq) return;
      if (health.ok) {
        try {
          await loadBackendData('custom-server', storedUrl, seq);
          return;
        } catch {
          // Fall through to On-Chain IQ Mode below
        }
      }
      try {
        await loadStaticOnChainData(seq);
        if (connSeqRef.current === seq) {
          notify('Saved server unreachable; using On-Chain IQ Mode');
        }
        return;
      } catch (err) {
        if (connSeqRef.current === seq) {
          setBootError(
            err instanceof Error ? err.message : 'Unable to reach saved server or IQ gateway',
          );
        }
        return;
      }
    }

    if (!isStaticPagesBuild()) {
      const localHealth = await probeIqlexHealth('', 2500);
      if (connSeqRef.current !== seq) return;
      if (localHealth.ok) {
        try {
          await loadBackendData('local-server', '', seq);
          return;
        } catch {
          // Fall through to On-Chain IQ Mode below
        }
      }
    }

    try {
      await loadStaticOnChainData(seq);
    } catch (err) {
      if (connSeqRef.current === seq) {
        setBootError(err instanceof Error ? err.message : 'Unable to connect to IQ gateway');
      }
    }
  }, [loadBackendData, loadStaticOnChainData, notify]);

  useEffect(() => {
    void bootstrapConnection();
  }, [bootstrapConnection]);

  const handleConnectCustomServer = useCallback(
    async (rawUrl: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> => {
      const health = await probeIqlexHealth(rawUrl, 5000);
      if (!health.ok) {
        return health;
      }
      const seq = ++connSeqRef.current;
      try {
        const normalized = saveStoredServerUrl(rawUrl);
        setCustomServerUrl(normalized);
        await loadBackendData('custom-server', normalized, seq);
        notify(`Connected to ${normalized}`);
        return { ok: true, url: normalized };
      } catch (err) {
        clearStoredServerUrl();
        setCustomServerUrl('');
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to load library from server',
        };
      }
    },
    [loadBackendData, notify],
  );

  const handleDisconnectCustomServer = useCallback(async () => {
    const seq = ++connSeqRef.current;
    pause();
    clearStoredServerUrl();
    setCustomServerUrl('');
    if (!isStaticPagesBuild()) {
      const localHealth = await probeIqlexHealth('', 2500);
      if (connSeqRef.current !== seq) return;
      if (localHealth.ok) {
        await loadBackendData('local-server', '', seq);
        notify('Switched to local backend');
        return;
      }
    }
    try {
      await loadStaticOnChainData(seq);
      if (connSeqRef.current === seq) {
        notify('Switched to On-Chain IQ Mode');
      }
    } catch (err) {
      if (connSeqRef.current === seq) {
        setBootError(err instanceof Error ? err.message : 'Unable to reach IQ gateway');
      }
    }
  }, [loadBackendData, loadStaticOnChainData, notify, pause]);

  const navigate = useCallback((nextView: NavView, opts?: NavigateOptions) => {
    setView(nextView);
    if (nextView === 'library') {
      if (opts?.artist !== undefined) {
        setLibraryArtist(opts.artist);
        setLibraryTab('tracks');
      } else if (opts?.tab !== undefined) {
        setLibraryTab(opts.tab);
        if (opts.tab === 'artists') setLibraryArtist('');
      } else {
        setLibraryArtist('');
        setLibraryTab('tracks');
      }
    }
    setMobileNavOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const openServer = useCallback(
    (serverId: string) => {
      if (!backendConnected) {
        navigate('settings');
        return;
      }
      setActiveServerId(serverId);
      setView('server');
      setMobileNavOpen(false);
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [backendConnected, navigate],
  );

  const handleOpenVideo = useCallback(
    (video: OnChainMediaItem) => {
      pause();
      setActiveVideo(video);
    },
    [pause],
  );

  const handleSyncVideos = useCallback(async () => {
    setSyncingVideos(true);
    try {
      if (backendConnected) {
        const fresh = await fetchVideos(true);
        setVideosData(fresh);
        notify(`Library refreshed (${fresh.videoCount} videos)`);
      } else {
        const fresh = await fetchStaticOnChainCatalog();
        setActiveGatewayUrl(fresh.gatewayUrl);
        setVideosData(fresh);
        setOverview(buildStaticOnChainOverview(fresh));
        notify(`On-chain catalog refreshed (${fresh.videoCount} videos)`);
      }
    } catch (err) {
      notify(err instanceof Error ? `Refresh failed: ${err.message}` : 'Refresh failed');
    } finally {
      setSyncingVideos(false);
    }
  }, [backendConnected, notify]);

  const orderedServers = useMemo(
    () => [
      ...servers.filter((s) => s.mode === 'public'),
      ...servers.filter((s) => s.mode === 'private_encrypted'),
    ],
    [servers],
  );

  const primaryNav = [
    { id: 'home' as const, label: 'Home', icon: Home },
    { id: 'library' as const, label: 'Music', icon: Music2 },
    { id: 'videos' as const, label: 'Movies & MVs', icon: Film },
  ];

  const renderSidebarNav = (collapsed: boolean, isMobile = false) => (
    <div className="flex h-full flex-col">
      {isMobile && (
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.08] bg-black/60 px-4">
          <IqlexWordmark className="h-[22px] w-auto" />
          <button
            type="button"
            autoFocus
            onClick={() => mobileDrawerRef.current?.close()}
            aria-label="Close navigation menu"
            className="flex size-8 items-center justify-center rounded-[4px] text-white/70 hover:text-white"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="obsidian-scroll flex flex-1 flex-col overflow-y-auto py-2">
        {/* Primary Media Items Only (flat 40px Plex rows) */}
        <nav aria-label={isMobile ? 'Mobile primary navigation' : 'Primary navigation'}>
          <ul role="list" className="flex flex-col">
            {primaryNav.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => navigate(item.id)}
                    aria-current={active ? 'page' : undefined}
                    title={collapsed ? item.label : undefined}
                    className={`flex h-10 w-full items-center gap-4 px-5 text-left text-[14px] transition-colors ${
                      active
                        ? 'font-medium text-[#ebaf00]'
                        : 'font-normal text-white/70 hover:bg-white/[0.05] hover:text-white'
                    }`}
                  >
                    <Icon
                      className={`size-[19px] shrink-0 stroke-[1.7] ${
                        active ? 'text-[#ebaf00]' : 'text-white/70'
                      }`}
                      aria-hidden="true"
                    />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Servers */}
        <div className="my-2 border-t border-white/[0.07]" />
        <section aria-label={isMobile ? 'Mobile servers' : 'Servers'}>
          {!collapsed && (
            <p className="px-5 pt-1 pb-1 text-[11px] font-semibold tracking-wider text-white/40 uppercase">
              Servers
            </p>
          )}
          <ul role="list" className="flex flex-col">
            {backendConnected ? (
              <>
                {orderedServers.map((srv) => {
                  const active = view === 'server' && activeServerId === srv.id;
                  const unlocked = Boolean(unlockTokens[srv.id]);
                  return (
                    <li key={srv.id}>
                      <button
                        type="button"
                        onClick={() => openServer(srv.id)}
                        aria-current={active ? 'page' : undefined}
                        title={collapsed ? srv.name : undefined}
                        className={`flex h-10 w-full items-center justify-between gap-2 px-5 text-left text-[14px] transition-colors ${
                          active
                            ? 'font-medium text-[#ebaf00]'
                            : 'font-normal text-white/70 hover:bg-white/[0.05] hover:text-white'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-4">
                          {srv.mode === 'private_encrypted' ? (
                            unlocked ? (
                              <Unlock
                                className={`size-[18px] shrink-0 stroke-[1.7] ${
                                  active ? 'text-[#ebaf00]' : 'text-emerald-400/90'
                                }`}
                                aria-hidden="true"
                              />
                            ) : (
                              <Lock
                                className={`size-[18px] shrink-0 stroke-[1.7] ${
                                  active ? 'text-[#ebaf00]' : 'text-white/70'
                                }`}
                                aria-hidden="true"
                              />
                            )
                          ) : (
                            <Globe
                              className={`size-[18px] shrink-0 stroke-[1.7] ${
                                active ? 'text-[#ebaf00]' : 'text-white/70'
                              }`}
                              aria-hidden="true"
                            />
                          )}
                          {!collapsed && <span className="truncate">{srv.name}</span>}
                        </span>
                      </button>
                    </li>
                  );
                })}

                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileNavOpen(false);
                      setCreateServerOpen(true);
                    }}
                    title={collapsed ? 'Your Media' : undefined}
                    className="flex h-10 w-full items-center gap-4 px-5 text-left text-[14px] text-white/70 transition-colors hover:bg-white/[0.05] hover:text-white"
                  >
                    <Plus className="size-[19px] shrink-0 stroke-[1.7]" aria-hidden="true" />
                    {!collapsed && <span className="truncate">Your Media</span>}
                  </button>
                </li>
              </>
            ) : (
              <li>
                <button
                  type="button"
                  onClick={() => navigate('settings')}
                  title={collapsed ? 'Connect Server' : undefined}
                  className={`flex h-10 w-full items-center gap-4 px-5 text-left text-[14px] transition-colors ${
                    view === 'settings'
                      ? 'font-medium text-[#ebaf00]'
                      : 'text-white/70 hover:bg-white/[0.05] hover:text-white'
                  }`}
                >
                  <Link2 className="size-[18px] shrink-0 stroke-[1.7]" aria-hidden="true" />
                  {!collapsed && <span className="truncate">Connect Server</span>}
                </button>
              </li>
            )}
          </ul>
        </section>
      </div>
    </div>
  );

  const videosList = videosData?.videos ?? overview?.onChainVideosPreview ?? [];

  return (
    <div className="plex-app-bg flex min-h-dvh flex-col text-[#eeeeee]">
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main content
      </a>

      {/* Toast notification anchored above PlayerDock */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed right-4 bottom-[6.75rem] z-50 max-w-[calc(100dvw-2rem)] truncate rounded-[4px] border border-white/15 bg-[#1a1a1c]/95 px-3.5 py-2 text-xs font-medium text-white shadow-xl backdrop-blur-md lg:bottom-[5.5rem]"
        >
          {toast}
        </div>
      )}

      {/* 48px Authentic 1:1 Plex Top NavBar (zero border-bottom) */}
      <header className="sticky top-0 z-40 flex h-12 shrink-0 items-center gap-2 bg-black/60 px-3 backdrop-blur-md sm:gap-3 sm:px-4">
        <button
          type="button"
          onClick={() => {
            if (window.matchMedia('(min-width: 1024px)').matches) {
              setSidebarCollapsed((prev) => !prev);
            } else {
              setMobileNavOpen(true);
            }
          }}
          aria-label="Toggle navigation sidebar"
          aria-expanded={mobileNavOpen}
          className="flex size-9 shrink-0 items-center justify-center rounded-[4px] text-white/75 transition-colors hover:text-white"
        >
          <Menu className="size-5 stroke-[1.75]" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => navigate('home')}
          aria-label="iqlex Home"
          className="flex shrink-0 items-center py-1"
        >
          <IqlexWordmark className="h-[22px] w-auto" />
        </button>

        {/* 32px Translucent Pill Search Trigger */}
        <button
          type="button"
          onClick={() => setCmdOpen(true)}
          aria-label="Search (Command K)"
          className="ml-1 flex h-8 min-w-0 flex-1 items-center justify-between gap-2 rounded-full bg-white/10 px-3 text-left text-[13px] text-white/55 transition-colors hover:bg-white/15 hover:text-white/80 sm:ml-2 sm:max-w-[460px]"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <Search className="size-3.5 shrink-0 text-white/65" aria-hidden="true" />
            <span className="truncate">Search</span>
          </span>
          <kbd className="hidden shrink-0 font-mono text-[11px] text-white/40 sm:inline">⌘K</kbd>
        </button>

        {/* Right: Authentic Plex Utility Buttons */}
        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
          {connectionMode === 'on-chain-static' && (
            <button
              type="button"
              onClick={() => navigate('settings')}
              title="On-Chain IQ Mode (click to connect a self-hosted server)"
              className="hidden h-7 items-center gap-1.5 rounded-full border border-[#ebaf00]/35 bg-[#ebaf00]/12 px-2.5 text-[11px] font-medium text-[#ebaf00] transition-colors hover:bg-[#ebaf00]/20 sm:inline-flex"
            >
              <Globe className="size-3" aria-hidden="true" />
              <span>On-Chain IQ</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleSyncVideos()}
            disabled={syncingVideos}
            title="Refresh library"
            aria-label="Refresh library"
            className="flex size-8 items-center justify-center rounded-[4px] text-white/70 transition-colors hover:text-white disabled:opacity-50"
          >
            <RefreshCw
              className={`size-[17px] ${syncingVideos ? 'animate-spin text-[#ebaf00]' : ''}`}
              aria-hidden="true"
            />
          </button>

          {backendConnected && (
            <button
              type="button"
              onClick={() => setAddModalState({ open: true, serverId: 'srv_global_public' })}
              title="Add Media"
              aria-label="Add Media"
              className="flex size-8 items-center justify-center rounded-[4px] text-white/70 transition-colors hover:text-white"
            >
              <Plus className="size-[19px] stroke-[1.8]" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={() => navigate('settings')}
            title="Settings"
            aria-label="Settings"
            aria-current={view === 'settings' ? 'page' : undefined}
            className={`flex size-8 items-center justify-center rounded-[4px] transition-colors ${
              view === 'settings' ? 'text-[#ebaf00]' : 'text-white/70 hover:text-white'
            }`}
          >
            <Wrench className="size-[17px] stroke-[1.75]" aria-hidden="true" />
          </button>

          {backendConnected && (
            <button
              type="button"
              onClick={() => openServer('srv_global_public')}
              title="Global Library"
              aria-label="Open Global Library"
              className="ml-1 flex size-7 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25"
            >
              <User className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      {/* Sidebar + Main Content Body */}
      <div className="flex min-h-0 flex-1">
        {/* Desktop Collapsible Left Sidebar (248px / 60px) */}
        <aside
          className={`hidden shrink-0 bg-black/[0.18] transition-[width] duration-150 lg:sticky lg:top-12 lg:block lg:h-[calc(100dvh-3rem)] ${
            sidebarCollapsed ? 'w-[60px]' : 'w-[248px]'
          }`}
        >
          {renderSidebarNav(sidebarCollapsed, false)}
        </aside>

        {/* Mobile Drawer */}
        <dialog
          ref={mobileDrawerRef}
          aria-label="Navigation menu"
          className="iq-drawer justify-start"
          onClose={() => setMobileNavOpen(false)}
          onClick={(e) => {
            if (e.target === mobileDrawerRef.current) {
              mobileDrawerRef.current.close();
            }
          }}
        >
          <div className="h-full w-[min(270px,82dvw)] border-r border-white/[0.08] bg-[#141416] shadow-2xl">
            {renderSidebarNav(false, true)}
          </div>
        </dialog>

        {/* Main Scrolling Content Canvas */}
        <main
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1 px-4 pt-4 pb-28 outline-none sm:px-8 lg:pb-24"
        >
          {bootError ? (
            <div
              role="alert"
              className="plex-panel flex max-w-xl flex-col items-start gap-3 rounded-[6px] p-6"
            >
              <h1 className="text-base font-bold text-white">Unable to load media catalog</h1>
              <p className="text-sm text-white/65">{bootError}</p>
              <button
                type="button"
                onClick={() => void bootstrapConnection()}
                className="plex-btn-gold rounded-[4px] px-4 py-2 text-xs"
              >
                Retry Connection
              </button>
            </div>
          ) : !overview ? (
            <div className="flex flex-col items-center justify-center gap-3 py-28 text-sm text-white/60">
              <Loader2 className="size-6 animate-spin text-[#ebaf00]" aria-hidden="true" />
              <p>Loading library...</p>
            </div>
          ) : (
            <>
              {view === 'home' && (
                <HomeView
                  overview={overview}
                  videos={videosList}
                  backendConnected={backendConnected}
                  onNavigate={navigate}
                  onOpenVideo={handleOpenVideo}
                />
              )}

              {view === 'library' && (
                <LibraryView
                  activeTab={libraryTab}
                  onTabChange={setLibraryTab}
                  selectedArtist={libraryArtist}
                  onSelectArtist={setLibraryArtist}
                  initialArtists={overview.topArtists}
                  backendConnected={backendConnected}
                  onOpenSettings={() => navigate('settings')}
                  onOpenVideos={() => navigate('videos')}
                  onAddTrackToServer={
                    backendConnected
                      ? (track) =>
                          setAddModalState({
                            open: true,
                            serverId: 'srv_global_public',
                            track,
                          })
                      : undefined
                  }
                />
              )}

              {view === 'videos' && (
                <VideosView
                  videosData={videosData}
                  syncing={syncingVideos}
                  onRefresh={() => void handleSyncVideos()}
                  onOpenVideo={handleOpenVideo}
                  onOpenAddPublic={
                    backendConnected
                      ? () => setAddModalState({ open: true, serverId: 'srv_global_public' })
                      : undefined
                  }
                  onAddVideoToServer={
                    backendConnected
                      ? (video) =>
                          setAddModalState({
                            open: true,
                            serverId: 'srv_global_public',
                            video,
                          })
                      : undefined
                  }
                />
              )}

              {view === 'settings' && (
                <SettingsView
                  overview={overview}
                  videosCount={videosList.length}
                  auditData={auditData}
                  connectionMode={connectionMode}
                  customServerUrl={customServerUrl}
                  activeGatewayUrl={activeGatewayUrl}
                  onConnectServer={handleConnectCustomServer}
                  onDisconnectServer={handleDisconnectCustomServer}
                />
              )}

              {view === 'server' && backendConnected && (
                <ServerView
                  serverId={activeServerId}
                  servers={orderedServers}
                  unlockTokens={unlockTokens}
                  unlockToken={unlockTokens[activeServerId]}
                  videos={videosList}
                  refreshTick={serverRefreshTick}
                  onSelectServer={openServer}
                  onCreateServer={() => setCreateServerOpen(true)}
                  onUnlocked={(id, token) => {
                    setUnlockTokens((prev) => ({ ...prev, [id]: token }));
                    void reloadServers();
                    notify('Family Vault unlocked');
                  }}
                  onLocked={(id) => {
                    if (currentTrack?.id.startsWith(`srv:${id}:`)) {
                      pause();
                    }
                    setUnlockTokens((prev) => {
                      const next = { ...prev };
                      delete next[id];
                      return next;
                    });
                    setServerRefreshTick((t) => t + 1);
                    void reloadServers();
                    notify('Vault locked');
                  }}
                  onOpenAddItem={(id) => setAddModalState({ open: true, serverId: id })}
                  onOpenVideo={handleOpenVideo}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Persistent Flush Full-Width Plex Web Bottom Audio Bar */}
      <PlayerDock />
      <QueueDrawer />

      {/* Full-Screen Black Plex Cinema Video Player */}
      <VideoTheaterModal
        video={activeVideo}
        onClose={() => setActiveVideo(null)}
        onAddToServer={
          backendConnected
            ? (video) => {
                setActiveVideo(null);
                setAddModalState({
                  open: true,
                  serverId: 'srv_global_public',
                  video,
                });
              }
            : undefined
        }
      />

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        backendConnected={backendConnected}
        videos={videosList}
        artists={overview?.topArtists ?? []}
        playableTracks={overview?.playableTracks ?? []}
        servers={backendConnected ? orderedServers : []}
        onNavigate={navigate}
        onOpenServer={backendConnected ? openServer : undefined}
        onPlayTrack={(track, list) => playTrack(track, list)}
        onOpenVideo={handleOpenVideo}
      />

      {backendConnected && (
        <>
          <CreateServerModal
            open={createServerOpen}
            onClose={() => setCreateServerOpen(false)}
            onCreated={(server, token) => {
              if (token) {
                setUnlockTokens((prev) => ({ ...prev, [server.id]: token }));
              }
              void reloadServers();
              openServer(server.id);
              notify(`Created "${server.name}"`);
            }}
          />

          <AddToServerModal
            open={addModalState.open}
            servers={servers}
            unlockTokens={unlockTokens}
            defaultServerId={addModalState.serverId}
            prefillTrack={addModalState.track}
            prefillVideo={addModalState.video}
            playableTracks={overview?.playableTracks ?? []}
            videos={videosList}
            onClose={() => setAddModalState({ open: false })}
            onAdded={(srvId, itemTitle) => {
              void reloadServers();
              setServerRefreshTick((t) => t + 1);
              notify(`Added "${itemTitle}"`);
              openServer(srvId);
            }}
          />
        </>
      )}
    </div>
  );
}

export default function App() {
  return (
    <PlayerProvider>
      <PlexAppShell />
    </PlayerProvider>
  );
}
