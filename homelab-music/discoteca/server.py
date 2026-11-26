#!/usr/bin/env python3
"""
Discoteca do Homelab — Servidor Web & API (Python 3.12 stdlib, zero deps)
Inspirado na arquitetura da 'Minha biblioteca' (catalogo-web):
  - Catalogo canonico em /app/catalogo.json
  - Estado pessoal persistido atomicamente em /data/estado.json (selecao, status, notas)
  - Cache local de capas reais e metadados (iTunes / Cover Art) em /data/covers e /data/metadata_cache.json
  - Varredura real de arquivos salvos em /music + consulta ao Navidrome (codec, faixas, MB, link direto)
  - Integracao com Lidarr (sincroniza artistas selecionados no perfil Lossless)
  - Upload direto (.zip/.flac/.alac/.mp3) e download por URL direta por album + gatilho instantaneo Beets/Navidrome
"""

from __future__ import annotations

import base64
import gzip
import hashlib
import hmac
import http.server
import ipaddress
import json
import os
import pathlib
import re
import shutil
import socket
import socketserver
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zipfile
from functools import lru_cache
from typing import Any

import audit_covers
from pairing import from_env as pairing_from_env
from download_sizes import media_size, total_size
from podcasts import AUDIO_TYPES, EPISODE_ID, SHOWS, Podcasts, write_json

APP_DIR = pathlib.Path(os.environ.get("APP_DIR", "/app")).resolve()
STATIC_DIR = APP_DIR / "static"
CATALOG_FILE = APP_DIR / "catalogo.json"

DATA_DIR = pathlib.Path(os.environ.get("DATA_DIR", "/data")).resolve()
STATE_FILE = DATA_DIR / "estado.json"
META_CACHE_FILE = DATA_DIR / "metadata_cache.json"
COVERS_DIR = DATA_DIR / "covers"
ALBUM_COVERS_DIR = DATA_DIR / "album_covers"
TRACKLIST_FILE = DATA_DIR / "tracklists.json"
PLAYLIST_FILE = DATA_DIR / "playlists.json"
PLAYLIST_DEFAULTS = APP_DIR / "playlist_presets.json"

MUSIC_DIR = pathlib.Path(os.environ.get("MUSIC_DIR", "/music")).resolve()
INBOX_DIR = pathlib.Path(os.environ.get("INBOX_DIR", "/inbox")).resolve()
DOWNLOADS_DIR = pathlib.Path(os.environ.get("DOWNLOADS_DIR", "/downloads")).resolve()
TRANSMISSION_RESUME_DIR = pathlib.Path(os.environ.get("TRANSMISSION_RESUME_DIR", "/transmission-resume")).resolve()
SCAN_MAX_AGE_SECONDS = int(os.environ.get("SCAN_MAX_AGE_SECONDS", "120"))

PODCASTS = Podcasts(DATA_DIR, MUSIC_DIR)
PAIRING = pairing_from_env(DATA_DIR / "pairing.sqlite3", catalog=True)

PORT = int(os.environ.get("DISCOTECA_PORT", "8475"))
REQUIRE_AUTH = os.environ.get("REQUIRE_AUTH", "false").lower() == "true"
AUTH_USER = os.environ.get("NAVIDROME_ADMIN_USER", "diego")
AUTH_PASS = os.environ.get("NAVIDROME_ADMIN_PASS", "")
NAVIDROME_INTERNAL = os.environ.get("NAVIDROME_INTERNAL", "http://navidrome:4533").rstrip("/")
NAVIDROME_PUBLIC = os.environ.get("NAVIDROME_PUBLIC", "https://homelab.sua-tailnet.ts.net:8470").rstrip("/")
LIDARR_INTERNAL = os.environ.get("LIDARR_INTERNAL", "http://lidarr:8686").rstrip("/")
LIDARR_API_KEY = os.environ.get("LIDARR_API_KEY", "")

USER_AGENT = "HomelabDiscoteca/1.0"
AUDIO_EXTS = {".flac", ".alac", ".wav", ".aiff", ".mp3", ".m4a", ".ogg", ".opus"}
MAX_ZIP_EXTRACT_BYTES = 6 * 1024 * 1024 * 1024  # 6 GiB

STATE_LOCK = threading.Lock()
PLAYLIST_LOCK = threading.Lock()
PODCAST_QUEUE_LOCK = threading.Lock()
JOBS_LOCK = threading.Lock()
SCAN_LOCK = threading.Lock()
TRACK_COUNT_LOCK = threading.Lock()
TRACK_COUNT_TTL = 20

JOBS: list[dict[str, Any]] = []
LAST_SCAN: dict[str, Any] = {"scannedAt": None, "diskFreeGb": 0.0, "diskTotalGb": 0.0, "byItem": {}, "navidromeAlbums": 0, "localAudioFiles": 0}
TRACK_COUNT_CACHE: tuple[float, int | None] = (0, None)
NAVIDROME_TRACKS_LOCK = threading.Lock()
NAVIDROME_TRACKS_CACHE: tuple[float, list[dict[str, Any]]] = (0, [])
NAVIDROME_TRACKS_TTL = 120
NAVIDROME_TRACKS_REFRESHING = threading.Event()
SCAN_WAKE = threading.Event()
FIRST_SCAN_DONE = threading.Event()
SONG_PATHS: dict[str, tuple[float, str]] = {}
SONG_PATHS_LOCK = threading.Lock()
SONG_PATHS_TTL = 6 * 3600
THUMB_WIDTHS = (192, 384, 640)
THUMBS_DIR = DATA_DIR / "thumbs"
COVER_FETCH_SLOTS = threading.BoundedSemaphore(3)
COVER_FETCH_LOCKS: dict[str, threading.Lock] = {}
COVER_FETCH_LOCKS_GUARD = threading.Lock()
TRACK_PAGE_CACHE: dict[tuple, tuple[tuple, dict[str, Any]]] = {}
TRACK_PAGE_CACHE_LOCK = threading.Lock()
IMMUTABLE = "public, max-age=31536000, immutable"
TRANSCODE_DIR = DATA_DIR / "stream-cache"
TRANSCODE_JOBS: dict[str, "TranscodeJob"] = {}
TRANSCODE_LOCK = threading.Lock()
TRANSCODE_SLOTS = threading.BoundedSemaphore(2)
TRANSCODE_MAX_BYTES = int(os.environ.get("TRANSCODE_CACHE_MAX_MB", "2048")) * 1024 * 1024
TRANSCODE_TYPES = {"opus": (".ogg", "audio/ogg"), "mp3": (".mp3", "audio/mpeg"), "aac": (".aac", "audio/aac")}


def norm_text(text: str) -> str:
    s = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode("ascii").lower()
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return s


ALBUM_STOPWORDS = {
    "a", "an", "the", "of", "and", "in", "on", "to", "for", "at", "by", "with",
    "o", "os", "as", "de", "do", "da", "dos", "das", "e", "em", "no", "na", "nos", "nas",
    "vol", "volume", "pt", "part", "parte", "explicit", "clean", "deluxe", "edition",
    "special", "remaster", "remastered", "anniversary", "limited", "super", "expanded",
}


def album_norm_text(text: str) -> str:
    cleaned = re.sub(r"['’‘`´]", "", text or "")
    return norm_text(cleaned)


def parse_highlight_title(raw: str) -> tuple[str, str | None, bool]:
    text = str(raw or "").strip()
    year = None
    m = re.match(r"^(.*?)\s*\(([^()]+)\)\s*$", text)
    if m:
        title = m.group(1).strip()
        ym = re.search(r"(19|20)\d{2}", m.group(2))
        if ym:
            year = ym.group(0)
    else:
        title = text
    is_prefix = bool(re.search(r"(?:\.\.\.|…)\s*$", title))
    title = re.sub(r"(?:\.\.\.|…)\s*$", "", title).strip()
    return title, year, is_prefix


def album_tokens(norm: str) -> list[str]:
    return [tok for tok in norm.split() if tok and tok not in ALBUM_STOPWORDS]


def album_acronyms(raw: str) -> set[str]:
    cleaned = re.sub(r"\([^)]*\)", " ", raw or "")
    cleaned = re.sub(r"['’‘`´]", "", cleaned)
    words = [w for w in norm_text(cleaned).split() if w]
    if len(words) < 2:
        return set()
    variants = [words]
    if words[0] in {"the", "a", "an", "o", "os", "as"} and len(words) > 2:
        variants.append(words[1:])
    result: set[str] = set()
    for seq in variants:
        parts = []
        for w in seq:
            if re.fullmatch(r"[a-z]{1,2}\d+", w):
                parts.append(w)
            else:
                parts.append(w[0])
        acro = "".join(parts)
        if len(acro) >= 3:
            result.add(acro)
    return result


def folder_album_segment(rel_path: str) -> str:
    parts = [p for p in pathlib.PurePosixPath(rel_path.replace("\\", "/")).parts if p]
    while len(parts) > 1 and re.fullmatch(r"(?:disc|cd|disk)\s*\d+", parts[-1].strip(), re.IGNORECASE):
        parts.pop()
    return parts[-1] if parts else rel_path


def album_text_matches(target_title: str, is_prefix: bool, candidate_raw: str) -> bool:
    t_norm = album_norm_text(target_title)
    if not t_norm:
        return False
    c_raw_no_year = re.sub(r"\s*\((?:19|20)\d{2}\)\s*$", "", candidate_raw or "").strip()
    c_norm = album_norm_text(c_raw_no_year)
    if not c_norm:
        return False
    if t_norm == c_norm:
        return True
    if is_prefix and len(t_norm) >= 5 and c_norm.startswith(t_norm):
        return True
    if len(t_norm) >= 4 and (f" {t_norm} " in f" {c_norm} "):
        return True
    if len(c_norm) >= 4 and (f" {c_norm} " in f" {t_norm} "):
        return True
    t_tokens = album_tokens(t_norm)
    c_tokens = set(album_tokens(c_norm))
    if t_tokens and c_tokens:
        if len(t_tokens) >= 2 and all(tok in c_tokens for tok in t_tokens):
            return True
        if len(t_tokens) == 1 and len(t_tokens[0]) >= 4 and t_tokens[0] in c_tokens:
            # Single-word album (e.g. "Thriller", "Meteora", "Iowa"): ensure candidate isn't a totally different long title
            if len(c_tokens) <= 3 or c_norm.startswith(t_tokens[0]):
                return True
    # Acronym match (e.g. "MMLP2" <-> "The Marshall Mathers LP2", "MTBMB" <-> "Music to Be Murdered By")
    if len(t_norm) >= 4 and " " not in t_norm and t_norm in album_acronyms(c_raw_no_year):
        return True
    return False


