#!/usr/bin/env python3
"""Index confirmed track lists for Discoteca's curated releases."""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import pathlib
import re
import threading
import time
import urllib.parse
import urllib.request

from audit_covers import USER_AGENT, album_cache_key, artist_matches, is_junk, norm, parse_highlight

DEEZER = "https://api.deezer.com"
ITUNES = "https://itunes.apple.com"
EDITION = re.compile(r"\b(?:deluxe|bonus|expanded|anniversary|ao vivo|live|acustico|acoustic)\b")
REQUEST_LOCK = threading.Lock()
NEXT_REQUEST = {DEEZER: 0.0, ITUNES: 0.0}
REQUEST_INTERVAL = {DEEZER: .2, ITUNES: 3.1}
RELEASE_ALIASES = {
    ("racionais mc s", "raio x brasil"): "Raio X do Brasil",
    ("racionais mc s", "nada como um dia apos o outro dia"): "Nada Como um Dia Após o Outro Dia, Vol. 1 & 2",
    ("michael jackson", "history"): "HIStory - PAST, PRESENT AND FUTURE - BOOK I",
    ("rashid", "dadiva e divida"): "Dádiva & Dívida",
    ("djonga", "inocente"): 'Inocente "Demotape"',
    ("maneva", "acustico na casa do lago"): "Acústico Na Casa Do Lago (Acústico / Ao Vivo)",
    ("froid", "oxigenio"): "Oxigênio (Corona Disco)",
    ("sabotage", "rap e compromisso"): "Rap É Compromisso (Edição Comemorativa)",
    ("yunk vino", "meu amigo diario vol 1"): "Meu Amigo Diário, Vol. 1 - M.A.D",
    ("banda black rio", "maria fumaca"): "Maria Fumaça (Remasterizado)",
    ("the notorious b i g", "ready to die"): "Ready to Die (The Remaster)",
    ("natiruts", "natiruts acustico no rio de janeiro"): "Natiruts Acústico no Rio de Janeiro (Ao Vivo)",
    ("cidade negra", "lute para viver"): "Lute Pra Viver",
    ("cidade negra", "acustico mtv"): "Acústico Cidade Negra",
    ("maskavo", "transe acustico"): "Maskavo Transe Acústico",
    ("manu chao", "radio bemba sound system"): "Radio Bemba Sound System (Live)",
    ("manu chao", "baionarena"): "Baïonarena (Live)",
    ("violadores del verso", "vivir para contarla"): "Vivir para Contarlo",
    ("cypress hill", "los grandes exitos en espanol"): "Los Grandes Éxitos En Español (Spanish Greatest Hits)",
    ("charlie brown jr", "acustico mtv"): "Acústico (Ao Vivo)",
    ("black alien", "babylon by gus vol 1"): "Babylon By Gus, Vol. 1 - O Ano do Macaco",
    ("tim maia", "tim maia racional vol 1"): "Racional, Vol. 1",
    ("ze ramalho", "a peleja do diabo com o dono do ceu"): "A Peleja do Diabo com o Dono do Céu (Versão com Faixas Bônus)",
    ("slipknot", "antennas to hell"): "Antennas to Hell (Special Edition)",
    ("slipknot", "day of the gusano"): "Day of the Gusano (Live)",
}
APPLE_RELEASE_IDS = {
    ("extra-charlie-brown-jr", "Acústico MTV (2003)"): 1442597460,
    ("extra-jayz", "The Blueprint (2001)"): 1440935272,
    ("extra-maneva", "Acústico na Casa do Lago (2018)"): 1436528081,
    ("br-blackalien", "Babylon by Gus Vol. 1 (2004)"): 977460213,
    ("br-d2", "Acústico MTV (2004)"): 1758667786,
    ("br-rincon", "Mundo Manicongo (2019)"): 1488412452,
    ("br-sabotage", "Sabotage (Póstumo, 2016)"): 1510762858,
    ("br-sabotage", "Mun Rá (2002)"): 1510760657,
    ("br-sabotage", "Originals Demo (2002) (2022)"): 1616712089,
    ("br-sabotage", "Sabotage 50 (2024)"): 1737832501,
    ("br-realidade-cruel", "Só Sangue Bom (1999)"): 1451086918,
    ("br-realidade-cruel", "Entre o Inferno e o Céu (2000)"): 6806172432,
    ("br-realidade-cruel", "Mais Cruel do Que Nunca (2002)"): 6806172590,
    ("br-realidade-cruel", "Quem Vê Cara Não Vê Coração (2003)"): 6806286431,
    ("br-realidade-cruel", "Dos Barracos de Madeirite aos Palácios de Platina (2007)"): 1451312025,
    ("br-realidade-cruel", "A Resistência Permanece Resistindo (2015)"): 1449738395,
    ("br-realidade-cruel", "Em Meio a Tudo Isso a História Continua (Ao Vivo) (2022)"): 1644440961,
    ("br-trilha-sonora-do-gueto", "Us Fracu Num Tem Veiz (2003)"): 1461876639,
    ("br-trilha-sonora-do-gueto", "Aos Vivos (2006)"): 1461882116,
    ("br-trilha-sonora-do-gueto", "Purke Tudu Num Mundu É Vaidade (2008)"): 1461852810,
    ("br-trilha-sonora-do-gueto", "Sem Nome Nem Placa (2011)"): 985912827,
    ("br-trilha-sonora-do-gueto", "Du Lixu au Luxu (2015)"): 983783674,
    ("br-trilha-sonora-do-gueto", "WWW (2022)"): 1624311037,
    ("br-faccao-central", "Juventude de Atitude (1995)"): 1648781758,
    ("br-faccao-central", "Estamos de Luto (1998)"): 1648781803,
    ("br-faccao-central", "Versos Sangrentos (1999)"): 1648787595,
    ("br-faccao-central", "A Marcha Fúnebre Prossegue (2001)"): 1649313135,
    ("br-faccao-central", "Direto do Campo de Extermínio (2003)"): 1641313165,
    ("br-faccao-central", "Ao Vivo (2005)"): 1655377486,
    ("br-faccao-central", "O Espetáculo do Circo dos Horrores (2006)"): 1369457613,
    ("br-faccao-central", "A Voz do Periférico (2015)"): 1484343442,
    ("br-mc-zoio-de-gato", "Brinco de Diamante (2022)"): 1651727429,
    ("br-mc-zoio-de-gato", "As Melhores de 2022 (2023)"): 1684979996,
    ("br-509-e", "Provérbios 13 (2000)"): 1743996203,
    ("br-detentos-do-rap", "Apologia ao Crime (1998)"): 6805520636,
    ("br-detentos-do-rap", "O Pesadelo Continua (1999)"): 6806283646,
    ("br-detentos-do-rap", "Quebrando as Algemas do Preconceito (2001)"): 1743974938,
    ("br-face-da-morte", "Quadrilha de Morte (1998)"): 1534592748,
    ("br-face-da-morte", "O Crime do Raciocínio (1999)"): 1711853170,
    ("br-face-da-morte", "Feito no Brasil (2004)"): 1613994395,
    ("br-expressao-ativa", "Na Dor de uma Lágrima (2002)"): 1527998447,
    ("br-expressao-ativa", "Dinastia (2000)"): 1528007119,
    ("br-rzo", "Todos São Manos (1999)"): 1105724677,
    ("br-rzo", "Evolução É uma Coisa (2003)"): 1105722158,
    ("br-a-familia", "Cantando Com a Alma (2004)"): 1582320030,
    ("klj-simz-gibbs", "The Forever Story (JID, 2022)"): 1637738689,
    ("us-nas", "Illmatic (1994)"): 662324135,
    ("us-wutang-mobb", "Enter the Wu-Tang (36 Chambers) (1993)"): 1746566237,
    ("blk-silksonic", "24K Magic (2016)"): 1161503945,
    ("reg-natiruts", "Good Vibration (2021)"): 1568237468,
    ("reg-natiruts", "Natiruts - Show de Despedida (Ao Vivo) (2024)"): 1749085613,
    ("reg-ziggy-marley", "Fly Rasta (2014)"): 821186029,
    ("reg-stephen-marley", "Revelation Pt. 1: The Root of Life (2011)"): 1440808727,
    ("reg-stephen-marley", "Revelation Pt. 2: The Fruit of Life (2016)"): 1826497911,
    ("reg-rappa", "O Silêncio Q Precede o Esporro (2003)"): 156745656,
    ("mpb-tim", "Tim Maia Racional Vol. 1 (1975)"): 1455936136,
    ("lat-residente", "Residente (2017)"): 1214464925,
    ("lat-residente", "Las Letras Ya No Importan (2024)"): 1733108502,
    ("lat-kaseo", "Kase.O Jazz Magnetism (2011)"): 477118867,
    ("bon-skrillex", "Scary Monsters and Nice Sprites (2010)"): 409001929,
    ("rock-ze-ramalho", "A Peleja do Diabo com o Dono do Céu (1979)"): 1482610411,
    ("metal-linkin-park-extras", "Road to Revolution: Live at Milton Keynes (2008)"): 296580211,
    ("metal-linkin-park-extras", "UNSHATTER Film Soundtrack (Live in São Paulo) (2026)"): 6794460856,
    ("metal-slipknot", "Iowa (2001)"): 927744704,
    ("metal-slipknot", "Vol. 3: (The Subliminal Verses) (2004)"): 926184050,
}
IMMUB_RELEASES = {
    ("reg-natiruts", "Nativus (1997)"): ("nativus", None, 12),
    ("forro-gonzaga-dom", "Isso Aqui Tá Bom Demais (Dominguinhos, 1985)"): ("isso-aqui-ta-bom-demais", "RCA Camden", 12),
}
PRESERVED_RELEASES = {
    ("br-mc-zoio-de-gato", "Fábrica de Bico (2023)"): {
        "label": "Mc Zoio de Gato Oficial",
        "editionDate": "2023-04-28",
        "genre": "Funk Paulista",
        "source": "Qobuz",
        "url": "https://www.qobuz.com/se-en/album/fabrica-de-bico-mc-zoio-de-gato-and-tropa-da-ws/bpau6zoszl7qa",
        "tracks": [
            ("Fabrica de Bico", 592), ("Primeiro Comando", 364), ("Amor só de Mãe", 278),
            ("Lança com Docinho", 191), ("Águas Limpas e Águas Sujas", 208),
            ("Assalto Tenebroso", 191), ("Sou da Veene", 201),
        ],
    },
    ("metal-slipknot-extras", "Mate. Feed. Kill. Repeat. (1996)"): {
        "label": "Pale One Music",
        "editionDate": "1996-10-31",
        "source": "MusicBrainz",
        "url": "https://musicbrainz.org/release/ce4722b7-7d58-4f7d-b76d-cb4b37fb661b",
        "tracks": [
            ("Slipknot", 416), ("Gently", 317), ("Do Nothing/Bitchslap", 260), ("Only One", 154),
            ("Tattered & Torn", 158), ("Confessions", 305), ("Some Feel", 216), ("Killers Are Quiet / Dogfish Rising", 1243),
        ],
    },
}


