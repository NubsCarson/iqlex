import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Film,
  Loader2,
  Music2,
  Pause,
  Play,
  Server,
  Volume2,
} from 'lucide-react';
import { TrackArtwork } from '@/components/TrackArtwork';
import { usePlayer } from '@/context/PlayerContext';
import { getVideoFallbackArt } from '@/lib/artwork';
import { formatDuration, formatNumber } from '@/lib/format';
import type {
  ArtistSummary,
  CatalogTrack,
  LibraryOverviewResponse,
  NavigateOptions,
  NavView,
  OnChainMediaItem,
} from '@/types/api';

interface HomeViewProps {
  overview: LibraryOverviewResponse;
  videos: OnChainMediaItem[];
  backendConnected: boolean;
  onNavigate: (view: NavView, opts?: NavigateOptions) => void;
  onOpenVideo: (video: OnChainMediaItem) => void;
}

function useCarouselEdges(ref: RefObject<HTMLDivElement | null>, depKey: string) {
  const [edges, setEdges] = useState({ canLeft: false, canRight: false });

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const canLeft = el.scrollLeft > 4;
    const canRight = maxScroll - el.scrollLeft > 4;
    setEdges((prev) =>
      prev.canLeft === canLeft && prev.canRight === canRight ? prev : { canLeft, canRight },
    );
  }, [ref]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    const raf = window.requestAnimationFrame(update);
    el.addEventListener('scroll', update, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(update);
      ro.observe(el);
    }
    window.addEventListener('resize', update);

    return () => {
      window.cancelAnimationFrame(raf);
      el.removeEventListener('scroll', update);
      ro?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [ref, update, depKey]);

  return edges;
}

function getVideoSubtitle(video: OnChainMediaItem): string {
  const parts: string[] = [];
  if (video.artist) parts.push(video.artist);
  if (video.resolution) parts.push(`${video.resolution}p`);
  if (parts.length === 0 && video.durationSec != null) {
    parts.push(formatDuration(video.durationSec));
  }
  return parts.join(' · ') || 'Video';
}

const POSTER_SCALE_MIN = 0.82;
const POSTER_SCALE_MAX = 1.25;

