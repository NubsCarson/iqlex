import { useEffect, useRef } from 'react';
import { ListMusic, Loader2, Pause, Play, Trash2, Volume2, X } from 'lucide-react';
import { TrackArtwork } from '@/components/TrackArtwork';
import { usePlayer } from '@/context/PlayerContext';
import { formatDuration } from '@/lib/format';

export function QueueDrawer() {
  const {
    queue,
    queueIndex,
    isPlaying,
    isLoading,
    queueOpen,
    setQueueOpen,
    playTrack,
    togglePlay,
    removeFromQueue,
  } = usePlayer();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (queueOpen && !dialog.open) {
      dialog.showModal();
    } else if (!queueOpen && dialog.open) {
      dialog.close();
    }
  }, [queueOpen]);

  const handleClose = () => setQueueOpen(false);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="queue-drawer-title"
      className="iq-drawer justify-end"
      onClose={handleClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          dialogRef.current.close();
        }
      }}
    >
      <div className="flex h-full w-full max-w-md flex-col border-l border-white/[0.1] bg-[#161618] shadow-2xl">
        <header className="flex items-center justify-between border-b border-white/[0.08] bg-black/35 px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <ListMusic className="size-5 text-[#ebaf00]" aria-hidden="true" />
            <div>
              <h1 id="queue-drawer-title" className="text-[15px] font-bold text-white">
                Play Queue
              </h1>
              <p className="text-xs text-white/50 tabular-nums">
                {queue.length} {queue.length === 1 ? 'track' : 'tracks'}
              </p>
            </div>
          </div>
          <button
            type="button"
            autoFocus
            onClick={() => dialogRef.current?.close()}
            aria-label="Close play queue"
            className="plex-btn tap-target flex size-8 items-center justify-center rounded-[4px] text-white/65 hover:text-white"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </header>

        <div className="obsidian-scroll flex-1 overflow-y-auto p-3">
          {queue.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center text-sm text-white/50">
              <p>Queue is empty.</p>
              <p className="mt-1 text-xs text-white/40">
                Select any track to start listening.
              </p>
            </div>
          ) : (
            <ul role="list" className="flex flex-col gap-1.5">
              {queue.map((track, idx) => {
                const isCurrent = idx === queueIndex;
                const subtitleExtra = track.year
                  ? ` · ${track.year}`
                  : track.producer
                    ? ` · prod. ${track.producer}`
                    : '';
                return (
                  <li
                    key={track.id}
                    className={`group flex items-center gap-2 rounded-[6px] border px-2.5 py-2 transition-colors ${
                      isCurrent
                        ? 'border-[#ebaf00]/40 bg-[#ebaf00]/10'
                        : 'border-white/[0.06] bg-white/[0.03] hover:border-white/[0.14] hover:bg-white/[0.06]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (isCurrent) togglePlay();
                        else playTrack(track, queue);
                      }}
                      aria-label={`${isCurrent && isPlaying ? 'Pause' : 'Play'} ${track.title} by ${track.artist}`}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <span className="relative size-9 shrink-0 overflow-hidden rounded-[3px]">
                        <TrackArtwork
                          artworkUrl={track.artworkUrl}
                          seed={`${track.artist} ${track.title}`}
                          className="h-full w-full"
                          initialsClassName="text-[11px]"
                        />
                        <span
                          aria-hidden="true"
                          className={`absolute inset-0 flex items-center justify-center transition-opacity ${
                            isCurrent
                              ? 'bg-black/55 opacity-100'
                              : 'bg-black/55 opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          <span className="flex size-6 items-center justify-center rounded-full bg-[#ebaf00] text-[#141414]">
                            {isCurrent && isLoading ? (
                              <Loader2 className="size-3 animate-spin" />
                            ) : isCurrent && isPlaying ? (
                              <Pause className="size-3 fill-current" />
                            ) : isCurrent ? (
                              <Volume2 className="size-3" />
                            ) : (
                              <Play className="size-3 translate-x-[0.5px] fill-current" />
                            )}
                          </span>
                        </span>
                      </span>

                      <span className="min-w-0 flex-1">
                        <span
                          className={`block truncate text-[13px] font-medium ${
                            isCurrent ? 'text-[#ebaf00]' : 'text-[#eeeeee]'
                          }`}
                        >
                          {track.title}
                        </span>
                        <span className="block truncate text-xs text-white/50">
                          {track.artist}
                          {subtitleExtra}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-xs text-white/45 tabular-nums">
                        {formatDuration(track.durationSec)}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => removeFromQueue(track.id)}
                      aria-label={`Remove ${track.title} from queue`}
                      className="flex size-7 shrink-0 items-center justify-center rounded-[4px] text-white/45 hover:bg-white/10 hover:text-red-300"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </dialog>
  );
}