def fetch_json(url: str, **params) -> dict:
    endpoint = next(base for base in NEXT_REQUEST if url.startswith(base + "/"))
    if params:
        url += "?" + urllib.parse.urlencode(params)
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for _ in range(3):
        with REQUEST_LOCK:
            wait = max(0, NEXT_REQUEST[endpoint] - time.monotonic())
            NEXT_REQUEST[endpoint] = time.monotonic() + wait + REQUEST_INTERVAL[endpoint]
        time.sleep(wait)
        try:
            with urllib.request.urlopen(request, timeout=9) as response:
                data = json.load(response)
        except (OSError, ValueError):
            return {}
        if isinstance(data, dict) and data.get("error", {}).get("code") == 4:
            with REQUEST_LOCK:
                NEXT_REQUEST[endpoint] = max(NEXT_REQUEST[endpoint], time.monotonic() + 5)
            continue
        return data if isinstance(data, dict) else {}
    return {}


def release_matches(expected: str, found: str) -> bool:
    want, got = norm(expected), norm(found)
    if want == got or want.replace(" ", "") == got.replace(" ", ""):
        return bool(want)
    # Digital listings can append the remaster year, or mark a single as such.
    trim = r" (?:\d{4} )?(?:remaster(?:ed)?(?: \d{4})?|single|ep)$"
    return bool(want) and re.sub(trim, "", want) == re.sub(trim, "", got) and (
        EDITION.findall(want) == EDITION.findall(got)
    )


