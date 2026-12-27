import { useMemo, useState } from 'react';
import { Film, Play, Plus, RefreshCw, Search, X } from 'lucide-react';
import { getVideoFallbackArt } from '@/lib/artwork';
import { formatDuration, formatYear } from '@/lib/format';
import type { OnChainMediaItem, OnChainVideosResponse } from '@/types/api';

interface VideosViewProps {
  videosData: OnChainVideosResponse | null;
  syncing: boolean;
  onRefresh: () => void;
  onOpenVideo: (video: OnChainMediaItem) => void;
  onOpenAddPublic?: () => void;
  onAddVideoToServer?: (video: OnChainMediaItem) => void;
}

type CategoryFilter = 'all' | 'movies' | 'mvs';

function isMovieOrEpisode(v: OnChainMediaItem): boolean {
  if (v.durationSec != null && v.durationSec >= 900) return true;
  if (
    /\b(movie|film|episode|ep\.?\s*\d+|s\d{1,2}e\d{1,2}|season\s*\d+|documentary|special|part\s*\d+|pokemon)\b/i.test(
      v.title,
    )
  ) {
    return true;
  }
  if (v.durationSec == null && v.sizeBytes >= 120 * 1024 * 1024) return true;
  return false;
}

function getCardSubtitle(video: OnChainMediaItem): string {
  const parts: string[] = [];
  if (video.artist) parts.push(video.artist);
  if (video.resolution) parts.push(`${video.resolution}p`);
  if (parts.length < 2) {
    const yr = formatYear(video.blockTime);
    if (yr) parts.push(yr);
    else if (video.durationSec != null) parts.push(formatDuration(video.durationSec));
  }
  return parts.join(' · ') || 'Video';
}

export function VideosView({
  videosData,
  syncing,
  onRefresh,
  onOpenVideo,
  onOpenAddPublic,
  onAddVideoToServer,
}: VideosViewProps) {
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [query, setQuery] = useState('');

  const videos = videosData?.videos ?? [];

  const counts = useMemo(() => {
    let movies = 0;
    let mvs = 0;
    for (const v of videos) {
      if (isMovieOrEpisode(v)) movies += 1;
      else mvs += 1;
    }
    return { all: videos.length, movies, mvs };
  }, [videos]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return videos.filter((v) => {
      if (categoryFilter === 'movies' && !isMovieOrEpisode(v)) return false;
      if (categoryFilter === 'mvs' && isMovieOrEpisode(v)) return false;
      if (!q) return true;
      return (
        v.title.toLowerCase().includes(q) || (v.artist ?? '').toLowerCase().includes(q)
      );
    });
  }, [categoryFilter, query, videos]);

  return (
    <div className="flex flex-col gap-6">
      {/* Authentic 1:1 Plex Movies & MVs Sub-Header */}
      <div className="flex flex-col gap-3 border-b border-white/[0.08] pb-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <h1 className="text-[18px] font-bold text-white">Movies &amp; MVs</h1>

          <div
            className="no-scrollbar flex items-center gap-5 overflow-x-auto text-[13px]"
            role="group"
            aria-label="Filter videos by category"
          >
            {(
              [
                ['all', 'All', counts.all],
                ['movies', 'Movies & Episodes', counts.movies],
                ['mvs', 'Music Videos', counts.mvs],
              ] as const
            ).map(([key, label, count]) => {
              const active = categoryFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setCategoryFilter(key)}
                  aria-pressed={active}
                  className={`inline-flex shrink-0 items-baseline gap-1.5 border-b-2 pb-1.5 font-medium transition-colors ${
                    active
                      ? 'border-[#ebaf00] text-[#ebaf00]'
                      : 'border-transparent text-white/60 hover:text-white'
                  }`}
                >
                  <span>{label}</span>
                  <span className="font-mono text-[11px] text-white/35 tabular-nums">{count}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex min-w-0 flex-1 items-center sm:flex-initial">
            <Search
              className="pointer-events-none absolute left-2.5 size-3.5 text-white/45"
              aria-hidden="true"
            />
            <label htmlFor="videos-search-input" className="visually-hidden">
              Filter videos
            </label>
            <input
              id="videos-search-input"
              name="videoQuery"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter videos..."
              className="h-8 w-full rounded-[4px] border border-white/[0.08] bg-white/[0.08] pl-8 pr-7 text-[12px] text-white placeholder-white/45 focus:border-[#ebaf00] focus:bg-white/[0.11] focus:outline-none sm:w-52"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear video filter"
                className="absolute right-1.5 flex size-5 items-center justify-center rounded text-white/50 hover:text-white"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {onOpenAddPublic && (
            <button
              type="button"
              onClick={onOpenAddPublic}
              className="plex-btn inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[4px] px-3 text-xs font-medium text-white/85"
            >
              <Plus className="size-3.5 text-[#ebaf00]" aria-hidden="true" />
              <span>Add</span>
            </button>
          )}

          <button
            type="button"
            onClick={onRefresh}
            disabled={syncing}
            className="plex-btn inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[4px] px-3 text-xs font-medium text-white/85 disabled:opacity-50"
          >
            <RefreshCw
              className={`size-3.5 ${syncing ? 'animate-spin text-[#ebaf00]' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Borderless 16:9 Plex Poster Grid */}
      {filtered.length === 0 ? (
        <div className="plex-panel flex flex-col items-center justify-center gap-2.5 rounded-[6px] py-16 text-center text-sm text-white/55">
          <Film className="size-8 opacity-40" aria-hidden="true" />
          <p>No videos match that filter.</p>
          {(query || categoryFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setCategoryFilter('all');
              }}
              className="plex-btn mt-1 rounded-[4px] px-3 py-1.5 text-xs font-medium text-white"
            >
              Reset filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((video) => (
            <article key={video.id} className="group flex min-w-0 flex-col">
              <div
                className="plex-poster-frame relative aspect-video w-full overflow-hidden bg-black/50"
                style={!video.poster ? { background: getVideoFallbackArt(video.title) } : undefined}
              >
                <button
                  type="button"
                  onClick={() => onOpenVideo(video)}
                  aria-label={`Play ${video.title}`}
                  className="block h-full w-full text-left focus-visible:outline-none"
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

                  <div className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all duration-150 group-hover:bg-black/45 group-hover:opacity-100">
                    <span className="flex size-12 items-center justify-center rounded-full bg-[#ebaf00] text-[#141414] shadow-lg">
                      <Play className="size-5 translate-x-[1px] fill-current" aria-hidden="true" />
                    </span>
                  </div>
                </button>

                {video.durationSec != null && (
                  <span className="pointer-events-none absolute right-2 bottom-2 rounded-[3px] bg-black/75 px-1.5 py-0.5 text-[11px] font-medium text-white tabular-nums">
                    {formatDuration(video.durationSec)}
                  </span>
                )}

                {onAddVideoToServer && (
                  <button
                    type="button"
                    onClick={() => onAddVideoToServer(video)}
                    title="Add to Server"
                    aria-label={`Add ${video.title} to a server`}
                    className="absolute top-2 right-2 flex size-7 items-center justify-center rounded-[4px] bg-black/75 text-white/80 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:text-[#ebaf00]"
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => onOpenVideo(video)}
                className="mt-2 min-w-0 text-left"
              >
                <h2 className="truncate text-[14px] leading-snug font-medium text-[#eeeeee] group-hover:underline">
                  {video.title}
                </h2>
                <p className="mt-0.5 truncate text-[12px] text-white/50 tabular-nums">
                  {getCardSubtitle(video)}
                </p>
              </button>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
