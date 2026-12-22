import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ListMusic,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { GlassScrubber } from '@/components/GlassScrubber';
import { TrackArtwork } from '@/components/TrackArtwork';
import { usePlayer } from '@/context/PlayerContext';
import { formatDuration } from '@/lib/format';

export function PlayerDock() {
  const {
    currentTrack,
    queue,
    isPlaying,
    isLoading,
    currentTime,
    duration,
    volume,
    muted,
    shuffle,
    repeat,
    statusMessage,
    errorMessage,
    queueOpen,
    setQueueOpen,
    togglePlay,
    nextTrack,
    prevTrack,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
  } = usePlayer();

  const [mobileVolOpen, setMobileVolOpen] = useState(false);
  const mobileVolRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!mobileVolOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (mobileVolRef.current && !mobileVolRef.current.contains(e.target as Node)) {
        setMobileVolOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileVolOpen(false);
    };
    const onResize = () => {
      if (window.innerWidth >= 520) setMobileVolOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [mobileVolOpen]);

  const artSeed = currentTrack ? `${currentTrack.artist} ${currentTrack.title}` : 'iqlex';
  const effectiveDuration = duration > 0 ? duration : (currentTrack?.durationSec ?? 0);
  const effectiveVolume = muted ? 0 : volume;
  const volumePct = effectiveVolume * 100;

  const VolumeIcon = effectiveVolume === 0 ? VolumeX : effectiveVolume < 0.5 ? Volume1 : Volume2;

  return (
    <aside
      aria-label="Audio player"
      className="plex-player-bar fixed inset-x-0 bottom-0 z-40 px-3 pt-2 sm:px-5"
    >
      {(statusMessage || errorMessage) && (
        <div
          role={errorMessage ? 'alert' : 'status'}
          aria-live="polite"
          className="pointer-events-none absolute -top-9 left-1/2 max-w-[calc(100dvw-2rem)] -translate-x-1/2 truncate rounded-[4px] border border-white/15 bg-[#18181a]/95 px-3 py-1 text-xs font-medium text-white shadow-lg"
        >
          {errorMessage ?? statusMessage}
        </div>
      )}

      {/* Desktop 3-column 1:1 Plex Web docked bar (1024px+) */}
      <div className="hidden items-center gap-3 lg:grid lg:grid-cols-[minmax(200px,280px)_minmax(0,1fr)_minmax(200px,280px)] xl:gap-4">
        {/* Left: 44px square cover art + Title + Artist */}
        <div className="flex min-w-0 items-center gap-3">
          <TrackArtwork
            artworkUrl={currentTrack?.artworkUrl}
            seed={artSeed}
            eager
            className="size-11 shrink-0 rounded-[4px] shadow-sm"
            initialsClassName="text-xs"
          />

          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium text-[#eeeeee]">
              {currentTrack ? currentTrack.title : 'Select a track'}
            </p>
            <p className="truncate text-[12px] text-white/50">
              {currentTrack ? currentTrack.artist : 'iqlex'}
            </p>
          </div>
        </div>

        {/* Center: Transport controls + razor-thin #EBAF00 seekbar */}
        <div className="flex min-w-0 flex-col items-center gap-0.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleShuffle}
              aria-label="Toggle shuffle"
              aria-pressed={shuffle}
              className={`flex size-7 items-center justify-center rounded-[4px] transition-colors ${
                shuffle ? 'text-[#ebaf00]' : 'text-white/55 hover:text-white'
              }`}
            >
              <Shuffle className="size-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={prevTrack}
              disabled={!currentTrack}
              aria-label="Previous track"
              className="flex size-8 items-center justify-center rounded-[4px] text-white/75 transition-colors hover:text-white disabled:opacity-35"
            >
              <SkipBack className="size-4 fill-current" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={togglePlay}
              disabled={!currentTrack}
              aria-label={isPlaying ? 'Pause track' : 'Play track'}
              className="flex size-9 items-center justify-center rounded-full bg-[#ebaf00] text-[#141414] transition-colors hover:bg-[#f5be1f] disabled:opacity-40"
            >
              {isLoading ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : isPlaying ? (
                <Pause className="size-4 fill-current" aria-hidden="true" />
              ) : (
                <Play className="size-4 translate-x-[1px] fill-current" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={nextTrack}
              disabled={!currentTrack}
              aria-label="Next track"
              className="flex size-8 items-center justify-center rounded-[4px] text-white/75 transition-colors hover:text-white disabled:opacity-35"
            >
              <SkipForward className="size-4 fill-current" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={cycleRepeat}
              aria-label={`Repeat mode: ${repeat}`}
              aria-pressed={repeat !== 'off'}
              className={`flex size-7 items-center justify-center rounded-[4px] transition-colors ${
                repeat !== 'off' ? 'text-[#ebaf00]' : 'text-white/55 hover:text-white'
              }`}
            >
              {repeat === 'one' ? (
                <Repeat1 className="size-3.5" aria-hidden="true" />
              ) : (
                <Repeat className="size-3.5" aria-hidden="true" />
              )}
            </button>
          </div>

          <div className="flex w-full max-w-[540px] items-center gap-2.5">
            <span className="w-9 shrink-0 text-right font-mono text-[11px] text-white/55 tabular-nums">
              {formatDuration(currentTime)}
            </span>
            <div className="min-w-0 flex-1">
              <GlassScrubber
                id="player-seek-desktop"
                name="seekPositionDesktop"
                value={currentTime}
                max={effectiveDuration || 100}
                onChange={seek}
                ariaLabel="Seek track position"
                disabled={!currentTrack}
              />
            </div>
            <span className="w-9 shrink-0 font-mono text-[11px] text-white/45 tabular-nums">
              {formatDuration(effectiveDuration)}
            </span>
          </div>
        </div>

        {/* Right: Mute + Volume slider + Queue button */}
        <div className="flex shrink-0 items-center justify-end gap-2.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleMute}
              title={effectiveVolume === 0 ? 'Unmute' : `Mute (${Math.round(volumePct)}%)`}
              aria-label={effectiveVolume === 0 ? 'Unmute audio' : 'Mute audio'}
              className="flex size-7 items-center justify-center rounded-[4px] text-white/65 transition-colors hover:text-white"
            >
              <VolumeIcon className="size-4" aria-hidden="true" />
            </button>
            <div className="flex w-24 items-center">
              <label htmlFor="player-volume-desktop" className="visually-hidden">
                Audio volume
              </label>
              <input
                id="player-volume-desktop"
                name="volume"
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={effectiveVolume}
                aria-label="Audio volume"
                aria-valuetext={`${Math.round(volumePct)}%`}
                onChange={(e) => setVolume(Number(e.target.value))}
                className="plex-range"
                style={{ '--range-progress': `${volumePct.toFixed(1)}%` } as CSSProperties}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setQueueOpen(!queueOpen)}
            aria-label={`Open playback queue (${queue.length} tracks)`}
            aria-expanded={queueOpen}
            className={`inline-flex h-8 items-center gap-1.5 rounded-[4px] px-2 text-xs font-medium transition-colors ${
              queueOpen ? 'text-[#ebaf00]' : 'text-white/65 hover:text-white'
            }`}
          >
            <ListMusic className="size-4" aria-hidden="true" />
            <span className="tabular-nums">{queue.length}</span>
          </button>
        </div>
      </div>

      {/* Compact 2-row Plex audio bar (< 1024px) */}
      <div className="flex flex-col gap-1 lg:hidden">
        <div className="flex items-center gap-2.5">
          <TrackArtwork
            artworkUrl={currentTrack?.artworkUrl}
            seed={artSeed}
            eager
            className="size-9 shrink-0 rounded-[4px] shadow-sm"
            initialsClassName="text-[11px]"
          />

          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium text-[#eeeeee]">
              {currentTrack ? currentTrack.title : 'Select a track'}
            </p>
            <p className="truncate text-[11px] text-white/50">
              {currentTrack ? currentTrack.artist : 'iqlex'}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={prevTrack}
              disabled={!currentTrack}
              aria-label="Previous track"
              className="flex size-8 items-center justify-center rounded-[4px] text-white/75 hover:text-white disabled:opacity-35"
            >
              <SkipBack className="size-4 fill-current" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              disabled={!currentTrack}
              aria-label={isPlaying ? 'Pause track' : 'Play track'}
              className="flex size-9 items-center justify-center rounded-full bg-[#ebaf00] text-[#141414] disabled:opacity-40"
            >
              {isLoading ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : isPlaying ? (
                <Pause className="size-4 fill-current" aria-hidden="true" />
              ) : (
                <Play className="size-4 translate-x-[1px] fill-current" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={nextTrack}
              disabled={!currentTrack}
              aria-label="Next track"
              className="flex size-8 items-center justify-center rounded-[4px] text-white/75 hover:text-white disabled:opacity-35"
            >
              <SkipForward className="size-4 fill-current" aria-hidden="true" />
            </button>

            {/* Inline volume slider on medium/split viewports (520px to 1023px) */}
            <div className="ml-1 hidden items-center gap-1.5 min-[520px]:flex">
              <button
                type="button"
                onClick={toggleMute}
                title={effectiveVolume === 0 ? 'Unmute' : `Mute (${Math.round(volumePct)}%)`}
                aria-label={effectiveVolume === 0 ? 'Unmute audio' : 'Mute audio'}
                className="flex size-7 items-center justify-center rounded-[4px] text-white/65 transition-colors hover:text-white"
              >
                <VolumeIcon className="size-4" aria-hidden="true" />
              </button>
              <div className="flex w-20 items-center">
                <label htmlFor="player-volume-compact" className="visually-hidden">
                  Audio volume
                </label>
                <input
                  id="player-volume-compact"
                  name="volumeCompact"
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={effectiveVolume}
                  aria-label="Audio volume"
                  aria-valuetext={`${Math.round(volumePct)}%`}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  className="plex-range"
                  style={{ '--range-progress': `${volumePct.toFixed(1)}%` } as CSSProperties}
                />
              </div>
            </div>

            {/* Compact volume popover toggle on narrow mobile (< 520px) */}
            <div ref={mobileVolRef} className="relative min-[520px]:hidden">
              <button
                type="button"
                onClick={() => setMobileVolOpen((open) => !open)}
                aria-label="Adjust audio volume"
                aria-expanded={mobileVolOpen}
                className={`flex size-8 items-center justify-center rounded-[4px] transition-colors ${
                  mobileVolOpen || effectiveVolume === 0
                    ? 'text-[#ebaf00]'
                    : 'text-white/70 hover:text-white'
                }`}
              >
                <VolumeIcon className="size-4" aria-hidden="true" />
              </button>

              {mobileVolOpen && (
                <div
                  role="dialog"
                  aria-label="Volume control"
                  className="absolute right-0 bottom-11 z-50 flex items-center gap-2 rounded-[6px] border border-white/15 bg-[#1b1b1d]/95 px-2.5 py-2 shadow-2xl backdrop-blur-md"
                >
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={effectiveVolume === 0 ? 'Unmute audio' : 'Mute audio'}
                    className="flex size-7 shrink-0 items-center justify-center rounded-[4px] text-white/75 hover:text-white"
                  >
                    <VolumeIcon className="size-4" aria-hidden="true" />
                  </button>
                  <div className="flex w-28 items-center">
                    <label htmlFor="player-volume-mobile" className="visually-hidden">
                      Audio volume
                    </label>
                    <input
                      id="player-volume-mobile"
                      name="volumeMobile"
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={effectiveVolume}
                      aria-label="Audio volume"
                      aria-valuetext={`${Math.round(volumePct)}%`}
                      onChange={(e) => setVolume(Number(e.target.value))}
                      className="plex-range"
                      style={{ '--range-progress': `${volumePct.toFixed(1)}%` } as CSSProperties}
                    />
                  </div>
                  <span className="w-8 shrink-0 text-right font-mono text-[11px] text-white/60 tabular-nums">
                    {Math.round(volumePct)}%
                  </span>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setQueueOpen(!queueOpen)}
              aria-label={`Open queue (${queue.length} tracks)`}
              aria-expanded={queueOpen}
              className={`flex size-8 items-center justify-center rounded-[4px] transition-colors ${
                queueOpen ? 'text-[#ebaf00]' : 'text-white/70 hover:text-white'
              }`}
            >
              <ListMusic className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="w-8 shrink-0 text-right font-mono text-[10px] text-white/55 tabular-nums">
            {formatDuration(currentTime)}
          </span>
          <div className="min-w-0 flex-1">
            <GlassScrubber
              id="player-seek-mobile"
              name="seekPositionMobile"
              value={currentTime}
              max={effectiveDuration || 100}
              onChange={seek}
              ariaLabel="Seek track position"
              compact
              disabled={!currentTrack}
            />
          </div>
          <span className="w-8 shrink-0 font-mono text-[10px] text-white/45 tabular-nums">
            {formatDuration(effectiveDuration)}
          </span>
        </div>
      </div>
    </aside>
  );
}