def title_matches(artist: str, album: str, found: str) -> bool:
    alias = RELEASE_ALIASES.get((norm(artist), norm(album)))
    return release_matches(album, found) or bool(alias and release_matches(alias, found))


def same_artist(expected: str, found: str) -> bool:
    def words(name: str) -> list[str]:
        return [word for word in norm(name).split() if word not in ("e", "and")]
    return artist_matches(expected, found) >= .9 or bool(words(expected) and words(expected) == words(found))


def find_deezer(artist: str, album: str, year: str) -> dict | None:
    result = fetch_json(DEEZER + "/search/album", q=f"{artist} {album}", limit=18)
    candidates = [
        (name, row) for row in result.get("data", [])
        if (name := (row.get("artist") or {}).get("name", ""))
        and same_artist(artist, name)
        and title_matches(artist, album, row.get("title", ""))
        and not is_junk(name, row["title"])
    ]
    candidates.sort(key=lambda pair: (norm(pair[0]) != norm(artist), norm(pair[1]["title"]) != norm(album)))
    for _, candidate in candidates[:3]:
        identifier = candidate["id"]
        release = fetch_json(f"{DEEZER}/album/{identifier}")
        if not release.get("nb_tracks"):
            continue
        data = fetch_json(f"{DEEZER}/album/{identifier}/tracks", limit=100)
        rows = data.get("data", [])
        while data.get("next") and len(rows) < release["nb_tracks"]:
            data = fetch_json(f"{DEEZER}/album/{identifier}/tracks", limit=100, index=len(rows))
            if not data.get("data"):
                break
            rows.extend(data["data"])
        if len(rows) != release["nb_tracks"] or not all(r.get("title") for r in rows):
            continue
        return {
            "title": release["title"], "artist": (release.get("artist") or {}).get("name", artist),
            "year": year or release.get("release_date", "")[:4], "editionDate": release.get("release_date"),
            "genre": ", ".join(g["name"] for g in (release.get("genres") or {}).get("data", []) if g.get("name")),
            "label": release.get("label"), "source": "Deezer", "url": f"https://www.deezer.com/album/{identifier}",
            "tracks": [
                {"title": r["title"], "artist": (r.get("artist") or {}).get("name"),
                 "duration": r.get("duration"), "disc": r.get("disk_number"), "number": r.get("track_position"),
                 "isrc": r.get("isrc"), "explicit": r.get("explicit_lyrics")}
                for r in rows
            ],
        }
    return None


