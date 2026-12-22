import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  ArtistSummary,
  AudioCodecId,
  CatalogTrack,
  CodecVariantInfo,
  CollectionSlug,
  CollectionSummary,
  ExcludedFileEntry,
  SeagateAuditSummary,
  SeagateCatalogFile
} from "../shared/types.js";

export const MIX_THRESHOLD_BYTES = 15 * 1024 * 1024;
export const EXCLUDED_CONTENT_REGEX = /deadside|layt0n|layton|l4yt0n/i;
export const SEAGATE_SSH_HOST = process.env.IQLEX_SSH_HOST || "";
export const SEAGATE_SOURCE_ROOT = process.env.IQLEX_SSH_ROOT || "";
const MIN_VALID_AUDIO_BYTES = 1025; // strictly > 1024 bytes
export const ARTWORK_FILENAME_REGEX = /^[a-f0-9]{8,64}\.(jpg|jpeg|png|webp)$/i;

export function getSshHost(): string {
  return (process.env.IQLEX_SSH_HOST || "").trim();
}

export function getSshRoot(): string {
  return (process.env.IQLEX_SSH_ROOT || "").trim();
}

export function getMediaDir(): string {
  return (process.env.IQLEX_MEDIA_DIR || "").trim();
}

const LOCAL_AUDIO_MIME_BY_EXT: Record<string, { mimeType: string; label: string }> = {
  ".mp3": { mimeType: "audio/mpeg", label: "MP3" },
  ".flac": { mimeType: "audio/flac", label: "FLAC" },
  ".m4a": { mimeType: "audio/mp4", label: "M4A" },
  ".ogg": { mimeType: "audio/ogg", label: "OGG" },
  ".opus": { mimeType: "audio/opus", label: "Opus" },
  ".wav": { mimeType: "audio/wav", label: "WAV" },
  ".webm": { mimeType: "audio/webm", label: "WebM" }
};

let cachedExtraExcludePattern = "";
let cachedExtraExcludeRegex: RegExp | null = null;

function getExtraExcludeRegex(): RegExp | null {
  const raw = (process.env.IQLEX_EXCLUDE_REGEX || "").trim();
  if (!raw) return null;
  if (raw === cachedExtraExcludePattern) return cachedExtraExcludeRegex;
  cachedExtraExcludePattern = raw;
  try {
    cachedExtraExcludeRegex = new RegExp(raw, "i");
  } catch {
    cachedExtraExcludeRegex = null;
  }
  return cachedExtraExcludeRegex;
}

const ARTWORK_MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp"
};

export const COLLECTION_META: Record<CollectionSlug, { name: string; description: string }> = {
  nett: {
    name: "Nettspend & OsamaSon",
    description: "Curated Nettspend, OsamaSon, and Virginia underground vault cuts."
  },
  soundcloud: {
    name: "SoundCloud Finds",
    description: "Folder-sorted SoundCloud rips from Juice WRLD, Nettspend, Summrs, Weiland, and xaviersobased."
  },
  beats: {
    name: "Type Beats & Instrumentals",
    description: "Instrumentals and type beats ready for studio reference."
  },
  "underground-vault": {
    name: "Underground Vault",
    description: "Cleaned primary local MP3 archive spanning underground rap, leaks, and loose singles."
  },
  mixes: {
    name: "Mixes & Compilations",
    description: "Full-length mixes, leak packs, and extended studio sessions over 15 MB."
  }
};

const COLLECTION_ORDER: CollectionSlug[] = [
  "nett",
  "soundcloud",
  "beats",
  "underground-vault",
  "mixes"
];

const GENERIC_ARTIST_NAMES = new Set([
  "unknown artist",
  "various artists",
  "type beat",
  "underground vault"
]);

export const ARTIST_ALIAS_MAP: Record<string, string> = {
  "destroy lonely": "Destroy Lonely",
  "destroylonely": "Destroy Lonely",
  "destroy lonley": "Destroy Lonely",
  "lone": "Destroy Lonely",
  "lonely": "Destroy Lonely",
  "weiland": "Weiland",
  "yeat": "Yeat",
  "y\u00ebat": "Yeat",
  "juice wrld": "Juice WRLD",
  "juicewrld": "Juice WRLD",
  "juice": "Juice WRLD",
  "summrs": "Summrs",
  "summrs!": "Summrs",
  "summrsxo": "Summrs",
  "rino": "Summrs",
  "kankan": "KanKan",
  "ken carson": "Ken Carson",
  "kencarson": "Ken Carson",
  "k e n c a r s o n": "Ken Carson",
  "nettspend": "Nettspend",
  "osamason": "OsamaSon",
  "glokk40spaz": "Glokk40Spaz",
  "gl4spaz": "Glokk40Spaz",
  "xaviersobased": "xaviersobased",
  "sofaygo": "SoFaygo",
  "dom corleo": "Dom Corleo",
  "domcorleo": "Dom Corleo",
  "db.boutabag": "DB.Boutabag",
  "db boutabag": "DB.Boutabag",
  "db bouttabag": "DB.Boutabag",
  "db.bouttabag": "DB.Boutabag",
  "db.boutabg": "DB.Boutabag",
  "autumn": "Autumn!",
  "autumn!": "Autumn!",
  "playboi carti": "Playboi Carti",
  "carti": "Playboi Carti",
  "osquinn": "osquinn",
  "p4rkr": "osquinn",
  "osquinn / p4rkr": "osquinn",
  "osquinn _ p4rkr": "osquinn",
  "p4rkr/osquinn": "osquinn",
  "p4rkr_osquinn": "osquinn",
  "lil tecca": "Lil Tecca",
  "lil uzi vert": "Lil Uzi Vert",
  "lil uzi": "Lil Uzi Vert",
  "lil yachty": "Lil Yachty",
  "homixide gang": "Homixide Gang",
  "young thug": "Young Thug",
  "chief keef": "Chief Keef",
  "iayze": "Jace!",
  "jace": "Jace!",
  "jace!": "Jace!",
  "zillakami": "ZillaKami",
  "$not": "$NOT",
  "snot": "$NOT",
  "lucki": "LUCKI",
  "che": "Che",
  "trippie redd": "Trippie Redd",
  "travis scott": "Travis Scott",
  "future": "Future",
  "drake": "Drake",
  "kanye west": "Kanye West",
  "babytron": "BabyTron",
  "rio da yung og": "Rio Da Yung OG",
  "rarikari": "rarikari",
  "dolly": "dolly",
  "pinkpantheress": "PinkPantheress",
  "the kid laroi": "The Kid LAROI",
  "xxxtentacion": "XXXTENTACION",
  "ski": "Ski Mask the Slump God",
  "ski mask the slump god": "Ski Mask the Slump God"
};

const KNOWN_PREFIX_ARTISTS: Array<[string, string]> = Object.entries(ARTIST_ALIAS_MAP)
  .filter(([alias]) => alias.length >= 4 && !alias.includes("/") && !alias.includes("_"))
  .sort((a, b) => b[0].length - a[0].length);

export interface RawFileRecord {
  relativePath: string;
  name: string;
  extension?: string;
  sizeBytes: number;
  sha256?: string | null;
  fileHash?: string | null;
  audioHash?: string | null;
  audioBytes?: number | null;
  durationSec?: number | null;
  exactDurationSec?: number | null;
  bitrateKbps?: number | null;
  id3Title?: string | null;
  id3Artist?: string | null;
  id3AlbumArtist?: string | null;
  id3Album?: string | null;
  id3Year?: number | null;
  artFile?: string | null;
  playableSlug?: string | null;
  inheritedArtist?: string | null;
  inheritedProducer?: string | null;
}

export interface CleanResult {
  mp3Count: number;
  excludedPersonal: ExcludedFileEntry[];
  excludedByExtension: Record<string, number>;
  exactDuplicates: ExcludedFileEntry[];
  nameDuplicates: ExcludedFileEntry[];
  keptFiles: RawFileRecord[];
}

export interface ExcludedCheckFields {
  title?: string | null;
  artist?: string | null;
  originalFilename?: string | null;
  relativePath?: string | null;
  producer?: string | null;
  album?: string | null;
  featuredArtists?: string[] | null;
}

export function isExcludedContent(fields: ExcludedCheckFields): boolean {
  const candidates: string[] = [];
  if (fields.title) candidates.push(fields.title);
  if (fields.artist) candidates.push(fields.artist);
  if (fields.originalFilename) candidates.push(fields.originalFilename);
  if (fields.relativePath) candidates.push(fields.relativePath);
  if (fields.producer) candidates.push(fields.producer);
  if (fields.album) candidates.push(fields.album);
  if (Array.isArray(fields.featuredArtists)) {
    for (const a of fields.featuredArtists) {
      if (a) candidates.push(a);
    }
  }
  const extraRegex = getExtraExcludeRegex();
  return candidates.some(
    (value) => EXCLUDED_CONTENT_REGEX.test(value) || Boolean(extraRegex && extraRegex.test(value))
  );
}

export function sanitizeAsciiDashes(str: string): string {
  return str.replace(/[\u2013\u2014]/g, "-");
}

export function stripInvisibleChars(str: string): string {
  return str.replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, "");
}

export function stripAudioExtensions(filename: string): string {
  let stem = filename.trim();
  for (let i = 0; i < 3; i++) {
    const next = stem.replace(/\.(mp3|mp4|wav|m4a|flac|ogg|webm)$/i, "").trim();
    if (next === stem) break;
    stem = next;
  }
  return stem;
}

