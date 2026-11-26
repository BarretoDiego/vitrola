#!/usr/bin/env python3
"""Index public podcast archives and save requested audio on the homelab."""
from __future__ import annotations

import argparse
import email.utils
import fcntl
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

PROJECT_DIR = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_DIR / "discoteca"))
from podcasts import COVERS, SHOWS, Podcasts, read_json, write_json



def stack_env(name: str) -> str | None:
    """Lê NAME do ambiente ou, se ausente, do .env da stack (mesma fonte do docker compose)."""
    if os.environ.get(name):
        return os.environ[name]
    try:
        for line in (PROJECT_DIR / ".env").read_text(encoding="utf-8").splitlines():
            key, sep, value = line.strip().partition("=")
            if sep and key.strip() == name and value.strip():
                return value.strip().strip("'\"")
    except OSError:
        pass
    return None


MUSIC_ROOT = pathlib.Path(stack_env("MUSIC_ROOT") or str(pathlib.Path.home() / "Music")).expanduser()
STORE = Podcasts(pathlib.Path(os.environ.get("DISCOTECA_DATA_DIR", PROJECT_DIR / "data/discoteca")), MUSIC_ROOT / "library")
PLAYLISTS_DIR = MUSIC_ROOT / "library" / "playlists"
USER_AGENT = "HomelabPodcastSync/1.0"
NERDCAST_FEED = "https://jovemnerd.com.br/feed-nerdcast/"
CANECA_FEED = "https://jovemnerd.com.br/feed-caneca-de-mamicas/"
DLSHOW_FEED = "https://anchor.fm/s/9ee2e570/podcast/rss"
MRG_FEED = "https://feeds.megaphone.fm/GLT7015620133"
DLSHOW_CHANNEL = "https://www.youtube.com/@DESCEALETRASHOW"
NERDCAST_RE = re.compile(r"^NerdCast(?:\s+RPG)?\s+(\d+)(?P<part>[a-z]?)\b", re.I)
NERDCAST_SPECIAL_RE = re.compile(r"^NerdCast\s+(?:Extra|Especial|Oferecido|BabyCast|NerdCast Extra)\b", re.I)
NERDTECH_RE = re.compile(r"^NerdTech\s*#?(\d+)(?P<part>[a-z]?)\b", re.I)
CANECA_RE = re.compile(r"^Caneca de Mamicas\s*#?(\d+)(?P<part>[a-z]?)\b", re.I)
DLSHOW_RE = re.compile(r"(?:DESCE A LETRA SHOW|DL\s*SHOW)\s*#?(\d+)\b", re.I)
MRG_RE = re.compile(r"\bMRG(?:\s+Podcast)?\s*#?\s*(\d+)\b", re.I)
ITUNES_DURATION = "{http://www.itunes.com/dtds/podcast-1.0.dtd}duration"
VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")


def safe_filename(text: str, max_len: int = 110) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|]+', "-", text)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .-_")
    return cleaned[:max_len] or "episodio"


def fetch_bytes(url: str, timeout: int = 45) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def download_to(url: str, dest: pathlib.Path) -> None:
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=180) as resp, open(tmp, "wb") as out:
        shutil.copyfileobj(resp, out, 1024 * 256)
    tmp.replace(dest)


def retag_audio(src: pathlib.Path, artist: str, album: str, title: str, date_str: str, track_num: int, cover: pathlib.Path | None) -> None:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return
    out = src.with_suffix(".tagged" + src.suffix)
    cmd = [ffmpeg, "-y", "-loglevel", "error", "-i", str(src)]
    if cover and cover.exists():
        cmd += ["-i", str(cover), "-map", "0:a", "-map", "1:v", "-c:a", "copy", "-c:v", "copy", "-disposition:v:0", "attached_pic"]
    else:
        cmd += ["-map", "0:a", "-c:a", "copy"]
    if src.suffix.lower() == ".mp3":
        cmd += ["-id3v2_version", "3"]
    cmd += [
        "-map_metadata", "-1",
        "-metadata", f"artist={artist}",
        "-metadata", f"album_artist={artist}",
        "-metadata", f"album={album}",
        "-metadata", f"title={title}",
        "-metadata", "genre=Podcast",
        "-metadata", f"date={date_str[:4]}",
        "-metadata", f"track={track_num}",
        str(out),
    ]
    res = subprocess.run(cmd, capture_output=True)
    if res.returncode == 0 and out.exists() and out.stat().st_size > 1024:
        out.replace(src)
    else:
        out.unlink(missing_ok=True)


