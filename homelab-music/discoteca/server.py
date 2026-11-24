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
import threading
import time
import unicodedata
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


def norm_text(text: str) -> str:
    s = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode("ascii").lower()
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return s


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


def add_job(kind: str, title: str, item_id: str | None = None) -> dict[str, Any]:
    job = {
        "id": uuid.uuid4().hex[:8],
        "itemId": item_id,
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


def update_job(job: dict[str, Any], status: str | None = None, detail: str | None = None) -> None:
    with JOBS_LOCK:
        if status is not None:
            job["status"] = status
        if detail is not None:
            job["detail"] = detail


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
        with urllib.request.urlopen(req, timeout=8) as r:
            payload = json.loads(r.read().decode("utf-8"))
        return payload.get("subsonic-response", {}).get("albumList2", {}).get("album", []) or []
    except Exception:
        return []


def fetch_navidrome_tracks() -> list[dict[str, Any]]:
    global NAVIDROME_TRACKS_CACHE
    if not AUTH_PASS:
        raise RuntimeError("Navidrome indisponível")
    with NAVIDROME_TRACKS_LOCK:
        timestamp, cached = NAVIDROME_TRACKS_CACHE
        if timestamp and time.monotonic() - timestamp < 30:
            return cached
        tracks = {}
        offset, size = 0, 500
        previous_page = None
        while True:
            query = urllib.parse.urlencode({
                "u": AUTH_USER, "p": f"enc:{AUTH_PASS.encode('utf-8').hex()}",
                "v": "1.16.1", "c": "HomelabDiscoteca", "f": "json",
                "query": "", "artistCount": 0, "albumCount": 0, "songCount": size, "songOffset": offset,
            })
            request = urllib.request.Request(f"{NAVIDROME_INTERNAL}/rest/search3.view?{query}", headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=8) as response:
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
        NAVIDROME_TRACKS_CACHE = (time.monotonic(), list(tracks.values()))
        return NAVIDROME_TRACKS_CACHE[1]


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


def list_tracks(query: dict[str, list[str]]) -> dict[str, Any]:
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

    with TRACK_COUNT_LOCK:
        until, count = TRACK_COUNT_CACHE
        if time.monotonic() >= until:
            try:
                count = sum(len(files) for _, files in music_folders(onerror=raise_walk_error))
            except OSError:
                count = None
            TRACK_COUNT_CACHE = (time.monotonic() + TRACK_COUNT_TTL, count)
    return {"trackCount": count, "totalBytes": disk.total, "freeBytes": disk.free, "usedBytes": disk.used}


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
                    "folders": [f["relPath"] for f in matched_folders[:12]],
                    "navidromeAlbums": matched_nd[:12],
                }

        LAST_SCAN.clear()
        LAST_SCAN.update({
            "scannedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
            "diskFreeGb": disk_free_gb,
            "diskTotalGb": disk_total_gb,
            "byItem": by_item,
            "navidromeAlbums": len(nd_indexed),
            "localAudioFiles": sum(e["trackCount"] for e in local_entries),
        })
        return dict(LAST_SCAN)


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