export function hasStackedAudioExtension(filename: string): boolean {
  const withoutTrailingDup = filename.trim().replace(/(?:-\d{1,2}|\s*\(\d+\))(?=\.mp3$)/i, "");
  return /\.(mp3|mp4|wav|m4a|flac|ogg|webm)\.mp3$/i.test(withoutTrailingDup);
}

export function detectDuplicateSuffix(stem: string): {
  isSuffixed: boolean;
  baseStem: string;
  suffix: string;
} {
  const patterns = [
    /\s*-\s*copy(?:\s*\(\d+\))?$/i,
    /\s*\((\d+)\)$/,
    /-(\d{1,2})$/
  ];
  for (const rx of patterns) {
    const match = stem.match(rx);
    if (match && match.index !== undefined) {
      const stripped = stem.slice(0, match.index).trim();
      if (stripped.length >= 2) {
        return { isSuffixed: true, baseStem: stripped, suffix: match[0] };
      }
    }
  }
  return { isSuffixed: false, baseStem: stem, suffix: "" };
}

function normalizeMatchKey(text: string): string {
  return stripInvisibleChars(sanitizeAsciiDashes(text))
    .toLowerCase()
    .replace(/['"`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function cleanArtistToken(raw: string): string {
  return stripInvisibleChars(sanitizeAsciiDashes(raw))
    .replace(/^\[4k\s*rip\]\s*/i, "")
    .replace(/^432hz\s+/i, "")
    .replace(/^[#\s]+/, "")
    .replace(/^\d{4}\s+/, "")
    .replace(/^@/, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeSingleArtistName(raw: string): string {
  const cleaned = cleanArtistToken(raw);
  if (!cleaned) return "";
  const lower = cleaned.toLowerCase();
  if (ARTIST_ALIAS_MAP[lower]) return ARTIST_ALIAS_MAP[lower];
  const underscored = lower.replace(/_+/g, " ").replace(/\s+/g, " ").trim();
  if (ARTIST_ALIAS_MAP[underscored]) return ARTIST_ALIAS_MAP[underscored];
  return cleaned;
}

export function isKnownArtistName(raw: string): boolean {
  const cleaned = cleanArtistToken(raw);
  if (!cleaned) return false;
  const lower = cleaned.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(ARTIST_ALIAS_MAP, lower)) return true;
  const underscored = lower.replace(/_+/g, " ").replace(/\s+/g, " ").trim();
  return Object.prototype.hasOwnProperty.call(ARTIST_ALIAS_MAP, underscored);
}

export function normalizeArtistName(raw: string): string {
  const cleaned = cleanArtistToken(raw);
  if (!cleaned) return "";
  const lower = cleaned.toLowerCase();
  if (ARTIST_ALIAS_MAP[lower]) return ARTIST_ALIAS_MAP[lower];
  const underscored = lower.replace(/_+/g, " ").replace(/\s+/g, " ").trim();
  if (ARTIST_ALIAS_MAP[underscored]) return ARTIST_ALIAS_MAP[underscored];

  // Normalize collaborative credits like "Summrs X Weiland", "Osamason + Nettspend", "yeat & summrs"
  const collabParts = cleaned.split(/\s+(?:&|x|\+)\s+/i);
  if (collabParts.length >= 2) {
    const normalizedParts = collabParts.map((part) => normalizeSingleArtistName(part)).filter(Boolean);
    if (normalizedParts.length >= 2) {
      return normalizedParts.join(" & ");
    }
  }
  return cleaned;
}

export function canonicalizeTitleForDedup(title: string): string {
  let s = stripInvisibleChars(sanitizeAsciiDashes(title))
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  // Strip parenthetical / bracketed noise, master/quality tags, and prod/feat notes
  s = s.replace(/[\[\(][^\]\)]*[\]\)]/g, " ");
  // Replace separators with spaces before stripping words/years so _2022 has a clean boundary
  s = s.replace(/[_/\-]+/g, " ");
  // Strip inline producer credits
  s = s.replace(/\b(?:prod(?:uced)?(?:\s+by)?|prd)\.?\s+[a-z0-9@&$+.,'\s]+$/i, " ");
  // Strip common leak/quality noise words
  s = s.replace(
    /\b(?:leaks?|unreleased|hq|cdq|lq|official\s*(?:audio|video|music\s*video)|better\s*quality|remaster(?:ed)?|master(?:ed)?|extended|snippet|exclusive|reupload|mp3|wav)\b/gi,
    " "
  );

  const rawTokens = s
    .split(/[^a-z0-9]+/)
    .map((tok) => tok.trim())
    .filter(Boolean);

  // Convert 4-digit years 20XX -> XX when combined with other tokens (e.g. 12 25 2022 -> 12 25 22)
  // while keeping standalone year titles like "2010" or "2016" intact
  const tokens =
    rawTokens.length > 1
      ? rawTokens.map((tok) => tok.replace(/^20(\d{2})$/, "$1"))
      : rawTokens;

  return tokens.join("");
}

function toTitleCaseSlug(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => {
      if (word.length <= 2 && /^[a-z]+$/.test(word)) return word.toUpperCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

export function validateSeagateRelativePath(
  relativePath: string,
  sourceRoot?: string
): string | null {
  if (!relativePath || typeof relativePath !== "string") return null;
  if (relativePath.length > 512) return null;
  if (/[\x00-\x1f\x7f]/.test(relativePath)) return null;
  if (relativePath.startsWith("/") || relativePath.startsWith("\\")) return null;
  if (relativePath.includes(":")) return null;
  if (relativePath.includes("\\\\") || relativePath.includes("//")) return null;

  const segments = relativePath.split(/[\\/]/);
  if (segments.length === 0) return null;
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || seg.includes("..")) {
      return null;
    }
  }

  const last = segments[segments.length - 1];
  if (!/\.mp3$/i.test(last)) return null;

  const winRel = segments.join("\\");
  const effectiveRoot = (sourceRoot ?? getSshRoot()).trim().replace(/[\\/]+$/, "") || "C:\\media";
  const rootPrefix = `${effectiveRoot}\\`;
  const resolvedWin = path.win32.resolve(effectiveRoot, winRel);
  if (!resolvedWin.toLowerCase().startsWith(rootPrefix.toLowerCase())) {
    return null;
  }

  return winRel;
}

export function validateLocalMediaRelativePath(relativePath: string): string[] | null {
  if (!relativePath || typeof relativePath !== "string") return null;
  if (relativePath.length > 512) return null;
  if (/[\x00-\x1f\x7f]/.test(relativePath)) return null;
  if (relativePath.startsWith("/") || relativePath.startsWith("\\")) return null;
  if (relativePath.includes(":")) return null;
  if (relativePath.includes("\\\\") || relativePath.includes("//")) return null;

  const segments = relativePath.split(/[\\/]/);
  if (segments.length === 0) return null;
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || seg.includes("..")) {
      return null;
    }
  }

  const ext = path.extname(segments[segments.length - 1]).toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(LOCAL_AUDIO_MIME_BY_EXT, ext)) {
    return null;
  }

  return segments;
}

export function resolveLocalMediaFilePath(
  mediaDir: string,
  relativePath: string
): { filePath: string; mimeType: string; sizeBytes: number; extension: string } | null {
  const cleanDir = mediaDir.trim();
  if (!cleanDir) return null;

  const segments = validateLocalMediaRelativePath(relativePath);
  if (!segments) return null;

  const baseDir = path.resolve(cleanDir);
  if (!fs.existsSync(baseDir)) return null;

  const candidate = path.resolve(baseDir, ...segments);
  if (!candidate.startsWith(baseDir + path.sep)) return null;
  if (!fs.existsSync(candidate)) return null;

  // Enforce realpath containment so symlinks inside IQLEX_MEDIA_DIR cannot escape the root
  let realBase: string;
  let realCandidate: string;
  try {
    realBase = fs.realpathSync(baseDir);
    realCandidate = fs.realpathSync(candidate);
  } catch {
    return null;
  }
  if (!realCandidate.startsWith(realBase + path.sep)) return null;

  let stat: fs.Stats;
  try {
    stat = fs.statSync(realCandidate);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size < MIN_VALID_AUDIO_BYTES) return null;

  const ext = path.extname(realCandidate).toLowerCase();
  const info = LOCAL_AUDIO_MIME_BY_EXT[ext];
  if (!info) return null;

  return {
    filePath: realCandidate,
    mimeType: info.mimeType,
    sizeBytes: stat.size,
    extension: ext.slice(1)
  };
}

export function fetchRemoteTrackReadOnlyViaSsh(
  safeRelativePath: string,
  destTempPath: string,
  timeoutMs = 30_000,
  sshConfig: { host?: string; root?: string } = {}
): Promise<void> {
  return new Promise((resolve, reject) => {
    const sshHost = (sshConfig.host ?? getSshHost()).trim();
    const sshRoot = (sshConfig.root ?? getSshRoot()).trim();
    if (!sshHost || !sshRoot) {
      reject(new Error("SSH remote media fetch disabled (IQLEX_SSH_HOST or IQLEX_SSH_ROOT not configured)"));
      return;
    }

    const validated = validateSeagateRelativePath(safeRelativePath, sshRoot);
    if (!validated) {
      reject(new Error("Invalid remote media relativePath rejected"));
      return;
    }

    const normalizedRoot = sshRoot.endsWith("\\") ? sshRoot : `${sshRoot}\\`;
    const b64Rel = Buffer.from(validated, "utf8").toString("base64");
    const b64Root = Buffer.from(normalizedRoot, "utf8").toString("base64");
    const psScript = [
      "$ProgressPreference = 'SilentlyContinue'",
      `$rel = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64Rel}'))`,
      `$root = [System.IO.Path]::GetFullPath([System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64Root}')))`,
      "$full = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($root, $rel))",
      "if (-not $full.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) { exit 2 }",
      "if (-not [System.IO.File]::Exists($full)) { exit 3 }",
      "$in = [System.IO.File]::OpenRead($full)",
      "try {",
      "  $out = [Console]::OpenStandardOutput()",
      "  $in.CopyTo($out)",
      "  $out.Flush()",
      "} finally {",
      "  $in.Dispose()",
      "}"
    ].join("\n");
    const b64Ps = Buffer.from(psScript, "utf16le").toString("base64");

    fs.mkdirSync(path.dirname(destTempPath), { recursive: true });
    const outStream = fs.createWriteStream(destTempPath);
    const child = spawn(
      "ssh",
      [
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=6",
        sshHost,
        "powershell",
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        b64Ps
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    let stderr = "";
    let settled = false;
    let exitCode: number | null = null;
    let streamFinished = false;

    const cleanupTemp = () => {
      try {
        if (fs.existsSync(destTempPath)) fs.unlinkSync(destTempPath);
      } catch {
        // ignore cleanup error
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        outStream.destroy();
      } catch {
        // ignore
      }
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      cleanupTemp();
      reject(err);
    };

    const maybeComplete = () => {
      if (settled || exitCode === null || !streamFinished) return;
      clearTimeout(timer);
      if (exitCode !== 0) {
        settled = true;
        cleanupTemp();
        reject(new Error(`SSH read-only fetch failed (code=${exitCode}): ${stderr.trim()}`));
        return;
      }
      settled = true;
      resolve();
    };

    const timer = setTimeout(() => {
      fail(new Error(`SSH read-only fetch timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => fail(err));
    outStream.on("error", (err) => fail(err));

    child.stdout.pipe(outStream);
    outStream.on("finish", () => {
      streamFinished = true;
      maybeComplete();
    });
    child.on("close", (code) => {
      exitCode = code ?? 1;
      maybeComplete();
    });
  });
}

export interface TrackEnrichmentHints {
  durationSec?: number | null;
  bitrateKbps?: number | null;
  id3Title?: string | null;
  id3Artist?: string | null;
  id3AlbumArtist?: string | null;
  id3Album?: string | null;
  id3Year?: number | null;
  artFile?: string | null;
  inheritedArtist?: string | null;
  inheritedProducer?: string | null;
}

export function parseTrackFilename(
  relativePath: string,
  filename: string,
  sizeBytes: number,
  hints: TrackEnrichmentHints = {}
): CatalogTrack {
  const normRel = relativePath.replace(/\\/g, "/");
  const segments = normRel.split("/");
  const topFolder = segments.length > 1 ? segments[0].toLowerCase() : "";
  const subFolder = segments.length > 2 ? segments[1] : null;

  const isMix = sizeBytes > MIX_THRESHOLD_BYTES;
  let collection: CollectionSlug = "underground-vault";
  if (isMix) {
    collection = "mixes";
  } else if (topFolder === "nett") {
    collection = "nett";
  } else if (topFolder === "soundcloud") {
    collection = "soundcloud";
  } else if (topFolder === "beats") {
    collection = "beats";
  }

  const rawStem = stripAudioExtensions(filename);
  const invisStripped = stripInvisibleChars(sanitizeAsciiDashes(rawStem)).trim();
  const isInvisibleOnlyStem = !invisStripped || /^-\d{1,2}$/.test(invisStripped);

  const tags: string[] = [];
  let producer: string | null = hints.inheritedProducer || null;
  const featuredArtists: string[] = [];

  let artist = "";
  let title = "";

  if (isInvisibleOnlyStem) {
    const num = invisStripped.replace(/^-+/, "");
    title = num ? `Untitled #${num}` : "Untitled Track";
    artist = hints.inheritedArtist || "Unknown Artist";
  } else {
    let stem = invisStripped;
    const dupInfo = detectDuplicateSuffix(stem);
    if (dupInfo.isSuffixed) {
      stem = dupInfo.baseStem;
    }

    // Pull noise/tag brackets into tags
    const noiseBracketRegex =
      /[\[\(]\s*([^\]\)]*(?:video in description|video on youtube|full cdq leak|new leak|unreleased_leak|unreleased|leak|exclusive|original audio|extended snippet|official audio|official video|official music video|cdq|lq|hq|snippet|slowed|reverb|bass boosted|freestyle session|better quality|zodiac master|uncut outro|skip to|made by|1 min)[^\]\)]*)\s*[\]\)]/gi;
    stem = stem.replace(noiseBracketRegex, (_, inner: string) => {
      const cleanTag = inner.trim().replace(/_/g, " ");
      if (cleanTag && !tags.includes(cleanTag)) tags.push(cleanTag);
      return " ";
    });

    // Extract bracketed/parenthesized producer credits (prod., prd., p.)
    const prodBracketRegex = /[\[\(]\s*(?:prod(?:uced)?|prd|p)(?:\s+by)?[\s._:-]+([^\]\)]+)\s*[\]\)]/i;
    const prodBracketMatch = stem.match(prodBracketRegex);
    if (prodBracketMatch) {
      producer = prodBracketMatch[1].replace(/_/g, " ").replace(/\s+/g, " ").trim();
      stem = stem.replace(prodBracketRegex, " ");
    }

    // Extract inline producer credit (e.g. "prod. ok", "Prod by Sonny Digital")
    if (!producer) {
      const prodInlineRegex = /\b(?:prod(?:uced)?|prd)(?:\s+by)?[\s._:-]+([A-Za-z0-9@&$+.,'\s]+?)(?=$|[\[\(])/i;
      const prodInlineMatch = stem.match(prodInlineRegex);
      if (prodInlineMatch && prodInlineMatch.index !== undefined) {
        const candidate = prodInlineMatch[1].replace(/\s+/g, " ").trim();
        if (candidate.length >= 2 && candidate.length <= 48) {
          producer = candidate;
          stem =
            stem.slice(0, prodInlineMatch.index) +
            " " +
            stem.slice(prodInlineMatch.index + prodInlineMatch[0].length);
        }
      }
    }

    // Extract featured artists in parens or inline (e.g. "(ft. G Herbo)", "feat. Destroy Lonely)", "w_ xaviersobased")
    const featRegex = /[\(\[]?\b(?:ft\.?|feat\.?|w_)\s+([^\]\)\-]+)[\)\]]?/i;
    const featMatch = stem.match(featRegex);
    if (featMatch) {
      const rawFeat = featMatch[1].replace(/[\)\]]+$/, "").trim();
      for (const part of rawFeat.split(/[,&+]/)) {
        const f = normalizeSingleArtistName(part.trim());
        if (f && !featuredArtists.includes(f)) featuredArtists.push(f);
      }
      stem = stem.replace(featRegex, " ");
    }

    if (/^\[free\]/i.test(stem)) {
      tags.push("Free Beat");
      stem = stem.replace(/^\[free\]\s*/i, "");
    }
    stem = stem
      .replace(/^#+\s*/, "")
      .replace(/^\d{1,2}\.\s+/, "")
      .replace(/#\S+/g, "")
      .replace(/_-_/g, " - ")
      .replace(/_-/g, " - ")
      .replace(/\s+/g, " ")
      .replace(/\s+-\s*$/, "")
      .trim();

    title = stem;

    // Try explicit "Left - Right" split first
    let dashSplit = stem.match(/^(.+?)\s+-\s+(.+)$/);
    if (!dashSplit && topFolder !== "soundcloud") {
      // Also handle tight dashes like "Playboi Carti-12_25_22", "Destroy Lonely- Money team", "Demon Girl -juice wrld"
      const tightSplit = stem.match(/^(.+?)\s*-\s*(.+)$/);
      if (tightSplit) {
        const l2 = tightSplit[1].trim();
        const r2 = tightSplit[2].trim();
        const r2Bare = r2.replace(/[\(\[].*?[\)\]]/g, "").replace(/\binstrumental\b/gi, "").trim();
        if (isKnownArtistName(l2) || isKnownArtistName(r2Bare)) {
          dashSplit = tightSplit;
        }
      }
    }

    if (dashSplit) {
      const left = dashSplit[1].trim();
      const right = dashSplit[2].trim();

      const rightBare = right
        .replace(/[\(\[].*?[\)\]]/g, " ")
        .replace(/\binstrumental\b/gi, " ")
        .replace(/\s+/g, " ")
        .trim();
      const rightParts = rightBare.split(/\s+(?:&|x|\+)\s+/i).map((p) => p.trim()).filter(Boolean);
      const rightIsKnown = rightParts.length > 0 && rightParts.every((p) => isKnownArtistName(p));

      const leftParts = left.split(/\s+(?:&|x|\+)\s+/i).map((p) => p.trim()).filter(Boolean);
      const leftIsKnown = leftParts.length > 0 && leftParts.some((p) => isKnownArtistName(p));

      if (rightIsKnown && !leftIsKnown) {
        // Reversed "Title - KnownArtist" filename -> flip cleanly!
        artist = rightParts.map((p) => normalizeSingleArtistName(p)).join(" & ");
        title = left;
        if (/\binstrumental\b/i.test(right) && !tags.includes("Instrumental")) {
          tags.push("Instrumental");
        }
      } else if (left.length <= 55 && right.length >= 1) {
        artist = normalizeArtistName(left);
        title = right;
      }
    }

    // If no artist yet, check known artist prefix (e.g. "Nettspend 2 The Movie", "KEN CARSON ALL 10...")
    if (!artist) {
      const lowerStem = stem.toLowerCase();
      for (const [needle, canonical] of KNOWN_PREFIX_ARTISTS) {
        if (
          lowerStem.startsWith(needle + " ") ||
          lowerStem.startsWith(needle + "-") ||
          lowerStem.startsWith(needle + "_")
        ) {
          artist = canonical;
          title = stem.slice(needle.length).replace(/^[\s_-]+/, "").trim() || stem;
          break;
        }
      }
    }

    // If no artist yet, check trailing known artist (e.g. "TopFloorBoss_Gone unreleased Destroy Lonely")
    if (!artist) {
      const lowerStem = stem.toLowerCase();
      for (const [needle, canonical] of KNOWN_PREFIX_ARTISTS) {
        if (needle.length >= 6 && (lowerStem.endsWith(" " + needle) || lowerStem.endsWith("_" + needle))) {
          const strippedLeft = stem
            .slice(0, stem.length - needle.length)
            .replace(/\bunreleased\b/gi, "")
            .replace(/[\s_-]+$/, "")
            .trim();
          if (strippedLeft.length >= 2) {
            artist = canonical;
            title = strippedLeft;
            break;
          }
        }
      }
    }

    // Use SoundCloud artist subfolder if available
    if (!artist && topFolder === "soundcloud" && subFolder) {
      artist = normalizeArtistName(subFolder);
    }

    // Use inherited artist from deduplicated peer (e.g. SoundCloud subfolder peer)
    if (!artist && hints.inheritedArtist) {
      artist = normalizeArtistName(hints.inheritedArtist);
    }

    // Use ID3 TPE1 / TPE2 if available and not just mirroring the title or reversed
    if (!artist && (hints.id3Artist || hints.id3AlbumArtist)) {
      const rawId3Artist = (hints.id3Artist || hints.id3AlbumArtist || "").trim();
      const normId3 = normalizeArtistName(rawId3Artist);
      if (normId3 && normId3.toLowerCase() !== title.toLowerCase() && !isKnownArtistName(title)) {
        artist = normId3;
      }
    }

    if (topFolder === "soundcloud" && /^[a-z0-9-]+$/.test(title)) {
      const artistSlug = artist.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      let cleanedSlug = title;
      if (artistSlug && cleanedSlug.startsWith(artistSlug + "-")) {
        cleanedSlug = cleanedSlug.slice(artistSlug.length + 1);
      }
      title = toTitleCaseSlug(cleanedSlug);
    }

    if (!artist) {
      if (collection === "nett") artist = "Nettspend";
      else if (collection === "beats") artist = "Type Beat";
      else artist = "Unknown Artist";
    }

    title = stripInvisibleChars(sanitizeAsciiDashes(title))
      .replace(/\(\s*\)|\[\s*\]/g, "")
      .replace(/\.(mp3|wav|mp4)$/i, "")
      .replace(/_+/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^[\s\-]+|[\s\-]+$/g, "")
      .trim();

    // Strip dangling unmatched closing paren/bracket like "Camera )"
    if (title.endsWith(")") && !title.includes("(")) {
      title = title.slice(0, -1).trim();
    }
    if (title.endsWith("]") && !title.includes("[")) {
      title = title.slice(0, -1).trim();
    }

    if (!title) {
      title = stripInvisibleChars(sanitizeAsciiDashes(stripAudioExtensions(filename))) || "Untitled Track";
    }
  }

  const estimatedBitrateKbps =
    hints.bitrateKbps && hints.bitrateKbps >= 32 && hints.bitrateKbps <= 320
      ? Math.round(hints.bitrateKbps)
      : 256;
  const durationSec =
    hints.durationSec && hints.durationSec > 0
      ? Math.round(hints.durationSec)
      : Math.max(15, Math.round(sizeBytes / ((estimatedBitrateKbps * 1000) / 8)));

  const idHash = crypto
    .createHash("sha256")
    .update(relativePath.toLowerCase())
    .digest("hex")
    .slice(0, 12);
  const trackId = `trk_${idHash}`;

  const cleanArtFile =
    hints.artFile && ARTWORK_FILENAME_REGEX.test(hints.artFile) ? hints.artFile : null;
  const artworkUrl = cleanArtFile ? `/api/art/${cleanArtFile}` : null;
  const year =
    typeof hints.id3Year === "number" && hints.id3Year >= 1900 && hints.id3Year <= 2099
      ? hints.id3Year
      : null;
  const album = hints.id3Album
    ? stripInvisibleChars(sanitizeAsciiDashes(hints.id3Album)).trim() || null
    : null;

  const fileExt = path.extname(filename).toLowerCase();
  const audioInfo = LOCAL_AUDIO_MIME_BY_EXT[fileExt] || LOCAL_AUDIO_MIME_BY_EXT[".mp3"];
  const extNoDot = fileExt && LOCAL_AUDIO_MIME_BY_EXT[fileExt] ? fileExt.slice(1) : "mp3";

  return {
    id: trackId,
    title,
    artist,
    producer: producer ? stripInvisibleChars(sanitizeAsciiDashes(producer)) : null,
    featuredArtists: featuredArtists.map((f) => stripInvisibleChars(sanitizeAsciiDashes(f))),
    collection,
    collectionName: COLLECTION_META[collection].name,
    originalFilename: sanitizeAsciiDashes(filename),
    relativePath,
    sizeBytes,
    durationSec,
    estimatedBitrateKbps,
    isMix,
    playable: true,
    availability: "playable-local",
    playableSlug: null,
    codecs: [
      {
        codec: "orig",
        label: audioInfo.label,
        mimeType: audioInfo.mimeType,
        extension: extNoDot,
        bitrateKbps: estimatedBitrateKbps,
        sizeBytes,
        streamUrl: `/api/stream/${trackId}?codec=orig`
      }
    ],
    defaultStreamUrl: `/api/stream/${trackId}`,
    tags: tags.map((t) => stripInvisibleChars(sanitizeAsciiDashes(t))),
    artworkUrl,
    year,
    album
  };
}

interface AnnotatedFile {
  file: RawFileRecord;
  artist: string;
  title: string;
  producer: string | null;
  canonicalTitle: string;
  exactDurationSec: number | null;
  audioBytes: number;
  score: number;
}

function preferenceScore(file: RawFileRecord, parsed: CatalogTrack, preferredPaths: Set<string>): number {
  const stem = stripAudioExtensions(file.name);
  const dup = detectDuplicateSuffix(stem);
  let score = 0;

  // 1. Pre-encoded playable slugs stay preserved
  if (file.playableSlug || preferredPaths.has(file.relativePath.toLowerCase())) {
    score += 100_000;
  }

  // 2. Higher audio bitrate & larger audio payload
  if (typeof file.bitrateKbps === "number" && file.bitrateKbps > 0) {
    score += file.bitrateKbps * 5;
  }
  const effectiveAudioBytes = file.audioBytes ?? file.sizeBytes;
  score += Math.min(effectiveAudioBytes / 100_000, 200);

  // 3. Strongly penalize invisible-char filenames (e.g. \u200e-10.mp3 vs frmdajump.mp3)
  if (/[\u200b-\u200f\u202a-\u202e\ufeff]/.test(file.name)) {
    score -= 5_000;
  }

  // 4. Strongly penalize double extensions (.mp3.mp3, .wav.mp3, even before -1 suffix)
  if (hasStackedAudioExtension(file.name)) {
    score -= 600;
  }

  // 5. Prefer non-suffixed clean filenames
  if (!dup.isSuffixed) {
    score += 300;
  }

  // 6. Prefer files with embedded artwork, real artist, and year
  if (file.artFile) score += 150;
  if (!GENERIC_ARTIST_NAMES.has(parsed.artist.toLowerCase())) score += 120;
  if (file.id3Year) score += 40;

  // 7. Prefer curated nett/ subfolder on equal quality
  const normRel = file.relativePath.replace(/\\/g, "/").toLowerCase();
  if (normRel.startsWith("nett/")) score += 50;

  // 8. Slight preference against explicit "leak" noise word and overly long names
  if (!/\bleaks?\b/i.test(file.name)) score += 15;
  score -= file.name.length * 0.05;

  return score;
}

function mergeMetadataIntoWinner(winner: AnnotatedFile, loser: AnnotatedFile): void {
  if (!winner.file.artFile && loser.file.artFile) {
    winner.file.artFile = loser.file.artFile;
  }
  if (!winner.file.id3Year && loser.file.id3Year) {
    winner.file.id3Year = loser.file.id3Year;
  }
  if (!winner.file.id3Album && loser.file.id3Album) {
    winner.file.id3Album = loser.file.id3Album;
  }
  if (
    GENERIC_ARTIST_NAMES.has(winner.artist.toLowerCase()) &&
    !GENERIC_ARTIST_NAMES.has(loser.artist.toLowerCase())
  ) {
    winner.artist = loser.artist;
    winner.file.inheritedArtist = loser.artist;
  }
  if (!winner.producer && loser.producer) {
    winner.producer = loser.producer;
    winner.file.inheritedProducer = loser.producer;
  }
}

function areAudioMetricsClose(
  a: AnnotatedFile,
  b: AnnotatedFile,
  maxDurDiffSec: number,
  maxBytesRatio = 0.1
): boolean {
  if (a.exactDurationSec !== null && b.exactDurationSec !== null) {
    return Math.abs(a.exactDurationSec - b.exactDurationSec) <= maxDurDiffSec;
  }
  const sizeDelta = Math.abs(a.audioBytes - b.audioBytes);
  const maxBytes = Math.max(a.audioBytes, b.audioBytes, 1);
  return sizeDelta <= 262_144 || sizeDelta / maxBytes <= maxBytesRatio;
}

export interface DeduplicateOptions {
  preferredRelativePaths?: Iterable<string>;
  allowedExtensions?: Iterable<string>;
}

export function cleanAndDeduplicateFiles(
  rawFiles: RawFileRecord[],
  options: DeduplicateOptions = {}
): CleanResult {
  const preferredPaths = new Set<string>();
  if (options.preferredRelativePaths) {
    for (const p of options.preferredRelativePaths) {
      preferredPaths.add(p.toLowerCase());
    }
  }
  const allowedExts = new Set<string>(
    options.allowedExtensions
      ? [...options.allowedExtensions].map((e) => e.toLowerCase())
      : [".mp3"]
  );

  const excludedPersonal: ExcludedFileEntry[] = [];
  const excludedByExtension: Record<string, number> = {};
  const mp3Files: RawFileRecord[] = [];

  for (const f of rawFiles) {
    if (
      isExcludedContent({
        originalFilename: f.name,
        relativePath: f.relativePath,
        title: f.id3Title,
        artist: f.id3Artist || f.id3AlbumArtist,
        album: f.id3Album
      })
    ) {
      continue;
    }
    const ext = (f.extension || path.extname(f.name)).toLowerCase();
    if (!allowedExts.has(ext)) {
      excludedPersonal.push({
        filename: sanitizeAsciiDashes(f.name),
        relativePath: f.relativePath,
        extension: ext || "(none)",
        sizeBytes: f.sizeBytes,
        reason: "non-mp3-personal"
      });
      excludedByExtension[ext || "(none)"] = (excludedByExtension[ext || "(none)"] || 0) + 1;
    } else {
      mp3Files.push({ ...f });
    }
  }

  // Annotate every MP3 with parsed artist/title/canonicalTitle & quality preference score
  const annotated: AnnotatedFile[] = mp3Files.map((file) => {
    const parsed = parseTrackFilename(file.relativePath, file.name, file.sizeBytes, {
      durationSec: file.durationSec,
      bitrateKbps: file.bitrateKbps,
      id3Title: file.id3Title,
      id3Artist: file.id3Artist,
      id3AlbumArtist: file.id3AlbumArtist,
      id3Album: file.id3Album,
      id3Year: file.id3Year,
      artFile: file.artFile
    });
    const exactDur =
      typeof file.exactDurationSec === "number" && file.exactDurationSec > 0
        ? file.exactDurationSec
        : typeof file.durationSec === "number" && file.durationSec > 0
          ? file.durationSec
          : null;
    return {
      file,
      artist: parsed.artist,
      title: parsed.title,
      producer: parsed.producer,
      canonicalTitle: canonicalizeTitleForDedup(parsed.title),
      exactDurationSec: exactDur,
      audioBytes: file.audioBytes ?? file.sizeBytes,
      score: preferenceScore(file, parsed, preferredPaths)
    };
  });

  // Sort best canonical, highest-quality files first
  annotated.sort((a, b) => b.score - a.score);

  // Layer 1: Exact ID3-stripped audio payload hash (audioHash) or sha256 fallback
  const exactDuplicates: ExcludedFileEntry[] = [];
  const afterExact: AnnotatedFile[] = [];
  const seenAudioHash = new Map<string, AnnotatedFile>();

  for (const item of annotated) {
    const hashKey = item.file.audioHash || item.file.sha256 || null;
    if (hashKey) {
      const existing = seenAudioHash.get(hashKey);
      if (existing) {
        mergeMetadataIntoWinner(existing, item);
        exactDuplicates.push({
          filename: sanitizeAsciiDashes(item.file.name),
          relativePath: item.file.relativePath,
          extension: ".mp3",
          sizeBytes: item.file.sizeBytes,
          reason: item.file.audioHash ? "exact-audio-hash-duplicate" : "exact-size-hash-duplicate",
          duplicateOf: sanitizeAsciiDashes(existing.file.relativePath)
        });
        continue;
      }
      seenAudioHash.set(hashKey, item);
    }
    afterExact.push(item);
  }

  // Layer 2: Case-insensitive cross-folder filename duplicates & suffixed base-name duplicates
  const nameDuplicates: ExcludedFileEntry[] = [];
  const afterFilename: AnnotatedFile[] = [];
  const seenExactFilename = new Map<string, AnnotatedFile>();
  const seenBaseName = new Map<string, AnnotatedFile[]>();

  for (const item of afterExact) {
    const fnLower = item.file.name.toLowerCase();
    const existingExactFn = seenExactFilename.get(fnLower);
    if (existingExactFn) {
      mergeMetadataIntoWinner(existingExactFn, item);
      nameDuplicates.push({
        filename: sanitizeAsciiDashes(item.file.name),
        relativePath: item.file.relativePath,
        extension: ".mp3",
        sizeBytes: item.file.sizeBytes,
        reason: "cross-folder-filename-duplicate",
        duplicateOf: sanitizeAsciiDashes(existingExactFn.file.relativePath)
      });
      continue;
    }

    const stem = stripAudioExtensions(item.file.name);
    const dup = detectDuplicateSuffix(stem);
    const baseKey = normalizeMatchKey(dup.baseStem);
    let matchedBase: AnnotatedFile | null = null;
    if (baseKey.length >= 3) {
      const peers = seenBaseName.get(baseKey) || [];
      for (const cand of peers) {
        if (areAudioMetricsClose(cand, item, 5.0, 0.08)) {
          matchedBase = cand;
          break;
        }
      }
    }

    if (matchedBase) {
      mergeMetadataIntoWinner(matchedBase, item);
      nameDuplicates.push({
        filename: sanitizeAsciiDashes(item.file.name),
        relativePath: item.file.relativePath,
        extension: ".mp3",
        sizeBytes: item.file.sizeBytes,
        reason: "name-pattern-duplicate",
        duplicateOf: sanitizeAsciiDashes(matchedBase.file.relativePath)
      });
      continue;
    }

    seenExactFilename.set(fnLower, item);
    if (baseKey.length >= 3) {
      const list = seenBaseName.get(baseKey) || [];
      list.push(item);
      seenBaseName.set(baseKey, list);
    }
    afterFilename.push(item);
  }

  // Layer 3: Normalized (artist, canonicalTitle) + close duration/size duplicates
  const keptAnnotated: AnnotatedFile[] = [];
  const byCanonicalTitle = new Map<string, AnnotatedFile[]>();

  for (const item of afterFilename) {
    const ct = item.canonicalTitle;
    let matchedTitle: AnnotatedFile | null = null;

    if (ct.length >= 2 && !item.title.startsWith("Untitled")) {
      const peers = byCanonicalTitle.get(ct) || [];
      for (const cand of peers) {
        const candIsGeneric = GENERIC_ARTIST_NAMES.has(cand.artist.toLowerCase());
        const itemIsGeneric = GENERIC_ARTIST_NAMES.has(item.artist.toLowerCase());
        const sameArtist = cand.artist.toLowerCase() === item.artist.toLowerCase();
        const conflictingProd = Boolean(
          cand.producer &&
            item.producer &&
            cand.producer.toLowerCase() !== item.producer.toLowerCase()
        );

        if (sameArtist && !candIsGeneric) {
          if (areAudioMetricsClose(cand, item, 5.0, 0.1)) {
            matchedTitle = cand;
            break;
          }
        } else if (candIsGeneric && itemIsGeneric && ct.length >= 3 && !conflictingProd) {
          const sameYear = Boolean(
            cand.file.id3Year && item.file.id3Year && cand.file.id3Year === item.file.id3Year
          );
          const maxDur = sameYear ? 5.0 : 1.5;
          if (areAudioMetricsClose(cand, item, maxDur, 0.05)) {
            matchedTitle = cand;
            break;
          }
        } else if (candIsGeneric !== itemIsGeneric && ct.length >= 4 && !conflictingProd) {
          if (areAudioMetricsClose(cand, item, 3.5, 0.08)) {
            matchedTitle = cand;
            break;
          }
        }
      }
    }

    if (matchedTitle) {
      mergeMetadataIntoWinner(matchedTitle, item);
      nameDuplicates.push({
        filename: sanitizeAsciiDashes(item.file.name),
        relativePath: item.file.relativePath,
        extension: ".mp3",
        sizeBytes: item.file.sizeBytes,
        reason: "normalized-title-duplicate",
        duplicateOf: sanitizeAsciiDashes(matchedTitle.file.relativePath)
      });
      continue;
    }

    if (ct.length >= 2) {
      const list = byCanonicalTitle.get(ct) || [];
      list.push(item);
      byCanonicalTitle.set(ct, list);
    }
    keptAnnotated.push(item);
  }

  return {
    mp3Count: mp3Files.length,
    excludedPersonal,
    excludedByExtension,
    exactDuplicates,
    nameDuplicates,
    keptFiles: keptAnnotated.map((a) => a.file)
  };
}

export function buildCollectionSummariesFromTracks(tracks: CatalogTrack[]): CollectionSummary[] {
  return COLLECTION_ORDER.map((slug) => {
    const colTracks = tracks.filter((t) => t.collection === slug);
    const artistCounts = new Map<string, number>();
    for (const t of colTracks) {
      artistCounts.set(t.artist, (artistCounts.get(t.artist) || 0) + 1);
    }
    const namedEntries = [...artistCounts.entries()].filter(
      ([name]) => !GENERIC_ARTIST_NAMES.has(name.toLowerCase())
    );
    const sourceEntries = namedEntries.length > 0 ? namedEntries : [...artistCounts.entries()];
    const topArtists = sourceEntries
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([name]) => name);

    return {
      slug,
      name: COLLECTION_META[slug].name,
      description: COLLECTION_META[slug].description,
      trackCount: colTracks.length,
      playableCount: colTracks.length,
      totalSizeBytes: colTracks.reduce((sum, t) => sum + t.sizeBytes, 0),
      totalDurationSec: colTracks.reduce((sum, t) => sum + t.durationSec, 0),
      topArtists
    };
  });
}

export type TrackSortMode = "default" | "title" | "artist" | "year" | "duration";

export interface TrackQueryOptions {
  q?: string;
  collection?: string;
  artist?: string;
  playableOnly?: boolean;
  mixesOnly?: boolean;
  sort?: string;
  limit?: number;
  offset?: number;
}

export interface ResolvedAudioFile {
  filePath: string;
  mimeType: string;
  sizeBytes: number;
  codec: AudioCodecId;
  filename: string;
}

export interface ResolvedArtworkFile {
  filePath: string;
  mimeType: string;
  sizeBytes: number;
  filename: string;
}

export function scanLocalMediaDirectory(mediaDir: string): SeagateCatalogFile {
  const baseDir = path.resolve(mediaDir);
  const rawFiles: RawFileRecord[] = [];
  let realBase = baseDir;
  try {
    realBase = fs.realpathSync(baseDir);
  } catch {
    // fallback to resolved baseDir
  }

  const walk = (dir: string, depth: number) => {
    if (depth > 16) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const fullPath = path.join(dir, entry.name);
      let realPath: string;
      try {
        realPath = fs.realpathSync(fullPath);
      } catch {
        continue;
      }
      if (!realPath.startsWith(realBase + path.sep)) continue;

      let stat: fs.Stats;
      try {
        stat = fs.statSync(realPath);
      } catch {
        continue;
      }

      if (stat.isDirectory()) {
        walk(realPath, depth + 1);
      } else if (stat.isFile()) {
        const rel = path.relative(realBase, realPath);
        const ext = path.extname(entry.name).toLowerCase();
        rawFiles.push({
          relativePath: rel,
          name: entry.name,
          extension: ext,
          sizeBytes: stat.size
        });
      }
    }
  };

  if (fs.existsSync(baseDir)) {
    walk(realBase, 0);
  }

  const cleaned = cleanAndDeduplicateFiles(rawFiles, {
    allowedExtensions: [".mp3", ".flac", ".m4a", ".ogg", ".opus", ".webm"]
  });

  const tracks = cleaned.keptFiles
    .filter((f) => f.sizeBytes >= MIN_VALID_AUDIO_BYTES)
    .map((f) => parseTrackFilename(f.relativePath, f.name, f.sizeBytes))
    .filter((t) => !isExcludedContent(t))
    .sort((a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title));

  const mixes = tracks.filter((t) => t.isMix);
  const allDuplicates = [...cleaned.exactDuplicates, ...cleaned.nameDuplicates];
  const now = new Date().toISOString();

  return {
    schemaVersion: 1,
    generatedAt: now,
    audit: {
      sourceHost: "local",
      sourceRoot: baseDir,
      readOnlyVerified: true,
      scannedAt: now,
      totalRawFiles: rawFiles.length,
      totalRawBytes: rawFiles.reduce((s, f) => s + f.sizeBytes, 0),
      totalMp3Files: cleaned.mp3Count,
      excludedPersonalCount: cleaned.excludedPersonal.length,
      excludedPersonalBytes: cleaned.excludedPersonal.reduce((s, f) => s + f.sizeBytes, 0),
      excludedByExtension: cleaned.excludedByExtension,
      deduplicatedNamePatternCount: cleaned.nameDuplicates.length,
      deduplicatedExactCount: cleaned.exactDuplicates.length,
      totalDeduplicatedCount: allDuplicates.length,
      totalDeduplicatedBytes: allDuplicates.reduce((s, f) => s + f.sizeBytes, 0),
      mixesCount: mixes.length,
      mixesBytes: mixes.reduce((s, t) => s + t.sizeBytes, 0),
      cleanedTrackCount: tracks.length,
      cleanedTotalBytes: tracks.reduce((s, t) => s + t.sizeBytes, 0),
      cleanedTotalDurationSec: tracks.reduce((s, t) => s + t.durationSec, 0),
      playableTrackCount: tracks.length,
      playableEncodesCount: 0,
      sampleExcludedPersonal: [],
      sampleDuplicates: allDuplicates.slice(0, 25),
      sampleMixes: mixes.slice(0, 20).map((m) => ({
        id: m.id,
        title: m.title,
        artist: m.artist,
        sizeBytes: m.sizeBytes,
        durationSec: m.durationSec
      }))
    },
    collections: buildCollectionSummariesFromTracks(tracks),
    tracks
  };
}

export interface CatalogStoreOptions {
  cacheDir?: string;
  artDir?: string;
  mediaDir?: string;
  sshHost?: string;
  sshRoot?: string;
  remoteFetcher?: (safeRelativePath: string, destTempPath: string) => Promise<void>;
}

const VALID_CODECS: Set<AudioCodecId> = new Set(["orig", "opus64", "opus48", "opus32"]);

export function normalizeTrackSort(raw?: string): TrackSortMode {
  const val = (raw || "default").trim().toLowerCase();
  if (val === "title" || val === "artist" || val === "year" || val === "duration") {
    return val;
  }
  return "default";
}

export class CatalogStore {
  private readonly catalog: SeagateCatalogFile;
  private readonly playableDir: string;
  private readonly cacheDir: string;
  private readonly artDir: string;
  private readonly explicitMediaDir?: string;
  private readonly explicitSshHost?: string;
  private readonly explicitSshRoot?: string;
  private readonly customRemoteFetcher?: (safeRelativePath: string, destTempPath: string) => Promise<void>;
  private readonly trackById: Map<string, CatalogTrack>;
  private readonly artists: ArtistSummary[];
  private readonly inflightFetches = new Map<string, Promise<ResolvedAudioFile | null>>();

  constructor(catalogPath: string, playableDir: string, options: CatalogStoreOptions = {}) {
    this.playableDir = path.resolve(playableDir);
    const dataRoot = path.dirname(path.resolve(catalogPath));
    this.cacheDir = path.resolve(options.cacheDir ?? path.join(dataRoot, "cache"));
    this.artDir = path.resolve(options.artDir ?? path.join(dataRoot, "art"));
    this.explicitMediaDir = options.mediaDir;
    this.explicitSshHost = options.sshHost;
    this.explicitSshRoot = options.sshRoot;
    this.customRemoteFetcher = options.remoteFetcher;

    const effectiveMediaDir = this.getEffectiveMediaDir();

    if (fs.existsSync(catalogPath)) {
      const raw = fs.readFileSync(catalogPath, "utf8");
      this.catalog = JSON.parse(raw) as SeagateCatalogFile;
    } else if (effectiveMediaDir && fs.existsSync(effectiveMediaDir)) {
      this.catalog = scanLocalMediaDirectory(effectiveMediaDir);
    } else {
      this.catalog = {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        audit: {
          sourceHost: this.getEffectiveSshHost() || "local",
          sourceRoot: this.getEffectiveSshRoot() || effectiveMediaDir || "",
          readOnlyVerified: true,
          scannedAt: new Date().toISOString(),
          totalRawFiles: 0,
          totalRawBytes: 0,
          totalMp3Files: 0,
          excludedPersonalCount: 0,
          excludedPersonalBytes: 0,
          excludedByExtension: {},
          deduplicatedNamePatternCount: 0,
          deduplicatedExactCount: 0,
          totalDeduplicatedCount: 0,
          totalDeduplicatedBytes: 0,
          mixesCount: 0,
          mixesBytes: 0,
          cleanedTrackCount: 0,
          cleanedTotalBytes: 0,
          cleanedTotalDurationSec: 0,
          playableTrackCount: 0,
          playableEncodesCount: 0,
          sampleExcludedPersonal: [],
          sampleDuplicates: [],
          sampleMixes: []
        },
        collections: [],
        tracks: []
      };
    }

    this.normalizeCatalogInPlace();
    this.trackById = new Map(this.catalog.tracks.map((t) => [t.id, t]));
    this.artists = this.buildArtists();
  }

  private getEffectiveMediaDir(): string {
    return (
      this.explicitMediaDir !== undefined ? this.explicitMediaDir : getMediaDir()
    ).trim();
  }

  private getEffectiveSshHost(): string {
    return (
      this.explicitSshHost !== undefined ? this.explicitSshHost : getSshHost()
    ).trim();
  }

  private getEffectiveSshRoot(): string {
    return (
      this.explicitSshRoot !== undefined ? this.explicitSshRoot : getSshRoot()
    ).trim();
  }

  private hasPreEncodedOrig(slug: string | null): boolean {
    if (!slug) return false;
    const candidate = path.resolve(this.playableDir, slug, "orig.mp3");
    if (!candidate.startsWith(this.playableDir + path.sep)) return false;
    if (!fs.existsSync(candidate)) return false;
    return fs.statSync(candidate).size >= MIN_VALID_AUDIO_BYTES;
  }

  private normalizeCatalogInPlace(): void {
    const cleanTracks: CatalogTrack[] = [];
    let preEncodedVariantsCount = 0;

    for (const rawTrack of this.catalog.tracks) {
      if (isExcludedContent(rawTrack)) {
        continue;
      }

      const track: CatalogTrack = {
        ...rawTrack,
        artworkUrl: rawTrack.artworkUrl ?? null,
        year: typeof rawTrack.year === "number" ? rawTrack.year : null,
        album: rawTrack.album ?? null
      };
      const hasLocalBundle = this.hasPreEncodedOrig(track.playableSlug);

      track.playable = true;
      track.availability = "playable-local";
      track.defaultStreamUrl = `/api/stream/${track.id}`;

      if (!hasLocalBundle) {
        track.playableSlug = null;
        const origVariant: CodecVariantInfo = {
          codec: "orig",
          label: "MP3",
          mimeType: "audio/mpeg",
          extension: "mp3",
          bitrateKbps: track.estimatedBitrateKbps || 256,
          sizeBytes: track.sizeBytes,
          streamUrl: `/api/stream/${track.id}?codec=orig`
        };
        track.codecs = [origVariant];
      } else {
        const existingCodecs = Array.isArray(track.codecs) ? track.codecs : [];
        const verifiedCodecs = existingCodecs.filter((variant) => {
          const filename = variant.codec === "orig" ? "orig.mp3" : `${variant.codec}.webm`;
          const candidate = path.resolve(this.playableDir, track.playableSlug!, filename);
          return candidate.startsWith(this.playableDir + path.sep) && fs.existsSync(candidate);
        });
        if (!verifiedCodecs.some((c) => c.codec === "orig")) {
          verifiedCodecs.unshift({
            codec: "orig",
            label: "MP3",
            mimeType: "audio/mpeg",
            extension: "mp3",
            bitrateKbps: track.estimatedBitrateKbps || 256,
            sizeBytes: track.sizeBytes,
            streamUrl: `/api/stream/${track.id}?codec=orig`
          });
        }
        track.codecs = verifiedCodecs;
        preEncodedVariantsCount += verifiedCodecs.length;
      }

      cleanTracks.push(track);
    }

    this.catalog.tracks = cleanTracks;
    this.catalog.collections = buildCollectionSummariesFromTracks(cleanTracks);

    const mixes = cleanTracks.filter((t) => t.isMix);
    this.catalog.audit.cleanedTrackCount = cleanTracks.length;
    this.catalog.audit.cleanedTotalBytes = cleanTracks.reduce((sum, t) => sum + t.sizeBytes, 0);
    this.catalog.audit.cleanedTotalDurationSec = cleanTracks.reduce((sum, t) => sum + t.durationSec, 0);
    this.catalog.audit.playableTrackCount = cleanTracks.length;
    this.catalog.audit.playableEncodesCount = preEncodedVariantsCount;
    this.catalog.audit.mixesCount = mixes.length;
    this.catalog.audit.mixesBytes = mixes.reduce((sum, t) => sum + t.sizeBytes, 0);
    this.catalog.audit.sampleMixes = mixes.slice(0, 20).map((m) => ({
      id: m.id,
      title: m.title,
      artist: m.artist,
      sizeBytes: m.sizeBytes,
      durationSec: m.durationSec
    }));
    // Keep personal excluded filename samples permanently empty
    this.catalog.audit.sampleExcludedPersonal = [];
    this.catalog.audit.sampleDuplicates = (this.catalog.audit.sampleDuplicates || []).filter(
      (entry) =>
        !isExcludedContent({
          originalFilename: entry.filename,
          relativePath: entry.relativePath,
          title: entry.duplicateOf
        })
    );
  }

  private buildArtists(): ArtistSummary[] {
    const map = new Map<
      string,
      {
        name: string;
        trackCount: number;
        playableCount: number;
        totalSizeBytes: number;
        collections: Set<CollectionSlug>;
        artworkUrl: string | null;
      }
    >();

    for (const t of this.catalog.tracks) {
      const existing = map.get(t.artist);
      if (existing) {
        existing.trackCount += 1;
        if (t.playable) existing.playableCount += 1;
        existing.totalSizeBytes += t.sizeBytes;
        existing.collections.add(t.collection);
        if (!existing.artworkUrl && t.artworkUrl) {
          existing.artworkUrl = t.artworkUrl;
        }
      } else {
        map.set(t.artist, {
          name: t.artist,
          trackCount: 1,
          playableCount: t.playable ? 1 : 0,
          totalSizeBytes: t.sizeBytes,
          collections: new Set([t.collection]),
          artworkUrl: t.artworkUrl ?? null
        });
      }
    }

    return [...map.values()]
      .map((item) => ({
        name: item.name,
        trackCount: item.trackCount,
        playableCount: item.playableCount,
        totalSizeBytes: item.totalSizeBytes,
        collections: [...item.collections],
        artworkUrl: item.artworkUrl
      }))
      .sort((a, b) => {
        // Real named artists always sort before Unknown Artist / generic buckets
        const aGeneric = GENERIC_ARTIST_NAMES.has(a.name.toLowerCase()) ? 1 : 0;
        const bGeneric = GENERIC_ARTIST_NAMES.has(b.name.toLowerCase()) ? 1 : 0;
        if (aGeneric !== bGeneric) return aGeneric - bGeneric;
        return (
          b.trackCount - a.trackCount ||
          b.playableCount - a.playableCount ||
          a.name.localeCompare(b.name)
        );
      });
  }

  getCatalog(): SeagateCatalogFile {
    return this.catalog;
  }

  getAudit(): SeagateAuditSummary {
    return this.catalog.audit;
  }

  getCollections(): CollectionSummary[] {
    return this.catalog.collections;
  }

  getArtists(): ArtistSummary[] {
    return this.artists;
  }

  getTopNamedArtists(limit = 24): ArtistSummary[] {
    const named = this.artists.filter((a) => !GENERIC_ARTIST_NAMES.has(a.name.toLowerCase()));
    const withArt = named.filter((a) => Boolean(a.artworkUrl));
    const withoutArt = named.filter((a) => !a.artworkUrl);
    return [...withArt, ...withoutArt].slice(0, limit);
  }

  getAllTracks(): CatalogTrack[] {
    return this.catalog.tracks;
  }

  getPreEncodedTracks(): CatalogTrack[] {
    return this.catalog.tracks.filter((t) => Boolean(t.playableSlug));
  }

  getPlayableTracks(): CatalogTrack[] {
    const preEncoded = this.catalog.tracks.filter((t) => Boolean(t.playableSlug));
    const onDemand = this.catalog.tracks.filter((t) => !t.playableSlug && t.playable);
    return [...preEncoded, ...onDemand];
  }

  getFeaturedPlayableTracks(limit = 24): CatalogTrack[] {
    const picked: CatalogTrack[] = [];
    const seen = new Set<string>();

    const addIfNeeded = (track: CatalogTrack) => {
      if (picked.length >= limit || seen.has(track.id)) return;
      picked.push(track);
      seen.add(track.id);
    };

    // 1. Pre-encoded tracks with real cover art first
    for (const t of this.getPreEncodedTracks()) {
      if (t.artworkUrl) addIfNeeded(t);
    }

    // 2. Diverse top named-artist tracks with real cover art (max 2 per artist for shelf variety)
    const artistPicks = new Map<string, number>();
    for (const t of picked) {
      artistPicks.set(t.artist, (artistPicks.get(t.artist) || 0) + 1);
    }

    const namedWithArt = this.catalog.tracks
      .filter(
        (t) =>
          Boolean(t.artworkUrl) &&
          !seen.has(t.id) &&
          !GENERIC_ARTIST_NAMES.has(t.artist.toLowerCase()) &&
          !t.isMix
      )
      .sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.artist.localeCompare(b.artist));

    for (const t of namedWithArt) {
      if (picked.length >= limit) break;
      const count = artistPicks.get(t.artist) || 0;
      if (count >= 2) continue;
      addIfNeeded(t);
      artistPicks.set(t.artist, count + 1);
    }

    // 3. Remaining tracks with artwork
    for (const t of this.catalog.tracks) {
      if (picked.length >= limit) break;
      if (t.artworkUrl) addIfNeeded(t);
    }

    // 4. Fallback to any remaining tracks if catalog is small
    for (const t of this.catalog.tracks) {
      if (picked.length >= limit) break;
      addIfNeeded(t);
    }

    return picked;
  }

  getTrackById(id: string): CatalogTrack | undefined {
    return this.trackById.get(id);
  }

  getTracksByCollection(slug: string): CatalogTrack[] {
    const norm = slug.toLowerCase();
    return this.catalog.tracks.filter((t) => t.collection === norm);
  }

  resolveArtworkFile(filename: string): ResolvedArtworkFile | null {
    const clean = filename.trim();
    if (!ARTWORK_FILENAME_REGEX.test(clean)) return null;
    const candidate = path.resolve(this.artDir, clean);
    if (!candidate.startsWith(this.artDir + path.sep)) return null;
    if (!fs.existsSync(candidate)) return null;
    const stat = fs.statSync(candidate);
    if (!stat.isFile() || stat.size <= 0) return null;
    const ext = path.extname(clean).toLowerCase();
    const mimeType = ARTWORK_MIME_BY_EXT[ext] || "image/jpeg";
    return {
      filePath: candidate,
      mimeType,
      sizeBytes: stat.size,
      filename: clean
    };
  }

  resolveTrackArtworkFile(trackId: string): ResolvedArtworkFile | null {
    const track = this.trackById.get(trackId);
    if (!track || !track.artworkUrl || isExcludedContent(track)) return null;
    const prefix = "/api/art/";
    if (!track.artworkUrl.startsWith(prefix)) return null;
    return this.resolveArtworkFile(track.artworkUrl.slice(prefix.length));
  }

  resolveArtistArtworkFile(artistName: string): ResolvedArtworkFile | null {
    const found = this.artists.find((a) => a.name.toLowerCase() === artistName.toLowerCase());
    if (!found || !found.artworkUrl) return null;
    const prefix = "/api/art/";
    if (!found.artworkUrl.startsWith(prefix)) return null;
    return this.resolveArtworkFile(found.artworkUrl.slice(prefix.length));
  }

  resolveCollectionArtworkFile(slug: string): ResolvedArtworkFile | null {
    const norm = slug.toLowerCase();
    const withArt = this.catalog.tracks.find((t) => t.collection === norm && Boolean(t.artworkUrl));
    if (!withArt || !withArt.artworkUrl) return null;
    const prefix = "/api/art/";
    if (!withArt.artworkUrl.startsWith(prefix)) return null;
    return this.resolveArtworkFile(withArt.artworkUrl.slice(prefix.length));
  }

  queryTracks(opts: TrackQueryOptions): {
    total: number;
    offset: number;
    limit: number;
    sort: TrackSortMode;
    tracks: CatalogTrack[];
  } {
    const q = (opts.q || "").trim().toLowerCase();
    const collection = (opts.collection || "").trim().toLowerCase();
    const artist = (opts.artist || "").trim().toLowerCase();
    const playableOnly = Boolean(opts.playableOnly);
    const mixesOnly = Boolean(opts.mixesOnly);
    const sort = normalizeTrackSort(opts.sort);
    const offset = Math.max(0, opts.offset ?? 0);
    const limit = Math.min(2000, Math.max(1, opts.limit ?? 100));

    const filtered = this.catalog.tracks.filter((track) => {
      if (playableOnly && !track.playable) return false;
      if (mixesOnly && !track.isMix) return false;
      if (collection && collection !== "all" && track.collection !== collection) return false;
      if (artist && track.artist.toLowerCase() !== artist) return false;
      if (q) {
        const haystack = [
          track.title,
          track.artist,
          track.producer || "",
          track.album || "",
          track.year ? String(track.year) : "",
          track.collectionName,
          track.originalFilename,
          ...track.featuredArtists,
          ...track.tags
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    if (sort === "title") {
      filtered.sort(
        (a, b) =>
          a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) ||
          a.artist.localeCompare(b.artist, undefined, { sensitivity: "base" })
      );
    } else if (sort === "artist") {
      filtered.sort(
        (a, b) =>
          a.artist.localeCompare(b.artist, undefined, { sensitivity: "base" }) ||
          a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
      );
    } else if (sort === "year") {
      filtered.sort(
        (a, b) =>
          (b.year ?? -1) - (a.year ?? -1) ||
          a.artist.localeCompare(b.artist, undefined, { sensitivity: "base" }) ||
          a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
      );
    } else if (sort === "duration") {
      filtered.sort(
        (a, b) =>
          b.durationSec - a.durationSec ||
          a.artist.localeCompare(b.artist, undefined, { sensitivity: "base" }) ||
          a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
      );
    } else {
      // Default: pre-encoded tracks first, then real named artists before Unknown Artist, then A-Z
      filtered.sort((a, b) => {
        const aPre = a.playableSlug ? 1 : 0;
        const bPre = b.playableSlug ? 1 : 0;
        if (aPre !== bPre) return bPre - aPre;
        const aGeneric = GENERIC_ARTIST_NAMES.has(a.artist.toLowerCase()) ? 1 : 0;
        const bGeneric = GENERIC_ARTIST_NAMES.has(b.artist.toLowerCase()) ? 1 : 0;
        if (aGeneric !== bGeneric) return aGeneric - bGeneric;
        return (
          a.artist.localeCompare(b.artist, undefined, { sensitivity: "base" }) ||
          a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
        );
      });
    }

    return {
      total: filtered.length,
      offset,
      limit,
      sort,
      tracks: filtered.slice(offset, offset + limit)
    };
  }

  private safeDownloadFilename(track: CatalogTrack, ext: string): string {
    const base = `${track.artist}-${track.title}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64);
    return `${base || track.id}.${ext}`;
  }

  private getCacheFilePath(trackId: string): string | null {
    if (!/^[a-z0-9_-]{3,80}$/i.test(trackId)) return null;
    const candidate = path.resolve(this.cacheDir, trackId, "orig.mp3");
    if (!candidate.startsWith(this.cacheDir + path.sep)) return null;
    return candidate;
  }

  private resolvePreEncodedFile(track: CatalogTrack, requestedCodec?: string): ResolvedAudioFile | null {
    if (!track.playableSlug) return null;

    const rawCodec = (requestedCodec || "orig").toLowerCase() as AudioCodecId;
    const desired: AudioCodecId = VALID_CODECS.has(rawCodec) ? rawCodec : "orig";
    const candidates: AudioCodecId[] = desired === "orig" ? ["orig"] : [desired, "orig"];

    for (const codec of candidates) {
      const filename = codec === "orig" ? "orig.mp3" : `${codec}.webm`;
      const mimeType = codec === "orig" ? "audio/mpeg" : "audio/webm";
      const candidatePath = path.resolve(this.playableDir, track.playableSlug, filename);
      if (!candidatePath.startsWith(this.playableDir + path.sep)) continue;
      if (!fs.existsSync(candidatePath)) continue;
      const stat = fs.statSync(candidatePath);
      if (stat.size >= MIN_VALID_AUDIO_BYTES) {
        return {
          filePath: candidatePath,
          mimeType,
          sizeBytes: stat.size,
          codec,
          filename: `${track.playableSlug}-${filename}`
        };
      }
    }

    return null;
  }

  private resolveLocalMediaFile(track: CatalogTrack): ResolvedAudioFile | null {
    const mediaDir = this.getEffectiveMediaDir();
    if (!mediaDir) return null;
    const local = resolveLocalMediaFilePath(mediaDir, track.relativePath);
    if (!local) return null;
    return {
      filePath: local.filePath,
      mimeType: local.mimeType,
      sizeBytes: local.sizeBytes,
      codec: "orig",
      filename: this.safeDownloadFilename(track, local.extension)
    };
  }

  private resolveCachedOrigFile(track: CatalogTrack): ResolvedAudioFile | null {
    const cachedPath = this.getCacheFilePath(track.id);
    if (!cachedPath || !fs.existsSync(cachedPath)) return null;
    const stat = fs.statSync(cachedPath);
    if (stat.size < MIN_VALID_AUDIO_BYTES) return null;
    return {
      filePath: cachedPath,
      mimeType: "audio/mpeg",
      sizeBytes: stat.size,
      codec: "orig",
      filename: this.safeDownloadFilename(track, "mp3")
    };
  }

  resolvePlayableAudioFile(trackId: string, requestedCodec?: string): ResolvedAudioFile | null {
    const track = this.trackById.get(trackId);
    if (!track || isExcludedContent(track)) return null;

    const preEncoded = this.resolvePreEncodedFile(track, requestedCodec);
    if (preEncoded) return preEncoded;

    const localMedia = this.resolveLocalMediaFile(track);
    if (localMedia) return localMedia;

    return this.resolveCachedOrigFile(track);
  }

  async resolveOrFetchAudioFile(
    trackId: string,
    requestedCodec?: string
  ): Promise<ResolvedAudioFile | null> {
    const track = this.trackById.get(trackId);
    if (!track || isExcludedContent(track)) return null;

    // 1. Pre-encoded file in data/playable/<slug>/
    const preEncoded = this.resolvePreEncodedFile(track, requestedCodec);
    if (preEncoded) return preEncoded;

    // 2. Native local file inside IQLEX_MEDIA_DIR (zero-copy direct HTTP 206 streaming)
    const localMedia = this.resolveLocalMediaFile(track);
    if (localMedia) return localMedia;

    // 3. Local disk cache in data/cache/<trackId>/orig.mp3
    const cached = this.resolveCachedOrigFile(track);
    if (cached) return cached;

    // 4. On-demand read-only fetch over SSH when configured (singleflight deduplicated by trackId)
    const sshHost = this.getEffectiveSshHost();
    const sshRoot = this.getEffectiveSshRoot();
    if (!this.customRemoteFetcher && (!sshHost || !sshRoot)) {
      return null;
    }

    const safeRel = validateSeagateRelativePath(track.relativePath, sshRoot || undefined);
    if (!safeRel) return null;

    const cachedPath = this.getCacheFilePath(track.id);
    if (!cachedPath) return null;

    const existingPromise = this.inflightFetches.get(track.id);
    if (existingPromise) {
      return existingPromise;
    }

    const fetchPromise = (async (): Promise<ResolvedAudioFile | null> => {
      const recheck = this.resolveCachedOrigFile(track);
      if (recheck) return recheck;

      const tmpPath = `${cachedPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
      try {
        fs.mkdirSync(path.dirname(cachedPath), { recursive: true });
        if (this.customRemoteFetcher) {
          await this.customRemoteFetcher(safeRel, tmpPath);
        } else {
          await fetchRemoteTrackReadOnlyViaSsh(safeRel, tmpPath, 30_000, {
            host: sshHost,
            root: sshRoot
          });
        }

        if (!fs.existsSync(tmpPath)) return null;
        const stat = fs.statSync(tmpPath);
        if (stat.size < MIN_VALID_AUDIO_BYTES) {
          try {
            fs.unlinkSync(tmpPath);
          } catch {
            // ignore
          }
          return null;
        }

        fs.renameSync(tmpPath, cachedPath);
        return {
          filePath: cachedPath,
          mimeType: "audio/mpeg",
          sizeBytes: stat.size,
          codec: "orig",
          filename: this.safeDownloadFilename(track, "mp3")
        };
      } catch {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
        return null;
      }
    })().finally(() => {
      this.inflightFetches.delete(track.id);
    });

    this.inflightFetches.set(track.id, fetchPromise);
    return fetchPromise;
  }
}
