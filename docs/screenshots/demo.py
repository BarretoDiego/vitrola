#!/usr/bin/env python3
"""Run the unmodified Discoteca web app against an isolated OpenSubsonic fixture."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit
import importlib
import json
import os
import shutil
import subprocess
import sys
import threading

APP = Path(__file__).resolve().parents[2] / "homelab-music" / "discoteca"
RELEASES = [
    ("pilar-racionais", "Maré Modular", "Horizonte de Sal", "horizonte", 2025, ["Primeira Luz", "Linha de Costa", "Maré Cheia"]),
    ("pilar-mj", "Estúdio Boreal", "Cartas da Aurora", "aurora", 2024, ["Campo Magnético", "Manhã Polar", "Ar Rarefeito"]),
    ("lat-manu-chao", "Ensemble Órbita", "Sinais Distantes", "orbita", 2025, ["Rota Circular", "Frequência Azul", "Último Sinal"]),
]


def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")


def cover(scene, target):
    subprocess.run(["magick", "-background", "#17162b", str(APP.parents[1] / "expo-client/assets/scenery" / f"{scene}.png"),
                    "-gravity", "center", "-resize", "450x", "-extent", "450x450", "-alpha", "remove", str(target)], check=True)


def seed(app, data, music):
    items, songs, albums = [], [], []
    (app / "static").symlink_to(APP / "static", target_is_directory=True)
    (data / "covers").mkdir()
    (data / "album_covers").mkdir()
    sys.path.insert(0, str(APP))
    covers = importlib.import_module("audit_covers")
    audio = music / "original.flac"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                    "aevalsrc=0.14*sin(2*PI*110*t)*(0.6+0.4*sin(2*PI*1.5*t))+0.08*sin(2*PI*329.63*t)*(0.5+0.5*sin(2*PI*0.65*t)):s=44100:d=188",
                    "-ac", "2", "-sample_fmt", "s16", str(audio)], check=True)
    for item, artist, album, scene, year, tracks in RELEASES:
        art = data / "covers" / f"{item}.jpg"
        cover(scene, art)
        shutil.copyfile(art, data / "album_covers" / f"{covers.album_cache_key(artist, album)}.jpg")
        items.append(dict(id=item, artist=artist, title=album, year=str(year), kind="Álbum",
                          axis="Eletrônica", collection="Sessões de demonstração", subgenre="Ambient",
                          tier="Seleção", defaultSelected=True, albumsCount=1, estGb=0.03,
                          targetFormat="FLAC", description="Composição sintética criada para demonstrar a biblioteca.",
                          highlights=[f"{album} ({year})"], sources=[]))
        albums.append(dict(id=item, name=album, artist=artist, year=year, genre="Ambient", songCount=len(tracks)))
        folder = music / artist / album
        folder.mkdir(parents=True)
        for order, title in enumerate(tracks, 1):
            track_path = folder / f"{order:02}.flac"
            os.link(audio, track_path)
            songs.append(dict(id=f"{item}-{order}", title=title, artist=artist, album=album, albumId=item,
                              year=year, genre="Ambient", duration=188, track=order, discNumber=1, suffix="flac",
                              bitRate=round(audio.stat().st_size * 8 / 188_000), bitDepth=16, samplingRate=44100,
                              channelCount=2, size=audio.stat().st_size, path=track_path.relative_to(music).as_posix()))
    write(app / "catalogo.json", {"title": "Discoteca de demonstração", "items": items})
    write(app / "playlist_presets.json", [
        dict(id="demo", name="Rota Noturna", description="Uma seleção de ambient para o fim da noite.",
             tracks=[dict(id="library:" + track["id"], title=track["title"], artist=track["artist"],
                          album=track["album"], duration=track["duration"], sizeBytes=track["size"],
                          coverUrl=f"/covers/{track['albumId']}.jpg", audioUrl=f"/api/music/audio/{track['id']}")
                     for track in songs[::3]])
    ])
    cover("sintonia", data / "covers" / "podcast-demo.jpg")
    podcast_dir = music / "Podcasts" / "Estúdio de Som"
    podcast_dir.mkdir(parents=True)
    subprocess.run(["ffmpeg", "-v", "error", "-i", str(audio), "-t", "32", str(podcast_dir / "episode-1.mp3")], check=True)
    audio.unlink()
    write(data / "podcast-catalog.json", {"demo": [
        {"id": "1", "title": "Como nasce um som", "number": 1, "publishedAt": "2025-05-21", "durationSeconds": 32},
        {"id": "2", "title": "Do pulso à melodia", "number": 2, "publishedAt": "2025-05-28", "durationSeconds": 180},
    ]})
    return songs, albums


def serve(root):
    app, data, music, inbox = (root / name for name in ("app", "data", "music", "inbox"))
    for folder in (app, data, music, inbox):
        folder.mkdir()
    songs, albums = seed(app, data, music)

    class Subsonic(BaseHTTPRequestHandler):
        def do_GET(self):
            url = urlsplit(self.path)
            if url.path == "/rest/search3.view":
                response = {"searchResult3": {"song": songs}}
            elif url.path == "/rest/getAlbumList2.view":
                response = {"albumList2": {"album": albums}}
            elif url.path == "/rest/getSong.view":
                identifier = parse_qs(url.query).get("id", [""])[0]
                response = {"song": next((song for song in songs if song["id"] == identifier), None)}
            else:
                response = {}
            data = json.dumps({"subsonic-response": {"status": "ok", **response}}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Subsonic) as upstream:
        address = f"http://127.0.0.1:{upstream.server_port}"
        os.environ.update(APP_DIR=str(app), DATA_DIR=str(data), MUSIC_DIR=str(music), INBOX_DIR=str(inbox),
                          NAVIDROME_INTERNAL=address, NAVIDROME_PUBLIC=address,
                          NAVIDROME_ADMIN_USER="demo", NAVIDROME_ADMIN_PASS="demo-local",
                          DISCOTECA_PAIR_USER="", DISCOTECA_PAIR_PASSWORD="", REQUIRE_AUTH="false",
                          LIDARR_INTERNAL="http://127.0.0.1:1", LIDARR_API_KEY="")
        podcasts = importlib.import_module("podcasts")
        podcasts.SHOWS.clear()
        podcasts.SHOWS["demo"] = "Estúdio de Som"
        podcasts.COVERS["demo"] = "podcast-demo.jpg"
        server = importlib.import_module("server")
        thread = threading.Thread(target=upstream.serve_forever, daemon=True)
        thread.start()
        try:
            with server.ThreadingHTTPServer(("127.0.0.1", 0), server.DiscotecaHandler) as web:
                print(f"http://127.0.0.1:{web.server_port}", flush=True)
                web.serve_forever()
        finally:
            upstream.shutdown()
            thread.join()


if __name__ == "__main__":
    try:
        with TemporaryDirectory(prefix="discoteca-docs-demo-") as directory:
            serve(Path(directory))
    except KeyboardInterrupt:
        pass
