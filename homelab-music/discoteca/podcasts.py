"""Podcast catalog shared by the Discoteca API and the host download worker."""
from __future__ import annotations

import json
import os
import pathlib
import re
import tempfile
from typing import Any

from download_sizes import media_size, total_size

SHOWS = {
    "nerdcast": "NerdCast",
    "nerdtech": "NerdTech",
    "caneca": "Caneca de Mamicas",
    "dlshow": "Desce a Letra Show",
    "mrg": "Matando Robôs Gigantes",
}
COVERS = {
    "nerdcast": "podcast-nerdcast.jpg",
    "nerdtech": "podcast-nerdtech.jpg",
    "caneca": "podcast-caneca-de-mamicas.jpg",
    "dlshow": "podcast-desce-a-letra-show.jpg",
    "mrg": "podcast-mrg.jpg",
}
AUDIO_TYPES = {".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".opus": "audio/ogg"}
FILE_EPISODE = re.compile(r"^\d{4}-\d{2}-\d{2} - (?:NerdCast|DLShow)\s+(\d+)([a-z]?)\b", re.I)
EPISODE_ID = re.compile(r"[a-z0-9-]{1,48}")


def read_json(path: pathlib.Path, default: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def write_json(path: pathlib.Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as output:
        temp = pathlib.Path(output.name)
        try:
            json.dump(data, output, ensure_ascii=False, separators=(",", ":"))
            output.close()
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


class Podcasts:
    def __init__(self, data: pathlib.Path, library: pathlib.Path):
        self.index_path = data / "podcast-catalog.json"
        self.jobs = data / "podcast-downloads"
        self.root = library / "Podcasts"

    def index(self) -> dict:
        return read_json(self.index_path, {})

    def files(self, show: str) -> dict[str, pathlib.Path]:
        directory = self.root / SHOWS[show]
        if not directory.is_dir():
            return {}
        saved = {}
        for file in sorted(directory.iterdir()):
            if file.suffix.lower() not in AUDIO_TYPES or file.is_symlink() or not file.is_file():
                continue
            match = FILE_EPISODE.match(file.stem)
            episode_id = f"{int(match[1])}{match[2].lower()}" if match else file.stem.removeprefix("episode-")
            if EPISODE_ID.fullmatch(episode_id):
                saved[episode_id] = file
        return saved

    def episode(self, show: str, episode_id: str) -> dict | None:
        return next((ep for ep in self.index().get(show, []) if ep["id"] == episode_id), None)

    def job_path(self, show: str, episode_id: str) -> pathlib.Path:
        if show not in SHOWS or not EPISODE_ID.fullmatch(episode_id):
            raise ValueError("Episódio inválido.")
        return self.jobs / f"{show}.{episode_id}.json"

    def state(self, show: str, episode_id: str) -> str:
        return read_json(self.job_path(show, episode_id), {}).get("status", "available")

    def pending_count(self) -> int:
        return sum(
            read_json(entry, {}).get("status") in {"queued", "downloading"}
            for entry in self.jobs.glob("*.*.json")
        )

    def catalog(self) -> dict:
        index = self.index()
        shows = []
        for show, title in SHOWS.items():
            files = self.files(show)
            jobs = {
                entry.stem.split(".", 1)[1]: read_json(entry, {}).get("status", "available")
                for entry in self.jobs.glob(f"{show}.*.json")
            }
            episodes = []
            for ep in index.get(show, []):
                episode_id = ep["id"]
                file = files.get(episode_id)
                try:
                    downloaded_size = file.stat().st_size if file else None
                except FileNotFoundError:
                    downloaded_size = None
                ready = bool(downloaded_size)
                source_size = ep.get("rssBytes")
                if ep.get("youtubeId") or not isinstance(source_size, int) or source_size < 1024:
                    source_size = None
                size = media_size(downloaded_size or source_size, ep.get("durationSeconds"), 128)
                if not ready and size["sizeBytes"]:
                    size["sizeEstimated"] = True
                episodes.append({
                    "id": episode_id,
                    "title": ep["title"],
                    "number": f'{ep["number"]}{ep.get("part", "")}' if ep.get("number") is not None else None,
                    "publishedAt": ep.get("publishedAt"),
                    "durationSeconds": ep.get("durationSeconds"),
                    **size,
                    "status": "ready" if ready else jobs.get(episode_id, "available"),
                    "audioUrl": f"/api/podcasts/audio/{show}/{episode_id}" if ready else None,
                })
            if episodes:
                shows.append({
                    "id": show,
                    "title": title,
                    "coverUrl": f"/covers/{COVERS[show]}",
                    **total_size(episodes),
                    "episodes": episodes,
                })
        return {"shows": shows}
