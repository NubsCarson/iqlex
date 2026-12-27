import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Info, Loader2, Plus, RotateCw } from 'lucide-react';
import { buildDirectGatewayMediaCandidates, resolveIqGatewayUrls } from '../../../shared/iq-gateway';
import { formatBytes, formatDuration, formatMimeLabel } from '@/lib/format';
import type { OnChainMediaItem } from '@/types/api';

interface VideoTheaterModalProps {
  video: OnChainMediaItem | null;
  onClose: () => void;
  onAddToServer?: (video: OnChainMediaItem) => void;
}

export function VideoTheaterModal({ video, onClose, onAddToServer }: VideoTheaterModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const idleTimerRef = useRef<number | null>(null);
  const hoveringTopBarRef = useRef(false);

  const [chromeVisible, setChromeVisible] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [candidateIdx, setCandidateIdx] = useState(0);

  const streamCandidates = useMemo(() => {
    if (!video) return [];
    const gateways = resolveIqGatewayUrls(import.meta.env.VITE_IQ_GATEWAY_URL);
    return buildDirectGatewayMediaCandidates(video.streamUrl, video.sourceSig, gateways);
  }, [video]);

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const scheduleHideChrome = useCallback(() => {
    clearIdleTimer();
    if (!isPlaying || showInfo || hasError || hoveringTopBarRef.current) return;
    idleTimerRef.current = window.setTimeout(() => {
      setChromeVisible(false);
      idleTimerRef.current = null;
    }, 3000);
  }, [clearIdleTimer, hasError, isPlaying, showInfo]);

  const revealChrome = useCallback(() => {
    setChromeVisible(true);
    scheduleHideChrome();
  }, [scheduleHideChrome]);

  const stopAndClose = useCallback(() => {
    clearIdleTimer();
    const el = videoRef.current;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    onClose();
  }, [clearIdleTimer, onClose]);

  // Reset state whenever the active video changes
  useEffect(() => {
    if (!video) return;
    setChromeVisible(true);
    setIsPlaying(false);
    setIsBuffering(true);
    setHasError(false);
    setShowInfo(false);
    setRetryNonce(0);
    setCandidateIdx(0);
  }, [video]);

  // Lock body scroll & wire Escape key while player is open
  useEffect(() => {
    if (!video) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        stopAndClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      clearIdleTimer();
    };
  }, [clearIdleTimer, stopAndClose, video]);

  // Keep chrome visible while paused, showing info, or errored; schedule auto-fade when playing
  useEffect(() => {
    if (!video) return;
    if (!isPlaying || showInfo || hasError) {
      clearIdleTimer();
      setChromeVisible(true);
    } else {
      scheduleHideChrome();
    }
  }, [clearIdleTimer, hasError, isPlaying, scheduleHideChrome, showInfo, video]);

  if (!video) return null;

  const subtitleParts: string[] = [];
  if (video.artist) subtitleParts.push(video.artist);
  if (video.resolution) subtitleParts.push(`${video.resolution}p`);
  if (subtitleParts.length === 0 && video.durationSec != null) {
    subtitleParts.push(formatDuration(video.durationSec));
  }
  const subtitle = subtitleParts.join(' · ');

  const activeStreamUrl = streamCandidates[candidateIdx] ?? video.streamUrl;

  const handleRetry = () => {
    setHasError(false);
    setIsBuffering(true);
    setCandidateIdx(0);
    setRetryNonce((n) => n + 1);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={video.title}
      onPointerMove={revealChrome}
      onTouchStart={revealChrome}
      className="fixed inset-0 z-50 flex flex-col bg-black outline-none"
    >
      {/* Minimal auto-fading Plex cinema top bar */}
      <header
        onMouseEnter={() => {
          hoveringTopBarRef.current = true;
          clearIdleTimer();
          setChromeVisible(true);
        }}
        onMouseLeave={() => {
          hoveringTopBarRef.current = false;
          scheduleHideChrome();
        }}
        className={`absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-4 bg-gradient-to-b from-black/85 via-black/40 to-transparent px-4 pt-3.5 pb-12 transition-opacity duration-200 sm:px-6 ${
          chromeVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={stopAndClose}
            aria-label="Back to library"
            className="flex size-10 shrink-0 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ebaf00]"
          >
            <ArrowLeft className="size-5 stroke-[2]" aria-hidden="true" />
          </button>

          <div className="min-w-0">
            <h1 className="truncate text-[15px] font-semibold text-white sm:text-[17px]">
              {video.title}
            </h1>
            {subtitle && (
              <p className="truncate text-[12px] text-white/65">{subtitle}</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onAddToServer && (
            <button
              type="button"
              onClick={() => {
                const target = video;
                stopAndClose();
                onAddToServer(target);
              }}
              title="Add to Server"
              aria-label={`Add ${video.title} to a server`}
              className="flex size-9 items-center justify-center rounded-full text-white/80 transition-colors hover:bg-white/15 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ebaf00]"
            >
              <Plus className="size-5 stroke-[1.9]" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowInfo((prev) => !prev)}
            title="Media Info"
            aria-label="Toggle media info"
            aria-expanded={showInfo}
            className={`flex size-9 items-center justify-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ebaf00] ${
              showInfo
                ? 'bg-white/15 text-[#ebaf00]'
                : 'text-white/80 hover:bg-white/15 hover:text-white'
            }`}
          >
            <Info className="size-[19px] stroke-[1.9]" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Collapsed-by-default minimal media info popover */}
      {showInfo && (
        <aside
          aria-label="Media information"
          className="absolute top-16 right-4 z-30 w-64 rounded-[6px] border border-white/12 bg-[#161618]/95 p-4 text-xs shadow-2xl backdrop-blur-md sm:right-6"
        >
          <p className="mb-2.5 text-[11px] font-semibold tracking-wider text-white/50 uppercase">
            Media Info
          </p>
          <dl className="flex flex-col gap-2">
            {video.resolution && (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-white/50">Resolution</dt>
                <dd className="font-mono text-white">{video.resolution}p</dd>
              </div>
            )}
            {video.durationSec != null && (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-white/50">Duration</dt>
                <dd className="font-mono text-white tabular-nums">
                  {formatDuration(video.durationSec)}
                </dd>
              </div>
            )}
            {video.sizeBytes > 0 && (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-white/50">Size</dt>
                <dd className="font-mono text-white tabular-nums">
                  {formatBytes(video.sizeBytes)}
                </dd>
              </div>
            )}
            <div className="flex items-center justify-between gap-3">
              <dt className="text-white/50">Format</dt>
              <dd className="font-mono text-white">{formatMimeLabel(video.mimeType)}</dd>
            </div>
          </dl>
        </aside>
      )}

      {/* Edge-to-edge full-screen cinema video */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
        <video
          ref={videoRef}
          key={`${activeStreamUrl}:${retryNonce}`}
          src={activeStreamUrl}
          poster={video.poster ?? undefined}
          controls
          autoPlay
          playsInline
          preload="auto"
          onLoadStart={() => {
            setIsBuffering(true);
            setHasError(false);
          }}
          onWaiting={() => setIsBuffering(true)}
          onLoadedData={() => setIsBuffering(false)}
          onCanPlay={() => setIsBuffering(false)}
          onCanPlayThrough={() => setIsBuffering(false)}
          onPlaying={() => {
            setIsBuffering(false);
            setHasError(false);
            setIsPlaying(true);
          }}
          onPause={() => setIsPlaying(false)}
          onEnded={() => setIsPlaying(false)}
          onError={() => {
            if (candidateIdx + 1 < streamCandidates.length) {
              setCandidateIdx((idx) => idx + 1);
              setIsBuffering(true);
              setHasError(false);
              return;
            }
            setIsBuffering(false);
            setIsPlaying(false);
            setHasError(true);
          }}
          className="h-full w-full bg-black object-contain outline-none"
        >
          Your browser does not support HTML5 video playback.
        </video>

        {/* Centered gold loading spinner while buffering */}
        {isBuffering && !hasError && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <Loader2 className="size-10 animate-spin text-[#ebaf00]" aria-hidden="true" />
          </div>
        )}

        {/* Clean retry state if playback fails */}
        {hasError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 px-6 text-center">
            <p className="text-sm font-medium text-white/85">Unable to load video stream.</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRetry}
                className="plex-btn-gold inline-flex h-9 items-center gap-1.5 rounded-[4px] px-4 text-xs"
              >
                <RotateCw className="size-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
              <button
                type="button"
                onClick={stopAndClose}
                className="plex-btn inline-flex h-9 items-center rounded-[4px] px-4 text-xs font-medium text-white/80 hover:text-white"
              >
                Back
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
