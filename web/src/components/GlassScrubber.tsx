import type { CSSProperties } from 'react';

interface GlassScrubberProps {
  id: string;
  name?: string;
  value: number;
  max: number;
  onChange: (nextSeconds: number) => void;
  ariaLabel: string;
  compact?: boolean;
  disabled?: boolean;
}

export function GlassScrubber({
  id,
  name = 'seekPosition',
  value,
  max,
  onChange,
  ariaLabel,
  compact = false,
  disabled = false,
}: GlassScrubberProps) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 100;
  const clampedValue = Math.max(0, Math.min(value, safeMax));
  const pct = safeMax > 0 ? (clampedValue / safeMax) * 100 : 0;

  return (
    <div className={`relative flex w-full items-center ${compact ? 'h-5' : 'h-6'}`}>
      <input
        id={id}
        name={name}
        type="range"
        min={0}
        max={safeMax}
        step={0.1}
        value={clampedValue}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={Math.round(safeMax)}
        aria-valuenow={Math.round(clampedValue)}
        onChange={(e) => onChange(Number(e.target.value))}
        className="plex-range"
        style={{ '--range-progress': `${pct.toFixed(2)}%` } as CSSProperties}
      />
    </div>
  );
}
