import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Film,
  ListEnd,
  ListPlus,
  Loader2,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Plus,
  Search,
  Server,
  Shuffle,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { fetchTracks } from '@/api/client';
import { TrackArtwork } from '@/components/TrackArtwork';
import { usePlayer } from '@/context/PlayerContext';
import { formatDuration, formatNumber } from '@/lib/format';
import type { ArtistSummary, CatalogTrack, LibraryTab } from '@/types/api';

interface LibraryViewProps {
  activeTab: LibraryTab;
  onTabChange: (tab: LibraryTab) => void;
  selectedArtist: string;
  onSelectArtist: (artist: string) => void;
  initialArtists: ArtistSummary[];
  backendConnected: boolean;
  onOpenSettings: () => void;
  onOpenVideos: () => void;
  onAddTrackToServer?: (track: CatalogTrack) => void;
}

type SortKey = 'default' | 'title' | 'artist' | 'year' | 'duration';

interface RowMenuState {
  track: CatalogTrack;
  top: number;
  left: number;
}

const PAGE_SIZE = 80;

export function LibraryView({
  activeTab,
  onTabChange,
  selectedArtist,
  onSelectArtist,
  initialArtists,
  backendConnected,
  onOpenSettings,
  onOpenVideos,
  onAddTrackToServer,
}: LibraryViewProps) {
  const { currentTrack, isPlaying, isLoading, playTrack, playNext, togglePlay, addToQueue } =
    usePlayer();

  const [query, setQuery] = useState('');
  const [artistQuery, setArtistQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('default');
  const [tracks, setTracks] = useState<CatalogTrack[]>([]);
  const [artists, setArtists] = useState<ArtistSummary[]>(initialArtists);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rowMenu, setRowMenu] = useState<RowMenuState | null>(null);

  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialArtists.length > 0 && artists.length === 0) {
      setArtists(initialArtists);
    }
  }, [artists.length, initialArtists]);

  useEffect(() => {
    if (!backendConnected) {
      setTracks([]);
      setTotal(0);
      setOffset(0);
      setLoading(false);
      setError(null);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      fetchTracks({
        q: query.trim() || undefined,
        artist: selectedArtist || undefined,
        sort: sortBy === 'default' ? undefined : sortBy,
        limit: PAGE_SIZE,
        offset: 0,
      })
        .then((res) => {
          if (!active) return;
          setTracks(res.tracks);
          setTotal(res.total);
          setOffset(res.tracks.length);
          if (res.artists.length > 0) setArtists(res.artists);
          setLoading(false);
        })
        .catch((err) => {
          if (!active) return;
          setError(err instanceof Error ? err.message : 'Failed to load music library');
          setLoading(false);
        });
    }, 120);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [backendConnected, query, selectedArtist, sortBy]);

  // Close row overflow menu on outside click, Escape, scroll, or resize
  useEffect(() => {
    if (!rowMenu) return;

    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setRowMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setRowMenu(null);
      }
    };
    const onDismiss = () => setRowMenu(null);

    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onDismiss, true);
    window.addEventListener('resize', onDismiss);

    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onDismiss, true);
      window.removeEventListener('resize', onDismiss);
    };
  }, [rowMenu]);

  const orderedArtists = useMemo(() => {
    const named: ArtistSummary[] = [];
    const unknown: ArtistSummary[] = [];
    for (const a of artists) {
      if (a.name.trim().toLowerCase() === 'unknown artist') {
        unknown.push(a);
      } else {
        named.push(a);
      }
    }
    return [...named, ...unknown];
  }, [artists]);

  const filteredArtists = useMemo(() => {
    const q = artistQuery.trim().toLowerCase();
    if (!q) return orderedArtists;
    return orderedArtists.filter((a) => a.name.toLowerCase().includes(q));
  }, [artistQuery, orderedArtists]);

  const selectedArtistSummary = useMemo(
    () => (selectedArtist ? artists.find((a) => a.name === selectedArtist) ?? null : null),
    [artists, selectedArtist],
  );

  const loadMore = async () => {
    if (loadingMore || tracks.length >= total) return;
    setLoadingMore(true);
    try {
      const res = await fetchTracks({
        q: query.trim() || undefined,
        artist: selectedArtist || undefined,
        sort: sortBy === 'default' ? undefined : sortBy,
        limit: PAGE_SIZE,
        offset,
      });
      setTracks((prev) => [...prev, ...res.tracks]);
      setOffset((prev) => prev + res.tracks.length);
    } finally {
      setLoadingMore(false);
    }
  };

  const handleShufflePlay = () => {
    if (tracks.length === 0) return;
    const shuffled = [...tracks];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    playTrack(shuffled[0], shuffled);
  };

  const openRowMenu = (track: CatalogTrack, anchor: HTMLButtonElement) => {
    if (rowMenu?.track.id === track.id) {
      setRowMenu(null);
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const menuWidth = 176;
    const menuHeight = onAddTrackToServer ? 124 : 88;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const showAbove = rect.bottom + menuHeight + 12 > window.innerHeight;
    const top = showAbove ? Math.max(8, rect.top - menuHeight - 6) : rect.bottom + 6;
    setRowMenu({ track, top, left });
  };

  const selectArtistFromGrid = (artistName: string) => {
    onSelectArtist(artistName);
    onTabChange('tracks');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  if (!backendConnected) {
    return (
      <div className="flex flex-col gap-5">
        <div className="border-b border-white/[0.08] pb-3">
          <h1 className="text-[18px] font-bold text-white">Music</h1>
        </div>
        <section className="plex-panel flex max-w-2xl flex-col items-start gap-4 rounded-[6px] p-6">
          <div className="flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-[6px] border border-[#ebaf00]/30 bg-[#ebaf00]/12 text-[#ebaf00]">
              <Server className="size-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-[16px] font-bold text-white">Connect a Self-Hosted iqlex Server</h2>
              <p className="text-xs text-white/55">
                On-Chain IQ Mode streams verified on-chain videos directly without a backend.
              </p>
            </div>
          </div>
          <p className="text-sm leading-relaxed text-white/65">
            To browse and stream your personal music library, cover art, and OpenSubsonic endpoints, start your own iqlex server (Docker or local Node.js) and enter its URL in Settings.
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onOpenSettings}
              className="plex-btn-gold inline-flex h-9 items-center gap-1.5 rounded-[4px] px-4 text-xs"
            >
              <Server className="size-3.5" aria-hidden="true" />
              <span>Open Server Settings</span>
            </button>
            <button
              type="button"
              onClick={onOpenVideos}
              className="plex-btn inline-flex h-9 items-center gap-1.5 rounded-[4px] px-3.5 text-xs font-medium text-white/80 hover:text-white"
            >
              <Film className="size-3.5 text-[#ebaf00]" aria-hidden="true" />
              <span>Browse On-Chain Movies &amp; MVs</span>
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Unified 1:1 Plex Music Header + Tracks / Artists Sub-Tabs */}
      <div className="flex flex-col gap-3 border-b border-white/[0.08]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-baseline gap-2.5">
            <h1 className="text-[18px] font-bold text-white">Music</h1>
            <span className="text-[12px] text-white/45 tabular-nums">
              {activeTab === 'tracks'
                ? `${formatNumber(total)} ${total === 1 ? 'track' : 'tracks'}`
                : `${formatNumber(filteredArtists.length)} ${filteredArtists.length === 1 ? 'artist' : 'artists'}`}
            </span>
          </div>

          {activeTab === 'tracks' && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (tracks.length > 0) playTrack(tracks[0], tracks);
                }}
                disabled={tracks.length === 0}
                className="plex-btn-gold inline-flex h-8 items-center gap-1.5 rounded-[4px] px-3.5 text-xs disabled:opacity-40"
              >
                <Play className="size-3.5 fill-current" aria-hidden="true" />
                <span>Play</span>
              </button>

              <button
                type="button"
                onClick={handleShufflePlay}
                disabled={tracks.length === 0}
                className="plex-btn inline-flex h-8 items-center gap-1.5 rounded-[4px] px-3 text-xs font-medium text-white/80 hover:text-white disabled:opacity-40"
              >
                <Shuffle className="size-3.5" aria-hidden="true" />
                <span>Shuffle</span>
              </button>
            </div>
          )}
        </div>

        {/* Clean 1:1 Plex Music Sub-Tabs: Tracks | Artists */}
        <div
          className="flex items-center gap-6 text-[13px]"
          role="tablist"
          aria-label="Music library views"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'tracks'}
            onClick={() => onTabChange('tracks')}
            className={`-mb-px inline-flex shrink-0 items-baseline gap-1.5 border-b-2 pb-2.5 font-medium transition-colors ${
              activeTab === 'tracks'
                ? 'border-[#ebaf00] text-[#ebaf00]'
                : 'border-transparent text-white/60 hover:text-white'
            }`}
          >
            <span>Tracks</span>
            {total > 0 && (
              <span className="font-mono text-[11px] text-white/35 tabular-nums">
                {formatNumber(total)}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'artists'}
            onClick={() => onTabChange('artists')}
            className={`-mb-px inline-flex shrink-0 items-baseline gap-1.5 border-b-2 pb-2.5 font-medium transition-colors ${
              activeTab === 'artists'
                ? 'border-[#ebaf00] text-[#ebaf00]'
                : 'border-transparent text-white/60 hover:text-white'
            }`}
          >
            <span>Artists</span>
            {orderedArtists.length > 0 && (
              <span className="font-mono text-[11px] text-white/35 tabular-nums">
                {formatNumber(orderedArtists.length)}
              </span>
            )}
          </button>
        </div>
      </div>

      {activeTab === 'tracks' ? (
        <>
          {/* Compact Filter Bar: Search + Artist + Sort */}
          <div className="plex-panel flex flex-col gap-2.5 rounded-[6px] p-3 lg:flex-row lg:items-center">
            <div className="relative flex min-w-0 flex-1 items-center">
              <Search
                className="pointer-events-none absolute left-3 size-3.5 text-white/45"
                aria-hidden="true"
              />
              <label htmlFor="library-search-input" className="visually-hidden">
                Search music library by title, artist, or producer
              </label>
              <input
                id="library-search-input"
                name="q"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter by title, artist, producer..."
                className="plex-input h-9 w-full rounded-[4px] pl-9 pr-8 text-[13px] placeholder-white/40"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search query"
                  className="absolute right-2 flex size-6 items-center justify-center rounded text-white/50 hover:text-white"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 lg:flex lg:shrink-0 lg:items-center">
              <div className="min-w-0">
                <label htmlFor="library-artist-filter" className="visually-hidden">
                  Filter by artist
                </label>
                <select
                  id="library-artist-filter"
                  name="artist"
                  value={selectedArtist}
                  onChange={(e) => onSelectArtist(e.target.value)}
                  className="plex-input h-9 w-full truncate rounded-[4px] pl-3 pr-8 text-[12px] lg:w-52"
                >
                  <option value="">All Artists ({orderedArtists.length})</option>
                  {orderedArtists.map((a) => (
                    <option key={a.name} value={a.name}>
                      {a.name} ({a.trackCount})
                    </option>
                  ))}
                </select>
              </div>

              <div className="relative min-w-0">
                <ArrowUpDown
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-white/45"
                  aria-hidden="true"
                />
                <label htmlFor="library-sort-select" className="visually-hidden">
                  Sort tracks
                </label>
                <select
                  id="library-sort-select"
                  name="sort"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortKey)}
                  className="plex-input h-9 w-full truncate rounded-[4px] pl-8 pr-8 text-[12px] lg:w-48"
                >
                  <option value="default">Sort: Default</option>
                  <option value="title">Sort: Title A-Z</option>
                  <option value="artist">Sort: Artist A-Z</option>
                  <option value="year">Sort: Year (Newest)</option>
                  <option value="duration">Sort: Longest</option>
                </select>
              </div>
            </div>
          </div>

          {/* Active Artist Chip */}
          {selectedArtist && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 rounded-full border border-[#ebaf00]/35 bg-[#ebaf00]/12 py-1 pl-1.5 pr-2 text-xs font-medium text-[#ebaf00]">
                <TrackArtwork
                  artworkUrl={selectedArtistSummary?.artworkUrl}
                  seed={selectedArtist}
                  className="size-5 shrink-0 rounded-full"
                  initialsClassName="text-[9px]"
                />
                <span>Artist: {selectedArtist}</span>
                <button
                  type="button"
                  onClick={() => onSelectArtist('')}
                  aria-label={`Clear artist filter ${selectedArtist}`}
                  className="flex size-4 items-center justify-center rounded-full text-[#ebaf00]/80 transition-colors hover:bg-[#ebaf00]/20 hover:text-white"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-[6px] border border-red-400/30 bg-red-950/45 p-4 text-sm text-red-200"
            >
              {error}
            </div>
          )}

          {/* Ultra-Clean 1:1 Plex Track Table with Real Cover Art */}
          <div className="plex-panel rounded-[6px]">
            {/* Desktop Header */}
            <div className="hidden items-center gap-3 rounded-t-[6px] border-b border-white/[0.08] bg-black/35 px-4 py-2 text-[11px] font-semibold tracking-wider text-white/45 uppercase md:grid md:grid-cols-[40px_minmax(0,1.7fr)_minmax(110px,0.85fr)_52px_56px_36px]">
              <span className="text-center">#</span>
              <span>Title</span>
              <span>Producer</span>
              <span className="text-right">Year</span>
              <span className="text-right">Time</span>
              <span className="visually-hidden">More</span>
            </div>

            {loading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-sm text-white/55">
                <Loader2 className="size-5 animate-spin text-[#ebaf00]" aria-hidden="true" />
                <span>Loading music library...</span>
              </div>
            ) : tracks.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-sm text-white/50">
                <Music2 className="size-8 opacity-40" aria-hidden="true" />
                <p>No tracks matched your filter.</p>
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    onSelectArtist('');
                    setSortBy('default');
                  }}
                  className="plex-btn mt-1 rounded-[4px] px-3 py-1.5 text-xs font-medium text-white"
                >
                  Reset filters
                </button>
              </div>
            ) : (
              <ul role="list" className="divide-y divide-white/[0.05]">
                {tracks.map((track, idx) => {
                  const isCurrent = currentTrack?.id === track.id;
                  const isRowPlaying = isCurrent && isPlaying;
                  const isRowLoading = isCurrent && isLoading;
                  const deferredClass = idx >= 20 ? 'track-row-deferred' : '';
                  const menuOpen = rowMenu?.track.id === track.id;
                  const albumDetail =
                    track.album &&
                    track.album.trim().toLowerCase() !== track.title.trim().toLowerCase()
                      ? track.album
                      : null;
                  const desktopCredit = track.producer
                    ? `prod. ${track.producer}`
                    : albumDetail;

                  const handleActivate = () => {
                    if (isCurrent) togglePlay();
                    else playTrack(track, tracks);
                  };

                  return (
                    <li
                      key={track.id}
                      onClick={handleActivate}
                      className={`${deferredClass} group flex cursor-pointer items-center gap-2.5 px-3 py-2 transition-colors sm:px-4 md:grid md:grid-cols-[40px_minmax(0,1.7fr)_minmax(110px,0.85fr)_52px_56px_36px] md:gap-3 ${
                        isCurrent ? 'bg-[#ebaf00]/10' : 'hover:bg-white/[0.04]'
                      }`}
                    >
                      {/* Col 1: Play / Index */}
                      <div className="flex w-7 shrink-0 items-center justify-center md:w-10">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleActivate();
                          }}
                          aria-label={`${isRowPlaying ? 'Pause' : 'Play'} ${track.title} by ${track.artist}`}
                          className={`flex size-7 items-center justify-center rounded-full transition-colors md:size-8 ${
                            isCurrent
                              ? 'bg-[#ebaf00] text-[#141414]'
                              : 'text-white/50 group-hover:bg-[#ebaf00] group-hover:text-[#141414]'
                          }`}
                        >
                          {isRowLoading ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          ) : isRowPlaying ? (
                            <Pause className="size-3.5 fill-current" aria-hidden="true" />
                          ) : isCurrent ? (
                            <Volume2 className="size-3.5" aria-hidden="true" />
                          ) : (
                            <>
                              <span className="font-mono text-xs tabular-nums group-hover:hidden">
                                {idx + 1}
                              </span>
                              <Play
                                className="hidden size-3.5 translate-x-[0.5px] fill-current group-hover:inline"
                                aria-hidden="true"
                              />
                            </>
                          )}
                        </button>
                      </div>

                      {/* Col 2: Real 38px Cover Thumbnail + Title & Artist */}
                      <div className="flex min-w-0 flex-1 items-center gap-3 md:flex-initial">
                        <TrackArtwork
                          artworkUrl={track.artworkUrl}
                          seed={`${track.artist} ${track.title}`}
                          className="size-[38px] shrink-0 rounded-[3px] shadow-xs"
                          initialsClassName="text-[11px]"
                        />

                        <div className="min-w-0 flex-1">
                          <p
                            className={`truncate text-[13px] font-medium ${
                              isCurrent ? 'text-[#ebaf00]' : 'text-[#eeeeee]'
                            }`}
                          >
                            {track.title}
                          </p>
                          <p className="truncate text-[12px] text-white/55">
                            {track.artist}
                            {track.featuredArtists.length > 0 &&
                              ` feat. ${track.featuredArtists.join(', ')}`}
                            {track.producer && (
                              <span className="text-white/40 md:hidden">
                                {' · '}prod. {track.producer}
                              </span>
                            )}
                            {!track.producer && track.year && (
                              <span className="text-white/40 md:hidden">
                                {' · '}
                                {track.year}
                              </span>
                            )}
                          </p>
                        </div>
                      </div>

                      {/* Col 3: Producer / Album (desktop) */}
                      <div className="hidden min-w-0 md:block">
                        {desktopCredit && (
                          <p className="truncate text-[12px] text-white/60">{desktopCredit}</p>
                        )}
                      </div>

                      {/* Col 4: Year (desktop) */}
                      <span className="hidden text-right font-mono text-[12px] text-white/45 tabular-nums md:block">
                        {track.year ?? ''}
                      </span>

                      {/* Col 5: Duration */}
                      <span className="shrink-0 text-right font-mono text-[12px] text-white/45 tabular-nums md:w-auto">
                        {formatDuration(track.durationSec)}
                      </span>

                      {/* Col 6: Quiet overflow menu trigger */}
                      <div className="flex shrink-0 items-center justify-end">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openRowMenu(track, e.currentTarget);
                          }}
                          aria-label={`More actions for ${track.title}`}
                          aria-haspopup="menu"
                          aria-expanded={menuOpen}
                          className={`flex size-8 items-center justify-center rounded-[4px] transition-colors ${
                            menuOpen
                              ? 'bg-white/10 text-white'
                              : 'text-white/40 hover:bg-white/[0.08] hover:text-white md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100'
                          }`}
                        >
                          <MoreHorizontal className="size-4" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {!loading && tracks.length < total && (
              <div className="flex justify-center rounded-b-[6px] border-t border-white/[0.08] bg-black/30 p-3.5">
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                  className="plex-btn inline-flex h-8 items-center gap-2 rounded-[4px] px-4 text-xs font-medium text-white"
                >
                  {loadingMore && (
                    <Loader2 className="size-3.5 animate-spin text-[#ebaf00]" aria-hidden="true" />
                  )}
                  <span>Load more ({formatNumber(total - tracks.length)} remaining)</span>
                </button>
              </div>
            )}
          </div>
        </>
      ) : (
        /* Artists Tab: Crisp Plex Grid of Real Artist Cards */
        <div className="flex flex-col gap-5">
          <div className="plex-panel flex items-center rounded-[6px] p-3">
            <div className="relative flex min-w-0 flex-1 items-center">
              <Search
                className="pointer-events-none absolute left-3 size-3.5 text-white/45"
                aria-hidden="true"
              />
              <label htmlFor="library-artist-search" className="visually-hidden">
                Filter artists by name
              </label>
              <input
                id="library-artist-search"
                name="artistQuery"
                type="search"
                value={artistQuery}
                onChange={(e) => setArtistQuery(e.target.value)}
                placeholder="Filter artists..."
                className="plex-input h-9 w-full rounded-[4px] pl-9 pr-8 text-[13px] placeholder-white/40"
              />
              {artistQuery && (
                <button
                  type="button"
                  onClick={() => setArtistQuery('')}
                  aria-label="Clear artist search"
                  className="absolute right-2 flex size-6 items-center justify-center rounded text-white/50 hover:text-white"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {filteredArtists.length === 0 ? (
            <div className="plex-panel flex flex-col items-center justify-center gap-2 rounded-[6px] py-16 text-center text-sm text-white/50">
              <Users className="size-8 opacity-40" aria-hidden="true" />
              <p>No artists matched that filter.</p>
              {artistQuery && (
                <button
                  type="button"
                  onClick={() => setArtistQuery('')}
                  className="plex-btn mt-1 rounded-[4px] px-3 py-1.5 text-xs font-medium text-white"
                >
                  Reset filter
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-x-5 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {filteredArtists.map((a) => (
                <article key={a.name} className="group flex min-w-0 flex-col">
                  <button
                    type="button"
                    onClick={() => selectArtistFromGrid(a.name)}
                    aria-label={`View ${a.trackCount} tracks by ${a.name}`}
                    className="flex min-w-0 flex-col items-center text-center focus-visible:outline-none"
                  >
                    <div className="plex-artist-frame relative aspect-square w-full overflow-hidden bg-black/50">
                      <TrackArtwork
                        artworkUrl={a.artworkUrl}
                        seed={a.name}
                        className="h-full w-full"
                        initialsClassName="text-[28px]"
                      />
                    </div>
                    <h2 className="mt-2.5 w-full truncate text-[14px] leading-snug font-medium text-[#eeeeee] group-hover:underline">
                      {a.name}
                    </h2>
                    <p className="mt-0.5 w-full truncate text-[12px] text-white/50 tabular-nums">
                      {formatNumber(a.trackCount)} {a.trackCount === 1 ? 'track' : 'tracks'}
                    </p>
                  </button>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Fixed-position dark Plex row overflow popover */}
      {rowMenu && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Actions for ${rowMenu.track.title}`}
          style={{ top: rowMenu.top, left: rowMenu.left }}
          className="fixed z-50 w-44 rounded-[6px] border border-white/12 bg-[#1f1f22] py-1 shadow-2xl"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              playNext(rowMenu.track);
              setRowMenu(null);
            }}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] text-white/85 transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <ListEnd className="size-3.5 text-white/60" aria-hidden="true" />
            <span>Play Next</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              addToQueue(rowMenu.track);
              setRowMenu(null);
            }}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] text-white/85 transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <ListPlus className="size-3.5 text-white/60" aria-hidden="true" />
            <span>Add to Queue</span>
          </button>

          {onAddTrackToServer && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = rowMenu.track;
                setRowMenu(null);
                onAddTrackToServer(target);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] text-white/85 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              <Plus className="size-3.5 text-white/60" aria-hidden="true" />
              <span>Add to Server</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
