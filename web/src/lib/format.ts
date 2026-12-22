export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  const decimals = idx === 0 ? 0 : val >= 100 ? 0 : val >= 10 ? 1 : 2;
  return `${val.toFixed(decimals)} ${units[idx]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (!Number.isFinite(seconds) || seconds == null || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatLongDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0m';
  const totalMins = Math.round(seconds / 60);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs >= 24) {
    const days = Math.floor(hrs / 24);
    const remHrs = hrs % 24;
    return `${days}d ${remHrs}h`;
  }
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat('en-US').format(Math.round(n));
}

export function shortSig(sig: string | null | undefined, head = 6, tail = 5): string {
  if (!sig) return 'N/A';
  if (sig.length <= head + tail + 3) return sig;
  return `${sig.slice(0, head)}...${sig.slice(-tail)}`;
}

export function formatYear(isoOrUnix: string | number | null | undefined): string | null {
  if (!isoOrUnix) return null;
  const ms = typeof isoOrUnix === 'number'
    ? (isoOrUnix < 1e12 ? isoOrUnix * 1000 : isoOrUnix)
    : Date.parse(isoOrUnix);
  if (!Number.isFinite(ms)) return null;
  return String(new Date(ms).getFullYear());
}

export function formatMimeLabel(mimeType: string | null | undefined): string {
  if (!mimeType) return 'MP4';
  const lower = mimeType.toLowerCase();
  if (lower.includes('mp4')) return 'MP4';
  if (lower.includes('webm')) return 'WebM';
  if (lower.includes('matroska') || lower.includes('mkv')) return 'MKV';
  if (lower.includes('quicktime') || lower.includes('mov')) return 'MOV';
  if (lower.includes('mpeg')) return 'MP3';
  const slash = mimeType.split('/')[1];
  return slash ? slash.toUpperCase() : mimeType;
}
