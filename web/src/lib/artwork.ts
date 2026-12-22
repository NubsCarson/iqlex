const TRACK_PALETTES: Array<[string, string, string]> = [
  ['#24190f', '#0d0f14', '#e8a025'],
  ['#131e1c', '#0b0d12', '#34c09e'],
  ['#1e1416', '#0c0d12', '#d96f5b'],
  ['#161926', '#0a0c12', '#7d98d6'],
  ['#211812', '#0c0d11', '#d49a45'],
  ['#151d17', '#0b0d11', '#6dbb7a'],
  ['#1d151c', '#0b0c12', '#c88098'],
  ['#181b21', '#0a0c10', '#c2b078'],
];

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getTrackArtStyle(seed: string): {
  background: string;
  accent: string;
  angle: number;
  initials: string;
} {
  const hash = hashString(seed);
  const [c1, c2, accent] = TRACK_PALETTES[hash % TRACK_PALETTES.length];
  const angle = 125 + (hash % 60);
  const words = seed
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0][0]}${words[1][0]}`.toUpperCase()
      : (words[0]?.slice(0, 2) ?? 'IQ').toUpperCase();

  return {
    background: `radial-gradient(circle at 22% 18%, ${accent}38 0%, transparent 56%), linear-gradient(${angle}deg, ${c1} 0%, ${c2} 100%)`,
    accent,
    angle,
    initials,
  };
}

export function getVideoFallbackArt(seed: string): string {
  const hash = hashString(seed);
  const [c1, c2, accent] = TRACK_PALETTES[hash % TRACK_PALETTES.length];
  return `radial-gradient(circle at 75% 24%, ${accent}33 0%, transparent 52%), radial-gradient(circle at 18% 82%, ${accent}22 0%, transparent 55%), linear-gradient(145deg, ${c1} 0%, ${c2} 100%)`;
}