export function HomeView({
  overview,
  videos,
  backendConnected,
  onNavigate,
  onOpenVideo,
}: HomeViewProps) {
  const { currentTrack, isPlaying, isLoading, playTrack, togglePlay } = usePlayer();
  const [posterScale, setPosterScale] = useState<number>(1);
  const videoRowRef = useRef<HTMLDivElement>(null);
  const musicRowRef = useRef<HTMLDivElement>(null);
  const artistRowRef = useRef<HTMLDivElement>(null);

  const videoShelf = (videos.length > 0 ? videos : overview.onChainVideosPreview).slice(0, 24);
  const recentMusic = overview.playableTracks.slice(0, 24);
  const featuredArtists = useMemo(
    () =>
      overview.topArtists
        .filter((a) => a.name.trim().toLowerCase() !== 'unknown artist')
        .slice(0, 24),
    [overview.topArtists],
  );

  const videoCardWidth = Math.round(312 * posterScale);
  const albumCardWidth = Math.round(176 * posterScale);
  const artistCardWidth = Math.round(156 * posterScale);
  const sliderPct = ((posterScale - POSTER_SCALE_MIN) / (POSTER_SCALE_MAX - POSTER_SCALE_MIN)) * 100;

  const videoEdges = useCarouselEdges(videoRowRef, `${posterScale}:${videoShelf.length}`);
  const musicEdges = useCarouselEdges(musicRowRef, `${posterScale}:${recentMusic.length}`);
  const artistEdges = useCarouselEdges(artistRowRef, `${posterScale}:${featuredArtists.length}`);

  const scrollRow = (ref: RefObject<HTMLDivElement | null>, dir: -1 | 1) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(280, el.clientWidth * 0.72), behavior: 'smooth' });
  };

  return (
    <div className="flex flex-col gap-9">
      {/* Authentic 1:1 Plex Home Sub-Header Row: Home + Poster Size Slider only */}
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-[15px] font-medium text-white/90">Home</h1>

        <div className="hidden items-center gap-2 sm:flex">
          <label htmlFor="home-poster-size" className="visually-hidden">
            Adjust poster size
          </label>
          <input
            id="home-poster-size"
            name="posterSize"
            type="range"
            min={POSTER_SCALE_MIN}
            max={POSTER_SCALE_MAX}
            step={0.05}
            value={posterScale}
            onChange={(e) => setPosterScale(Number(e.target.value))}
            aria-label="Adjust poster size"
            className="plex-size-slider"
            style={{ '--range-progress': `${sliderPct.toFixed(1)}%` } as CSSProperties}
          />
        </div>
      </div>

      {/* Hub 1: Continue Watching (16:9 Borderless Plex Posters) */}
      <section className="flex flex-col gap-2">
        <div className="flex items-end justify-between gap-2">
          <div>
            <button
              type="button"
              onClick={() => onNavigate('videos')}
              className="text-left text-[20px] leading-tight font-bold text-white hover:underline"
            >
              Continue Watching
            </button>
            <p className="mt-0.5 text-[13px] font-medium text-white/50">
              Movies &amp; Music Videos
            </p>
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => scrollRow(videoRowRef, -1)}
              disabled={!videoEdges.canLeft}
              aria-label="Scroll videos left"
              className="flex size-8 items-center justify-center rounded-[4px] text-white/65 transition-colors hover:bg-white/[0.06] hover:text-white disabled:pointer-events-none disabled:opacity-25"
            >
              <ChevronLeft className="size-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => scrollRow(videoRowRef, 1)}
              disabled={!videoEdges.canRight}
              aria-label="Scroll videos right"
              className="flex size-8 items-center justify-center rounded-[4px] text-white/65 transition-colors hover:bg-white/[0.06] hover:text-white disabled:pointer-events-none disabled:opacity-25"
            >
              <ChevronRight className="size-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div
          ref={videoRowRef}
          className="no-scrollbar -mx-2 flex gap-4 overflow-x-auto px-2 pt-2 pb-3"
        >
          {videoShelf.map((video) => (
            <article
              key={video.id}
              style={{ width: `min(${videoCardWidth}px, 82vw)` }}
              className="group flex shrink-0 flex-col"
            >
              <button
                type="button"
                onClick={() => onOpenVideo(video)}
                className="flex flex-col text-left focus-visible:outline-none"
              >
                <div
                  className="plex-poster-frame relative aspect-video w-full overflow-hidden bg-black/50"
                  style={!video.poster ? { background: getVideoFallbackArt(video.title) } : undefined}
                >
                  {video.poster ? (
                    <img
                      src={video.poster}
                      alt={video.title}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Film className="size-9 text-white/25" aria-hidden="true" />
                    </div>
                  )}

                  {/* Authentic Plex hover scrim + centered gold play circle */}
                  <div className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all duration-150 group-hover:bg-black/45 group-hover:opacity-100">
                    <span className="flex size-12 items-center justify-center rounded-full bg-[#ebaf00] text-[#141414] shadow-lg">
                      <Play className="size-5 translate-x-[1px] fill-current" aria-hidden="true" />
                    </span>
                  </div>

                  {video.durationSec != null && (
                    <span className="absolute right-2 bottom-2 rounded-[3px] bg-black/75 px-1.5 py-0.5 text-[11px] font-medium text-white tabular-nums">
                      {formatDuration(video.durationSec)}
                    </span>
                  )}
                </div>

                <h3 className="mt-2.5 truncate text-[14px] leading-snug font-medium text-[#eeeeee] group-hover:underline">
                  {video.title}
                </h3>
                <p className="mt-0.5 truncate text-[13px] text-white/50">
                  {getVideoSubtitle(video)}
                </p>
              </button>
            </article>
          ))}
        </div>
      </section>

      {/* Hub 2: Recently Added Music or Self-Hosted Server Connect Prompt */}
      {recentMusic.length > 0 ? (
        <section className="flex flex-col gap-2">
          <div className="flex items-end justify-between gap-2">
            <div>
              <button
                type="button"
                onClick={() => onNavigate('library')}
                className="text-left text-[20px] leading-tight font-bold text-white hover:underline"
              >
                Recently Added Music
              </button>
              <p className="mt-0.5 text-[13px] font-medium text-white/50">Music</p>
            </div>

            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => scrollRow(musicRowRef, -1)}
                disabled={!musicEdges.canLeft}
                aria-label="Scroll music left"
                className="flex size-8 items-center justify-center rounded-[4px] text-white/65 transition-colors hover:bg-white/[0.06] hover:text-white disabled:pointer-events-none disabled:opacity-25"
              >
                <ChevronLeft className="size-5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => scrollRow(musicRowRef, 1)}
                disabled={!musicEdges.canRight}
                aria-label="Scroll music right"
                className="flex size-8 items-center justify-center rounded-[4px] text-white/65 transition-colors hover:bg-white/[0.06] hover:text-white disabled:pointer-events-none disabled:opacity-25"
              >
                <ChevronRight className="size-5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div
            ref={musicRowRef}
            className="no-scrollbar -mx-2 flex gap-4 overflow-x-auto px-2 pt-2 pb-3"
          >
            {recentMusic.map((track) => (
              <PlexSquareTrackTile
                key={track.id}
                track={track}
                width={albumCardWidth}
                isCurrent={currentTrack?.id === track.id}
                isPlaying={currentTrack?.id === track.id && isPlaying}
                isLoading={currentTrack?.id === track.id && isLoading}
                onPlay={() => {
                  if (currentTrack?.id === track.id) togglePlay();
                  else playTrack(track, recentMusic);
                }}
              />
            ))}
          </div>
        </section>
      ) : !backendConnected ? (
        <section className="plex-panel flex flex-col items-start justify-between gap-4 rounded-[6px] p-5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3.5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-[6px] border border-[#ebaf00]/30 bg-[#ebaf00]/12 text-[#ebaf00]">
              <Music2 className="size-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-[15px] font-bold text-white">Personal Music Library &amp; OpenSubsonic</h2>
              <p className="mt-0.5 text-xs leading-relaxed text-white/60">
                You are browsing live on-chain IQ videos with zero backend required. Connect a self-hosted iqlex server in Settings to stream your personal music library and private encrypted vaults.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="plex-btn-gold inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[4px] px-4 text-xs"
          >
            <Server className="size-3.5" aria-hidden="true" />
            <span>Connect Server</span>
          </button>
        </section>
      ) : null}

      {/* Hub 3: Artists (1:1 Circular Plex Artist Cards with Real Cover Art) */}
      {featuredArtists.length > 0 && (
        <section className="flex flex-col gap-2">
          <div className="flex items-end justify-between gap-2">
            <div>
              <button
                type="button"
                onClick={() => onNavigate('library', { tab: 'artists' })}
                className="text-left text-[20px] leading-tight font-bold text-white hover:underline"
              >
                Artists
              </button>
              <p className="mt-0.5 text-[13px] font-medium text-white/50">Music Library</p>
            </div>

            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => scrollRow(artistRowRef, -1)}
                disabled={!artistEdges.canLeft}
                aria-label="Scroll artists left"
                className="flex size-8 items-center justify-center rounded-[4px] text-white/65 transition-colors hover:bg-white/[0.06] hover:text-white disabled:pointer-events-none disabled:opacity-25"
              >
                <ChevronLeft className="size-5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => scrollRow(artistRowRef, 1)}
                disabled={!artistEdges.canRight}
                aria-label="Scroll artists right"
                className="flex size-8 items-center justify-center rounded-[4px] text-white/65 transition-colors hover:bg-white/[0.06] hover:text-white disabled:pointer-events-none disabled:opacity-25"
              >
                <ChevronRight className="size-5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div
            ref={artistRowRef}
            className="no-scrollbar -mx-2 flex gap-5 overflow-x-auto px-2 pt-2 pb-3"
          >
            {featuredArtists.map((artist) => (
              <PlexArtistTile
                key={artist.name}
                artist={artist}
                width={artistCardWidth}
                onOpen={() => onNavigate('library', { artist: artist.name })}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function PlexSquareTrackTile({
  track,
  width,
  isCurrent,
  isPlaying,
  isLoading,
  onPlay,
}: {
  track: CatalogTrack;
  width: number;
  isCurrent: boolean;
  isPlaying: boolean;
  isLoading: boolean;
  onPlay: () => void;
}) {
  return (
    <article
      style={{ width: `min(${width}px, 44vw)` }}
      className="group flex shrink-0 flex-col"
    >
      <button
        type="button"
        onClick={onPlay}
        aria-label={`${isPlaying ? 'Pause' : 'Play'} ${track.title} by ${track.artist}`}
        className="flex flex-col text-left focus-visible:outline-none"
      >
        <div
          data-active={isCurrent ? 'true' : undefined}
          className="plex-poster-frame relative aspect-square w-full overflow-hidden bg-black/50"
        >
          <TrackArtwork
            artworkUrl={track.artworkUrl}
            seed={`${track.artist} ${track.title}`}
            className="h-full w-full"
            initialsClassName="text-[30px]"
          />

          {/* Plex hover scrim + centered gold play circle */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 flex items-center justify-center transition-all duration-150 ${
              isCurrent
                ? 'bg-black/35 opacity-100'
                : 'bg-black/0 opacity-0 group-hover:bg-black/45 group-hover:opacity-100'
            }`}
          >
            <span className="flex size-11 items-center justify-center rounded-full bg-[#ebaf00] text-[#141414] shadow-lg">
              {isLoading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="size-4 fill-current" />
              ) : isCurrent ? (
                <Volume2 className="size-4" />
              ) : (
                <Play className="size-4 translate-x-[1px] fill-current" />
              )}
            </span>
          </div>
        </div>

        <h3
          className={`mt-2 truncate text-[14px] leading-snug font-medium group-hover:underline ${
            isCurrent ? 'text-[#ebaf00]' : 'text-[#eeeeee]'
          }`}
        >
          {track.title}
        </h3>
        <p className="mt-0.5 truncate text-[13px] text-white/50">
          {track.artist}
          {track.year ? ` · ${track.year}` : ''}
        </p>
      </button>
    </article>
  );
}

function PlexArtistTile({
  artist,
  width,
  onOpen,
}: {
  artist: ArtistSummary;
  width: number;
  onOpen: () => void;
}) {
  return (
    <article
      style={{ width: `min(${width}px, 40vw)` }}
      className="group flex shrink-0 flex-col"
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={`View tracks by ${artist.name}`}
        className="flex flex-col items-center text-center focus-visible:outline-none"
      >
        <div className="plex-artist-frame relative aspect-square w-full overflow-hidden bg-black/50">
          <TrackArtwork
            artworkUrl={artist.artworkUrl}
            seed={artist.name}
            className="h-full w-full"
            initialsClassName="text-[28px]"
          />
        </div>

        <h3 className="mt-2.5 w-full truncate text-[14px] leading-snug font-medium text-[#eeeeee] group-hover:underline">
          {artist.name}
        </h3>
        <p className="mt-0.5 w-full truncate text-[12px] text-white/50 tabular-nums">
          {formatNumber(artist.trackCount)} {artist.trackCount === 1 ? 'track' : 'tracks'}
        </p>
      </button>
    </article>
  );
}
