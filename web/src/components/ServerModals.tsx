import { useEffect, useRef, useState } from 'react';
import {
  Globe,
  Loader2,
  Lock,
  Plus,
  X,
} from 'lucide-react';
import { addServerItem, createPlexServer } from '@/api/client';
import type {
  CatalogTrack,
  OnChainMediaItem,
  PlexServerMode,
  PlexServerView,
} from '@/types/api';

interface CreateServerModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (server: PlexServerView, unlockToken?: string) => void;
}

export function CreateServerModal({ open, onClose, onCreated }: CreateServerModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [mode, setMode] = useState<PlexServerMode>('public');
  const [passphrase, setPassphrase] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setError(null);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const isOutside = (clientX: number, clientY: number) => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Enter a server name.');
      return;
    }
    if (mode === 'private_encrypted' && passphrase.trim().length < 4) {
      setError('Encrypted family vaults require a passphrase of at least 4 characters.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await createPlexServer({
        name: name.trim(),
        description: description.trim() || undefined,
        mode,
        passphrase: mode === 'private_encrypted' ? passphrase.trim() : undefined,
      });
      setName('');
      setDescription('');
      setPassphrase('');
      dialogRef.current?.close();
      onCreated(res.server, res.unlockToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create server');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="create-server-title"
      className="iq-dialog w-[min(94dvw,560px)]"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      onPointerDown={(e) => {
        pressedOutsideRef.current = isOutside(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        if (pressedOutsideRef.current && isOutside(e.clientX, e.clientY)) {
          dialogRef.current?.close();
        }
        pressedOutsideRef.current = false;
      }}
    >
      <div className="flex max-h-[90dvh] flex-col overflow-hidden rounded-[6px] border border-white/12 bg-[#18181a] shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-black/40 px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h1 id="create-server-title" className="text-[15px] font-bold text-white">
              Create Server
            </h1>
            <p className="text-xs text-white/50">
              Create a Shared Public Library or an AES-256-GCM Private Vault.
            </p>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close create server dialog"
            className="plex-btn flex size-8 shrink-0 items-center justify-center rounded-[4px] text-white/65 hover:text-white"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="obsidian-scroll flex flex-col gap-4 overflow-y-auto p-4 sm:p-5">
          {error && (
            <div role="alert" className="rounded-[4px] border border-red-400/30 bg-red-950/50 p-3 text-xs text-red-200">
              {error}
            </div>
          )}

          {/* Mode selector */}
          <fieldset className="flex flex-col gap-2">
            <legend className="text-xs font-medium text-white/70">Library Mode</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  {
                    value: 'public' as const,
                    label: 'Shared Library',
                    desc: 'Open public catalog anyone can browse',
                    icon: Globe,
                  },
                  {
                    value: 'private_encrypted' as const,
                    label: 'Private Vault',
                    desc: 'Passphrase-locked AES-256-GCM vault',
                    icon: Lock,
                  },
                ]
              ).map((opt) => {
                const Icon = opt.icon;
                const active = mode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setMode(opt.value)}
                    aria-pressed={active}
                    className={`flex flex-col gap-1 rounded-[6px] border p-3 text-left transition-colors ${
                      active
                        ? 'border-[#ebaf00] bg-[#ebaf00]/12 text-white'
                        : 'border-white/[0.08] bg-white/[0.03] text-white/70 hover:border-white/20'
                    }`}
                  >
                    <Icon className={`size-4 ${active ? 'text-[#ebaf00]' : 'text-white/50'}`} aria-hidden="true" />
                    <span className="text-xs font-bold text-white">{opt.label}</span>
                    <span className="text-[11px] text-white/45">{opt.desc}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="new-server-name" className="text-xs font-medium text-white/70">
              Server Name
            </label>
            <input
              id="new-server-name"
              name="serverName"
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={
                mode === 'private_encrypted'
                  ? 'e.g. Family Vault'
                  : 'e.g. Late Night Rotation'
              }
              className="plex-input h-10 rounded-[4px] px-3 text-sm placeholder-white/40"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="new-server-desc" className="text-xs font-medium text-white/70">
              Description (optional)
            </label>
            <input
              id="new-server-desc"
              name="serverDescription"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Curated playlists, videos, or private family archive"
              className="plex-input h-10 rounded-[4px] px-3 text-sm placeholder-white/40"
            />
          </div>

          {mode === 'private_encrypted' && (
            <div className="flex flex-col gap-1.5 rounded-[6px] border border-[#ebaf00]/30 bg-[#ebaf00]/[0.08] p-3.5">
              <label htmlFor="new-server-passphrase" className="text-xs font-semibold text-[#ebaf00]">
                Vault Passphrase (AES-256-GCM)
              </label>
              <input
                id="new-server-passphrase"
                name="vaultPassphrase"
                type="password"
                autoComplete="new-password"
                required
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Choose an invite passphrase for family members"
                className="plex-input h-9 rounded-[4px] px-3 text-sm placeholder-white/40"
              />
              <p className="text-[11px] text-white/60">
                Metadata and media payloads are encrypted with AES-256-GCM and stay locked without this passphrase.
              </p>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="plex-btn h-8 rounded-[4px] px-3.5 text-xs font-medium text-white/75 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="plex-btn-gold inline-flex h-8 items-center gap-1.5 rounded-[4px] px-4 text-xs disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="size-3.5" aria-hidden="true" />
              )}
              <span>Create Server</span>
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}