def write_playlist(name: str, files: list[pathlib.Path]) -> None:
    PLAYLISTS_DIR.mkdir(parents=True, exist_ok=True)
    pl_path = PLAYLISTS_DIR / f"{name}.m3u8"
    lines = ["#EXTM3U"]
    for f in files:
        rel = os.path.relpath(f, PLAYLISTS_DIR)
        lines.append(rel)
    pl_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def find_ytdlp() -> str | None:
    for candidate in [
        shutil.which("yt-dlp"),
        str(pathlib.Path.home() / ".local/bin/yt-dlp"),
        str(pathlib.Path.home() / "homelab/music/.venv/bin/yt-dlp"),
    ]:
        if candidate and pathlib.Path(candidate).exists():
            return candidate
    return None


def trigger_navidrome_scan() -> None:
    if shutil.which("docker"):
        subprocess.run(["docker", "exec", "navidrome", "/app/navidrome", "scan"], capture_output=True)


def duration_seconds(value: str) -> int | None:
    parts = value.split(":")
    if 1 <= len(parts) <= 3 and all(part.isascii() and part.isdecimal() for part in parts):
        return sum(int(part) * 60**i for i, part in enumerate(reversed(parts)))
    return None


def rss_items(url: str) -> list[ET.Element]:
    channel = ET.fromstring(fetch_bytes(url)).find("channel")
    if channel is None or not (items := channel.findall("item")):
        raise ValueError("O feed não contém episódios.")
    return items


def rss_episodes(items: list[ET.Element], number_pattern: re.Pattern,
                 extra_title: re.Pattern | None = None, *,
                 include_unnumbered: bool = False, keep_numbered_variants: bool = True,
                 stable_guid_ids: bool = False) -> dict[str, dict]:
    episodes = {}
    for item in items:
        title = (item.findtext("title") or "").strip()
        enclosure = item.find("enclosure")
        source = enclosure.get("url", "") if enclosure is not None else ""
        number_match = number_pattern.search(title)
        if not title or not source.startswith("https://"):
            continue
        if not number_match and not include_unnumbered and not (extra_title and extra_title.search(title)):
            continue
        number = int(number_match[1]) if number_match else None
        part = number_match.groupdict().get("part", "").lower() if number_match else ""
        guid = item.findtext("guid") or source
        digest = hashlib.sha256(guid.encode()).hexdigest()
        suffix = digest[:16] if keep_numbered_variants else digest[:20]
        episode_id = digest[:20] if stable_guid_ids else suffix
        if number is not None and not stable_guid_ids:
            episode_id = f"{number}{part}"
        if episode_id in episodes:
            if stable_guid_ids or not keep_numbered_variants or episodes[episode_id]["rssUrl"] == source:
                continue
            episode_id = f"{episode_id}-{suffix}"
        try:
            published = email.utils.parsedate_to_datetime(item.findtext("pubDate", "")).date().isoformat()
        except (TypeError, ValueError):
            published = None
        episodes.setdefault(episode_id, {
            "id": episode_id,
            "number": number,
            "part": part,
            "title": title,
            "publishedAt": published,
            "durationSeconds": duration_seconds(item.findtext(ITUNES_DURATION, "")),
            "rssBytes": int(length) if (length := enclosure.get("length", "")).isascii() and length.isdecimal() else None,
            "rssUrl": source,
        })
    return episodes


def youtube_episodes(ytdlp: str, tab: str) -> dict[str, dict]:
    result = subprocess.run(
        [ytdlp, "--ignore-config", "--flat-playlist", "--skip-download", "--dump-single-json", f"{DLSHOW_CHANNEL}/{tab}"],
        capture_output=True, text=True, timeout=150, check=True,
    )
    episodes = {}
    for entry in json.loads(result.stdout).get("entries", []):
        title = entry.get("title") or ""
        match = DLSHOW_RE.search(title)
        video = entry.get("id") or ""
        if not match or not VIDEO_ID.fullmatch(video):
            continue
        if entry.get("availability") in {"private", "subscriber_only", "premium_only", "needs_auth"}:
            continue
        if entry.get("live_status") in {"is_live", "is_upcoming"}:
            continue
        number = int(match[1])
        episode_id = str(number)
        timestamp = entry.get("timestamp")
        episodes.setdefault(episode_id, {
            "id": episode_id,
            "number": number,
            "title": title.strip(),
            "publishedAt": datetime.fromtimestamp(timestamp, timezone.utc).date().isoformat() if timestamp else None,
            "durationSeconds": entry.get("duration"),
            "youtubeId": video,
        })
    return episodes