def direct_download_worker(url: str, folder_name: str, item_id: str | None, job: dict[str, Any]) -> None:
    try:
        parsed = validate_public_url(url)
        raw_name = pathlib.Path(urllib.parse.unquote(parsed.path)).name or "album.zip"
        fname = safe_name(raw_name, "album.bin")
        is_zip = fname.lower().endswith(".zip")
        if item_id:
            update_item_state(item_id, {"status": "baixando"})

        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        if is_zip:
            zip_dest = INBOX_DIR / f".dl_{uuid.uuid4().hex[:6]}_{fname}"
            tmp_path = zip_dest.with_suffix(".part")
            with urllib.request.urlopen(req, timeout=90) as resp, open(tmp_path, "wb") as out:
                total = int(resp.headers.get("Content-Length") or 0)
                written = 0
                while True:
                    chunk = resp.read(1024 * 256)
                    if not chunk:
                        break
                    out.write(chunk)
                    written += len(chunk)
                    if total > 0:
                        pct = int(written * 100 / total)
                        update_job(job, detail=f"Baixando ZIP {pct}% ({written // (1024*1024)}/{total // (1024*1024)} MB)")
            tmp_path.replace(zip_dest)
            update_job(job, detail="Extraindo arquivos lossless...")
            target_dir = INBOX_DIR / safe_name(folder_name or zip_dest.stem, "album")
            count = safe_extract_zip(zip_dest, target_dir)
            zip_dest.unlink(missing_ok=True)
            trigger_import()
            if item_id:
                update_item_state(item_id, {"status": "salvo"})
            update_job(job, status="done", detail=f"ZIP extraido ({count} arquivos) → Beets + Navidrome acionados!")
        else:
            target_dir = INBOX_DIR / safe_name(folder_name or "direct", "direct")
            target_dir.mkdir(parents=True, exist_ok=True)
            dest = target_dir / fname
            tmp_path = dest.with_suffix(dest.suffix + ".part")
            with urllib.request.urlopen(req, timeout=90) as resp, open(tmp_path, "wb") as out:
                shutil.copyfileobj(resp, out, 1024 * 256)
            tmp_path.replace(dest)
            trigger_import()
            if item_id:
                update_item_state(item_id, {"status": "salvo"})
            update_job(job, status="done", detail=f"{fname} salvo → Beets + Navidrome acionados!")
    except Exception as exc:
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
PODCAST_AUDIO_PREFIX = "/api/podcasts/audio/"
NAVIDROME_ID = re.compile(r"[a-zA-Z0-9_-]{1,128}")
MUSIC_MIME_TYPES = {
    ".flac": "audio/flac", ".alac": "audio/mp4", ".wav": "audio/wav", ".aiff": "audio/aiff",
    **AUDIO_TYPES,
}


def library_audio_path(song_id: str) -> pathlib.Path | None:
    if not AUTH_PASS or not NAVIDROME_ID.fullmatch(song_id):
        return None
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


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


class DiscotecaHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args: Any) -> None:
        return

    def check_auth(self) -> bool:
        if not REQUIRE_AUTH or not AUTH_PASS:
            return True
        header = self.headers.get("Authorization", "")
        if not header.startswith("Basic "):
            self.send_response(401)
            self.send_header("WWW-Authenticate", 'Basic realm="Discoteca do Homelab"')
            self.end_headers()
            return False
        try:
            decoded = base64.b64decode(header[6:]).decode("utf-8")
            user, pwd = decoded.split(":", 1)
            ok = hmac.compare_digest(user, AUTH_USER) and hmac.compare_digest(pwd, AUTH_PASS)
        except Exception:
            ok = False
        if not ok:
            self.send_response(401)
            self.send_header("WWW-Authenticate", 'Basic realm="Discoteca do Homelab"')
            self.end_headers()
            return False
        return True

    def send_json(self, code: int, payload: Any) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def serve_file(self, path: pathlib.Path, ctype: str, cache: str = "no-store", write_body: bool = True) -> None:
        if not path.exists() or not path.is_file():
            self.send_response(404)
            self.end_headers()
            return
        data = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", cache)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if write_body:
            self.wfile.write(data)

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
        try:
            file = library_audio_path(route.removeprefix(MUSIC_AUDIO_PREFIX))
        except (OSError, ValueError):
            self.send_error(503)
            return
        if file is None:
            self.send_error(404)
            return
        self.serve_audio(file, MUSIC_MIME_TYPES[file.suffix.lower()], write_body)

    def serve_audio(self, file: pathlib.Path, content_type: str, write_body: bool) -> None:
        try:
            audio = file.open("rb")
        except (FileNotFoundError, IsADirectoryError):
            self.send_error(404)
            return
        with audio:
            size = os.fstat(audio.fileno()).st_size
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
            self.send_header("Cache-Control", "private, no-cache")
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
        path = urllib.parse.urlparse(self.path).path
        if route := APP_ASSETS.get(path):
            self.serve_file(STATIC_DIR / route[0], route[1], write_body=False)
            return
        if path.startswith(PODCAST_AUDIO_PREFIX):
            self.serve_podcast_audio(path, write_body=False)
            return
        if path.startswith(MUSIC_AUDIO_PREFIX):
            self.serve_library_audio(path, write_body=False)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()

    def do_GET(self) -> None:
        if PAIRING.handle(self):
            return
        if not self.check_auth():
            return
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if route := APP_ASSETS.get(path):
            self.serve_file(STATIC_DIR / route[0], route[1])
            return
        if path.startswith(MUSIC_AUDIO_PREFIX):
            self.serve_library_audio(path, write_body=True)
            return
        if re.fullmatch(r"/radio-covers/[a-z0-9-]+\.jpg", path):
            self.serve_file(STATIC_DIR / path.lstrip("/"), "image/jpeg", cache="public, max-age=86400")
            return
        if path.startswith("/covers/"):
            fname = safe_name(pathlib.Path(path).name, "x.jpg")
            self.serve_file(COVERS_DIR / fname, "image/jpeg", cache="public, max-age=86400")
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
            if LAST_SCAN["scannedAt"] is None:
                scan_library()
            catalog = load_catalog()
            state = load_state().get("items", {})
            meta_cache = load_json_file(META_CACHE_FILE, {})
            expected, releases = curated_releases()
            album_sizes = {}
            for key, release in releases.items():
                item, raw = expected[key]
                tracks = release["tracks"]
                size = total_size([media_size(None, track.get("duration"), 900) for track in tracks])
                album_sizes.setdefault(item["id"], {})[raw] = {**size, "trackCount": len(tracks)}
            merged = []
            for it in catalog.get("items", []):
                iid = it["id"]
                st = state.get(iid, {})
                file_info = LAST_SCAN["byItem"].get(iid)
                meta = meta_cache.get(iid, {})
                has_cover = (COVERS_DIR / f"{iid}.jpg").exists()
                effective_status = st.get("status")
                if not effective_status:
                    effective_status = "salvo" if (file_info and file_info.get("present")) else "a_baixar"
                merged.append({
                    **it,
                    "selected": st.get("selected", it.get("defaultSelected", False)),
                    "status": effective_status,
                    "notes": st.get("notes", ""),
                    "albumStates": st.get("albums", {}),
                    "albumSizes": album_sizes.get(iid, {}),
                    "hasCover": has_cover,
                    "coverUrl": f"/covers/{iid}.jpg" if has_cover else None,
                    "metadata": meta,
                    "localFiles": file_info or {"present": False, "albumCount": 0, "trackCount": 0, "sizeMb": 0, "formats": [], "folders": [], "navidromeAlbums": []},
                })
            log_file = INBOX_DIR / ".import-status.log"
            import_log = log_file.read_text(encoding="utf-8", errors="replace")[-3500:] if log_file.exists() else ""
            with JOBS_LOCK:
                jobs_copy = list(JOBS)
            self.send_json(200, {
                "title": catalog.get("title", "Discoteca do Homelab"),
                "updatedAt": catalog.get("updatedAt"),
                "navidromeUrl": NAVIDROME_PUBLIC,
                "scan": {
                    "scannedAt": LAST_SCAN["scannedAt"],
                    "diskFreeGb": LAST_SCAN["diskFreeGb"],
                    "diskTotalGb": LAST_SCAN["diskTotalGb"],
                    "navidromeAlbums": LAST_SCAN["navidromeAlbums"],
                    "localAudioFiles": LAST_SCAN["localAudioFiles"],
                },
                "jobs": jobs_copy,
                "importLog": import_log,
                "items": merged,
            })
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
                self.serve_file(img_path, "image/jpeg", cache="public, max-age=604800")
            else:
                self.send_response(404)
                self.end_headers()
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
            self.send_json(200, {"ok": True, "scan": scan})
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
            try:
                validate_public_url(url)
            except Exception as exc:
                self.send_json(400, {"error": str(exc)})
                return
            job = add_job("direct", folder or url[:50], item_id=item_id)
            threading.Thread(target=direct_download_worker, args=(url, folder, item_id, job), daemon=True).start()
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
    scan_library()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), DiscotecaHandler)
    print(f"Discoteca do Homelab listening on 0.0.0.0:{PORT}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
