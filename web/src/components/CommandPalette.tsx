import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Film,
  Globe,
  Home,
  Loader2,
  Lock,
  Music2,
  Search,
  Server,
  Wrench,
  X,
} from 'lucide-react';
import { fetchTracks } from '@/api/client';
import { TrackArtwork } from '@/components/TrackArtwork';
import { formatDuration, formatNumber } from '@/lib/format';
import type {
  ArtistSummary,
  CatalogTrack,
  NavigateOptions,
  NavView,
  OnChainMediaItem,
  PlexServerView,
} from '@/types/api';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  backendConnected: boolean;
  videos: OnChainMediaItem[];
  artists: ArtistSummary[];
  playableTracks: CatalogTrack[];
  servers?: PlexServerView[];
  onNavigate: (view: NavView, opts?: NavigateOptions) => void;
  onOpenServer?: (serverId: string) => void;
  onPlayTrack: (track: CatalogTrack, queue?: CatalogTrack[]) => void;
  onOpenVideo: (video: OnChainMediaItem) => void;
}

type CommandResult =
  | { kind: 'view'; id: string; title: string; subtitle: string; view: NavView }
  | { kind: 'server'; id: string; title: string; subtitle: string; server: PlexServerView }
  | { kind: 'artist'; id: string; title: string; subtitle: string; artist: ArtistSummary }
  | { kind: 'video'; id: string; title: string; subtitle: string; video: OnChainMediaItem }
  | { kind: 'track'; id: string; title: string; subtitle: string; track: CatalogTrack };

const QUICK_VIEWS: Array<{ view: NavView; title: string; subtitle: string }> = [
  { view: 'home', title: 'Home', subtitle: 'Continue watching, recently added music, and artists' },
  { view: 'library', title: 'Music', subtitle: 'Browse all tracks and artists' },
  { view: 'videos', title: 'Movies & MVs', subtitle: 'Watch movies, episodes, and music videos' },
  { view: 'settings', title: 'Settings', subtitle: 'Native apps, OpenSubsonic, and server info' },
];