def apple_release(rows: list[dict], identifier: int, year: str) -> dict | None:
    album = next((r for r in rows if r.get("collectionId") == identifier and r.get("wrapperType") == "collection"), None)
    songs = [r for r in rows if r.get("collectionId") == identifier and r.get("kind") == "song"]
    if not album or not songs or len(songs) != album.get("trackCount"):
        return None
    return {
        "title": album["collectionName"], "artist": album["artistName"], "genre": album.get("primaryGenreName"),
        "year": year or album.get("releaseDate", "")[:4], "editionDate": album.get("releaseDate", "")[:10],
        "source": "Apple Music", "url": f"https://music.apple.com/album/{identifier}",
        "tracks": [
            {"title": r["trackName"], "artist": r.get("artistName"),
             "duration": round(r["trackTimeMillis"] / 1000) if r.get("trackTimeMillis") else None,
             "disc": r.get("discNumber"), "number": r.get("trackNumber"),
             "explicit": r.get("trackExplicitness") == "explicit" if r.get("trackExplicitness") else None}
            for r in songs
        ],
    }


def find_apple(artist: str, album: str, year: str) -> dict | None:
    for country in ("BR", "US"):
        result = fetch_json(ITUNES + "/search", term=f"{artist} {album}", entity="album", limit=12, country=country)
        for row in result.get("results", []):
            if (not row.get("collectionId") or not same_artist(artist, row.get("artistName", ""))
                    or not title_matches(artist, album, row.get("collectionName", ""))):
                continue
            data = fetch_json(ITUNES + "/lookup", id=row["collectionId"], entity="song", country=country)
            release = apple_release(data.get("results", []), row["collectionId"], year)
            if release:
                return release
    return None