def refresh_catalog(shows: list[str]) -> dict:
    catalog = STORE.index()
    cached_feeds = {}
    sources = {"nerdcast": NERDCAST_FEED, "nerdtech": NERDCAST_FEED, "caneca": CANECA_FEED, "dlshow": DLSHOW_FEED, "mrg": MRG_FEED}
    patterns = {"nerdcast": NERDCAST_RE, "nerdtech": NERDTECH_RE, "caneca": CANECA_RE, "dlshow": DLSHOW_RE, "mrg": MRG_RE}
    for show in shows:
        episodes = {episode["id"]: episode for episode in catalog.get(show, [])}
        source = sources[show]
        try:
            if source not in cached_feeds:
                cached_feeds[source] = rss_items(source)
            entries = rss_episodes(
                cached_feeds[source], patterns[show],
                extra_title=NERDCAST_SPECIAL_RE if show == "nerdcast" else None,
                include_unnumbered=show in {"caneca", "dlshow", "mrg"},
                keep_numbered_variants=show != "dlshow",
                stable_guid_ids=show == "mrg",
            )
            if entries:
                previous = episodes
                episodes = entries
                if show == "dlshow":
                    for episode_id, cached in previous.items():
                        if cached.get("youtubeId"):
                            episodes[episode_id] = {**cached, **entries.get(episode_id, {})}
                for episode_id in STORE.files(show).keys() & previous.keys():
                    episodes.setdefault(episode_id, previous[episode_id])
        except (OSError, ValueError, ET.ParseError) as err:
            print(f"{SHOWS[show]}: falha ao atualizar RSS: {err}", file=sys.stderr)
        if show == "dlshow" and (ytdlp := find_ytdlp()):
            for tab in ("streams", "videos"):
                try:
                    entries = youtube_episodes(ytdlp, tab)
                except (OSError, ValueError, subprocess.SubprocessError) as err:
                    print(f"YouTube ({tab}): falha ao atualizar catálogo: {err}", file=sys.stderr)
                    continue
                for episode_id, new in entries.items():
                    episodes[episode_id] = {**new, **episodes.get(episode_id, {}), "youtubeId": new["youtubeId"]}
        def sort_key(episode: dict) -> tuple:
            number = episode.get("number")
            published = episode.get("publishedAt") or ""
            part = episode.get("part", "")
            if show == "dlshow":
                return (number if number is not None else -1, part, published)
            return (published, number if number is not None else -1, part)
        catalog[show] = sorted(episodes.values(), key=sort_key, reverse=True)
        print(f"{SHOWS[show]}: {len(episodes)} episódios indexados", flush=True)
    write_json(STORE.index_path, catalog)
    return catalog


