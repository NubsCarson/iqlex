import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { buildStreamUrl } from '@/api/client';
import type { CatalogTrack } from '@/types/api';

export type RepeatMode = 'off' | 'all' | 'one';

interface PlayerContextValue {
  currentTrack: CatalogTrack | null;
  queue: CatalogTrack[];
  queueIndex: number;
  isPlaying: boolean;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  statusMessage: string | null;
  errorMessage: string | null;
  queueOpen: boolean;
  setQueueOpen: (open: boolean) => void;
  seedQueue: (tracks: CatalogTrack[]) => void;
  playTrack: (track: CatalogTrack, nextQueue?: CatalogTrack[]) => void;
  playNext: (track: CatalogTrack) => void;
  addToQueue: (track: CatalogTrack) => void;
  removeFromQueue: (trackId: string) => void;
  togglePlay: () => void;
  pause: () => void;
  nextTrack: () => void;
  prevTrack: () => void;
  seek: (seconds: number) => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

function resolveTrackStreamUrl(track: CatalogTrack): string {
  const origVariant = track.codecs.find((c) => c.codec === 'orig');
  if (origVariant?.streamUrl) return origVariant.streamUrl;
  if (track.defaultStreamUrl) return track.defaultStreamUrl;
  if (track.codecs[0]?.streamUrl) return track.codecs[0].streamUrl;
  return buildStreamUrl(track.id, 'orig');
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingSeekRef = useRef<{ time: number; autoPlay: boolean } | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  const [queue, setQueue] = useState<CatalogTrack[]>([]);
  const [queueIndex, setQueueIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const lastNonZeroVolumeRef = useRef(0.85);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('all');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);

  const currentTrack = queueIndex >= 0 && queueIndex < queue.length ? queue[queueIndex] : null;

  const flashStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMessage(null);
      statusTimerRef.current = null;
    }, 3000);
  }, []);

  // Initialize singleton HTMLAudioElement
  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.volume = volume;
    audioRef.current = audio;

    return () => {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audioRef.current = null;
      if (statusTimerRef.current !== null) {
        window.clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  // Sync volume & mute
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = muted ? 0 : volume;
    audio.muted = muted;
  }, [volume, muted]);

  const loadAudioSource = useCallback(
    (track: CatalogTrack, seekTime: number, autoPlay: boolean) => {
      const audio = audioRef.current;
      if (!audio) return;
      const url = resolveTrackStreamUrl(track);

      setErrorMessage(null);
      setIsLoading(true);
      pendingSeekRef.current = { time: seekTime, autoPlay };
      audio.src = url;
      audio.load();
    },
    [],
  );

  const pickNextIndex = useCallback(
    (manual = false): number => {
      if (queue.length === 0) return -1;
      if (!manual && repeat === 'one' && queueIndex >= 0) return queueIndex;
      if (shuffle && queue.length > 1) {
        let next = queueIndex;
        for (let i = 0; i < 6 && next === queueIndex; i += 1) {
          next = Math.floor(Math.random() * queue.length);
        }
        return next;
      }
      const next = queueIndex + 1;
      if (next < queue.length) return next;
      return repeat === 'all' || manual ? 0 : -1;
    },
    [queue.length, queueIndex, repeat, shuffle],
  );

  // Wire HTMLAudioElement events
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onLoadedMetadata = () => {
      const audioDuration =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : (currentTrack?.durationSec ?? 0);
      setDuration(audioDuration);
      setIsLoading(false);

      const pending = pendingSeekRef.current;
      if (pending) {
        pendingSeekRef.current = null;
        if (pending.time > 0 && Number.isFinite(audioDuration) && audioDuration > 0) {
          const clamped = Math.min(pending.time, Math.max(0, audioDuration - 0.15));
          audio.currentTime = clamped;
          setCurrentTime(clamped);
        } else {
          setCurrentTime(audio.currentTime);
        }
        if (pending.autoPlay) {
          void audio.play().catch((err) => {
            setIsPlaying(false);
            setIsLoading(false);
            setErrorMessage(err instanceof Error ? err.message : 'Playback blocked by browser');
          });
        }
      }
    };

    const onCanPlay = () => setIsLoading(false);
    const onWaiting = () => {
      if (!audio.paused) setIsLoading(true);
    };
    const onPlaying = () => {
      setIsPlaying(true);
      setIsLoading(false);
      setErrorMessage(null);
    };
    const onPlay = () => {
      setIsPlaying(true);
      setErrorMessage(null);
    };
    const onPause = () => {
      setIsPlaying(false);
      setIsLoading(false);
    };
    const onTimeUpdate = () => {
      if (pendingSeekRef.current) return;
      setCurrentTime(audio.currentTime);
    };
    const onDurationChange = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const onEnded = () => {
      const nextIdx = pickNextIndex(false);
      if (nextIdx === -1) {
        setIsPlaying(false);
        return;
      }
      if (nextIdx === queueIndex && repeat === 'one') {
        audio.currentTime = 0;
        void audio.play().catch(() => setIsPlaying(false));
        return;
      }
      const nextTrackItem = queue[nextIdx];
      if (!nextTrackItem) return;
      setQueueIndex(nextIdx);
      setCurrentTime(0);
      setDuration(nextTrackItem.durationSec);
      loadAudioSource(nextTrackItem, 0, true);
    };
    const onError = () => {
      pendingSeekRef.current = null;
      setIsLoading(false);
      setIsPlaying(false);
      setErrorMessage('Unable to play audio stream.');
    };

    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('loadeddata', onCanPlay);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('durationchange', onDurationChange);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('loadeddata', onCanPlay);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('durationchange', onDurationChange);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, [currentTrack, loadAudioSource, pickNextIndex, queue, queueIndex, repeat]);

  const seedQueue = useCallback((tracks: CatalogTrack[]) => {
    if (tracks.length === 0) return;
    setQueue((prev) => {
      if (prev.length > 0) return prev;
      const initialList = tracks.slice(0, 60);
      const first = initialList[0];
      setQueueIndex(0);
      setDuration(first.durationSec);
      const audio = audioRef.current;
      if (audio && !audio.src) {
        audio.src = resolveTrackStreamUrl(first);
      }
      return initialList;
    });
  }, []);

  const playTrack = useCallback(
    (track: CatalogTrack, nextQueue?: CatalogTrack[]) => {
      const baseList = nextQueue && nextQueue.length > 0 ? nextQueue : queue;
      const existsIdx = baseList.findIndex((t) => t.id === track.id);
      const finalQueue = existsIdx >= 0 ? baseList : [track, ...baseList];
      const finalIdx = existsIdx >= 0 ? existsIdx : 0;

      setQueue(finalQueue);
      setQueueIndex(finalIdx);
      setCurrentTime(0);
      setDuration(track.durationSec);
      loadAudioSource(track, 0, true);
    },
    [loadAudioSource, queue],
  );

  const playNext = useCallback(
    (track: CatalogTrack) => {
      if (queue.length === 0 || queueIndex < 0) {
        playTrack(track, [track]);
        return;
      }
      if (currentTrack?.id === track.id) {
        flashStatus(`Already playing: ${track.title}`);
        return;
      }

      const existingIdx = queue.findIndex((t) => t.id === track.id);
      let adjustedCurrentIdx = queueIndex;
      const filtered = queue.filter((t) => t.id !== track.id);
      if (existingIdx !== -1 && existingIdx < queueIndex) {
        adjustedCurrentIdx -= 1;
      }
      const insertAt = Math.min(filtered.length, adjustedCurrentIdx + 1);
      const nextList = [
        ...filtered.slice(0, insertAt),
        track,
        ...filtered.slice(insertAt),
      ];

      setQueue(nextList);
      setQueueIndex(adjustedCurrentIdx);
      flashStatus(`Playing next: ${track.title}`);
    },
    [currentTrack, flashStatus, playTrack, queue, queueIndex],
  );

  const addToQueue = useCallback(
    (track: CatalogTrack) => {
      setQueue((prev) => {
        if (prev.some((t) => t.id === track.id)) {
          flashStatus(`Already in queue: ${track.title}`);
          return prev;
        }
        flashStatus(`Added to queue: ${track.title}`);
        return [...prev, track];
      });
    },
    [flashStatus],
  );

  const removeFromQueue = useCallback((trackId: string) => {
    setQueue((prev) => {
      const idx = prev.findIndex((t) => t.id === trackId);
      if (idx === -1) return prev;
      const next = prev.filter((t) => t.id !== trackId);
      setQueueIndex((cur) => {
        if (next.length === 0) return -1;
        if (idx < cur) return cur - 1;
        if (idx === cur) return Math.min(cur, next.length - 1);
        return cur;
      });
      return next;
    });
  }, []);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    if (audio.paused) {
      if (!audio.src) {
        loadAudioSource(currentTrack, currentTime, true);
      } else {
        setErrorMessage(null);
        void audio.play().catch((err) => {
          setErrorMessage(err instanceof Error ? err.message : 'Unable to start audio playback');
        });
      }
    } else {
      audio.pause();
    }
  }, [currentTime, currentTrack, loadAudioSource]);

  const pause = useCallback(() => {
    audioRef.current?.pause();
  }, []);

  const nextTrack = useCallback(() => {
    const nextIdx = pickNextIndex(true);
    if (nextIdx === -1) return;
    const item = queue[nextIdx];
    if (!item) return;
    setQueueIndex(nextIdx);
    setCurrentTime(0);
    setDuration(item.durationSec);
    loadAudioSource(item, 0, true);
  }, [loadAudioSource, pickNextIndex, queue]);

  const prevTrack = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    if (queue.length === 0) return;
    const prevIdx = queueIndex > 0 ? queueIndex - 1 : queue.length - 1;
    const item = queue[prevIdx];
    if (!item) return;
    setQueueIndex(prevIdx);
    setCurrentTime(0);
    setDuration(item.durationSec);
    loadAudioSource(item, 0, true);
  }, [loadAudioSource, queue, queueIndex]);

  const seek = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const clamped = Math.max(
        0,
        Number.isFinite(duration) && duration > 0 ? Math.min(seconds, duration) : seconds,
      );
      audio.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [duration],
  );

  const setVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    setVolumeState(clamped);
    if (clamped > 0) {
      lastNonZeroVolumeRef.current = clamped;
      setMuted(false);
    } else {
      setMuted(true);
    }
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((wasMuted) => {
      if (wasMuted || volume === 0) {
        if (volume === 0) {
          setVolumeState(lastNonZeroVolumeRef.current > 0 ? lastNonZeroVolumeRef.current : 0.85);
        }
        return false;
      }
      lastNonZeroVolumeRef.current = volume;
      return true;
    });
  }, [volume]);
  const toggleShuffle = useCallback(() => setShuffle((s) => !s), []);
  const cycleRepeat = useCallback(() => {
    setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'));
  }, []);

  // Media Session API integration
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !currentTrack) {
      return;
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.album || 'iqlex',
        artwork: currentTrack.artworkUrl
          ? [{ src: currentTrack.artworkUrl, sizes: '400x400' }]
          : undefined,
      });
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => togglePlay());
      navigator.mediaSession.setActionHandler('pause', () => pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => prevTrack());
      navigator.mediaSession.setActionHandler('nexttrack', () => nextTrack());
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') seek(details.seekTime);
      });
    } catch {
      // Ignore Media Session errors in restricted browser contexts
    }
  }, [currentTrack, isPlaying, nextTrack, pause, prevTrack, seek, togglePlay]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (!currentTrack || !Number.isFinite(duration) || duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: 1,
        position: Math.min(currentTime, duration),
      });
    } catch {
      // Ignore unsupported setPositionState environments
    }
  }, [currentTime, currentTrack, duration]);

  const value = useMemo<PlayerContextValue>(
    () => ({
      currentTrack,
      queue,
      queueIndex,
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
      seedQueue,
      playTrack,
      playNext,
      addToQueue,
      removeFromQueue,
      togglePlay,
      pause,
      nextTrack,
      prevTrack,
      seek,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
    }),
    [
      currentTrack,
      queue,
      queueIndex,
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
      seedQueue,
      playTrack,
      playNext,
      addToQueue,
      removeFromQueue,
      togglePlay,
      pause,
      nextTrack,
      prevTrack,
      seek,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
    ],
  );

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('usePlayer must be used within PlayerProvider');
  return ctx;
}
