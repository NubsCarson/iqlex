import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Film,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  Unlock,
  Volume2,
} from 'lucide-react';
import {
  buildServerStreamUrl,
  fetchServerDetail,
  lockPlexServer,
  unlockPlexServer,
} from '@/api/client';
import { usePlayer } from '@/context/PlayerContext';
import { formatBytes, formatDuration, shortSig } from '@/lib/format';
import type {
  CatalogTrack,
  OnChainMediaItem,
  PlexServerItemView,
  PlexServerView,
  ServerDetailResponse,
} from '@/types/api';

interface ServerViewProps {
  serverId: string;
  servers?: PlexServerView[];
  unlockTokens?: Record<string, string>;
  unlockToken?: string;
  videos: OnChainMediaItem[];
  onSelectServer?: (serverId: string) => void;
  onCreateServer?: () => void;
  onUnlocked: (serverId: string, token: string) => void;
  onLocked: (serverId: string) => void;
  onOpenAddItem: (serverId: string) => void;
  onOpenVideo: (video: OnChainMediaItem) => void;
  refreshTick: number;
}

export function ServerView({
  serverId,
  servers = [],
  unlockTokens = {},
  unlockToken,
  videos,
  onSelectServer,
  onCreateServer,
  onUnlocked,
  onLocked,
  onOpenAddItem,
  onOpenVideo,
  refreshTick,
}: ServerViewProps) {
  const { currentTrack, isPlaying, isLoading, playTrack, togglePlay } = usePlayer();

  const [detail, setDetail] = useState<ServerDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [inspectCiphertext, setInspectCiphertext] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);

  const skipFetchKeyRef = useRef<string | null>(null);

  useEffect(() => {
    setPassphrase('');
    setShowPassphrase(false);
    setUnlockError(null);
    setInspectCiphertext(false);
  }, [serverId]);

  useEffect(() => {
    const fetchKey = `${serverId}:${unlockToken ?? ''}:${refreshTick}`;
    if (skipFetchKeyRef.current === fetchKey) {
      skipFetchKeyRef.current = null;
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);
    setUnlockError(null);
    fetchServerDetail(serverId, unlockToken)
      .then((res) => {
        if (!active) return;
        setDetail(res);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load server');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [serverId, unlockToken, refreshTick]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passphrase.trim()) {
      setUnlockError('Enter the vault passphrase.');
      return;
    }
    setUnlocking(true);
    setUnlockError(null);
    try {
      const res = await unlockPlexServer(serverId, passphrase.trim());
      skipFetchKeyRef.current = `${serverId}:${res.unlockToken}:${refreshTick}`;
      setDetail({
        server: res.server,
        items: res.items,
        encryptedPreview: res.encryptedPreview,
      });
      setPassphrase('');
      setShowPassphrase(false);
      onUnlocked(serverId, res.unlockToken);
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Invalid passphrase. Vault remains sealed.');
    } finally {
      setUnlocking(false);
    }
  };

  const handleLock = async () => {
    try {
      await lockPlexServer(serverId, unlockToken);
      onLocked(serverId);
    } catch {
      onLocked(serverId);
    }
  };

  const copyShareUrl = async () => {
    if (!detail) return;
    try {
      await navigator.clipboard.writeText(detail.server.shareUrl);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handlePlayServerItem = (item: PlexServerItemView) => {
    if (item.kind === 'video') {
      const existing = videos.find((v) => v.sourceSig === item.sourceVideoSig);
      if (existing) {
        onOpenVideo(existing);
        return;
      }
      if (item.streamUrl) {
        onOpenVideo({
          id: item.id,
          sourceSig: item.sourceVideoSig ?? item.id,
          title: item.title,
          rawName: item.title,
          artist: item.artist,
          category: 'video',
          mimeType: item.mimeType || 'video/mp4',
          sizeBytes: item.sizeBytes,
          durationSec: item.durationSec,
          resolution: null,
          poster: item.poster,
          summary: item.notes,
          sha256: null,
          infoHash: null,
          pieceLength: null,
          manifestVersion: null,
          signer: null,
          blockTime: null,
          foreverMagnetTx: null,
          soltubeTx: null,
          sources: [],
          streamUrl: item.streamUrl,
          solscanUrl: '',
          foreverMagnetUrl: null,
          featured: false,
        });
      }
      return;
    }

    if (!detail) return;
    const trackId = `srv:${detail.server.id}:${item.id}`;
    if (currentTrack?.id === trackId) {
      togglePlay();
      return;
    }

    const streamUrl = buildServerStreamUrl(detail.server.id, item.id, 'orig', unlockToken);

    const syntheticTrack: CatalogTrack = {
      id: trackId,
      title: item.title,
      artist: item.artist,
      producer: item.encrypted ? 'Encrypted Vault' : detail.server.name,
      featuredArtists: [],
      collection: 'underground-vault',
      collectionName: detail.server.name,
      originalFilename: item.title,
      relativePath: item.id,
      sizeBytes: item.sizeBytes,
      durationSec: item.durationSec,
      estimatedBitrateKbps: 192,
      isMix: false,
      playable: true,
      availability: 'playable-local',
      playableSlug: item.id,
      codecs: [
        {
          codec: 'orig',
          label: 'Audio',
          mimeType: item.mimeType || 'audio/mpeg',
          extension: '.mp3',
          bitrateKbps: 192,
          sizeBytes: item.sizeBytes,
          streamUrl,
        },
      ],
      defaultStreamUrl: streamUrl,
      tags: item.encrypted ? ['encrypted-vault'] : ['custom-server'],
      artworkUrl: item.poster ?? null,
      year: null,
      album: null,
    };

    playTrack(syntheticTrack, [syntheticTrack]);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Server Switcher Tabs */}
      {servers.length > 0 && onSelectServer && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
          <div
            className="no-scrollbar flex items-center gap-4 overflow-x-auto text-[13px]"
            role="group"
            aria-label="Switch iqlex server"
          >
            {servers.map((srv) => {
              const active = srv.id === serverId;
              const unlocked = Boolean(unlockTokens[srv.id]);
              return (
                <button
                  key={srv.id}
                  type="button"
                  onClick={() => onSelectServer(srv.id)}
                  aria-pressed={active}
                  className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 pb-1.5 font-medium transition-colors ${
                    active
                      ? 'border-[#ebaf00] text-[#ebaf00]'
                      : 'border-transparent text-white/60 hover:text-white'
                  }`}
                >
                  {srv.mode === 'private_encrypted' ? (
                    unlocked ? (
                      <Unlock className="size-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <Lock className="size-3.5" aria-hidden="true" />
                    )
                  ) : (
                    <Globe className="size-3.5" aria-hidden="true" />
                  )}
                  <span>{srv.name}</span>
                </button>
              );
            })}
          </div>

          {onCreateServer && (
            <button
              type="button"
              onClick={onCreateServer}
              className="plex-btn inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[4px] px-2.5 text-xs font-medium text-white/80 hover:text-white"
            >
              <Plus className="size-3.5 text-[#ebaf00]" aria-hidden="true" />
              <span>New Server</span>
            </button>
          )}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-20 text-sm text-white/55">
          <Loader2 className="size-5 animate-spin text-[#ebaf00]" aria-hidden="true" />
          <span>Loading server library...</span>
        </div>
      ) : error || !detail ? (
        <div
          role="alert"
          className="rounded-[6px] border border-red-400/30 bg-red-950/45 p-5 text-sm text-red-200"
        >
          {error ?? 'Unable to load server details.'}
        </div>
      ) : (
        <ServerBody
          detail={detail}
          currentTrackId={currentTrack?.id ?? null}
          isPlaying={isPlaying}
          isLoading={isLoading}
          passphrase={passphrase}
          setPassphrase={setPassphrase}
          showPassphrase={showPassphrase}
          setShowPassphrase={setShowPassphrase}
          unlocking={unlocking}
          unlockError={unlockError}
          inspectCiphertext={inspectCiphertext}
          setInspectCiphertext={setInspectCiphertext}
          copiedShare={copiedShare}
          onUnlock={handleUnlock}
          onLock={handleLock}
          onCopyShare={copyShareUrl}
          onOpenAddItem={onOpenAddItem}
          onPlayItem={handlePlayServerItem}
        />
      )}
    </div>
  );
}

function ServerBody({
  detail,
  currentTrackId,
  isPlaying,
  isLoading,
  passphrase,
  setPassphrase,
  showPassphrase,
  setShowPassphrase,
  unlocking,
  unlockError,
  inspectCiphertext,
  setInspectCiphertext,
  copiedShare,
  onUnlock,
  onLock,
  onCopyShare,
  onOpenAddItem,
  onPlayItem,
}: {
  detail: ServerDetailResponse;
  currentTrackId: string | null;
  isPlaying: boolean;
  isLoading: boolean;
  passphrase: string;
  setPassphrase: (v: string) => void;
  showPassphrase: boolean;
  setShowPassphrase: (fn: (v: boolean) => boolean) => void;
  unlocking: boolean;
  unlockError: string | null;
  inspectCiphertext: boolean;
  setInspectCiphertext: (fn: (v: boolean) => boolean) => void;
  copiedShare: boolean;
  onUnlock: (e: React.FormEvent) => void;
  onLock: () => void;
  onCopyShare: () => void;
  onOpenAddItem: (serverId: string) => void;
  onPlayItem: (item: PlexServerItemView) => void;
}) {
  const { server, items, encryptedPreview } = detail;
  const isLocked = server.encrypted && (server.locked || items === null);

  return (
    <>
      {/* Matte Plex Server Header Card */}
      <section className="plex-panel flex flex-col gap-4 rounded-[6px] p-4 sm:p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:flex-wrap sm:items-start">
          <div className="flex min-w-0 items-start gap-3">
            <span
              className={`flex size-10 shrink-0 items-center justify-center rounded-[6px] border ${
                server.mode === 'private_encrypted'
                  ? isLocked
                    ? 'border-[#ebaf00]/35 bg-[#ebaf00]/12 text-[#ebaf00]'
                    : 'border-emerald-400/35 bg-emerald-500/12 text-emerald-300'
                  : server.mode === 'public'
                    ? 'border-sky-400/30 bg-sky-500/12 text-sky-300'
                    : 'border-[#ebaf00]/35 bg-[#ebaf00]/12 text-[#ebaf00]'
              }`}
            >
              {server.mode === 'private_encrypted' ? (
                isLocked ? (
                  <Lock className="size-5" aria-hidden="true" />
                ) : (
                  <Unlock className="size-5" aria-hidden="true" />
                )
              ) : (
                <Globe className="size-5" aria-hidden="true" />
              )}
            </span>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-[4px] border border-white/[0.08] bg-black/35 px-2 py-0.5 text-[11px] font-medium text-white/65">
                  {server.mode === 'public'
                    ? 'Shared Library'
                    : isLocked
                      ? 'Private Vault · Locked'
                      : 'Private Vault · Unlocked'}
                </span>
              </div>

              <h1 className="page-title mt-1.5 font-bold text-white">{server.name}</h1>
              <p className="mt-1 text-[13px] text-white/60">{server.description}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {server.encrypted && !isLocked && (
              <button
                type="button"
                onClick={onLock}
                className="plex-btn inline-flex h-8 items-center gap-1.5 rounded-[4px] px-3 text-xs font-medium text-[#ebaf00] hover:border-[#ebaf00]/45"
              >
                <Lock className="size-3.5" aria-hidden="true" />
                <span>Lock Vault</span>
              </button>
            )}

            {encryptedPreview && (
              <button
                type="button"
                onClick={() => setInspectCiphertext((v) => !v)}
                aria-pressed={inspectCiphertext}
                className="plex-btn inline-flex h-8 items-center gap-1.5 rounded-[4px] px-3 text-xs font-medium text-white"
              >
                <KeyRound className="size-3.5 text-[#ebaf00]" aria-hidden="true" />
                <span>{inspectCiphertext ? 'Hide Encryption Details' : 'Encryption Details'}</span>
              </button>
            )}

            {!isLocked && (
              <button
                type="button"
                onClick={() => onOpenAddItem(server.id)}
                className="plex-btn-gold inline-flex h-8 items-center gap-1.5 rounded-[4px] px-3.5 text-xs"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>{server.encrypted ? 'Add Encrypted Item' : 'Add Media'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Shareable Link Row */}
        <div className="plex-inset flex flex-wrap items-center justify-between gap-2 rounded-[4px] px-3 py-2 text-xs">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="shrink-0 font-medium text-white/45">Share Link:</span>
            <code className="truncate font-mono text-white/80">{server.shareUrl}</code>
          </div>
          <button
            type="button"
            onClick={onCopyShare}
            className="inline-flex shrink-0 items-center gap-1 font-semibold text-[#ebaf00] hover:underline"
          >
            {copiedShare ? (
              <>
                <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="size-3.5" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </section>

      {/* Locked State: Passphrase Unlock Form */}
      {isLocked && (
        <section className="plex-panel grid gap-5 rounded-[6px] border border-[#ebaf00]/25 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <form onSubmit={onUnlock} className="flex min-w-0 flex-col gap-4">
            <div>
              <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-[#ebaf00] uppercase">
                <Lock className="size-3.5" aria-hidden="true" />
                <span>Encrypted Family Vault</span>
              </p>
              <h2 className="mt-1 text-[17px] font-bold text-white">
                Unlock {server.name}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-white/60">
                Titles, metadata, and media streams are encrypted at rest with AES-256-GCM and a PBKDF2-SHA256 wrapped key.
              </p>
            </div>

            {unlockError && (
              <div
                role="alert"
                className="rounded-[4px] border border-red-400/35 bg-red-950/55 px-3 py-2.5 text-xs text-red-200"
              >
                {unlockError}
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="vault-passphrase-input" className="text-xs font-medium text-white/70">
                Vault Passphrase
              </label>
              <div className="relative flex items-center">
                <input
                  id="vault-passphrase-input"
                  name="passphrase"
                  type={showPassphrase ? 'text' : 'password'}
                  autoComplete="off"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Enter vault passphrase..."
                  className="plex-input h-10 w-full rounded-[4px] pl-3 pr-10 text-sm placeholder-white/40"
                />
                <button
                  type="button"
                  onClick={() => setShowPassphrase((v) => !v)}
                  aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
                  className="absolute right-2 flex size-7 items-center justify-center rounded text-white/50 hover:text-white"
                >
                  {showPassphrase ? (
                    <EyeOff className="size-4" aria-hidden="true" />
                  ) : (
                    <Eye className="size-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={unlocking}
                className="plex-btn-gold inline-flex h-9 items-center gap-1.5 rounded-[4px] px-4 text-xs disabled:opacity-60"
              >
                {unlocking ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Unlock className="size-3.5" aria-hidden="true" />
                )}
                <span>Unlock Vault</span>
              </button>

              {server.demoPassphraseHint && (
                <button
                  type="button"
                  onClick={() => setPassphrase(server.demoPassphraseHint ?? '')}
                  className="plex-btn inline-flex h-9 items-center gap-1.5 rounded-[4px] px-3 text-xs font-medium text-[#ebaf00]"
                >
                  <KeyRound className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">Fill Hint: {server.demoPassphraseHint}</span>
                </button>
              )}
            </div>
          </form>

          {/* Sealed Envelope Summary */}
          {encryptedPreview && (
            <div className="plex-inset flex min-w-0 flex-col gap-2.5 rounded-[6px] p-4 text-xs">
              <p className="text-[11px] font-semibold tracking-wider text-emerald-400 uppercase">
                Encryption Summary
              </p>
              <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2">
                <span className="text-white/45">Cipher</span>
                <span className="font-mono font-semibold text-white">{encryptedPreview.cipher}</span>
              </div>
              <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2">
                <span className="text-white/45">Key Derivation</span>
                <span className="truncate font-mono text-white/75">
                  {encryptedPreview.kdf} ({encryptedPreview.iterations.toLocaleString()}x)
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2">
                <span className="text-white/45">Encrypted Items</span>
                <span className="font-mono text-[#ebaf00] tabular-nums">
                  {encryptedPreview.encryptedItemCount} items · {formatBytes(encryptedPreview.totalEncryptedBytes)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-white/45">Wrapped Key</span>
                <span className="truncate font-mono text-white/75">
                  {shortSig(encryptedPreview.wrappedDekSampleHex, 8, 6)}
                </span>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Inspect Encrypted Bytes Panel */}
      {inspectCiphertext && encryptedPreview && (
        <section className="plex-panel overflow-hidden rounded-[6px] border border-emerald-400/25">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-black/35 px-4 py-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
              <span>AES-256-GCM Stored Ciphertext</span>
            </div>
            <span className="font-mono text-[11px] text-white/45">
              Salt: {shortSig(encryptedPreview.saltHex, 8, 6)} · IV: {shortSig(encryptedPreview.keyWrapIvHex, 6, 4)}
            </span>
          </div>

          <div className="flex flex-col gap-2.5 p-3.5 sm:p-4">
            {encryptedPreview.items.map((blob) => (
              <div
                key={blob.itemId}
                className="plex-inset rounded-[4px] p-3 font-mono text-[11px] leading-relaxed"
              >
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#ebaf00]">{blob.itemId}</span>
                  <span className="text-white/45 tabular-nums">
                    {blob.cipher} · {formatBytes(blob.encryptedPayloadBytes)}
                  </span>
                </div>
                <p className="break-all text-white/65">
                  <span className="text-white/40">IV: </span>
                  {blob.ivHex} <span className="text-white/40">| Tag: </span>
                  {blob.authTagHex}
                </p>
                <p className="mt-1 break-all text-emerald-300/90">
                  <span className="text-white/40">Metadata: </span>
                  {blob.metadataCiphertextSampleHex}
                </p>
                <p className="mt-1 break-all text-sky-300/85">
                  <span className="text-white/40">Payload: </span>
                  {blob.payloadCiphertextSampleHex}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Unlocked / Public / Personal Media Items List */}
      {!isLocked && items && (
        <section className="plex-panel overflow-hidden rounded-[6px]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-black/35 px-4 py-2.5">
            <h2 className="text-sm font-bold text-white">
              Library Items ({items.length})
            </h2>
            {server.encrypted && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
                <span>Unlocked Session</span>
              </span>
            )}
          </div>

          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-14 text-center text-sm text-white/50">
              <p>This server library has no items yet.</p>
              <button
                type="button"
                onClick={() => onOpenAddItem(server.id)}
                className="plex-btn-gold mt-1 inline-flex h-8 items-center gap-1.5 rounded-[4px] px-3.5 text-xs"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Add First Track or Video</span>
              </button>
            </div>
          ) : (
            <ul role="list" className="divide-y divide-white/[0.06]">
              {items.map((item) => {
                const trackKey = `srv:${server.id}:${item.id}`;
                const isCurrent = currentTrackId === trackKey;
                const isRowPlaying = isCurrent && isPlaying;
                const isRowLoading = isCurrent && isLoading;

                return (
                  <li
                    key={item.id}
                    onClick={() => onPlayItem(item)}
                    className={`flex cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors ${
                      isCurrent ? 'bg-[#ebaf00]/10' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onPlayItem(item);
                        }}
                        aria-label={`${isRowPlaying ? 'Pause' : 'Play'} ${item.title} by ${item.artist}`}
                        className={`flex size-9 shrink-0 items-center justify-center rounded-full transition-colors ${
                          isCurrent
                            ? 'bg-[#ebaf00] text-[#141414]'
                            : 'bg-white/[0.08] text-white hover:bg-[#ebaf00] hover:text-[#141414]'
                        }`}
                      >
                        {isRowLoading ? (
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        ) : isRowPlaying ? (
                          <Pause className="size-3.5 fill-current" aria-hidden="true" />
                        ) : isCurrent ? (
                          <Volume2 className="size-3.5" aria-hidden="true" />
                        ) : item.kind === 'video' ? (
                          <Film className="size-4" aria-hidden="true" />
                        ) : (
                          <Play className="size-3.5 translate-x-[0.5px] fill-current" aria-hidden="true" />
                        )}
                      </button>

                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate text-[13px] font-medium ${
                            isCurrent ? 'text-[#ebaf00]' : 'text-[#eeeeee]'
                          }`}
                        >
                          {item.title}
                        </p>
                        <p className="truncate text-[12px] text-white/55">
                          {item.artist}
                          {item.notes ? ` · ${item.notes}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2 text-xs">
                      {item.encrypted && (
                        <span className="inline-flex items-center gap-1 rounded-[4px] border border-emerald-400/25 bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                          <Lock className="size-3" aria-hidden="true" />
                          <span>Encrypted</span>
                        </span>
                      )}
                      {item.durationSec > 0 && (
                        <span className="font-mono text-white/60 tabular-nums">
                          {formatDuration(item.durationSec)}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