export function CommandPalette({
  open,
  onClose,
  backendConnected,
  videos,
  artists,
  playableTracks,
  servers = [],
  onNavigate,
  onOpenServer,
  onPlayTrack,
  onOpenVideo,
}: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const pressedOutsideRef = useRef(false);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const [query, setQuery] = useState('');
  const [searchedTracks, setSearchedTracks] = useState<CatalogTrack[]>([]);
  const [allArtists, setAllArtists] = useState<ArtistSummary[]>(artists);
  const [searching, setSearching] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (artists.length > 0 && allArtists.length === 0) {
      setAllArtists(artists);
    }
  }, [artists, allArtists.length]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      window.requestAnimationFrame(() => inputRef.current?.focus());
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (!backendConnected) {
      setSearchedTracks([]);
      setSearching(false);
      return;
    }
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchedTracks(playableTracks.slice(0, 6));
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      fetchTracks({ q: trimmed, limit: 10 })
        .then((res) => {
          if (!cancelled) {
            setSearchedTracks(res.tracks);
            if (res.artists.length > 0) setAllArtists(res.artists);
            setSearching(false);
          }
        })
        .catch(() => {
          if (!cancelled) setSearching(false);
        });
    }, 140);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [backendConnected, open, query, playableTracks]);

  const results = useMemo<CommandResult[]>(() => {
    const q = query.trim().toLowerCase();
    const out: CommandResult[] = [];

    for (const track of searchedTracks) {
      const details: string[] = [track.artist];
      if (track.producer) details.push(`prod. ${track.producer}`);
      if (track.year) details.push(String(track.year));
      details.push(formatDuration(track.durationSec));
      out.push({
        kind: 'track',
        id: `track:${track.id}`,
        title: track.title,
        subtitle: details.join(' · '),
        track,
      });
    }

    const artistPool = allArtists.length > 0 ? allArtists : artists;
    const matchedArtists = artistPool
      .filter((a) => {
        const lower = a.name.toLowerCase();
        if (!q && lower === 'unknown artist') return false;
        return !q || lower.includes(q);
      })
      .slice(0, q ? 6 : 5);
    for (const artist of matchedArtists) {
      out.push({
        kind: 'artist',
        id: `artist:${artist.name}`,
        title: artist.name,
        subtitle: `${formatNumber(artist.trackCount)} ${artist.trackCount === 1 ? 'track' : 'tracks'}`,
        artist,
      });
    }

    const matchedVideos = videos
      .filter(
        (v) =>
          !q ||
          v.title.toLowerCase().includes(q) ||
          (v.artist ?? '').toLowerCase().includes(q),
      )
      .slice(0, q ? 6 : 4);
    for (const video of matchedVideos) {
      const subParts: string[] = [];
      if (video.artist) subParts.push(video.artist);
      if (video.resolution) subParts.push(`${video.resolution}p`);
      if (video.durationSec != null) subParts.push(formatDuration(video.durationSec));
      out.push({
        kind: 'video',
        id: `video:${video.id}`,
        title: video.title,
        subtitle: subParts.join(' · ') || 'Video',
        video,
      });
    }

    if (onOpenServer && servers.length > 0) {
      const matchedServers = servers.filter(
        (s) =>
          !q ||
          s.name.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q),
      );
      for (const srv of matchedServers.slice(0, 4)) {
        out.push({
          kind: 'server',
          id: `server:${srv.id}`,
          title: srv.name,
          subtitle:
            srv.mode === 'private_encrypted' ? 'Encrypted Private Vault' : 'Shared Library',
          server: srv,
        });
      }
    }

    const matchedViews = QUICK_VIEWS.filter(
      (v) => !q || v.title.toLowerCase().includes(q) || v.subtitle.toLowerCase().includes(q),
    );
    for (const v of matchedViews) {
      out.push({
        kind: 'view',
        id: `view:${v.view}`,
        title: v.title,
        subtitle: v.subtitle,
        view: v.view,
      });
    }

    return out;
  }, [allArtists, artists, onOpenServer, query, searchedTracks, servers, videos]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, results.length]);

  useEffect(() => {
    if (!open || results.length === 0) return;
    const item = listRef.current?.children[activeIndex] as HTMLElement | undefined;
    item?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open, results.length]);

  const handleDialogClose = () => {
    setQuery('');
    onClose();
    window.requestAnimationFrame(() => previousFocusRef.current?.focus());
  };

  const executeResult = (item: CommandResult) => {
    dialogRef.current?.close();
    if (item.kind === 'view') {
      onNavigate(item.view);
    } else if (item.kind === 'server' && onOpenServer) {
      onOpenServer(item.server.id);
    } else if (item.kind === 'artist') {
      onNavigate('library', { artist: item.artist.name });
    } else if (item.kind === 'video') {
      onOpenVideo(item.video);
    } else if (item.kind === 'track') {
      onPlayTrack(item.track, searchedTracks.length > 0 ? searchedTracks : [item.track]);
    }
  };

  const isOutside = (clientX: number, clientY: number) => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    );
  };

  const renderThumb = (item: CommandResult) => {
    if (item.kind === 'track') {
      return (
        <TrackArtwork
          artworkUrl={item.track.artworkUrl}
          seed={`${item.track.artist} ${item.track.title}`}
          className="size-8 shrink-0 rounded-[3px]"
          initialsClassName="text-[10px]"
        />
      );
    }
    if (item.kind === 'artist') {
      return (
        <TrackArtwork
          artworkUrl={item.artist.artworkUrl}
          seed={item.artist.name}
          className="size-8 shrink-0 rounded-full"
          initialsClassName="text-[10px]"
        />
      );
    }
    if (item.kind === 'video') {
      if (item.video.poster) {
        return (
          <img
            src={item.video.poster}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-8 shrink-0 rounded-[3px] object-cover"
          />
        );
      }
      return (
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[4px] border border-white/[0.08] bg-black/40">
          <Film className="size-3.5 text-emerald-400" aria-hidden="true" />
        </span>
      );
    }
    if (item.kind === 'server') {
      const Icon =
        item.server.mode === 'private_encrypted'
          ? Lock
          : item.server.mode === 'public'
            ? Globe
            : Server;
      const color = item.server.mode === 'public' ? 'text-sky-400' : 'text-[#ebaf00]';
      return (
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[4px] border border-white/[0.08] bg-black/40">
          <Icon className={`size-3.5 ${color}`} aria-hidden="true" />
        </span>
      );
    }
    const ViewIcon =
      item.view === 'home'
        ? Home
        : item.view === 'videos'
          ? Film
          : item.view === 'settings'
            ? Wrench
            : Music2;
    return (
      <span className="flex size-8 shrink-0 items-center justify-center rounded-[4px] border border-white/[0.08] bg-black/40">
        <ViewIcon className="size-3.5 text-white/60" aria-hidden="true" />
      </span>
    );
  };

  const activeResultId = results[activeIndex] ? `cmd-opt-${activeIndex}` : undefined;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="cmd-palette-title"
      className="iq-dialog w-[min(94dvw,640px)]"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={handleDialogClose}
      onPointerDown={(e) => {
        pressedOutsideRef.current = isOutside(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        if (pressedOutsideRef.current && isOutside(e.clientX, e.clientY)) {
          dialogRef.current?.close();
        }
        pressedOutsideRef.current = false;
      }}
    >
      <div className="flex max-h-[82dvh] flex-col overflow-hidden rounded-[6px] border border-white/12 bg-[#18181a] shadow-2xl">
        <h1 id="cmd-palette-title" className="visually-hidden">
          Search iqlex
        </h1>

        <div className="flex items-center gap-2.5 border-b border-white/[0.08] bg-black/40 px-3.5 py-3 sm:px-4">
          <Search className="size-4 shrink-0 text-[#ebaf00]" aria-hidden="true" />
          <label htmlFor="cmd-search-input" className="visually-hidden">
            Search tracks, artists, videos, or servers
          </label>
          <input
            ref={inputRef}
            id="cmd-search-input"
            name="commandSearch"
            type="search"
            role="combobox"
            aria-expanded={open}
            aria-controls="cmd-results-list"
            aria-activedescendant={activeResultId}
            aria-autocomplete="list"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (results.length > 0) {
                  setActiveIndex((i) => (i + 1) % results.length);
                }
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (results.length > 0) {
                  setActiveIndex((i) => (i - 1 + results.length) % results.length);
                }
              } else if (e.key === 'Enter' && results[activeIndex]) {
                e.preventDefault();
                executeResult(results[activeIndex]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                dialogRef.current?.close();
              }
            }}
            placeholder="Search tracks, artists, videos, servers..."
            className="min-w-0 flex-1 bg-transparent text-sm text-[#eeeeee] placeholder-white/40 outline-none"
          />
          {searching && (
            <Loader2 className="size-4 shrink-0 animate-spin text-[#ebaf00]" aria-hidden="true" />
          )}
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close search"
            className="flex size-7 shrink-0 items-center justify-center rounded-[4px] text-white/50 hover:bg-white/10 hover:text-white"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="obsidian-scroll max-h-[56dvh] overflow-y-auto p-2">
          {results.length === 0 ? (
            <p className="py-10 text-center text-sm text-white/45">
              No matching tracks, artists, videos, or servers found.
            </p>
          ) : (
            <ul
              ref={listRef}
              id="cmd-results-list"
              role="listbox"
              aria-label="Search results"
              className="flex flex-col gap-0.5"
            >
              {results.map((item, idx) => {
                const active = idx === activeIndex;
                return (
                  <li
                    key={item.id}
                    id={`cmd-opt-${idx}`}
                    role="option"
                    aria-selected={active}
                  >
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => executeResult(item)}
                      className={`flex w-full items-center gap-3 rounded-[4px] px-2.5 py-2 text-left transition-colors ${
                        active
                          ? 'bg-white/[0.11] text-white'
                          : 'text-white/70 hover:bg-white/[0.05] hover:text-white'
                      }`}
                    >
                      {renderThumb(item)}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium text-[#eeeeee]">
                          {item.title}
                        </span>
                        <span className="block truncate text-xs text-white/45">
                          {item.subtitle}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-[3px] border border-white/[0.08] bg-black/40 px-1.5 py-0.5 font-mono text-[10px] text-white/55 uppercase">
                        {item.kind}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-black/40 px-3.5 py-2 text-[11px] text-white/45 sm:px-4">
          <span>Arrows to navigate · Enter to play or open</span>
          <span className="font-mono">ESC to close</span>
        </footer>
      </div>
    </dialog>
  );
}