def curate_releases(catalog: dict) -> dict:
    releases = {}
    for item in catalog["items"]:
        for raw in item.get("highlights") or [item["title"]]:
            key = f'{item["id"]}:{album_cache_key(item["artist"], raw)}'
            artist, name, year = parse_highlight(item["artist"], raw, exact_overrides=True)
            if match := re.match(r"^(.*?)\s*\((?:[^()]*,\s*)?(?:19|20)\d{2}\)$", raw):
                # parse_highlight applies short aliases and corresponding artist overrides.
                declared = match[1].strip()
                if not name or re.search(r"\([^()]+\)", declared):
                    name = declared
            releases[key] = {"artist": artist, "title": name, "year": year, "raw": raw, "itemId": item["id"]}
    return releases


def retain_confirmed(indexed: dict, expected: dict) -> dict:
    confirmed = {}
    for key, release in indexed.items():
        row = expected.get(key)
        if not row or release.get("raw") != row["raw"] or not same_artist(row["artist"], release["artist"]):
            continue
        identifier = APPLE_RELEASE_IDS.get((row["itemId"], row["raw"]))
        known = identifier and release.get("source") == "Apple Music" and release.get("url", "").endswith(f"/{identifier}")
        if known or title_matches(row["artist"], row["title"], release["title"]):
            confirmed[key] = release
    return confirmed


def apple_release_page(identifier: int, year: str) -> dict | None:
    for country in ("us", "br", "pt"):
        url = f"https://music.apple.com/{country}/album/{identifier}"
        request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        try:
            with urllib.request.urlopen(request, timeout=9) as response:
                html = response.read().decode("utf-8")
            match = re.search(r'<script[^>]+id=["\']?schema:music-album["\']?[^>]*>(.*?)</script>', html, re.S)
            album = json.loads(match[1]) if match else {}
        except (OSError, ValueError):
            continue
        rows = album.get("tracks", [])
        names = [artist["name"] for artist in album.get("byArtist", []) if artist.get("name")]
        if not album.get("name") or not rows or not names or not all(r.get("name") for r in rows):
            continue
        tracks = []
        for position, row in enumerate(rows, 1):
            stamp = re.fullmatch(r"PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", row.get("duration") or "")
            duration = sum(int(value or 0) * unit for value, unit in zip(stamp.groups(), (3600, 60, 1))) if stamp else None
            tracks.append({"title": row["name"], "duration": duration, "number": position})
        return {
            "title": album["name"], "artist": " & ".join(names),
            "genre": ", ".join(genre for genre in album.get("genre", []) if genre != "Music"),
            "year": year or album.get("datePublished", "")[:4],
            "editionDate": album.get("datePublished"), "source": "Apple Music", "url": url, "tracks": tracks,
        }
    return None


