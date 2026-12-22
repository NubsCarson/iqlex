import { useState } from 'react';
import { getTrackArtStyle } from '@/lib/artwork';

interface TrackArtworkProps {
  artworkUrl?: string | null;
  seed: string;
  alt?: string;
  className?: string;
  initialsClassName?: string;
  eager?: boolean;
}

export function TrackArtwork({
  artworkUrl,
  seed,
  alt = '',
  className = '',
  initialsClassName = 'text-xs',
  eager = false,
}: TrackArtworkProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const art = getTrackArtStyle(seed);
  const showImage = Boolean(artworkUrl && artworkUrl !== failedUrl);

  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden ${className}`}
      style={{ background: art.background }}
    >
      {showImage ? (
        <img
          src={artworkUrl!}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onError={() => setFailedUrl(artworkUrl ?? null)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span
          className={`font-bold tracking-tight text-white/45 select-none ${initialsClassName}`}
          aria-hidden="true"
        >
          {art.initials}
        </span>
      )}
    </div>
  );
}
