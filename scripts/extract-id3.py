import hashlib
import io
import json
import os
import re
import socket
import struct
import sys
import tarfile
import time

if sys.platform == "win32":
    import msvcrt
    msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)

try:
    from PIL import Image
except ImportError:
    Image = None

SOURCE_ROOT = (
    sys.argv[1]
    if len(sys.argv) > 1 and sys.argv[1].strip()
    else (os.environ.get("IQLEX_MEDIA_DIR") or os.environ.get("IQLEX_SSH_ROOT") or "").strip()
)
SOURCE_HOST = (os.environ.get("IQLEX_SSH_HOST") or socket.gethostname() or "local").strip()
EXCLUDE_PATTERN = (os.environ.get("IQLEX_EXCLUDE_REGEX") or "").strip()
EXCLUDED_RE = re.compile(EXCLUDE_PATTERN, re.IGNORECASE) if EXCLUDE_PATTERN else None
YEAR_RE = re.compile(r"\b(19\d{2}|20\d{2})\b")

BITRATES = {
    (1, 3): [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0],
    (1, 2): [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0],
    (1, 1): [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0],
    (2, 3): [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0],
    (2, 2): [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
    (2, 1): [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
}
SAMPLE_RATES = {
    3: [44100, 48000, 32000, 0],
    2: [22050, 24000, 16000, 0],
    0: [11025, 12000, 8000, 0],
}


def is_excluded(text: str) -> bool:
    if not EXCLUDED_RE or not text:
        return False
    return bool(EXCLUDED_RE.search(text))


def synchsafe_to_int(b: bytes) -> int:
    return ((b[0] & 0x7F) << 21) | ((b[1] & 0x7F) << 14) | ((b[2] & 0x7F) << 7) | (b[3] & 0x7F)


def undo_unsync(b: bytes) -> bytes:
    return b.replace(b"\xff\x00", b"\xff")


def decode_id3_text(enc: int, raw: bytes) -> str:
    if not raw:
        return ""
    try:
        if enc == 0:
            try:
                text = raw.decode("utf-8")
            except UnicodeDecodeError:
                text = raw.decode("latin-1", errors="replace")
        elif enc == 1:
            if raw.startswith(b"\xff\xfe") or raw.startswith(b"\xfe\xff"):
                text = raw.decode("utf-16", errors="replace")
            else:
                text = raw.decode("utf-16-le", errors="replace")
        elif enc == 2:
            text = raw.decode("utf-16-be", errors="replace")
        elif enc == 3:
            text = raw.decode("utf-8", errors="replace")
        else:
            text = raw.decode("latin-1", errors="replace")
    except Exception:
        text = raw.decode("latin-1", errors="replace")
    parts = [p.strip() for p in text.split("\x00") if p.strip()]
    return " / ".join(parts).strip() if parts else ""


def detect_img_magic(data: bytes):
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg", 0
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png", 0
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp", 0
    if data.startswith(b"GIF87a") or data.startswith(b"GIF89a"):
        return "gif", 0
    head = data[:128]
    for magic, ext in [(b"\xff\xd8\xff", "jpg"), (b"\x89PNG\r\n\x1a\n", "png"), (b"RIFF", "webp")]:
        idx = head.find(magic)
        if idx > 0:
            if ext == "webp" and (idx + 12 > len(data) or data[idx + 8:idx + 12] != b"WEBP"):
                continue
            return ext, idx
    return None, -1


def parse_apic(payload: bytes, is_v22: bool = False):
    if len(payload) < 10:
        return None
    enc = payload[0]
    if is_v22:
        pic_type = payload[4]
        desc_start = 5
    else:
        mime_end = payload.find(b"\x00", 1)
        if mime_end == -1 or mime_end + 2 >= len(payload):
            return None
        pic_type = payload[mime_end + 1]
        desc_start = mime_end + 2

    if enc in (1, 2):
        i = desc_start
        img_start = -1
        while i + 1 < len(payload):
            if payload[i] == 0 and payload[i + 1] == 0:
                img_start = i + 2
                break
            i += 2
        if img_start == -1:
            img_start = desc_start
    else:
        desc_end = payload.find(b"\x00", desc_start)
        img_start = desc_end + 1 if desc_end != -1 else desc_start

    img_raw = payload[img_start:]
    ext, off = detect_img_magic(img_raw)
    if ext is None:
        ext, off = detect_img_magic(payload[desc_start:])
        if ext is None:
            return None
        img_raw = payload[desc_start + off:]
    elif off > 0:
        img_raw = img_raw[off:]

    if len(img_raw) < 64:
        return None
    return pic_type, img_raw


def is_valid_frame_id(raw_id: bytes) -> bool:
    if len(raw_id) not in (3, 4):
        return False
    return all((65 <= b <= 90) or (48 <= b <= 57) for b in raw_id)


def parse_id3_and_bounds(data: bytes):
    meta = {
        "title": None,
        "artist": None,
        "albumArtist": None,
        "album": None,
        "year": None,
        "apic": None,
    }

    pos = 0
    n = len(data)

    while pos + 10 <= n and data[pos:pos + 3] == b"ID3":
        ver_major = data[pos + 3]
        flags = data[pos + 5]
        tag_size = synchsafe_to_int(data[pos + 6:pos + 10])
        has_footer = (ver_major == 4) and bool(flags & 0x10)
        tag_end = min(n, pos + 10 + tag_size)
        tag_body = data[pos + 10:tag_end]

        tag_unsync = bool(flags & 0x80)
        if tag_unsync and ver_major in (2, 3):
            tag_body = undo_unsync(tag_body)

        fpos = 0
        if flags & 0x40 and len(tag_body) >= 4:
            if ver_major == 3:
                ext_size = struct.unpack(">I", tag_body[:4])[0]
                fpos = 4 + ext_size
            elif ver_major == 4:
                ext_size = synchsafe_to_int(tag_body[:4])
                fpos = ext_size

        body_len = len(tag_body)
        if ver_major == 2:
            v22_map = {
                "TT2": "TIT2",
                "TP1": "TPE1",
                "TP2": "TPE2",
                "TAL": "TALB",
                "TYE": "TYER",
                "PIC": "PIC",
            }
            while fpos + 6 <= body_len:
                fid_b = tag_body[fpos:fpos + 3]
                if fid_b[0] == 0 or not is_valid_frame_id(fid_b):
                    break
                fsize = (tag_body[fpos + 3] << 16) | (tag_body[fpos + 4] << 8) | tag_body[fpos + 5]
                fpos += 6
                if fsize <= 0 or fpos + fsize > body_len:
                    break
                fdata = tag_body[fpos:fpos + fsize]
                fpos += fsize
                fid = v22_map.get(fid_b.decode("ascii", errors="ignore"))
                if fid == "PIC":
                    parsed = parse_apic(fdata, is_v22=True)
                    if parsed and (meta["apic"] is None or (meta["apic"][0] != 3 and parsed[0] == 3)):
                        meta["apic"] = parsed
                elif fid in ("TIT2", "TPE1", "TPE2", "TALB", "TYER") and len(fdata) > 1:
                    val = decode_id3_text(fdata[0], fdata[1:])
                    if val:
                        if fid == "TIT2" and not meta["title"]:
                            meta["title"] = val
                        elif fid == "TPE1" and not meta["artist"]:
                            meta["artist"] = val
                        elif fid == "TPE2" and not meta["albumArtist"]:
                            meta["albumArtist"] = val
                        elif fid == "TALB" and not meta["album"]:
                            meta["album"] = val
                        elif fid == "TYER" and not meta["year"]:
                            m = YEAR_RE.search(val)
                            if m:
                                meta["year"] = int(m.group(1))
        elif ver_major in (3, 4):
            while fpos + 10 <= body_len:
                fid_b = tag_body[fpos:fpos + 4]
                if fid_b[0] == 0 or not is_valid_frame_id(fid_b):
                    break
                raw_sz = tag_body[fpos + 4:fpos + 8]
                if ver_major == 4:
                    ss_sz = synchsafe_to_int(raw_sz)
                    be_sz = struct.unpack(">I", raw_sz)[0]
                    if ss_sz != be_sz:
                        ss_end = fpos + 10 + ss_sz
                        be_end = fpos + 10 + be_sz
                        ss_ok = ss_end == body_len or (
                            ss_end + 4 <= body_len
                            and (tag_body[ss_end] == 0 or is_valid_frame_id(tag_body[ss_end:ss_end + 4]))
                        )
                        be_ok = be_end == body_len or (
                            be_end + 4 <= body_len
                            and (tag_body[be_end] == 0 or is_valid_frame_id(tag_body[be_end:be_end + 4]))
                        )
                        fsize = be_sz if (be_ok and not ss_ok) else ss_sz
                    else:
                        fsize = ss_sz
                else:
                    fsize = struct.unpack(">I", raw_sz)[0]

                fflags = struct.unpack(">H", tag_body[fpos + 8:fpos + 10])[0]
                fpos += 10
                if fsize <= 0 or fpos + fsize > body_len:
                    break
                fdata = tag_body[fpos:fpos + fsize]
                fpos += fsize

                if ver_major == 4:
                    if tag_unsync or (fflags & 0x0002):
                        fdata = undo_unsync(fdata)
                    if fflags & 0x0001 and len(fdata) >= 4:
                        fdata = fdata[4:]

                fid = fid_b.decode("ascii", errors="ignore")
                if fid == "APIC":
                    parsed = parse_apic(fdata, is_v22=False)
                    if parsed and (meta["apic"] is None or (meta["apic"][0] != 3 and parsed[0] == 3)):
                        meta["apic"] = parsed
                elif fid in ("TIT2", "TPE1", "TPE2", "TALB", "TYER", "TDRC") and len(fdata) > 1:
                    val = decode_id3_text(fdata[0], fdata[1:])
                    if val:
                        if fid == "TIT2" and not meta["title"]:
                            meta["title"] = val
                        elif fid == "TPE1" and not meta["artist"]:
                            meta["artist"] = val
                        elif fid == "TPE2" and not meta["albumArtist"]:
                            meta["albumArtist"] = val
                        elif fid == "TALB" and not meta["album"]:
                            meta["album"] = val
                        elif fid in ("TYER", "TDRC") and not meta["year"]:
                            m = YEAR_RE.search(val)
                            if m:
                                meta["year"] = int(m.group(1))

        next_pos = pos + 10 + tag_size + (10 if has_footer else 0)
        if next_pos <= pos:
            break
        pos = min(n, next_pos)

    audio_start = pos
    audio_end = n

    while True:
        changed = False
        if audio_end - audio_start >= 128 and data[audio_end - 128:audio_end - 125] == b"TAG":
            v1 = data[audio_end - 128:audio_end]
            if not meta["title"]:
                t = v1[3:33].rstrip(b"\x00 ").decode("latin-1", errors="replace").strip()
                if t:
                    meta["title"] = t
            if not meta["artist"]:
                a = v1[33:63].rstrip(b"\x00 ").decode("latin-1", errors="replace").strip()
                if a:
                    meta["artist"] = a
            if not meta["album"]:
                al = v1[63:93].rstrip(b"\x00 ").decode("latin-1", errors="replace").strip()
                if al:
                    meta["album"] = al
            if not meta["year"]:
                y = v1[93:97].rstrip(b"\x00 ").decode("latin-1", errors="replace").strip()
                m = YEAR_RE.search(y)
                if m:
                    meta["year"] = int(m.group(1))
            audio_end -= 128
            changed = True
            if audio_end - audio_start >= 227 and data[audio_end - 227:audio_end - 223] == b"TAG+":
                audio_end -= 227
        if audio_end - audio_start >= 32 and data[audio_end - 32:audio_end - 24] == b"APETAGEX":
            ape_size = struct.unpack("<I", data[audio_end - 20:audio_end - 16])[0]
            ape_flags = struct.unpack("<I", data[audio_end - 12:audio_end - 8])[0]
            has_header = bool(ape_flags & (1 << 31))
            total_ape = ape_size + (32 if has_header else 0)
            if 32 <= total_ape <= (audio_end - audio_start):
                audio_end -= total_ape
                changed = True
        if not changed:
            break

    return meta, audio_start, audio_end


def parse_mpeg_frame_header(hdr: bytes):
    if len(hdr) < 4:
        return None
    b0, b1, b2, b3 = hdr[0], hdr[1], hdr[2], hdr[3]
    if b0 != 0xFF or (b1 & 0xE0) != 0xE0:
        return None
    ver_id = (b1 >> 3) & 0x03
    layer = (b1 >> 1) & 0x03
    br_idx = (b2 >> 4) & 0x0F
    sr_idx = (b2 >> 2) & 0x03
    pad = (b2 >> 1) & 0x01
    ch_mode = (b3 >> 6) & 0x03

    if ver_id == 1 or layer == 0 or br_idx in (0, 15) or sr_idx == 3:
        return None

    vgroup = 1 if ver_id == 3 else 2
    bitrate = BITRATES[(vgroup, layer)][br_idx]
    sample_rate = SAMPLE_RATES[ver_id][sr_idx]
    if bitrate == 0 or sample_rate == 0:
        return None

    if layer == 3:
        samples_per_frame = 384
        frame_len = ((12 * bitrate * 1000) // sample_rate + pad) * 4
    elif layer == 2:
        samples_per_frame = 1152
        frame_len = (144 * bitrate * 1000) // sample_rate + pad
    else:
        samples_per_frame = 1152 if ver_id == 3 else 576
        coeff = 144 if ver_id == 3 else 72
        frame_len = (coeff * bitrate * 1000) // sample_rate + pad

    if frame_len < 16:
        return None
    return ver_id, layer, bitrate, sample_rate, samples_per_frame, frame_len, ch_mode


def probe_mp3_duration_and_bitrate(audio: memoryview):
    n = len(audio)
    if n < 32:
        return None, None

    scan_limit = min(n - 4, 65536)
    first_pos = -1
    first_info = None
    i = 0
    while i < scan_limit:
        if audio[i] == 0xFF and (audio[i + 1] & 0xE0) == 0xE0:
            info = parse_mpeg_frame_header(audio[i:i + 4])
            if info:
                flen = info[5]
                if i + flen + 4 <= n:
                    nxt = parse_mpeg_frame_header(audio[i + flen:i + flen + 4])
                    if nxt and nxt[0] == info[0] and nxt[1] == info[1] and nxt[3] == info[3]:
                        first_pos = i
                        first_info = info
                        break
        i += 1

    if first_pos == -1 or first_info is None:
        return None, None

    ver_id, layer, bitrate, sample_rate, samples_per_frame, flen, ch_mode = first_info

    if layer == 1:
        side_info = (17 if ch_mode == 3 else 32) if ver_id == 3 else (9 if ch_mode == 3 else 17)
        xing_off = first_pos + 4 + side_info
        if xing_off + 12 <= first_pos + flen:
            tag = bytes(audio[xing_off:xing_off + 4])
            if tag in (b"Xing", b"Info"):
                xflags = struct.unpack(">I", audio[xing_off + 4:xing_off + 8])[0]
                if xflags & 0x01:
                    frames = struct.unpack(">I", audio[xing_off + 8:xing_off + 12])[0]
                    if frames > 0:
                        dur = (frames * samples_per_frame) / sample_rate
                        avg_br = int(round((n * 8) / (dur * 1000))) if dur > 0 else bitrate
                        return dur, max(32, min(320, avg_br))

    vbri_off = first_pos + 36
    if vbri_off + 18 <= first_pos + flen and bytes(audio[vbri_off:vbri_off + 4]) == b"VBRI":
        frames = struct.unpack(">I", audio[vbri_off + 14:vbri_off + 18])[0]
        if frames > 0:
            dur = (frames * samples_per_frame) / sample_rate
            avg_br = int(round((n * 8) / (dur * 1000))) if dur > 0 else bitrate
            return dur, max(32, min(320, avg_br))

    pos = first_pos
    bitrates_seen = set()
    frames_counted = 0
    total_samples = 0
    is_vbr = False

    while pos + 4 <= n and frames_counted < 32:
        info = parse_mpeg_frame_header(audio[pos:pos + 4])
        if not info or info[3] != sample_rate:
            break
        bitrates_seen.add(info[2])
        frames_counted += 1
        total_samples += info[4]
        pos += info[5]
        if len(bitrates_seen) > 1:
            is_vbr = True
            break

    if not is_vbr and frames_counted >= 10:
        dur = ((n - first_pos) * 8) / (bitrate * 1000)
        return dur, bitrate

    while pos + 4 <= n:
        info = parse_mpeg_frame_header(audio[pos:pos + 4])
        if not info:
            pos += 1
            continue
        frames_counted += 1
        total_samples += info[4]
        pos += info[5]

    if total_samples > 0:
        dur = total_samples / sample_rate
        avg_br = int(round((n * 8) / (dur * 1000))) if dur > 0 else bitrate
        return dur, max(32, min(320, avg_br))

    return None, bitrate


def normalize_art_bytes(raw_img: bytes):
    if Image is None:
        ext, off = detect_img_magic(raw_img)
        if ext in ("jpg", "png", "webp") and off >= 0:
            trimmed = raw_img[off:]
            final_hash = hashlib.sha256(trimmed).hexdigest()[:12]
            return f"{final_hash}.{ext}", trimmed
        return None, None
    try:
        im = Image.open(io.BytesIO(raw_img))
        im.load()
        w, h = im.size
        fmt = (im.format or "").upper()
        if w <= 400 and h <= 400 and len(raw_img) <= 65536 and fmt in ("JPEG", "PNG", "WEBP"):
            ext = "jpg" if fmt == "JPEG" else fmt.lower()
            out_bytes = raw_img
        else:
            if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
                bg = Image.new("RGB", im.size, (18, 18, 18))
                rgba = im.convert("RGBA")
                bg.paste(rgba, mask=rgba.split()[3])
                im = bg
            elif im.mode != "RGB":
                im = im.convert("RGB")
            if w > 400 or h > 400:
                im.thumbnail((400, 400), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            im.save(buf, format="JPEG", quality=85, optimize=True)
            out_bytes = buf.getvalue()
            ext = "jpg"
        final_hash = hashlib.sha256(out_bytes).hexdigest()[:12]
        return f"{final_hash}.{ext}", out_bytes
    except Exception:
        return None, None


def main():
    if not SOURCE_ROOT or not os.path.isdir(SOURCE_ROOT):
        sys.stderr.write("[extract-id3] Missing or invalid source directory (pass path as argv[1] or set IQLEX_MEDIA_DIR / IQLEX_SSH_ROOT)\n")
        sys.exit(1)

    t0 = time.time()
    all_files = []
    for dirpath, _, filenames in os.walk(SOURCE_ROOT):
        for fn in filenames:
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, SOURCE_ROOT)
            try:
                sz = os.path.getsize(full)
            except OSError:
                continue
            ext = os.path.splitext(fn)[1].lower()
            all_files.append((full, rel, fn, ext, sz))

    raw_art_cache = {}
    art_blobs = {}
    non_mp3_summary = {
        "count": 0,
        "bytes": 0,
        "byExtension": {},
    }
    mp3_records = []
    total_raw_files = len(all_files)
    total_raw_bytes = sum(x[4] for x in all_files)

    for full, rel, fn, ext, sz in all_files:
        if is_excluded(rel) or is_excluded(fn):
            continue
        if ext != ".mp3":
            non_mp3_summary["count"] += 1
            non_mp3_summary["bytes"] += sz
            ext_key = ext or "(none)"
            non_mp3_summary["byExtension"][ext_key] = non_mp3_summary["byExtension"].get(ext_key, 0) + 1
            continue

        try:
            with open(full, "rb") as f:
                data = f.read()
        except OSError:
            continue

        file_hash = hashlib.sha256(data).hexdigest()
        meta, audio_start, audio_end = parse_id3_and_bounds(data)
        if any(
            is_excluded(str(meta.get(k) or ""))
            for k in ("title", "artist", "albumArtist", "album")
        ):
            continue

        audio_mv = memoryview(data)[audio_start:audio_end]
        audio_bytes = len(audio_mv)
        audio_hash = hashlib.sha256(audio_mv).hexdigest()

        dur, br = probe_mp3_duration_and_bitrate(audio_mv)
        if dur is None or dur <= 0:
            est_br = br or 256
            dur = max(15.0, (audio_bytes * 8) / (est_br * 1000))
            br = est_br

        art_file = None
        if meta["apic"] is not None:
            raw_img = meta["apic"][1]
            raw_h = hashlib.sha256(raw_img).hexdigest()
            if raw_h in raw_art_cache:
                art_file = raw_art_cache[raw_h]
            else:
                art_name, art_bytes = normalize_art_bytes(raw_img)
                raw_art_cache[raw_h] = art_name
                if art_name and art_bytes:
                    art_blobs[art_name] = art_bytes
                    art_file = art_name

        mp3_records.append({
            "relativePath": rel,
            "name": fn,
            "extension": ext,
            "sizeBytes": sz,
            "fileHash": file_hash,
            "audioHash": audio_hash,
            "audioBytes": audio_bytes,
            "durationSec": int(round(dur)),
            "exactDurationSec": round(dur, 2),
            "bitrateKbps": int(br),
            "id3Title": meta["title"],
            "id3Artist": meta["artist"],
            "id3AlbumArtist": meta["albumArtist"],
            "id3Album": meta["album"],
            "id3Year": meta["year"],
            "artFile": art_file,
        })

    manifest = {
        "sourceHost": SOURCE_HOST,
        "sourceRoot": SOURCE_ROOT,
        "elapsedSec": round(time.time() - t0, 2),
        "totalRawFiles": total_raw_files,
        "totalRawBytes": total_raw_bytes,
        "nonMp3": non_mp3_summary,
        "mp3Count": len(mp3_records),
        "uniqueArtCount": len(art_blobs),
        "mp3s": mp3_records,
    }
    manifest_bytes = json.dumps(manifest, ensure_ascii=True).encode("utf-8")

    with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as tf:
        mi = tarfile.TarInfo(name="manifest.json")
        mi.size = len(manifest_bytes)
        tf.addfile(mi, io.BytesIO(manifest_bytes))

        for art_name, blob in art_blobs.items():
            ai = tarfile.TarInfo(name=f"art/{art_name}")
            ai.size = len(blob)
            tf.addfile(ai, io.BytesIO(blob))

    sys.stderr.write(
        f"[extract-id3] Done in {manifest['elapsedSec']}s: {len(mp3_records)} mp3s, "
        f"{sum(1 for r in mp3_records if r['artFile'])} with art, {len(art_blobs)} unique art blobs\n"
    )


if __name__ == "__main__":
    main()