def match_item_albums(
    item: dict[str, Any],
    matched_nd: list[dict[str, Any]],
    matched_folders: list[dict[str, Any]],
    matched_pending: list[dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    raw_list = item.get("highlights") or [item["title"]]
    album_map: dict[str, dict[str, Any]] = {}
    folder_segments = [(f["relPath"], folder_album_segment(f["relPath"])) for f in matched_folders]
    for raw in raw_list:
        title, _year, is_prefix = parse_highlight_title(raw)
        nd_hit = next((na for na in matched_nd if album_text_matches(title, is_prefix, na.get("name", ""))), None)
        folder_hit = next((rel for rel, seg in folder_segments if album_text_matches(title, is_prefix, seg)), None)
        present = bool(nd_hit or folder_hit)
        pending_hit = None
        if not present:
            pending_hit = next(
                (pe for pe in matched_pending if album_text_matches(title, is_prefix, pe.get("name", ""))),
                None,
            )
            # If the whole artist has a pending torrent/inbox pack (e.g. "Discografia"), mark missing albums as pending only if pack says discography
            if not pending_hit:
                pending_hit = next(
                    (pe for pe in matched_pending if re.search(r"discograf|discograph|complete|studio albums", pe.get("name", ""), re.IGNORECASE)),
                    None,
                )
        entry: dict[str, Any] = {"present": present, "pending": bool(pending_hit)}
        if nd_hit:
            entry["navidromeUrl"] = nd_hit.get("url")
            entry["songCount"] = nd_hit.get("songCount", 0)
        if folder_hit:
            entry["folder"] = folder_hit
        if pending_hit:
            entry["pendingSource"] = pending_hit.get("source")
            entry["pendingName"] = pending_hit.get("name")
        album_map[raw] = entry
    return album_map


def safe_name(name: str, fallback: str = "album") -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._\- ()\[\]]+", "_", name).strip(" .")
    return cleaned[:120] or fallback


def load_json_file(path: pathlib.Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def atomic_write_json(path: pathlib.Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + f".{uuid.uuid4().hex[:6]}.tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)


def load_catalog() -> dict[str, Any]:
    return load_json_file(CATALOG_FILE, {"version": 1, "items": []})


def load_state() -> dict[str, Any]:
    with STATE_LOCK:
        return load_json_file(STATE_FILE, {"items": {}, "updatedAt": None})


def update_item_state(item_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    with STATE_LOCK:
        state = load_json_file(STATE_FILE, {"items": {}, "updatedAt": None})
        cur = state.setdefault("items", {}).setdefault(item_id, {})
        for key in ("selected", "status", "notes"):
            if key in patch:
                cur[key] = patch[key]
        cur["updatedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        state["updatedAt"] = cur["updatedAt"]
        atomic_write_json(STATE_FILE, state)
        return cur


def update_album_state(item_id: str, album_key: str, patch: dict[str, Any]) -> dict[str, Any]:
    with STATE_LOCK:
        state = load_json_file(STATE_FILE, {"items": {}, "updatedAt": None})
        item_st = state.setdefault("items", {}).setdefault(item_id, {})
        alb_st = item_st.setdefault("albums", {}).setdefault(album_key, {})
        for key in ("selected", "status"):
            if key in patch:
                alb_st[key] = patch[key]
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        alb_st["updatedAt"] = now
        state["updatedAt"] = now
        atomic_write_json(STATE_FILE, state)
        return alb_st


def fetch_or_cache_album_cover(artist: str, album: str) -> pathlib.Path | None:
    ALBUM_COVERS_DIR.mkdir(parents=True, exist_ok=True)
    key = audit_covers.album_cache_key(artist, album)
    dest = ALBUM_COVERS_DIR / f"{key}.jpg"
    miss = ALBUM_COVERS_DIR / f"{key}.miss"
    if dest.exists() and dest.stat().st_size > 1500:
        return dest
    if miss.exists() and (time.time() - miss.stat().st_mtime) < 3600:
        return None

    with COVER_FETCH_LOCKS_GUARD:
        lock = COVER_FETCH_LOCKS.setdefault(key, threading.Lock())
    with lock:  # varios requests da mesma capa esperam um unico download
        if dest.exists() and dest.stat().st_size > 1500:
            return dest
        if miss.exists() and (time.time() - miss.stat().st_mtime) < 3600:
            return None
        with COVER_FETCH_SLOTS:  # no maximo 3 buscas externas simultaneas
            eff_artist, eff_album, _ = audit_covers.parse_highlight(artist, album)
            pick = audit_covers.pick_verified_cover(eff_artist, eff_album, fallback_artist_only=False)
            if pick and audit_covers.download_image(pick["cover"], dest):
                return dest
            miss.write_text("1", encoding="utf-8")
    return None


def fetch_preview_by_query(artist: str, album: str) -> dict[str, Any]:
    clean_album = re.sub(r"\s*\([^)]*\)", "", album).strip()
    primary_artist = re.split(r"[,&/+]", artist)[0].strip()
    tracks: list[dict[str, Any]] = []
    for country, term in [("BR", f"{primary_artist} {clean_album}"), ("US", f"{primary_artist} {clean_album}"), ("BR", primary_artist)]:
        try:
            url = "https://itunes.apple.com/search?" + urllib.parse.urlencode({
                "term": term,
                "entity": "song",
                "country": country,
                "limit": 4,
            })
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=8) as r:
                results = json.loads(r.read().decode("utf-8")).get("results", [])
            for row in results:
                if row.get("previewUrl"):
                    tracks.append({
                        "trackName": row.get("trackName", ""),
                        "artistName": row.get("artistName", artist),
                        "collectionName": row.get("collectionName", clean_album),
                        "previewUrl": row["previewUrl"],
                        "artworkUrl": (row.get("artworkUrl100") or "").replace("100x100bb", "300x300bb"),
                    })
            if tracks:
                break
        except Exception:
            continue
    return {"tracks": tracks[:4]}


def bulk_update_selection(selected_map: dict[str, bool]) -> None:
    with STATE_LOCK:
        state = load_json_file(STATE_FILE, {"items": {}, "updatedAt": None})
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        items_state = state.setdefault("items", {})
        for item_id, sel in selected_map.items():
            cur = items_state.setdefault(item_id, {})
            cur["selected"] = bool(sel)
            cur["updatedAt"] = now
        state["updatedAt"] = now
        atomic_write_json(STATE_FILE, state)


def trigger_import() -> None:
    INBOX_DIR.mkdir(parents=True, exist_ok=True)
    (INBOX_DIR / ".trigger-import").write_text(f"{time.time()}\n", encoding="utf-8")


def add_job(kind: str, title: str, item_id: str | None = None, album_key: str | None = None) -> dict[str, Any]:
    job = {
        "id": uuid.uuid4().hex[:8],
        "itemId": item_id,
        "albumKey": album_key,
        "kind": kind,
        "title": title,
        "status": "running",
        "detail": "Iniciando...",
        "startedAt": time.strftime("%H:%M:%S"),
    }
    with JOBS_LOCK:
        JOBS.insert(0, job)
        del JOBS[30:]
    return job


def update_job(job: dict[str, Any], status: str | None = None, detail: str | None = None,
               received: int | None = None, total: int | None = None) -> None:
    with JOBS_LOCK:
        if status is not None:
            job["status"] = status
        if detail is not None:
            job["detail"] = detail
        if received is not None:
            # Contrato de progresso: bytes recebidos, total (0 se o servidor remoto não informa)
            # e fração 0..1 só quando o total é conhecido.
            job["receivedBytes"] = received
            job["totalBytes"] = total or 0
            job["progress"] = round(min(received / total, 1.0), 4) if total else None


def copy_with_progress(resp: Any, out: Any, job: dict[str, Any], label: str) -> int:
    total = int(resp.headers.get("Content-Length") or 0)
    written = 0
    reported = 0.0
    while True:
        chunk = resp.read(1024 * 256)
        if not chunk:
            break
        out.write(chunk)
        written += len(chunk)
        now = time.monotonic()
        if now - reported >= 0.5:
            reported = now
            mb = f"{written // (1024 * 1024)}/{total // (1024 * 1024)} MB" if total else f"{written // (1024 * 1024)} MB"
            pct = f" {int(written * 100 / total)}%" if total else ""
            update_job(job, detail=f"Baixando {label}{pct} ({mb})", received=written, total=total)
    update_job(job, received=written, total=total or written)
    return written


def validate_public_url(url: str) -> urllib.parse.ParseResult:
    parsed = urllib.parse.urlparse(url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("URL invalida: use apenas http:// ou https://")
    infos = socket.getaddrinfo(parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved:
            raise ValueError(f"Host nao permitido ({ip})")
    return parsed


def safe_extract_zip(zip_path: pathlib.Path, dest_dir: pathlib.Path) -> int:
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest_resolved = dest_dir.resolve()
    total_bytes = 0
    extracted = 0
    with zipfile.ZipFile(zip_path, "r") as zf:
        for member in zf.infolist():
            if member.is_dir():
                continue
            target = (dest_resolved / member.filename).resolve()
            if not str(target).startswith(str(dest_resolved) + os.sep):
                raise ValueError(f"ZIP invalido: {member.filename}")
            total_bytes += member.file_size
            if total_bytes > MAX_ZIP_EXTRACT_BYTES:
                raise ValueError("ZIP excede limite de 6 GiB")
            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(member, "r") as src, open(target, "wb") as dst:
                shutil.copyfileobj(src, dst, 1024 * 256)
            extracted += 1
    return extracted


def fetch_navidrome_radios() -> list[dict[str, Any]]:
    if not AUTH_PASS:
        return []
    try:
        hex_pass = AUTH_PASS.encode("utf-8").hex()
        q = urllib.parse.urlencode({
            "u": AUTH_USER,
            "p": f"enc:{hex_pass}",
            "v": "1.16.1",
            "c": "HomelabDiscoteca",
            "f": "json",
        })
        req = urllib.request.Request(f"{NAVIDROME_INTERNAL}/rest/getInternetRadioStations.view?{q}", headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=8) as r:
            payload = json.loads(r.read().decode("utf-8"))
        return payload.get("subsonic-response", {}).get("internetRadioStations", {}).get("internetRadioStation", []) or []
    except Exception:
        return []


def fetch_preview_for_item(item_id: str) -> dict[str, Any]:
    catalog = load_catalog()
    item = next((i for i in catalog.get("items", []) if i["id"] == item_id), None)
    if not item:
        return {"tracks": []}
    cache = load_json_file(META_CACHE_FILE, {})
    cached = cache.get(item_id, {})
    if cached.get("previewTracks"):
        return {"tracks": cached["previewTracks"]}

    term = item.get("coverQuery") or f"{item['artist']} {item['title']}"
    tracks: list[dict[str, Any]] = []
    for country, qterm in [("BR", term), ("US", term), ("BR", item["artist"].split("&")[0].split(",")[0].strip())]:
        try:
            url = "https://itunes.apple.com/search?" + urllib.parse.urlencode({
                "term": qterm,
                "entity": "song",
                "country": country,
                "limit": 5,
            })
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=10) as r:
                results = json.loads(r.read().decode("utf-8")).get("results", [])
            for row in results:
                purl = row.get("previewUrl")
                if purl:
                    tracks.append({
                        "trackName": row.get("trackName", ""),
                        "artistName": row.get("artistName", item["artist"]),
                        "collectionName": row.get("collectionName", item["title"]),
                        "previewUrl": purl,
                        "artworkUrl": (row.get("artworkUrl100") or "").replace("100x100bb", "300x300bb"),
                        "durationMs": row.get("trackTimeMillis") or 30000,
                    })
            if tracks:
                break
        except Exception:
            continue

    if tracks:
        cached["previewTracks"] = tracks[:5]
        cache[item_id] = cached
        atomic_write_json(META_CACHE_FILE, cache)
    return {"tracks": tracks[:5]}


def fetch_navidrome_albums() -> list[dict[str, Any]]:
    if not AUTH_PASS:
        return []
    try:
        hex_pass = AUTH_PASS.encode("utf-8").hex()
        q = urllib.parse.urlencode({
            "u": AUTH_USER,
            "p": f"enc:{hex_pass}",
            "v": "1.16.1",
            "c": "HomelabDiscoteca",
            "f": "json",
            "type": "alphabeticalByArtist",
            "size": 500,
        })
        req = urllib.request.Request(f"{NAVIDROME_INTERNAL}/rest/getAlbumList2.view?{q}", headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=30) as r:
            payload = json.loads(r.read().decode("utf-8"))
        return payload.get("subsonic-response", {}).get("albumList2", {}).get("album", []) or []
    except Exception:
        return []


def load_navidrome_tracks() -> list[dict[str, Any]]:
    """Pagina o Navidrome inteiro (lento sob carga). Nunca chamar dentro de um request com cache disponivel."""
    if not AUTH_PASS:
        raise RuntimeError("Navidrome indisponível")
    tracks = {}
    paths: dict[str, str] = {}
    offset, size = 0, 500
    previous_page = None
    while True:
        query = urllib.parse.urlencode({
            "u": AUTH_USER, "p": f"enc:{AUTH_PASS.encode('utf-8').hex()}",
            "v": "1.16.1", "c": "HomelabDiscoteca", "f": "json",
            "query": "", "artistCount": 0, "albumCount": 0, "songCount": size, "songOffset": offset,
        })
        request = urllib.request.Request(f"{NAVIDROME_INTERNAL}/rest/search3.view?{query}", headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(request, timeout=20) as response:
            payload = json.load(response).get("subsonic-response", {})
        if payload.get("status") != "ok":
            raise RuntimeError("Navidrome indisponível")
        page = payload.get("searchResult3", {}).get("song", [])
        identifiers = tuple(song["id"] for song in page)
        if identifiers == previous_page:
            raise RuntimeError("A paginação do Navidrome retornou a mesma página")
        previous_page = identifiers
        for song in page:
            genres = [song.get("genre") or "", *(g.get("name", "") for g in song.get("genres") or [])]
            folder_parts = pathlib.PurePosixPath(song.get("path") or "").parts
            if song.get("isVideo") or "podcast" in (song.get("type"), song.get("mediaType")) or (
                "podcast" in {norm_text(genre) for genre in genres}
                or "podcasts" in {part.lower() for part in folder_parts[:-1]}
            ):
                continue
            album_id = urllib.parse.quote(str(song.get("albumId") or ""), safe="")
            if song.get("path"):
                paths[song["id"]] = song["path"]
            tracks[song["id"]] = {
                "id": f"library:{song['id']}",
                "title": song.get("title"), "artist": song.get("displayArtist") or song.get("artist"),
                "album": song.get("album"), "albumArtist": song.get("displayAlbumArtist") or song.get("albumArtist"),
                "year": song.get("year"), "genre": ", ".join(dict.fromkeys(filter(None, genres))),
                "duration": song.get("duration"), "number": song.get("track"), "disc": song.get("discNumber"),
                "composer": song.get("displayComposer"), "bpm": song.get("bpm") or None, "isrc": song.get("isrc"),
                "explicit": {"explicit": True, "clean": False}.get(song.get("explicitStatus")),
                "format": song.get("suffix"), "bitRate": song.get("bitRate"), "bitDepth": song.get("bitDepth"),
                "sampleRate": song.get("samplingRate"), "channels": song.get("channelCount"),
                **media_size(song.get("size"), song.get("duration"), song.get("bitRate")),
                "addedAt": song.get("created"),
                "audioUrl": f"/api/music/audio/{song['id']}" if NAVIDROME_ID.fullmatch(song["id"]) else None,
                "source": "Navidrome", "url": f"{NAVIDROME_PUBLIC}/app/#/album/{album_id}/show" if album_id else NAVIDROME_PUBLIC,
            }
        if len(page) < size:
            break
        offset += len(page)
    now = time.monotonic()
    with SONG_PATHS_LOCK:  # aquece o cache de caminhos: a 1a reproducao nao precisa consultar o Navidrome
        SONG_PATHS.clear()
        SONG_PATHS.update({song_id: (now, path) for song_id, path in paths.items()})
    return list(tracks.values())


def refresh_navidrome_tracks() -> list[dict[str, Any]]:
    global NAVIDROME_TRACKS_CACHE
    if NAVIDROME_TRACKS_REFRESHING.is_set():
        return NAVIDROME_TRACKS_CACHE[1]
    NAVIDROME_TRACKS_REFRESHING.set()
    try:
        tracks = load_navidrome_tracks()
        NAVIDROME_TRACKS_CACHE = (time.monotonic(), tracks)
        return tracks
    finally:
        NAVIDROME_TRACKS_REFRESHING.clear()


def fetch_navidrome_tracks() -> list[dict[str, Any]]:
    """Stale-while-revalidate: serve o ultimo resultado e atualiza em segundo plano."""
    timestamp, cached = NAVIDROME_TRACKS_CACHE
    if timestamp:
        if time.monotonic() - timestamp >= NAVIDROME_TRACKS_TTL and not NAVIDROME_TRACKS_REFRESHING.is_set():
            def background() -> None:
                try:
                    refresh_navidrome_tracks()
                except Exception:
                    pass
            threading.Thread(target=background, daemon=True).start()
        return cached
    with NAVIDROME_TRACKS_LOCK:  # so o primeiro request espera
        timestamp, cached = NAVIDROME_TRACKS_CACHE
        if timestamp:
            return cached
        return refresh_navidrome_tracks()


@lru_cache(maxsize=2)
def catalog_tracklists(_mtime_ns: int) -> dict[str, Any]:
    return load_json_file(TRACKLIST_FILE, {}).get("albums", {})


def curated_releases() -> tuple[dict, dict]:
    expected = {
        f"{item['id']}:{audit_covers.album_cache_key(item['artist'], raw)}": (item, raw)
        for item in load_catalog().get("items", [])
        for raw in (item.get("highlights") or [item["title"]])
    }
    indexed = catalog_tracklists(TRACKLIST_FILE.stat().st_mtime_ns) if TRACKLIST_FILE.exists() else {}
    return expected, {key: indexed[key] for key, (_, raw) in expected.items() if indexed.get(key, {}).get("raw") == raw}


def release_tracks(key: str, item: dict, album: dict) -> list[dict[str, Any]]:
    cover = urllib.parse.urlencode({"artist": item["artist"], "album": album["raw"], "v": 2})
    result = []
    for position, track in enumerate(album["tracks"], 1):
        identity = f"{track.get('disc') or 1}:{track.get('number') or position}:{norm_text(track['title'])}"
        digest = hashlib.sha256(f"{key}:{identity}".encode()).hexdigest()[:24]
        result.append({
            **track, "id": f"catalog:{key}:{digest}", "artist": track.get("artist") or album["artist"],
            "album": album["title"], "albumArtist": album["artist"], "year": album.get("year"),
            "genre": album.get("genre"), "label": album.get("label"), "editionDate": album.get("editionDate"),
            **media_size(None, track.get("duration"), 900),
            "source": album["source"], "url": album["url"], "coverUrl": f"/api/album-cover?{cover}",
        })
    return result


def file_stamp(path: pathlib.Path) -> int:
    try:
        return path.stat().st_mtime_ns
    except OSError:
        return 0


def list_tracks(query: dict[str, list[str]]) -> dict[str, Any]:
    """Resultado memoizado por consulta: ordenar/filtrar milhares de faixas a cada pagina era caro."""
    key = tuple(sorted((name, tuple(values)) for name, values in query.items()))
    stamp = (NAVIDROME_TRACKS_CACHE[0], file_stamp(TRACKLIST_FILE), file_stamp(CATALOG_FILE))
    with TRACK_PAGE_CACHE_LOCK:
        hit = TRACK_PAGE_CACHE.get(key)
    if hit and hit[0] == stamp:
        return hit[1]
    result = compute_track_page(query)
    stamp = (NAVIDROME_TRACKS_CACHE[0], file_stamp(TRACKLIST_FILE), file_stamp(CATALOG_FILE))
    with TRACK_PAGE_CACHE_LOCK:
        if len(TRACK_PAGE_CACHE) >= 96:
            TRACK_PAGE_CACHE.pop(next(iter(TRACK_PAGE_CACHE)))
        TRACK_PAGE_CACHE[key] = (stamp, result)
    return result


def compute_track_page(query: dict[str, list[str]]) -> dict[str, Any]:
    def param(key: str, default: str = "") -> str:
        return query.get(key, [default])[0]

    source = param("source", "catalog")
    if source not in ("catalog", "library"):
        raise ValueError("Origem inválida")
    terms = norm_text(param("q")[:250]).split()
    page_number = max(1, int(param("page", "1")))
    page_size = min(200, max(1, int(param("pageSize", "40"))))
    coverage = None
    release = None
    if source == "library":
        tracks = fetch_navidrome_tracks()
    else:
        expected, matches = curated_releases()
        coverage = {"resolved": len(matches), "total": len(expected)}
        if (item_id := param("item")) and (raw_album := param("album")):
            key = next((key for key, (item, raw) in expected.items() if item["id"] == item_id and raw == raw_album), "")
            release = matches.get(key)
            matches = {key: release} if release else {}
        tracks = [track for key, album in matches.items() for track in release_tracks(key, expected[key][0], album)]

    if terms:
        def matches_search(track: dict[str, Any]) -> bool:
            fields = ("title", "artist", "album", "albumArtist", "year", "genre", "composer")
            info = " ".join(str(track[field]) for field in fields if track.get(field))
            haystack = norm_text(info)
            return all(term in haystack for term in terms)
        tracks = [track for track in tracks if matches_search(track)]
    sort_fields = {
        "artist": ("artist", "album", "disc", "number", "title"),
        "title": ("title", "artist", "album", "disc", "number"),
        "album": ("album", "albumArtist", "disc", "number", "title"),
        "year": ("year", "artist", "album", "disc", "number"),
    }
    fields = sort_fields.get(param("sort"), sort_fields["artist"])
    def sort_key(track: dict[str, Any]) -> tuple:
        return tuple((track.get(field) or 0) if field in ("disc", "number")
                     else norm_text(str(track.get(field) or "")) for field in fields)

    ordered = sorted(tracks, key=sort_key)
    total = len(ordered)
    page_number = min(page_number, max(1, (total + page_size - 1) // page_size))
    start = (page_number - 1) * page_size
    return {
        "tracks": ordered[start:start + page_size], "total": total, "page": page_number, "pageSize": page_size,
        "coverage": coverage, "release": release["title"] if release else None,
    }


def resolve_playlist_track(track_id: str) -> dict:
    if track_id.startswith("library:"):
        tracks = fetch_navidrome_tracks()
    elif re.fullmatch(r"catalog:[a-z0-9-]+:[a-f0-9]{16}:[a-f0-9]{24}", track_id):
        key = track_id.removeprefix("catalog:").rsplit(":", 1)[0]
        expected, matches = curated_releases()
        tracks = release_tracks(key, expected[key][0], matches[key]) if key in matches else []
    else:
        raise ValueError("Faixa inválida.")
    track = next((track for track in tracks if track["id"] == track_id), None)
    if not track:
        raise LookupError("Faixa indisponível.")
    return track


def read_playlists() -> list[dict]:
    filename = PLAYLIST_FILE if PLAYLIST_FILE.exists() else PLAYLIST_DEFAULTS
    return json.loads(filename.read_text(encoding="utf-8"))


def playlist_track_with_size(track: dict) -> dict:
    bitrate = track.get("bitRate") or (900 if track["id"].startswith("catalog:") else None)
    size = media_size(track.get("sizeBytes"), track.get("duration"), bitrate)
    if track.get("sizeEstimated"):
        size["sizeEstimated"] = True
    return {**track, **size}


def playlist_summary(playlist: dict) -> dict:
    tracks = playlist["tracks"]
    covers = list(dict.fromkeys(t["coverUrl"] for t in tracks if t.get("coverUrl")))
    return {
        "id": playlist["id"], "name": playlist["name"], "description": playlist["description"],
        "count": len(tracks), "covers": covers[:4],
        **total_size([playlist_track_with_size(track) for track in tracks]),
        "duration": sum(t["duration"] for t in tracks) if tracks and all(t.get("duration") for t in tracks) else None,
    }


def get_playlists(playlist_id: str = "") -> dict:
    with PLAYLIST_LOCK:
        playlists = read_playlists()
    if not playlist_id:
        return {"playlists": [playlist_summary(playlist) for playlist in playlists]}
    playlist = next((playlist for playlist in playlists if playlist["id"] == playlist_id), None)
    if not playlist:
        raise LookupError("Playlist indisponível.")
    return {"playlist": {**playlist_summary(playlist), "tracks": [playlist_track_with_size(track) for track in playlist["tracks"]]}}


def update_playlist(body: dict) -> dict:
    action = body.get("action")
    if action not in ("create", "edit", "add", "remove", "move"):
        raise ValueError("Ação inválida.")
    if action in ("create", "edit"):
        name = body.get("name", "")
        description = body.get("description", "")
        if not isinstance(name, str) or not isinstance(description, str):
            raise ValueError("Informe um nome e uma descrição em texto.")
        name, description = name.strip(), description.strip()
        if not name or len(name) > 80 or len(description) > 240:
            raise ValueError("Informe um nome de até 80 caracteres e uma descrição de até 240.")
    track_id = str(body.get("trackId") or "")
    track = resolve_playlist_track(track_id) if action == "add" else None
    with PLAYLIST_LOCK:
        playlists = read_playlists()
        if action == "create":
            playlist = {"id": uuid.uuid4().hex, "name": name, "description": description, "tracks": []}
            playlists.append(playlist)
        else:
            playlist = next((playlist for playlist in playlists if playlist["id"] == body.get("id")), None)
            if not playlist:
                raise LookupError("Playlist indisponível.")
            tracks = playlist["tracks"]
            position = next((index for index, t in enumerate(tracks) if t["id"] == track_id), None)
            if action == "edit":
                playlist.update(name=name, description=description)
            elif action == "add" and position is None:
                tracks.append(track)
            elif action == "remove" and position is not None:
                tracks.pop(position)
            elif action == "move" and position is not None:
                direction = body.get("direction")
                if direction not in (-1, 1):
                    raise ValueError("Posição inválida.")
                target = position + direction
                if 0 <= target < len(tracks):
                    tracks[position], tracks[target] = tracks[target], tracks[position]
        atomic_write_json(PLAYLIST_FILE, playlists)
    return {"playlist": {**playlist_summary(playlist), "tracks": [playlist_track_with_size(track) for track in playlist["tracks"]]}}


def music_folders(onerror=None):
    for root, dirs, files in os.walk(MUSIC_DIR, onerror=onerror):
        if root == str(MUSIC_DIR):
            dirs[:] = [name for name in dirs if name.lower() not in {"podcasts", "playlists"}]
        yield pathlib.Path(root), [name for name in files if pathlib.Path(name).suffix.lower() in AUDIO_EXTS]


def storage_stats() -> dict[str, Any]:
    global TRACK_COUNT_CACHE
    try:
        disk = shutil.disk_usage(MUSIC_DIR)
    except OSError:
        return {"trackCount": None, "totalBytes": None, "freeBytes": None, "usedBytes": None}

    def raise_walk_error(error: OSError) -> None:
        raise error

    count = LAST_SCAN.get("localAudioFiles") if LAST_SCAN.get("scannedAt") else None
    if count is None:
        with TRACK_COUNT_LOCK:
            until, count = TRACK_COUNT_CACHE
            if time.monotonic() >= until:
                try:
                    count = sum(len(files) for _, files in music_folders(onerror=raise_walk_error))
                except OSError:
                    count = None
                TRACK_COUNT_CACHE = (time.monotonic() + TRACK_COUNT_TTL, count)
    return {"trackCount": count, "totalBytes": disk.total, "freeBytes": disk.free, "usedBytes": disk.used}


def server_pending_entries() -> list[dict[str, Any]]:
    """Itens no servidor que ainda nao estao na biblioteca: torrents no
    Transmission, pastas em /downloads e pastas aguardando import em /inbox."""
    entries: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()

    def add(source: str, name: str) -> None:
        norm = norm_text(name)
        if not norm or (source, norm) in seen:
            return
        seen.add((source, norm))
        entries.append({"source": source, "name": name, "norm": norm})

    if TRANSMISSION_RESUME_DIR.is_dir():
        for resume in TRANSMISSION_RESUME_DIR.glob("*.resume"):
            try:
                raw = resume.read_bytes()
            except OSError:
                continue
            m = re.search(rb"4:name(\d+):", raw)
            if m:
                n = int(m.group(1))
                add("transmission", raw[m.end():m.end() + n].decode("utf-8", "replace"))
    for base, source in ((DOWNLOADS_DIR, "downloads"), (DOWNLOADS_DIR / "incomplete", "transmission"), (INBOX_DIR, "inbox")):
        if not base.is_dir():
            continue
        try:
            children = list(base.iterdir())
        except OSError:
            continue
        for child in children:
            if child.name.startswith(".") or child.name in {"incomplete", "complete"}:
                continue
            add(source, child.name)
    return entries


def scan_library() -> dict[str, Any]:
    with SCAN_LOCK:
        catalog = load_catalog()
        items = catalog.get("items", [])

        # Disk stats
        disk_free_gb = 0.0
        disk_total_gb = 0.0
        try:
            disk = shutil.disk_usage(MUSIC_DIR if MUSIC_DIR.exists() else DATA_DIR)
            disk_free_gb = round(disk.free / (1024 ** 3), 1)
            disk_total_gb = round(disk.total / (1024 ** 3), 1)
        except OSError:
            pass

        # Scan local audio files under /music (excluding Podcasts)
        local_entries: list[dict[str, Any]] = []
        for root, audio_files in music_folders():
            if not audio_files:
                continue
            rel = root.relative_to(MUSIC_DIR)
            total_size = 0
            formats: set[str] = set()
            for filename in audio_files:
                track = root / filename
                try:
                    total_size += track.stat().st_size
                except OSError:
                    pass
                formats.add(track.suffix[1:].upper())
            local_entries.append({
                "relPath": str(rel),
                "norm": norm_text(str(rel)),
                "trackCount": len(audio_files),
                "sizeMb": round(total_size / (1024 ** 2), 1),
                "formats": sorted(formats),
            })

        # Query Navidrome albums
        nd_albums = fetch_navidrome_albums()
        nd_indexed = [
            {
                "id": a.get("id"),
                "name": a.get("name", ""),
                "artist": a.get("artist", ""),
                "year": a.get("year"),
                "songCount": a.get("songCount", 0),
                "normArtist": norm_text(a.get("artist", "")),
                "normName": norm_text(a.get("name", "")),
                "url": f"{NAVIDROME_PUBLIC}/app/#/album/{a.get('id')}/show",
            }
            for a in nd_albums
            if norm_text(a.get("genre", "")) != "podcast"
        ]

        pending_entries = server_pending_entries()
        by_item: dict[str, Any] = {}
        for item in items:
            # Match by artist tokens (primary artist name before '&' or '/')
            raw_artists = re.split(r"[,&/+]", item["artist"])
            artist_keys = [norm_text(a) for a in raw_artists if len(norm_text(a)) >= 3]
            if not artist_keys:
                artist_keys = [norm_text(item["artist"])]

            matched_folders = []
            for le in local_entries:
                if any(k in le["norm"] for k in artist_keys):
                    matched_folders.append(le)

            matched_nd = []
            for na in nd_indexed:
                if any(k in na["normArtist"] for k in artist_keys):
                    matched_nd.append(na)

            matched_pending = [
                {"source": pe["source"], "name": pe["name"]}
                for pe in pending_entries
                if any(k in pe["norm"] for k in artist_keys)
            ]

            if matched_folders or matched_nd or matched_pending:
                local_albums = match_item_albums(item, matched_nd, matched_folders, matched_pending)
            else:
                local_albums = {}

            if matched_folders or matched_nd:
                formats = sorted({fmt for f in matched_folders for fmt in f["formats"]})
                total_tracks = sum(f["trackCount"] for f in matched_folders) or sum(a["songCount"] for a in matched_nd)
                total_mb = round(sum(f["sizeMb"] for f in matched_folders), 1)
                by_item[item["id"]] = {
                    "present": True,
                    "folderCount": len(matched_folders),
                    "albumCount": len(matched_nd) or len(matched_folders),
                    "trackCount": total_tracks,
                    "sizeMb": total_mb,
                    "formats": formats or (["NAVIDROME"] if matched_nd else []),
                    "folders": [f["relPath"] for f in matched_folders[:40]],
                    "navidromeAlbums": matched_nd[:40],
                    "serverPending": matched_pending[:20],
                    "albums": local_albums,
                }
            elif matched_pending:
                by_item[item["id"]] = {
                    "present": False,
                    "folderCount": 0,
                    "albumCount": 0,
                    "trackCount": 0,
                    "sizeMb": 0,
                    "formats": [],
                    "folders": [],
                    "navidromeAlbums": [],
                    "serverPending": matched_pending[:20],
                    "albums": local_albums,
                }

        global LAST_SCAN
        LAST_SCAN = {
            "scannedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
            "scannedEpoch": time.time(),
            "serverPending": len(pending_entries),
            "diskFreeGb": disk_free_gb,
            "diskTotalGb": disk_total_gb,
            "byItem": by_item,
            "navidromeAlbums": len(nd_indexed),
            "localAudioFiles": sum(e["trackCount"] for e in local_entries),
        }
        FIRST_SCAN_DONE.set()
        return LAST_SCAN


def scan_loop() -> None:
    """Reescaneia em segundo plano: nenhum request espera pelo scan."""
    first = True
    while True:
        if not first:
            SCAN_WAKE.wait(SCAN_MAX_AGE_SECONDS)
            SCAN_WAKE.clear()
        first = False
        try:
            scan_library()
        except Exception as error:
            print(f"scan_library falhou: {error!r}", flush=True)
            FIRST_SCAN_DONE.set()
        try:
            refresh_navidrome_tracks()
        except Exception as error:
            print(f"navidrome tracks falhou: {error!r}", flush=True)


def enrich_metadata_worker(job: dict[str, Any]) -> None:
    try:
        update_job(job, detail="Executando auditoria estrita de capas (Deezer + iTunes + MusicBrainz)...")
        audit_covers.run_full_audit(CATALOG_FILE, DATA_DIR)
        audit = load_json_file(DATA_DIR / "cover_audit.json", {})
        s = audit.get("summary", {})
        update_job(
            job,
            status="done",
            detail=f"Auditoria concluída: {s.get('itemsVerified', 0)}/{s.get('itemsTotal', 0)} capas principais e {s.get('albumsVerified', 0)}/{s.get('albumsTotal', 0)} álbuns verificados.",
        )
    except Exception as exc:
        update_job(job, status="error", detail=str(exc))


def sync_lidarr_worker(job: dict[str, Any]) -> None:
    if not LIDARR_API_KEY:
        update_job(job, status="error", detail="LIDARR_API_KEY nao configurada.")
        return
    try:
        catalog = load_catalog()
        state = load_state().get("items", {})
        selected_items = [
            it for it in catalog.get("items", [])
            if state.get(it["id"], {}).get("selected", it.get("defaultSelected", False))
        ]

        def lidarr_api(method: str, path: str, payload: dict | None = None):
            data = json.dumps(payload).encode("utf-8") if payload is not None else None
            req = urllib.request.Request(
                f"{LIDARR_INTERNAL}/api/v1{path}",
                data=data,
                headers={"X-Api-Key": LIDARR_API_KEY, "Content-Type": "application/json"},
                method=method,
            )
            with urllib.request.urlopen(req, timeout=20) as r:
                return json.loads(r.read().decode("utf-8"))

        existing = lidarr_api("GET", "/artist")
        existing_ids = {a.get("foreignArtistId") for a in existing}

        artist_names: list[tuple[str, bool]] = []
        seen_names: set[str] = set()
        for it in selected_items:
            parts = [p.strip() for p in re.split(r"[,&/+]", it["artist"]) if p.strip()]
            primary = it["artist"] if it["kind"] == "Discografia" else parts[0]
            key = norm_text(primary)
            if key and key not in seen_names:
                seen_names.add(key)
                artist_names.append((primary, it["kind"] == "Discografia"))

        added = 0
        for idx, (aname, mon_all) in enumerate(artist_names, start=1):
            update_job(job, detail=f"Lidarr ({idx}/{len(artist_names)}): {aname}")
            try:
                res = lidarr_api("GET", "/artist/lookup?term=" + urllib.parse.quote(aname))
                if not res:
                    continue
                pick = res[0]
                fid = pick.get("foreignArtistId")
                if not fid or fid in existing_ids:
                    continue
                lidarr_api("POST", "/artist", {
                    "artistName": pick["artistName"],
                    "foreignArtistId": fid,
                    "qualityProfileId": 2,
                    "metadataProfileId": 1,
                    "rootFolderPath": "/music",
                    "monitored": mon_all,
                    "monitorNewItems": "all" if mon_all else "none",
                    "addOptions": {"monitor": "all" if mon_all else "none", "searchForMissingAlbums": False},
                })
                existing_ids.add(fid)
                added += 1
            except Exception:
                pass
        update_job(job, status="done", detail=f"Lidarr sincronizado: {added} novos artistas cadastrados em perfil Lossless.")
    except Exception as exc:
        update_job(job, status="error", detail=str(exc))


def direct_download_worker(url: str, folder_name: str, item_id: str | None, job: dict[str, Any],
                           album_key: str | None = None) -> None:
    def mark(status: str) -> None:
        if item_id and album_key:
            update_album_state(item_id, album_key, {"status": status})
        elif item_id:
            update_item_state(item_id, {"status": status})

    try:
        parsed = validate_public_url(url)
        raw_name = pathlib.Path(urllib.parse.unquote(parsed.path)).name or "album.zip"
        fname = safe_name(raw_name, "album.bin")
        is_zip = fname.lower().endswith(".zip")
        mark("baixando")

        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        if is_zip:
            zip_dest = INBOX_DIR / f".dl_{uuid.uuid4().hex[:6]}_{fname}"
            tmp_path = zip_dest.with_suffix(".part")
            with urllib.request.urlopen(req, timeout=90) as resp, open(tmp_path, "wb") as out:
                copy_with_progress(resp, out, job, "ZIP")
            tmp_path.replace(zip_dest)
            update_job(job, detail="Extraindo arquivos lossless...")
            target_dir = INBOX_DIR / safe_name(folder_name or zip_dest.stem, "album")
            count = safe_extract_zip(zip_dest, target_dir)
            zip_dest.unlink(missing_ok=True)
            trigger_import()
            detail = f"ZIP extraido ({count} arquivos) → Beets + Navidrome acionados!"
        else:
            target_dir = INBOX_DIR / safe_name(folder_name or "direct", "direct")
            target_dir.mkdir(parents=True, exist_ok=True)
            dest = target_dir / fname
            tmp_path = dest.with_suffix(dest.suffix + ".part")
            with urllib.request.urlopen(req, timeout=90) as resp, open(tmp_path, "wb") as out:
                copy_with_progress(resp, out, job, fname)
            tmp_path.replace(dest)
            trigger_import()
            detail = f"{fname} salvo → Beets + Navidrome acionados!"
        # Pedido por álbum: segue "baixando" até o scan encontrar os arquivos importados
        # (o catálogo troca para "No servidor" quando o álbum aparece na biblioteca).
        if not album_key:
            mark("salvo")
        update_job(job, status="done", detail=detail)
    except Exception as exc:
        if album_key:
            mark("a_baixar")
        update_job(job, status="error", detail=str(exc))


APP_ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "application/javascript; charset=utf-8"),
    "/offline.js": ("offline.js", "application/javascript; charset=utf-8"),
    "/sw.js": ("sw.js", "application/javascript; charset=utf-8"),
    "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json; charset=utf-8"),
    "/favicon.ico": ("favicon.ico", "image/x-icon"),
    **{f"/icons/discoteca-{size}.png": (f"icons/discoteca-{size}.png", "image/png")
       for size in ("180", "192", "512", "maskable")},
    **{f"/scenery/{scene}.{ext}": (f"scenery/{scene}.{ext}", mime)
       for scene in ("horizonte", "aurora", "atlantico", "metropole", "jardim", "cobre", "sintonia", "orbita")
       for ext, mime in (("svg", "image/svg+xml"), ("png", "image/png"))},
}
MUSIC_AUDIO_PREFIX = "/api/music/audio/"
MUSIC_STREAM_PREFIX = "/api/music/stream/"
PODCAST_AUDIO_PREFIX = "/api/podcasts/audio/"
NAVIDROME_ID = re.compile(r"[a-zA-Z0-9_-]{1,128}")
MUSIC_MIME_TYPES = {
    ".flac": "audio/flac", ".alac": "audio/mp4", ".wav": "audio/wav", ".aiff": "audio/aiff",
    **AUDIO_TYPES,
}


def navidrome_song_path(song_id: str) -> str | None:
    now = time.monotonic()
    with SONG_PATHS_LOCK:
        hit = SONG_PATHS.get(song_id)
    if hit and now - hit[0] < SONG_PATHS_TTL:
        return hit[1]
    query = urllib.parse.urlencode({
        "id": song_id, "u": AUTH_USER, "p": f"enc:{AUTH_PASS.encode('utf-8').hex()}",
        "v": "1.16.1", "c": "HomelabDiscoteca", "f": "json",
    })
    request = urllib.request.Request(f"{NAVIDROME_INTERNAL}/rest/getSong.view?{query}", headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=8) as response:
        song = json.load(response).get("subsonic-response", {}).get("song") or {}
    raw_path = song.get("path")
    if song.get("id") != song_id or song.get("isVideo") or not isinstance(raw_path, str) or not raw_path:
        return None
    with SONG_PATHS_LOCK:
        if len(SONG_PATHS) > 20000:
            SONG_PATHS.clear()
        SONG_PATHS[song_id] = (now, raw_path)
    return raw_path


def library_audio_path(song_id: str) -> pathlib.Path | None:
    if not AUTH_PASS or not NAVIDROME_ID.fullmatch(song_id):
        return None
    raw_path = navidrome_song_path(song_id)
    if not raw_path:
        return None
    path = pathlib.Path(raw_path)
    if path.is_absolute() and path.is_relative_to("/music"):
        path = path.relative_to("/music")
    if path.is_absolute() or ".." in path.parts:
        return None
    file = (MUSIC_DIR / path).resolve()
    if not file.is_relative_to(MUSIC_DIR) or file.suffix.lower() not in MUSIC_MIME_TYPES:
        return None
    if file.relative_to(MUSIC_DIR).parts[0].casefold() in {"podcasts", "playlists"}:
        return None
    return file


class TranscodeJob:
    """Transcodificacao em andamento: o Navidrome gera a faixa uma vez, vira arquivo e passa a aceitar Range."""

    def __init__(self, part: pathlib.Path) -> None:
        self.part = part
        self.done = threading.Event()
        self.ok = False
        self.written = 0
        self.cond = threading.Condition()


def navidrome_stream_url(song_id: str, fmt: str, bitrate: int | None) -> str:
    params = {
        "id": song_id, "u": AUTH_USER, "p": f"enc:{AUTH_PASS.encode('utf-8').hex()}",
        "v": "1.16.1", "c": "HomelabDiscoteca", "f": "json", "format": fmt,
        # sem isto o Navidrome so responde depois de transcodificar a faixa inteira (segundos de espera)
        "estimateContentLength": "true",
    }
    if bitrate:
        params["maxBitRate"] = str(bitrate)
    return f"{NAVIDROME_INTERNAL}/rest/stream.view?{urllib.parse.urlencode(params)}"


def prune_transcode_cache() -> None:
    try:
        files = [(entry.stat().st_mtime, entry.stat().st_size, entry) for entry in TRANSCODE_DIR.iterdir() if entry.is_file()]
    except OSError:
        return
    now = time.time()
    for mtime, _, entry in files:
        if entry.name.endswith(".part") and now - mtime > 3600:
            entry.unlink(missing_ok=True)
    finished = sorted((item for item in files if not item[2].name.endswith(".part")), key=lambda item: item[0])
    total = sum(item[1] for item in finished)
    while finished and total > TRANSCODE_MAX_BYTES:
        _, size, entry = finished.pop(0)
        entry.unlink(missing_ok=True)
        total -= size


def run_transcode(job: TranscodeJob, final: pathlib.Path, url: str) -> None:
    try:
        with TRANSCODE_SLOTS:  # no maximo 2 transcodificacoes simultaneas (o Navidrome ja divide CPU com o Beets)
            prune_transcode_cache()
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=30) as upstream, open(job.part, "wb") as out:
                if upstream.headers.get("Content-Type", "").startswith(("application/json", "text/")):
                    raise RuntimeError("Navidrome recusou a faixa")
                expected = int(upstream.headers.get("Content-Length") or 0)  # so uma estimativa (>= tamanho real)
                while chunk := upstream.read(64 * 1024):
                    out.write(chunk)
                    out.flush()
                    with job.cond:
                        job.written += len(chunk)
                        job.cond.notify_all()
            if job.written < 1024 or (expected and job.written < expected * 0.9):
                raise RuntimeError(f"transcodificacao incompleta ({job.written} de ~{expected} bytes)")
            job.part.replace(final)
            job.ok = True
    except Exception as error:
        print(f"transcodificacao falhou ({final.name}): {error!r}", flush=True)
        job.part.unlink(missing_ok=True)
    finally:
        job.done.set()
        with job.cond:
            job.cond.notify_all()
        with TRANSCODE_LOCK:
            TRANSCODE_JOBS.pop(final.name, None)


def start_transcode(song_id: str, fmt: str, bitrate: int | None) -> tuple[pathlib.Path, TranscodeJob | None]:
    suffix, _ = TRANSCODE_TYPES[fmt]
    final = TRANSCODE_DIR / f"{song_id}.{fmt}{bitrate or 0}{suffix}"
    try:
        if final.stat().st_size > 1024:
            os.utime(final)  # LRU
            return final, None
    except OSError:
        pass
    with TRANSCODE_LOCK:
        job = TRANSCODE_JOBS.get(final.name)
        if job is None:
            TRANSCODE_DIR.mkdir(parents=True, exist_ok=True)
            job = TranscodeJob(final.with_name(f"{final.name}.{uuid.uuid4().hex[:6]}.part"))
            TRANSCODE_JOBS[final.name] = job
            threading.Thread(target=run_transcode, args=(job, final, navidrome_stream_url(song_id, fmt, bitrate)), daemon=True).start()
    return final, job


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    request_queue_size = 256  # o padrao (5) derruba conexoes quando o app pede dezenas de capas de uma vez

    def handle_error(self, request, client_address) -> None:
        # celular que fecha a aba / aborta imagem: nao e erro do servidor, so ruido no log
        if isinstance(sys.exc_info()[1], (BrokenPipeError, ConnectionResetError, TimeoutError)):
            return
        super().handle_error(request, client_address)


COMPRESSIBLE_MIN = 1400
GZIP_CACHE: dict[tuple, bytes] = {}
STREAM_FORMATS = {"raw", "opus", "mp3", "aac"}
CATALOG_BODY: dict[str, Any] = {"key": None}
CATALOG_BODY_LOCK = threading.Lock()


def is_compressible(content_type: str) -> bool:
    return content_type.startswith("text/") or any(
        marker in content_type for marker in ("javascript", "json", "svg", "manifest"))


def make_etag(*parts: Any) -> str:
    return 'W/"' + hashlib.blake2b("|".join(str(part) for part in parts).encode(), digest_size=10).hexdigest() + '"'


def gzip_bytes(body: bytes) -> bytes:
    return gzip.compress(body, compresslevel=6, mtime=0)


def stamp(path: pathlib.Path) -> int:
    try:
        return path.stat().st_mtime_ns
    except OSError:
        return 0


def thumb_for(kind: str, original: pathlib.Path, width: str) -> pathlib.Path:
    """Miniatura gerada por make_thumbs.sh (o container so tem a stdlib); sem ela, serve o original."""
    if not width.isdigit():
        return original
    wanted = int(width)
    size = next((w for w in THUMB_WIDTHS if w >= wanted), None)
    if size is None:
        return original
    candidate = THUMBS_DIR / str(size) / kind / original.name
    return candidate if candidate.is_file() and candidate.stat().st_mtime >= original.stat().st_mtime else original


def build_catalog_body(scan: dict[str, Any], jobs: list[dict[str, Any]]) -> tuple[bytes, bytes, str]:
    """Corpo de /api/catalog. A parte pesada (itens) so e refeita quando algum insumo muda."""
    import_log_file = INBOX_DIR / ".import-status.log"
    key = (
        scan.get("scannedEpoch"), stamp(CATALOG_FILE), stamp(STATE_FILE), stamp(META_CACHE_FILE),
        stamp(TRACKLIST_FILE), stamp(COVERS_DIR), stamp(import_log_file),
        json.dumps(jobs, sort_keys=True, ensure_ascii=False),
    )
    with CATALOG_BODY_LOCK:
        if CATALOG_BODY["key"] == key:
            return CATALOG_BODY["body"], CATALOG_BODY["gz"], CATALOG_BODY["etag"]
    catalog = load_catalog()
    state = load_state().get("items", {})
    meta_cache = load_json_file(META_CACHE_FILE, {})
    expected, releases = curated_releases()
    album_sizes = {}
    for release_key, release in releases.items():
        item, raw = expected[release_key]
        tracks = release["tracks"]
        size = total_size([media_size(None, track.get("duration"), 900) for track in tracks])
        album_sizes.setdefault(item["id"], {})[raw] = {**size, "trackCount": len(tracks)}
    by_item = scan.get("byItem", {})
    merged = []
    for it in catalog.get("items", []):
        iid = it["id"]
        st = state.get(iid, {})
        file_info = by_item.get(iid)
        meta = meta_cache.get(iid, {})
        cover_file = COVERS_DIR / f"{iid}.jpg"
        cover_stamp = stamp(cover_file)
        has_cover = bool(cover_stamp)
        effective_status = st.get("status")
        if not effective_status:
            if file_info and file_info.get("present"):
                effective_status = "salvo"
            elif file_info and file_info.get("serverPending"):
                effective_status = "baixando"
            else:
                effective_status = "a_baixar"
        merged.append({
            **it,
            "selected": st.get("selected", it.get("defaultSelected", False)),
            "status": effective_status,
            "notes": st.get("notes", ""),
            "albumStates": st.get("albums", {}),
            "albumSizes": album_sizes.get(iid, {}),
            "hasCover": has_cover,
            "coverUrl": f"/covers/{iid}.jpg?v={cover_stamp // 1_000_000_000}" if has_cover else None,
            "metadata": meta,
            "localFiles": file_info or {"present": False, "albumCount": 0, "trackCount": 0, "sizeMb": 0, "formats": [], "folders": [], "navidromeAlbums": [], "serverPending": [], "albums": {}},
        })
    import_log = import_log_file.read_text(encoding="utf-8", errors="replace")[-3500:] if import_log_file.exists() else ""
    body = json.dumps({
        "title": catalog.get("title", "Discoteca do Homelab"),
        "updatedAt": catalog.get("updatedAt"),
        "navidromeUrl": NAVIDROME_PUBLIC,
        "scan": {
            "scannedAt": scan.get("scannedAt"),
            "diskFreeGb": scan.get("diskFreeGb", 0.0),
            "diskTotalGb": scan.get("diskTotalGb", 0.0),
            "navidromeAlbums": scan.get("navidromeAlbums", 0),
            "localAudioFiles": scan.get("localAudioFiles", 0),
            "serverPending": scan.get("serverPending", 0),
        },
        "jobs": jobs,
        "importLog": import_log,
        "items": merged,
    }, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    gz = gzip_bytes(body)
    etag = make_etag("catalog", hashlib.blake2b(body, digest_size=12).hexdigest())
    with CATALOG_BODY_LOCK:
        CATALOG_BODY.update(key=key, body=body, gz=gz, etag=etag)
    return body, gz, etag


class DiscotecaHandler(http.server.BaseHTTPRequestHandler):
    timeout = 60  # sockets parados nao seguram threads para sempre (audio/uploads ajustam)

    def log_message(self, fmt: str, *args: Any) -> None:
        return

    # ---- respostas com ETag/304/gzip -------------------------------------------------
    def wants_gzip(self) -> bool:
        return "gzip" in self.headers.get("Accept-Encoding", "").lower()

    def not_modified(self, etag: str) -> bool:
        header = self.headers.get("If-None-Match")
        if not header:
            return False
        tags = {tag.strip().removeprefix("W/") for tag in header.split(",")}
        return "*" in tags or etag.removeprefix("W/") in tags

    def respond(self, code: int, body: bytes, content_type: str, cache: str, *, etag: str | None = None,
                gz: bytes | None = None, write_body: bool = True, extra: dict[str, str] | None = None) -> None:
        if etag and code == 200 and self.not_modified(etag):
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache)
            if gz is not None:
                self.send_header("Vary", "Accept-Encoding")
            self.end_headers()
            return
        use_gz = gz is not None and self.wants_gzip()
        payload = gz if use_gz else body
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", cache)
        if etag:
            self.send_header("ETag", etag)
        if gz is not None:
            self.send_header("Vary", "Accept-Encoding")
        if use_gz:
            self.send_header("Content-Encoding", "gzip")
        for name, value in (extra or {}).items():
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if write_body:
            try:
                self.wfile.write(payload)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def send_empty(self, code: int, cache: str = "no-store") -> None:
        self.send_response(code)
        self.send_header("Cache-Control", cache)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def send_unauthorized(self) -> None:
        self.send_response(401)
        self.send_header("WWW-Authenticate", 'Basic realm="Discoteca do Homelab"')
        self.send_header("Content-Length", "0")
        self.end_headers()

    def check_auth(self) -> bool:
        if not REQUIRE_AUTH or not AUTH_PASS:
            return True
        header = self.headers.get("Authorization", "")
        if not header.startswith("Basic "):
            self.send_unauthorized()
            return False
        try:
            decoded = base64.b64decode(header[6:]).decode("utf-8")
            user, pwd = decoded.split(":", 1)
            ok = hmac.compare_digest(user, AUTH_USER) and hmac.compare_digest(pwd, AUTH_PASS)
        except Exception:
            ok = False
        if not ok:
            self.send_unauthorized()
            return False
        return True

    def send_json(self, code: int, payload: Any) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        gz = gzip_bytes(body) if len(body) > COMPRESSIBLE_MIN else None
        if code == 200 and self.command in ("GET", "HEAD"):
            # revalida sempre, mas responde 304 (sem corpo) quando nada mudou
            self.respond(code, body, "application/json; charset=utf-8", "private, no-cache",
                         etag=make_etag("json", hashlib.blake2b(body, digest_size=12).hexdigest()), gz=gz)
        else:
            self.respond(code, body, "application/json; charset=utf-8", "no-store", gz=gz)

    def serve_file(self, path: pathlib.Path, ctype: str, cache: str = "no-store", write_body: bool = True) -> None:
        try:
            info = path.stat()
        except OSError:
            self.send_empty(404, "public, max-age=120")
            return
        if not path.is_file():
            self.send_empty(404, "public, max-age=120")
            return
        etag = make_etag("file", info.st_mtime_ns, info.st_size)
        if self.not_modified(etag):
            self.respond(200, b"", ctype, cache, etag=etag, gz=b"" if is_compressible(ctype) else None)
            return
        data = path.read_bytes()
        gz = None
        if is_compressible(ctype) and len(data) > COMPRESSIBLE_MIN:
            cache_key = (str(path), info.st_mtime_ns, info.st_size)
            gz = GZIP_CACHE.get(cache_key)
            if gz is None:
                if len(GZIP_CACHE) > 64:
                    GZIP_CACHE.clear()
                gz = GZIP_CACHE[cache_key] = gzip_bytes(data)
        self.respond(200, data, ctype, cache, etag=etag, gz=gz, write_body=write_body)

    def asset_cache(self, path: str, query: str) -> str:
        """Assets com ?v= nunca mudam (a versao muda junto); o resto revalida com ETag."""
        if path not in ("/", "/index.html", "/sw.js", "/manifest.webmanifest") and "v" in urllib.parse.parse_qs(query):
            return IMMUTABLE
        return "no-cache"

    def serve_podcast_audio(self, route: str, write_body: bool) -> None:
        parts = route.removeprefix(PODCAST_AUDIO_PREFIX).split("/")
        if len(parts) != 2 or parts[0] not in SHOWS or not EPISODE_ID.fullmatch(parts[1]):
            self.send_error(404)
            return
        show, episode_id = parts
        file = PODCASTS.files(show).get(episode_id)
        if file is None or PODCASTS.episode(show, episode_id) is None:
            self.send_error(404)
            return
        self.serve_audio(file, AUDIO_TYPES[file.suffix.lower()], write_body)

    def serve_library_audio(self, route: str, write_body: bool) -> None:
        song_id = route.removeprefix(MUSIC_AUDIO_PREFIX)
        file = None
        for attempt in (0, 1):
            try:
                file = library_audio_path(song_id)
            except (OSError, ValueError):
                self.send_error(503)
                return
            if file is None or file.is_file():
                break
            # caminho em cache envelhecido (ex.: Beets reorganizou a pasta): consulta o Navidrome de novo
            with SONG_PATHS_LOCK:
                SONG_PATHS.pop(song_id, None)
        if file is None or not file.is_file():
            if file is not None and NAVIDROME_ID.fullmatch(song_id):
                self.serve_navidrome_stream(song_id, "raw", None, write_body)  # o proprio Navidrome acha o arquivo
                return
            self.send_error(404)
            return
        self.serve_audio(file, MUSIC_MIME_TYPES[file.suffix.lower()], write_body)

    def serve_stream_route(self, route: str, query: str, write_body: bool) -> None:
        """Reproducao com transcodificacao do Navidrome (rede movel): /api/music/stream/<id>?format=opus&maxBitRate=192."""
        song_id = route.removeprefix(MUSIC_STREAM_PREFIX)
        args = urllib.parse.parse_qs(query)
        fmt = (args.get("format") or ["opus"])[0]
        rate = (args.get("maxBitRate") or [""])[0]
        if not NAVIDROME_ID.fullmatch(song_id) or fmt not in STREAM_FORMATS or (rate and not rate.isdigit()):
            self.send_error(400)
            return
        bitrate = min(320, max(32, int(rate))) if rate else None
        if fmt == "raw":
            self.serve_navidrome_stream(song_id, "raw", None, write_body)
        else:
            self.serve_transcoded(song_id, fmt, bitrate, write_body)

    def serve_transcoded(self, song_id: str, fmt: str, bitrate: int | None, write_body: bool) -> None:
        if not AUTH_PASS:
            self.send_error(503)
            return
        final, job = start_transcode(song_id, fmt, bitrate)
        content_type = TRANSCODE_TYPES[fmt][1]
        if job is None or (job.done.is_set() and job.ok):  # pronto: arquivo normal, com tamanho exato e Range
            self.serve_audio(final, content_type, write_body)
            return
        request_range = (self.headers.get("Range") or "").strip()
        if request_range and request_range != "bytes=0-":
            # seek tardio durante a transcodificacao: espera terminar (segundos) e responde exato
            self.connection.settimeout(600)
            job.done.wait(120)
            if final.is_file():
                self.serve_audio(final, content_type, write_body)
            else:
                self.send_error(502)
            return
        # primeira reproducao: entrega os bytes conforme o arquivo cresce, sem tamanho previo
        with job.cond:
            job.cond.wait_for(lambda: job.written > 0 or job.done.is_set(), timeout=30)
        if not job.written and not job.ok:
            self.send_error(502)
            return
        self.connection.settimeout(600)
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Accept-Ranges", "none")
        self.send_header("Cache-Control", "private, no-store")
        self.end_headers()
        if not write_body:
            return
        try:
            try:
                reader = open(job.part, "rb")
            except FileNotFoundError:  # terminou entre uma checagem e outra
                reader = open(final, "rb")
            with reader:
                while True:
                    chunk = reader.read(128 * 1024)
                    if chunk:
                        self.wfile.write(chunk)
                        continue
                    if job.done.is_set():
                        tail = reader.read()
                        if tail:
                            self.wfile.write(tail)
                        break
                    with job.cond:
                        job.cond.wait(0.25)
        except (BrokenPipeError, ConnectionResetError, TimeoutError, OSError):
            pass

    def serve_navidrome_stream(self, song_id: str, fmt: str, bitrate: int | None, write_body: bool) -> None:
        """Proxy do original (format=raw) pelo Navidrome, com Range: usado quando o arquivo local nao e achado."""
        if not AUTH_PASS:
            self.send_error(503)
            return
        headers = {"User-Agent": USER_AGENT}
        request_range = self.headers.get("Range")
        if request_range and re.fullmatch(r"bytes=(?:[0-9]+-[0-9]*|-[0-9]+)", request_range):
            headers["Range"] = request_range
        try:
            upstream = urllib.request.urlopen(
                urllib.request.Request(navidrome_stream_url(song_id, fmt, bitrate), headers=headers), timeout=25)
        except urllib.error.HTTPError as error:
            error.close()
            self.send_error(416 if error.code == 416 else 502)
            return
        except (urllib.error.URLError, OSError):
            self.send_error(502)
            return
        with upstream:
            if upstream.headers.get("Content-Type", "").startswith(("application/json", "text/")):
                self.send_error(404)  # o Subsonic responde erros em JSON/XML com status 200
                return
            self.connection.settimeout(600)
            self.send_response(upstream.status)
            for name in ("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"):
                value = upstream.headers.get(name)
                if value:
                    self.send_header(name, value)
            self.send_header("Cache-Control", "private, max-age=3600")
            self.end_headers()
            if not write_body:
                return
            try:
                shutil.copyfileobj(upstream, self.wfile, 128 * 1024)
            except (BrokenPipeError, ConnectionResetError, TimeoutError, OSError):
                pass

    def serve_audio(self, file: pathlib.Path, content_type: str, write_body: bool) -> None:
        try:
            audio = file.open("rb")
        except (FileNotFoundError, IsADirectoryError):
            self.send_error(404)
            return
        with audio:
            info = os.fstat(audio.fileno())
            size = info.st_size
            self.connection.settimeout(600)  # tocar pausado nao pode derrubar a conexao em 60 s
            first, last = 0, size - 1
            request_range = self.headers.get("Range")
            if request_range:
                match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", request_range)
                if match and match[1]:
                    first = int(match[1])
                    if match[2]:
                        last = min(last, int(match[2]))
                elif match and match[2] and int(match[2]) > 0:
                    first = max(0, size - int(match[2]))
                else:
                    first = size
                if first > last:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
            self.send_response(206 if request_range else 200)
            self.send_header("Content-Type", content_type)
            self.send_header("Accept-Ranges", "bytes")
            remaining = last - first + 1
            self.send_header("Content-Length", str(remaining))
            self.send_header("Cache-Control", "private, max-age=3600")
            self.send_header("ETag", f'"{info.st_mtime_ns:x}-{size:x}"')
            self.send_header("Last-Modified", self.date_time_string(int(info.st_mtime)))
            if request_range:
                self.send_header("Content-Range", f"bytes {first}-{last}/{size}")
            if urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("download") == ["1"]:
                quoted = urllib.parse.quote(file.name, safe="")
                self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quoted}")
            self.end_headers()
            if not write_body:
                return
            audio.seek(first)
            try:
                while remaining:
                    chunk = audio.read(min(remaining, 256 * 1024))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def do_HEAD(self) -> None:
        if PAIRING.handle(self):
            return
        if not self.check_auth():
            return
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if route := APP_ASSETS.get(path):
            self.serve_file(STATIC_DIR / route[0], route[1], self.asset_cache(path, parsed.query), write_body=False)
            return
        if path.startswith(PODCAST_AUDIO_PREFIX):
            self.serve_podcast_audio(path, write_body=False)
            return
        if path.startswith(MUSIC_AUDIO_PREFIX):
            self.serve_library_audio(path, write_body=False)
            return
        if path.startswith(MUSIC_STREAM_PREFIX):
            self.serve_stream_route(path, parsed.query, write_body=False)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        if PAIRING.handle(self):
            return
        # healthPath do contrato da Suite: responde sem autenticação para sondas e para o Lobby.
        if urllib.parse.urlparse(self.path).path == "/healthz":
            self.send_json(200, {"ok": True})
            return
        if not self.check_auth():
            return
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if route := APP_ASSETS.get(path):
            self.serve_file(STATIC_DIR / route[0], route[1], self.asset_cache(path, parsed.query))
            return
        if path.startswith(MUSIC_AUDIO_PREFIX):
            self.serve_library_audio(path, write_body=True)
            return
        if path.startswith(MUSIC_STREAM_PREFIX):
            self.serve_stream_route(path, parsed.query, write_body=True)
            return
        if re.fullmatch(r"/radio-covers/[a-z0-9-]+\.jpg", path):
            self.serve_file(STATIC_DIR / path.lstrip("/"), "image/jpeg", cache="public, max-age=604800")
            return
        if path.startswith("/covers/"):
            qs = urllib.parse.parse_qs(parsed.query)
            original = COVERS_DIR / safe_name(pathlib.Path(path).name, "x.jpg")
            cache = IMMUTABLE if "v" in qs else "public, max-age=86400"
            self.serve_file(thumb_for("covers", original, (qs.get("w") or [""])[0]) if original.is_file() else original,
                            "image/jpeg", cache=cache)
            return

        if path == "/api/health":
            self.send_json(200, {"ok": True})
            return

        if path == "/api/storage":
            self.send_json(200, storage_stats())
            return

        if path == "/api/playlists":
            qs = urllib.parse.parse_qs(parsed.query)
            try:
                self.send_json(200, get_playlists(qs.get("id", [""])[0]))
            except LookupError as error:
                self.send_json(404, {"error": str(error)})
            except (OSError, ValueError):
                self.send_json(503, {"error": "As playlists estão indisponíveis."})
            return

        if path == "/api/tracks":
            try:
                self.send_json(200, list_tracks(urllib.parse.parse_qs(parsed.query)))
            except ValueError:
                self.send_json(400, {"error": "Filtros inválidos"})
            except (OSError, RuntimeError):
                self.send_json(503, {"error": "Biblioteca de músicas indisponível"})
            return

        if path == "/api/catalog":
            # nunca escaneia dentro do request: serve o ultimo resultado (a thread de fundo atualiza)
            FIRST_SCAN_DONE.wait(30)
            with JOBS_LOCK:
                jobs_copy = list(JOBS)
            body, gz, etag = build_catalog_body(LAST_SCAN, jobs_copy)
            self.respond(200, body, "application/json; charset=utf-8", "private, no-cache", etag=etag, gz=gz)
            return

        if path == "/api/jobs":
            log_file = INBOX_DIR / ".import-status.log"
            import_log = log_file.read_text(encoding="utf-8", errors="replace")[-3500:] if log_file.exists() else ""
            with JOBS_LOCK:
                jobs_copy = list(JOBS)
            self.send_json(200, {"jobs": jobs_copy, "importLog": import_log})
            return

        if path == "/api/radios":
            self.send_json(200, {"radios": fetch_navidrome_radios()})
            return

        if path == "/api/podcasts":
            self.send_json(200, PODCASTS.catalog())
            return

        if path.startswith(PODCAST_AUDIO_PREFIX):
            self.serve_podcast_audio(path, write_body=True)
            return

        if path == "/api/album-cover":
            qs = urllib.parse.parse_qs(parsed.query)
            artist = (qs.get("artist") or [""])[0].strip()
            album = (qs.get("album") or [""])[0].strip()
            img_path = fetch_or_cache_album_cover(artist, album) if (artist and album) else None
            if img_path and img_path.exists():
                cache = IMMUTABLE if "v" in qs else "public, max-age=604800"
                self.serve_file(thumb_for("album", img_path, (qs.get("w") or [""])[0]), "image/jpeg", cache=cache)
            else:
                self.send_empty(404, "public, max-age=300")
            return

        if path == "/api/preview":
            qs = urllib.parse.parse_qs(parsed.query)
            item_id = (qs.get("id") or [""])[0].strip()
            artist = (qs.get("artist") or [""])[0].strip()
            album = (qs.get("album") or [""])[0].strip()
            if artist and album:
                self.send_json(200, fetch_preview_by_query(artist, album))
            else:
                self.send_json(200, fetch_preview_for_item(item_id))
            return

        self.send_json(404, {"error": "not found"})

    def do_POST(self) -> None:
        if PAIRING.handle(self):
            return
        if not self.check_auth():
            return
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            self.send_json(400, {"error": "Tamanho da requisição inválido."})
            return

        if path == "/api/podcasts/download":
            if self.headers.get_content_type() != "application/json" or not 0 < length <= 2048:
                self.send_json(400, {"error": "Envie o programa e o episódio em JSON."})
                return
            try:
                body = json.loads(self.rfile.read(length))
                show = body.get("showId") if isinstance(body, dict) else None
                episode_id = body.get("episodeId") if isinstance(body, dict) else None
                if not isinstance(show, str) or not isinstance(episode_id, str):
                    raise ValueError
                job = PODCASTS.job_path(show, episode_id)
            except (ValueError, UnicodeError):
                self.send_json(400, {"error": "Programa ou episódio inválido."})
                return
            if PODCASTS.episode(show, episode_id) is None:
                self.send_json(404, {"error": "Episódio fora do catálogo."})
                return
            try:
                with PODCAST_QUEUE_LOCK:
                    if episode_id in PODCASTS.files(show):
                        self.send_json(200, {"status": "ready", "audioUrl": f"/api/podcasts/audio/{show}/{episode_id}"})
                        return
                    status = PODCASTS.state(show, episode_id)
                    if status not in {"queued", "downloading"}:
                        pending_count = PODCASTS.pending_count()
                        if pending_count >= 30:
                            self.send_json(429, {"error": "Fila cheia. Tente novamente em instantes."})
                            return
                        status = "queued"
                        write_json(job, {"status": status})
                self.send_json(202, {"status": status})
            except OSError:
                self.send_json(503, {"error": "Não foi possível enfileirar o episódio."})
            return

        if path == "/api/playlists":
            if self.headers.get_content_type() != "application/json" or not 0 < length <= 8192:
                self.send_json(400, {"error": "Envie os dados da playlist em JSON."})
                return
            try:
                body = json.loads(self.rfile.read(length))
                if not isinstance(body, dict):
                    raise ValueError("Dados inválidos.")
                self.send_json(201 if body.get("action") == "create" else 200, update_playlist(body))
            except json.JSONDecodeError:
                self.send_json(400, {"error": "JSON inválido."})
            except ValueError as error:
                self.send_json(400, {"error": str(error)})
            except LookupError as error:
                self.send_json(404, {"error": str(error)})
            except (OSError, RuntimeError):
                self.send_json(503, {"error": "Não foi possível salvar a playlist."})
            return

        if path == "/api/upload":
            qs = urllib.parse.parse_qs(parsed.query)
            filename = safe_name((qs.get("filename") or ["upload.flac"])[0], "upload.flac")
            folder = safe_name((qs.get("folder") or [""])[0], "") if (qs.get("folder") or [""])[0].strip() else ""
            item_id = (qs.get("itemId") or [""])[0].strip() or None
            target_dir = (INBOX_DIR / folder) if folder else INBOX_DIR
            target_dir.mkdir(parents=True, exist_ok=True)
            is_zip = filename.lower().endswith(".zip")
            dest = target_dir / (f".up_{uuid.uuid4().hex[:6]}_{filename}" if is_zip else filename)
            remaining = length
            with open(dest, "wb") as out:
                while remaining > 0:
                    chunk = self.rfile.read(min(remaining, 1024 * 256))
                    if not chunk:
                        break
                    out.write(chunk)
                    remaining -= len(chunk)
            if is_zip:
                extract_dir = INBOX_DIR / safe_name(folder or pathlib.Path(filename).stem, "album")
                count = safe_extract_zip(dest, extract_dir)
                dest.unlink(missing_ok=True)
                j = add_job("upload", f"{filename} ({count} arquivos)", item_id=item_id)
                update_job(j, status="done", detail=f"ZIP extraido ({count} arquivos) → Beets + Navidrome acionados!")
            else:
                j = add_job("upload", filename, item_id=item_id)
                update_job(j, status="done", detail=f"{filename} enviado → Beets + Navidrome acionados!")
            if item_id:
                update_item_state(item_id, {"status": "salvo"})
            trigger_import()
            self.send_json(200, {"ok": True})
            return

        body_bytes = self.rfile.read(length) if length > 0 else b"{}"
        try:
            body = json.loads(body_bytes.decode("utf-8"))
        except Exception:
            body = {}

        if path == "/api/item/state":
            item_id = str(body.get("id", "")).strip()
            if not item_id:
                self.send_json(400, {"error": "id obrigatorio"})
                return
            updated = update_item_state(item_id, body)
            self.send_json(200, {"ok": True, "state": updated})
            return

        if path == "/api/album/state":
            item_id = str(body.get("itemId", "")).strip()
            album_key = str(body.get("albumKey", "")).strip()
            if not item_id or not album_key:
                self.send_json(400, {"error": "itemId e albumKey obrigatorios"})
                return
            updated = update_album_state(item_id, album_key, body)
            self.send_json(200, {"ok": True, "state": updated})
            return

        if path == "/api/items/bulk-select":
            sel_map = body.get("selected") or {}
            if isinstance(sel_map, dict):
                bulk_update_selection(sel_map)
            self.send_json(200, {"ok": True})
            return

        if path == "/api/scan":
            scan = scan_library()
            self.send_json(200, {"ok": True, "scan": {key: value for key, value in scan.items() if key != "byItem"}})
            return

        if path == "/api/enrich":
            job = add_job("enrich", "Enriquecendo capas & metadados (iTunes API)")
            threading.Thread(target=enrich_metadata_worker, args=(job,), daemon=True).start()
            self.send_json(202, {"ok": True, "job": job})
            return

        if path == "/api/lidarr/sync":
            job = add_job("lidarr", "Sincronizando artistas selecionados no Lidarr (Lossless)")
            threading.Thread(target=sync_lidarr_worker, args=(job,), daemon=True).start()
            self.send_json(202, {"ok": True, "job": job})
            return

        if path == "/api/direct":
            url = str(body.get("url", "")).strip()
            folder = str(body.get("folder", "")).strip()
            item_id = str(body.get("itemId", "")).strip() or None
            album_key = str(body.get("albumKey", "")).strip() or None
            if album_key and not item_id:
                self.send_json(400, {"error": "albumKey exige itemId"})
                return
            try:
                validate_public_url(url)
            except Exception as exc:
                self.send_json(400, {"error": str(exc)})
                return
            job = add_job("direct", folder or url[:50], item_id=item_id, album_key=album_key)
            threading.Thread(target=direct_download_worker, args=(url, folder, item_id, job, album_key), daemon=True).start()
            self.send_json(202, {"ok": True, "job": job})
            return

        if path == "/api/trigger-import":
            trigger_import()
            self.send_json(200, {"ok": True})
            return

        self.send_json(404, {"error": "not found"})


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    COVERS_DIR.mkdir(parents=True, exist_ok=True)
    threading.Thread(target=scan_loop, name="scan-loop", daemon=True).start()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), DiscotecaHandler)
    print(f"Discoteca do Homelab listening on 0.0.0.0:{PORT}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