def download_episode(show: str, episode: dict) -> pathlib.Path:
    episode_id = episode["id"]
    directory = STORE.root / SHOWS[show]
    directory.mkdir(parents=True, exist_ok=True)
    existing = STORE.files(show).get(episode_id)
    if existing:
        return existing
    published = episode.get("publishedAt") or ""
    number = episode.get("number")
    title = episode["title"]
    stem = f"episode-{episode_id}"
    date_prefix = published or "0000-00-00"
    if show == "dlshow" and number is not None and episode_id == str(number):
        stem = f"{date_prefix} - DLShow {number} - {safe_filename(title, 80)}"
    elif show == "nerdcast" and re.fullmatch(r"\d+[a-z]?", episode_id) and not title.lower().startswith("nerdcast rpg"):
        stem = f"{date_prefix} - {safe_filename(title)}"
    with tempfile.TemporaryDirectory(dir=directory, prefix=".download-") as temporary:
        folder = pathlib.Path(temporary)
        ytdlp = find_ytdlp()
        video = episode.get("youtubeId", "")
        audio = folder / "episode.m4a"
        if ytdlp and VIDEO_ID.fullmatch(video):
            try:
                result = subprocess.run(
                    [ytdlp, "--ignore-config", "--no-playlist", "--quiet", "-f", "bestaudio[ext=m4a]/bestaudio",
                     "--extract-audio", "--audio-format", "m4a", "-o", str(folder / "episode.%(ext)s"),
                     f"https://www.youtube.com/watch?v={video}"],
                    capture_output=True, text=True, timeout=900,
                )
                if result.returncode or not audio.is_file():
                    raise RuntimeError(result.stderr.strip()[:500] or "arquivo ausente")
            except (OSError, RuntimeError, subprocess.TimeoutExpired) as err:
                print(f"YouTube: {video}: {err}", file=sys.stderr)
                audio.unlink(missing_ok=True)
        if not audio.is_file():
            rss = episode.get("rssUrl")
            if not rss:
                raise RuntimeError("Áudio indisponível na origem.")
            audio = folder / "episode.mp3"
            download_to(rss, audio)
        if audio.stat().st_size < 1024 or not audio_is_valid(audio):
            raise RuntimeError("A origem não retornou um arquivo de áudio válido.")
        cover = directory / "cover.jpg"
        if not cover.is_file():
            cover = STORE.index_path.parent / "covers" / COVERS[show]
        retag_audio(audio, SHOWS[show], SHOWS[show], title, published, number or 0, cover)
        destination = directory / f"{stem}{audio.suffix}"
        audio.replace(destination)
        return destination


def audio_is_valid(audio: pathlib.Path) -> bool:
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        return True
    result = subprocess.run(
        [ffprobe, "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_type",
         "-of", "csv=p=0", str(audio)],
        capture_output=True, text=True, timeout=30,
    )
    return result.returncode == 0 and result.stdout.strip() == "audio"


def run_download(show: str, episode: dict) -> bool:
    path = STORE.job_path(show, episode["id"])
    write_json(path, {"status": "downloading"})
    try:
        file = download_episode(show, episode)
    except (OSError, RuntimeError, subprocess.SubprocessError) as err:
        write_json(path, {"status": "error"})
        print(f"{SHOWS[show]} #{episode['id']}: {err}", file=sys.stderr, flush=True)
        return False
    path.unlink(missing_ok=True)
    print(f"{SHOWS[show]}: {file.name} pronto", flush=True)
    return True


def process_queue() -> None:
    STORE.jobs.mkdir(parents=True, exist_ok=True)
    with (STORE.jobs / ".worker.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        catalog = {show: {ep["id"]: ep for ep in eps} for show, eps in STORE.index().items()}
        for job in sorted(STORE.jobs.glob("*.json"), key=lambda path: path.stat().st_mtime_ns):
            if read_json(job, {}).get("status") not in {"queued", "downloading"}:
                continue
            show, episode_id = job.stem.split(".", 1)
            episode = catalog.get(show, {}).get(episode_id)
            if not episode:
                write_json(job, {"status": "error"})
                continue
            if run_download(show, episode):
                trigger_navidrome_scan()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--keep", type=int, default=15, help="Baixa até N episódios recentes por programa, preservando o acervo já salvo")
    parser.add_argument("--only", choices=["all", *SHOWS], default="all")
    parser.add_argument("--process-queue", action="store_true")
    args = parser.parse_args()
    if args.process_queue:
        process_queue()
        return
    shows = list(SHOWS) if args.only == "all" else [args.only]
    catalog = refresh_catalog(shows)
    STORE.jobs.mkdir(parents=True, exist_ok=True)
    with (STORE.jobs / ".worker.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        changed = False
        for show in shows:
            found = STORE.files(show)
            files = []
            for episode in catalog.get(show, [])[:max(0, args.keep)]:
                episode_id = episode["id"]
                saved = found.get(episode_id)
                if not saved and run_download(show, episode):
                    changed = True
                    saved = STORE.files(show).get(episode_id)
                if saved:
                    files.append(saved)
            if files:
                write_playlist(f"{SHOWS[show]} (Ultimos 15)", files)
        if changed:
            trigger_navidrome_scan()


if __name__ == "__main__":
    main()