def known_apple_releases(pending: dict) -> dict:
    verified_ids = [(key, identifier) for key, row in pending.items()
                    if (identifier := APPLE_RELEASE_IDS.get((row["itemId"], row["raw"])))]
    confirmed = {}
    for offset in range(0, len(verified_ids), 6):
        batch = verified_ids[offset:offset + 6]
        ids = ",".join(str(identifier) for _, identifier in batch)
        data = fetch_json(ITUNES + "/lookup", id=ids, entity="song", country="US")
        for key, identifier in batch:
            row = pending[key]
            release = apple_release(data.get("results", []), identifier, row["year"]) or apple_release_page(identifier, row["year"])
            if release and same_artist(row["artist"], release["artist"]):
                confirmed[key] = {**release, "raw": row["raw"], "itemId": row["itemId"]}
    return confirmed


def known_immub_releases(pending: dict) -> dict:
    confirmed = {}
    for key, row in pending.items():
        info = IMMUB_RELEASES.get((row["itemId"], row["raw"]))
        if not info:
            continue
        slug, label, count = info
        url = f"https://immub.org/album/{slug}"
        request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        try:
            with urllib.request.urlopen(request, timeout=9) as response:
                html = response.read().decode("utf-8")
            match = re.search(r"var playlist\s*=\s*(\[.*?\]);", html, re.S)
            songs = json.loads(match[1]) if match else []
        except (OSError, ValueError):
            continue
        if len(songs) != count or not all(s.get("title") and s.get("faixa") for s in songs):
            continue
        confirmed[key] = {
            **row, "source": "IMMuB", "url": url, "label": label,
            "tracks": [{"title": s["title"], "artist": s.get("author"), "number": s["faixa"]} for s in songs],
        }
    return confirmed


def save(output: pathlib.Path, albums: dict) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    staged = output.with_suffix(".tmp")
    staged.write_text(json.dumps({"albums": albums}, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    staged.replace(output)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", type=pathlib.Path)
    parser.add_argument("output", type=pathlib.Path)
    parser.add_argument("--apple", action="store_true", help="try the Apple catalog for remaining releases")
    args = parser.parse_args()
    catalog = json.loads(args.catalog.read_text(encoding="utf-8"))
    expected = curate_releases(catalog)
    existing = json.loads(args.output.read_text(encoding="utf-8")).get("albums", {}) if args.output.exists() else {}
    albums = retain_confirmed(existing, expected)
    for key, row in expected.items():
        if metadata := PRESERVED_RELEASES.get((row["itemId"], row["raw"])):
            albums[key] = {
                **row, **metadata,
                "tracks": [
                    {"title": title, "artist": row["artist"], "duration": duration, "disc": 1, "number": number}
                    for number, (title, duration) in enumerate(metadata["tracks"], 1)
                ],
            }
    albums.update(known_apple_releases({key: row for key, row in expected.items() if key not in albums}))
    albums.update(known_immub_releases({key: row for key, row in expected.items() if key not in albums}))
    pending = {key: row for key, row in expected.items() if key not in albums}

    def resolve(row: dict) -> dict | None:
        finder = find_apple if args.apple else find_deezer
        release = finder(row["artist"], row["title"], row["year"])
        return {**release, "raw": row["raw"], "itemId": row["itemId"]} if release else None

    with concurrent.futures.ThreadPoolExecutor(max_workers=3 if args.apple else 6) as executor:
        tasks = {executor.submit(resolve, row): key for key, row in pending.items()}
        for index, future in enumerate(concurrent.futures.as_completed(tasks), 1):
            key = tasks[future]
            release = future.result()
            if release:
                albums[key] = release
            if index % 25 == 0:
                save(args.output, albums)
                print(f"{index}/{len(pending)} analisados, {len(albums)}/{len(expected)} confirmados", flush=True)
    save(args.output, albums)
    print(f"{len(albums)}/{len(expected)} lançamentos, {sum(len(a['tracks']) for a in albums.values())} faixas.", flush=True)


if __name__ == "__main__":
    main()
