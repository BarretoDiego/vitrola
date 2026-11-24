#!/usr/bin/env python3
"""
Cadastra idempotentemente estacoes de radio verificadas (Rap, Hip-Hop, Black Music
e Radios Brasileiras) no Navidrome via API nativa (/api/radio).
Todas aparecem automaticamente na aba 'Radio' do Tempo (S24+) e no Feishin (Mac).
"""

from __future__ import annotations

import json
import os
import urllib.request

NAVIDROME_URL = os.environ.get("NAVIDROME_URL", "http://127.0.0.1:4533").rstrip("/")
USERNAME = os.environ["NAVIDROME_ADMIN_USER"]
PASSWORD = os.environ["NAVIDROME_ADMIN_PASS"]

STATIONS = [
    # Rap & Hip-Hop Internacional
    ("FIP Hip-Hop (Radio France)", "https://stream.radiofrance.fr/fiphiphop/fiphiphop_hifi.m3u8", "https://www.radiofrance.fr/fip/radio-hip-hop"),
    ("90s90s Hip-Hop & Rap (192k)", "http://streams.90s90s.de/hiphop/mp3-192/streams.90s90s.de/", "https://www.90s90s.de/radios/hiphop-rap"),
    ("Hot 108 JAMZ (Hip-Hop)", "http://sc.hot108.com:4000/", "http://hot108.com/"),
    ("2000 FM - R&B & Hip-Hop", "http://bigrradio.cdnstream1.com/5105_128", "http://www.2000fm.net/"),
    # Rap BR, Black Music & Soul Brasil
    ("Rádio 105 FM (SP — Rap & Black Music)", "https://wz7.servidoresbrasil.com:8070/stream", "https://www.fm105.com.br/"),
    ("Rádio Charme (Black Music BR)", "https://stm6.xcast.com.br:7988/stream", "https://radiocharme.com/"),
    ("Rádio Soul One (Soul & R&B BR)", "https://stream.soulone.com.br/listen/soulone/externo", "https://soulone.com.br/"),
    # Rádios Brasileiras (MPB, Jazz, Cultura, Rock)
    ("Novabrasil FM São Paulo (MPB)", "https://playerservices.streamtheworld.com/api/livestream-redirect/NOVABRASIL_SPAAC.aac", "https://novabrasilfm.com.br/"),
    ("Rádio Eldorado FM (SP)", "https://playerservices.streamtheworld.com/api/livestream-redirect/RADIO_ELDORADOAAC.aac", "https://www.estadao.com.br/eldorado/"),
    ("Rádio Cultura Brasil", "https://player-culturaam.stream.uol.com.br/live/culturaam.m3u8", "https://cultura.uol.com.br/radio/"),
    ("Rádio Batuta MPB (IMS)", "http://radioims.out.airtime.pro:8000/radioims_a", "https://radiobatuta.ims.com.br/"),
    ("Alpha MPB", "https://playerservices.streamtheworld.com/api/livestream-redirect/ALPHAMPBAAC.aac", "https://www.alphafm.com.br/"),
    ("Bossa Jazz Brasil", "https://centova5.transmissaodigital.com:20104/live", "https://bossajazzbrasil.com/"),
    ("Kiss FM 92.5 (SP — Classic Rock)", "https://playerservices.streamtheworld.com/api/livestream-redirect/RADIO_KISSFM_ADP.aac", "https://kissfm.com.br/"),
    # Reggae & Reggae Brasil
    ("Rádio Reggae Brasil", "https://casthttps.suaradionanet.net/13805/stream", "https://radioreggaebrasil.com.br/"),
    ("Rádio Yard Sounds (Reggae BR 320k)", "https://hts10.brascast.com:7966/live", "https://yardsounds.com.br/"),
    ("FIP Reggae (192k AAC)", "http://icecast.radiofrance.fr/fipreggae-hifi.aac", "https://www.fip.fr/reggae/webradio"),
    ("La Grosse Radio Reggae (192k)", "http://hd.lagrosseradio.info/lagrosseradio-reggae-192.mp3", "https://www.lagrosseradio.com/"),
    # Forró Pé de Serra
    ("Rádio Forró Tradicional (Pé de Serra)", "https://forrotradicional.com.br/hls/radioforrotradicional/baixo.m3u8", "https://www.radioforrotradicional.com.br/"),
    ("MGT Forró", "https://cast.mgtradio.net/radio/8050/aac", "https://www.mgtradio.net/"),
    ("Rádio Forró (128k AAC)", "https://stm5.painelcast.com:7600/stream", "https://toligado.net.br/"),
    # Black Music, Groove, Soul & Funk
    ("FIP Groove (192k — Soul, Funk & R&B)", "http://icecast.radiofrance.fr/fipgroove-hifi.aac", "https://www.fip.fr/groove/webradio"),
    ("FUNKY RADIO (Classic Funk 60s/70s)", "https://funkyradio.streamingmedia.it/audio.aac", "https://funky.radio/"),
    # Música Latina (Salsa, Reggaeton, Cumbia, World)
    ("Latina Salsa (128k)", "http://latinasalsa.ice.infomaniak.ch/latinasalsa.mp3", "https://www.latina.fr/"),
    ("Latina Reggaeton (128k)", "http://latinareggaeton.ice.infomaniak.ch/latinareggaeton.mp3", "https://www.latina.fr/"),
    ("Olímpica Stereo Medellín (Salsa & Latina)", "https://playerservices.streamtheworld.com/api/livestream-redirect/OLP_MEDELLINAAC.aac", "https://olimpicastereo.com.co/"),
    ("FIP World / Musiques du Monde (192k)", "http://icecast.radiofrance.fr/fipworld-hifi.aac", "https://www.fip.fr/musiques-du-monde/webradio"),
]


def api(method: str, path: str, token: str | None = None, payload: dict | None = None):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"}
    if token:
        headers["x-nd-authorization"] = f"Bearer {token}"
    req = urllib.request.Request(f"{NAVIDROME_URL}{path}", data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read().decode("utf-8"))


def main() -> None:
    auth = api("POST", "/auth/login", payload={"username": USERNAME, "password": PASSWORD})
    token = auth["token"]
    existing = api("GET", "/api/radio?_start=0&_end=200", token=token)
    existing_urls = {item.get("streamUrl") for item in existing}

    added = 0
    for name, stream_url, home_url in STATIONS:
        if stream_url in existing_urls:
            continue
        api("POST", "/api/radio", token=token, payload={
            "name": name,
            "streamUrl": stream_url,
            "homePageUrl": home_url,
        })
        print(f"  + {name}")
        added += 1
    print(f"Radios configuradas no Navidrome: {len(existing_urls) + added} total ({added} novas).")


if __name__ == "__main__":
    main()