interface AddToServerModalProps {
  open: boolean;
  servers: PlexServerView[];
  unlockTokens: Record<string, string>;
  defaultServerId?: string;
  prefillTrack?: CatalogTrack | null;
  prefillVideo?: OnChainMediaItem | null;
  playableTracks: CatalogTrack[];
  videos: OnChainMediaItem[];
  onClose: () => void;
  onAdded: (serverId: string, itemTitle: string) => void;
}

export function AddToServerModal({
  open,
  servers,
  unlockTokens,
  defaultServerId,
  prefillTrack,
  prefillVideo,
  playableTracks,
  videos,
  onClose,
  onAdded,
}: AddToServerModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);
  const wasOpenRef = useRef(false);

  const [serverId, setServerId] = useState(defaultServerId || servers[0]?.id || 'srv_global_public');
  const [sourceKind, setSourceKind] = useState<'track' | 'video' | 'custom'>('track');
  const [selectedTrackId, setSelectedTrackId] = useState('');
  const [selectedVideoSig, setSelectedVideoSig] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [customArtist, setCustomArtist] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !wasOpenRef.current) {
      setError(null);
      setServerId(defaultServerId || servers[0]?.id || 'srv_global_public');
      if (prefillTrack) {
        setSourceKind('track');
        setSelectedTrackId(prefillTrack.id);
      } else if (prefillVideo) {
        setSourceKind('video');
        setSelectedVideoSig(prefillVideo.sourceSig);
      } else {
        setSourceKind('track');
        setSelectedTrackId(playableTracks[0]?.id ?? '');
        setSelectedVideoSig(videos[0]?.sourceSig ?? '');
      }
      if (!dialog.open) dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
    wasOpenRef.current = open;
  }, [open, defaultServerId, servers, prefillTrack, prefillVideo, playableTracks, videos]);

  const targetServer = servers.find((s) => s.id === serverId) ?? null;
  const needsUnlock = Boolean(targetServer?.encrypted && !unlockTokens[serverId]);
  const trackChoices = playableTracks.slice(0, 200);

  const isOutside = (clientX: number, clientY: number) => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverId) return;
    if (needsUnlock) {
      setError('Unlock this Family Vault first before adding encrypted items.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const token = unlockTokens[serverId];
      const payload =
        sourceKind === 'track'
          ? {
              kind: 'track' as const,
              trackId: prefillTrack?.id || selectedTrackId,
              notes: notes.trim() || undefined,
            }
          : sourceKind === 'video'
            ? {
                kind: 'video' as const,
                videoSourceSig: prefillVideo?.sourceSig || selectedVideoSig,
                notes: notes.trim() || undefined,
              }
            : {
                kind: 'custom' as const,
                title: customTitle.trim(),
                artist: customArtist.trim() || 'Unknown Artist',
                notes: notes.trim() || undefined,
              };

      if (sourceKind === 'custom' && !customTitle.trim()) {
        setError('Enter a title for the custom item.');
        setSubmitting(false);
        return;
      }

      const res = await addServerItem(serverId, payload, token);
      setCustomTitle('');
      setCustomArtist('');
      setNotes('');
      dialogRef.current?.close();
      onAdded(serverId, res.item.title);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add item to server');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="add-item-title"
      className="iq-dialog w-[min(94dvw,560px)]"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      onPointerDown={(e) => {
        pressedOutsideRef.current = isOutside(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        if (pressedOutsideRef.current && isOutside(e.clientX, e.clientY)) {
          dialogRef.current?.close();
        }
        pressedOutsideRef.current = false;
      }}
    >
      <div className="flex max-h-[90dvh] flex-col overflow-hidden rounded-[6px] border border-white/12 bg-[#18181a] shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-black/40 px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h1 id="add-item-title" className="truncate text-[15px] font-bold text-white">
              {prefillTrack
                ? `Add "${prefillTrack.title}" to Server`
                : prefillVideo
                  ? `Add "${prefillVideo.title}" to Server`
                  : 'Add Media to Server'}
            </h1>
            <p className="text-xs text-white/50">
              Save to your Personal Server, Shared Library, or encrypted Family Vault.
            </p>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close add media dialog"
            className="plex-btn flex size-8 shrink-0 items-center justify-center rounded-[4px] text-white/65 hover:text-white"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="obsidian-scroll flex flex-col gap-4 overflow-y-auto p-4 sm:p-5">
          {error && (
            <div role="alert" className="rounded-[4px] border border-red-400/30 bg-red-950/50 p-3 text-xs text-red-200">
              {error}
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="target-server-select" className="text-xs font-medium text-white/70">
              Destination Server
            </label>
            <select
              id="target-server-select"
              name="targetServerId"
              value={serverId}
              onChange={(e) => setServerId(e.target.value)}
              className="plex-input h-10 w-full truncate rounded-[4px] pl-3 pr-8 text-sm"
            >
              {servers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (
                  {s.mode === 'private_encrypted'
                    ? unlockTokens[s.id]
                      ? 'Unlocked Vault'
                      : 'Locked Vault'
                    : 'Shared'}
                  )
                </option>
              ))}
            </select>
            {needsUnlock && (
              <p className="text-[11px] text-[#ebaf00]">
                This Family Vault is currently locked. Open it and unlock with its passphrase first.
              </p>
            )}
          </div>

          {!prefillTrack && !prefillVideo && (
            <div className="flex gap-1.5" role="group" aria-label="Media item type">
              {(
                [
                  ['track', 'Track'],
                  ['video', 'Video'],
                  ['custom', 'Custom'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSourceKind(k)}
                  aria-pressed={sourceKind === k}
                  className={`h-8 flex-1 rounded-[4px] text-xs font-semibold transition-colors ${
                    sourceKind === k
                      ? 'bg-[#ebaf00] text-[#141414]'
                      : 'border border-white/[0.08] bg-white/[0.05] text-white/70 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {sourceKind === 'track' && !prefillTrack && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="select-track-to-add" className="text-xs font-medium text-white/70">
                Choose Track
              </label>
              <select
                id="select-track-to-add"
                name="trackId"
                value={selectedTrackId}
                onChange={(e) => setSelectedTrackId(e.target.value)}
                className="plex-input h-10 w-full truncate rounded-[4px] pl-3 pr-8 text-sm"
              >
                {trackChoices.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.artist} - {t.title}
                    {t.year ? ` (${t.year})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {sourceKind === 'video' && !prefillVideo && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="select-video-to-add" className="text-xs font-medium text-white/70">
                Choose Video
              </label>
              <select
                id="select-video-to-add"
                name="videoSourceSig"
                value={selectedVideoSig}
                onChange={(e) => setSelectedVideoSig(e.target.value)}
                className="plex-input h-10 w-full truncate rounded-[4px] pl-3 pr-8 text-sm"
              >
                {videos.map((v) => (
                  <option key={v.id} value={v.sourceSig}>
                    {v.title} {v.artist ? `(${v.artist})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {sourceKind === 'custom' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="custom-item-title" className="text-xs font-medium text-white/70">
                  Title
                </label>
                <input
                  id="custom-item-title"
                  name="customTitle"
                  type="text"
                  required
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="Track or video title"
                  className="plex-input h-9 rounded-[4px] px-3 text-sm placeholder-white/40"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="custom-item-artist" className="text-xs font-medium text-white/70">
                  Artist
                </label>
                <input
                  id="custom-item-artist"
                  name="customArtist"
                  type="text"
                  value={customArtist}
                  onChange={(e) => setCustomArtist(e.target.value)}
                  placeholder="Artist name"
                  className="plex-input h-9 rounded-[4px] px-3 text-sm placeholder-white/40"
                />
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="item-notes-input" className="text-xs font-medium text-white/70">
              Note (optional)
            </label>
            <input
              id="item-notes-input"
              name="notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional note about this item"
              className="plex-input h-9 rounded-[4px] px-3 text-sm placeholder-white/40"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="plex-btn h-8 rounded-[4px] px-3.5 text-xs font-medium text-white/75 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || needsUnlock}
              className="plex-btn-gold inline-flex h-8 items-center gap-1.5 rounded-[4px] px-4 text-xs disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="size-3.5" aria-hidden="true" />
              )}
              <span>Add to Server</span>
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
