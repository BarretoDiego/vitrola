#!/usr/bin/env python3
"""
Auditor e downloader estrito de capas reais para a Discoteca do Homelab.
Garante que NENHUMA capa de artista errado (ex: Fernanda Abreu em vez de Racionais MC's)
seja salva no cache.

Fontes em ordem de precisao para catalogo BR + internacional:
  1. Deezer Search API (excelente cobertura de Rap BR, Reggae BR, Forro, MPB, Latina e Internacional)
  2. iTunes Catalog API (BR + US)
  3. MusicBrainz + Cover Art Archive (fallback autoritativo)

Regras estritas:
  - Exige correspondencia real do ARTISTA (rejeita matches apenas por nome de album)
  - Rejeita tributos, karaokes, covers, versoes instrumentais de terceiros
  - Registra auditoria completa em album_covers_audit.json
"""

from __future__ import annotations

import concurrent.futures
import hashlib
import json
import pathlib
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from typing import Any

USER_AGENT = "HomelabDiscotecaAudit/1.0 (https://github.com/diegobarreto)"

BAD_KEYWORDS = (
    "karaoke", "tribute", "made famous", "lullaby", "in the style of",
    "cover version", "piano tribute", "vitamin string", "8-bit", "ringtone",
)

# Aliases conhecidos para match estrito de artista
ARTIST_ALIASES: dict[str, list[str]] = {
    "racionais mcs": ["racionais", "racionais mcs", "racionais mc s", "racionais mc"],
    "bob marley the wailers": ["bob marley", "the wailers", "wailers"],
    "jay z": ["jay z", "jayz", "shawncarter"],
    "the notorious b i g": ["notorious big", "notorious b i g", "biggie"],
    "ms lauryn hill": ["lauryn hill", "ms lauryn hill"],
    "bk": ["bk", "bk'"],
    "adl alem da loucura": ["adl", "alem da loucura"],
    "dk 47": ["dk 47", "dk47", "adl"],
    "calle 13 residente": ["calle 13", "residente"],
    "kase o violadores del verso": ["kase o", "kaseo", "violadores del verso"],
    "clube da esquina elis tom": ["milton nascimento", "lo borges", "elis regina", "tom jobim", "antonio carlos jobim"],
    "jorge ben jor": ["jorge ben", "jorge ben jor"],
    "ponto de equilibrio": ["ponto de equilibrio"],
    "bruno mars silk sonic": ["bruno mars", "silk sonic", "anderson paak"],
    "d angelo": ["d angelo", "dangelo"],
    "natiruts": ["natiruts", "nativus"],
    "ajuliacosta": ["ajuliacosta", "ajulliacosta", "a julia costa"],
    "kl jay": ["kl jay", "kljay", "racionais"],
    "rodrigo ogi": ["rodrigo ogi", "ogi"],
    "raffa moreira": ["raffa moreira", "lil raff"],
    "choice": ["choice", "choice mc"],
    "dk 47": ["dk 47", "dk47", "dk", "adl"],
    "adl": ["adl", "alem da loucura", "lord", "dk 47"],
}

# Overrides manuais verificados para titulos abreviados/especiais no catalogo
SEARCH_OVERRIDES: dict[str, tuple[str, str]] = {
    "pra quem ja mordeu": ("Emicida", "Pra Quem Já Mordeu Um Cachorro Por Comida Até Que Eu Cheguei Longe"),
    "o glorioso retorno": ("Emicida", "O Glorioso Retorno de Quem Nunca Esteve Aqui"),
    "sobre criancas quadris": ("Emicida", "Sobre Crianças, Quadris, Pesadelos e Lições de Casa"),
    "o amor o perdao e a tecnologia": ("FBC", "O Amor, o Perdão e a Tecnologia Irão Nos Levar Para Outro Planeta"),
    "mtbmb": ("Eminem", "Music to Be Murdered By"),
    "mmlp2": ("Eminem", "The Marshall Mathers LP2"),
    "bad": ("Michael Jackson", "Bad"),
    "ra": ("Rodrigo Ogi", "RÁ"),
    "somos maneva": ("Maneva", "Somos Maneva"),
    "dokaz": ("Sidoka", "Doka Language"),
    "mato seco": ("Mato Seco", "Mato Seco"),
    "nativus": ("Natiruts", "Nativus"),
    "quantas vezes voce ja foi amado": ("Baco Exu do Blues", "QVVJFA"),
    "it takes a nation of millions to hold us back": ("Public Enemy", "It Takes a Nation of Millions to Hold Us Back"),
    "na batida vol 3 vol 2": ("KL Jay", "Na Batida"),
    "a mensagem": ("KL Jay", "A Mensagem"),
    "good kid m a a d city": ("Kendrick Lamar", "good kid, m.A.A.d city"),
    "what s going on": ("Marvin Gaye", "What's Going On"),
    "o menino": ("Djonga", "O Menino Que Queria Ser Deus"),
    "nada como um dia": ("Racionais MC's", "Nada Como Um Dia Após o Outro Dia"),
    "raio x": ("Racionais MC's", "Raio X Brasil"),
    "raio x brasil": ("Racionais MC's", "Raio X Brasil"),
    "escolha o seu caminho": ("Racionais MC's", "Escolha o Seu Caminho"),
    "holocausto urbano": ("Racionais MC's", "Holocausto Urbano"),
    "sobrevivendo no inferno": ("Racionais MC's", "Sobrevivendo no Inferno"),
    "cores valores": ("Racionais MC's", "Cores & Valores"),
    "ajuliacosta ep novo testamento": ("Ajuliacosta", "Novo Testamento"),
    "brutas amam choram e sentem raiva": ("Ajuliacosta", "Brutas Amam, Choram e Sentem Raiva"),
    "serie favela vive 1 5": ("ADL", "Favela Vive"),
    "favela vive": ("ADL", "Favela Vive"),
    "a rua e nossa": ("ADL", "A Rua É Nossa"),
    "da favela pro mundo": ("ADL", "Da Favela pro Mundo"),
    "singles eps solo": ("DK 47", "Visão de Cria"),
    "participacoes favela vive": ("DK 47", "Favela Vive"),
    "album solo parcerias adl": ("DK 47", "DK 47"),
    "calzone tapes plaqtudum": ("Recayd Mob", "Plaqtudum"),
    "bem vindo a 777": ("Raffa Moreira", "Bem-Vindo à 777"),
    "batalhas singles classicos": ("Choice", "Choice"),
    "60k so rock": ("Major RD", "Só Rock"),
    "qvvjfa": ("Baco Exu do Blues", "Quantas Vezes Você Já Foi Amado"),
    "o quebra cabeca": ("Choice", "O Quebra-Cabeça"),
    "a volta do rap": ("Choice", "A Volta do Rap"),
    "se tu lutas tu conquistas": ("SNJ", "Se Tu Lutas Tu Conquistas"),
    "declaracao de guerra": ("MV Bill", "Declaração de Guerra"),
    "somos pacifico": ("ChocQuibTown", "Somos Pacífico"),
    "debi tirar mas fotos": ("Bad Bunny", "DeBÍ TiRAR MáS FOToS"),
    "quien da mas": ("Los Cafres", "Quién Da Más"),
    "alabanza": ("Gondwana", "Alabanza"),
    "poder": ("Zona Ganjah", "Poder"),
    "mucho barato": ("Control Machete", "Mucho Barato"),
    "los grandes exitos en espanol": ("Cypress Hill", "Los Grandes Éxitos en Español"),
}

# Capas de edições conferidas. Os catálogos podem devolver outra edição
# (por exemplo, a sessão ao vivo em vez do disco de estúdio).
VERIFIED_COVERS: dict[tuple[str, str], tuple[str, str]] = {
    ("natiruts", "nativus"): (
        "https://immub.org/album/nativus",
        "https://cdn.immub.org/capas/30858/thumbnails/m_30858ca.jpg",
    ),
    ("natiruts", "racaman"): (
        "https://music.apple.com/us/album/ra%C3%A7aman/1119312336",
        "https://is1-ssl.mzstatic.com/image/thumb/Music30/v4/33/67/87/33678768-57ca-fb11-2b3b-bbf6852a6e1a/886443478701.jpg/600x600bb.jpg",
    ),
    ("natiruts", "good vibration"): (
        "https://music.apple.com/us/album/good-vibration/1568237468",
        "https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/45/fa/d3/45fad3e6-4c57-ab8e-5a6a-30e2d9ece21e/886449245635.jpg/600x600bb.jpg",
    ),
    ("chimarruts", "todos somos um"): (
        "https://www.vagalume.com.br/chimarruts/discografia/todos-somos-um.html",
        "https://www.vagalume.com.br/chimarruts/discografia/todos-somos-um.webp",
    ),
    ("ziggy marley", "fly rasta"): (
        "https://www.ziggymarley.com/album/fly-rasta-2014/",
        "https://www.ziggymarley.com/wp-content/uploads/2014/04/flyrasta.jpg",
    ),
    ("stephen marley", "revelation pt 2 the fruit of life"): (
        "https://music.apple.com/us/album/revelation-pt-ii-the-fruit-of-life/1826497911",
        "https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/5e/b3/cf/5eb3cf9b-87c7-2e6a-7576-61fbfd1494d7/00792755852750_Cover.jpg/600x600bb.jpg",
    ),
    ("ky mani marley", "radio"): (
        "https://music.apple.com/us/album/radio/1781739479",
        "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/5e/0f/7d/5e0f7d20-1fa4-2184-401c-8d65143ba366/5034644301211.jpg/600x600bb.jpg",
    ),
    ("adao negro", "so diretoria"): (
        "https://www.brasilmusik.de/a/adao-negro/adao-negro.htm",
        "https://www.brasilmusik.de/a/adao-negro/adao-negro-so-diretoria-ao-.jpg",
    ),
    ("adao negro", "adao negro"): (
        "https://www.brasilmusik.de/a/adao-negro/adao-negro.htm",
        "https://www.brasilmusik.de/a/adao-negro/adao-negro-adao-negro.jpg",
    ),
}


def norm(text: str) -> str:
    s = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode("ascii").lower()
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return s


def album_cache_key(artist: str, album: str) -> str:
    clean_album = re.sub(r"\s*\([^)]*\)", "", album).strip()
    if norm(artist) in {"linkin park", "slipknot"} and re.search(r"\([^)]*edition\)", album, re.I):
        clean_album = re.sub(r"\s*\((?:19|20)\d{2}\)$", "", album).strip()
    return hashlib.sha1(f"{norm(artist)}|{norm(clean_album)}".encode("utf-8")).hexdigest()[:16]


def parse_highlight(item_artist: str, raw: str, *, exact_overrides: bool = False) -> tuple[str, str, str]:
    """Extrai (artist_efetivo, album_limpo, ano) de entradas como 'El Madrileño (C. Tangana, 2021)'."""
    s = raw.strip()
    year = ""
    artist = item_artist
    m = re.match(r"^(.*?)\s*\(([^()]+)\)\s*$", s)
    if m:
        name = m.group(1).strip()
        inside = m.group(2).strip()
        ym = re.search(r"(19\d\d|20\d\d)", inside)
        if ym:
            year = ym.group(1)
        # Se houver nome de artista dentro dos parenteses (ex: "C. Tangana, 2021" ou "com VHOOR, 2021")
        rest = re.sub(r",?\s*(19\d\d|20\d\d)", "", inside).strip(" ,-")
        if rest and not rest.lower().startswith(("com ", "ao vivo", "reedi", "póstumo", "postumo", "dir.", "deluxe", "vol")):
            artist = rest
    else:
        name = s

    # Overrides conhecidos
    n_name = norm(name)
    for k, (ov_a, ov_t) in SEARCH_OVERRIDES.items():
        if n_name == k or (not exact_overrides and len(k) > 2 and n_name.startswith(k)):
            return ov_a, ov_t, year
    return artist, name, year


def artist_matches(expected_artist: str, candidate_artist: str) -> float:
    ne = norm(expected_artist)
    nc = norm(candidate_artist)
    if not ne or not nc:
        return 0.0
    if ne == nc or ne.replace(" ", "") == nc.replace(" ", ""):
        return 1.0

    # Expande aliases e multi-artistas separados por & , / +
    parts = [norm(p) for p in re.split(r"[,&/+]", expected_artist) if norm(p)]
    variants = set(parts + [ne])
    for alias_key, alias_list in ARTIST_ALIASES.items():
        if ne == alias_key or any(p == alias_key for p in parts):
            variants.update(alias_list)

    for v in variants:
        if len(v) < 2:
            continue
        if v == nc:
            return 1.0
        if len(v) >= 4 and (v in nc or nc in v):
            return 0.9
        # Token overlap
        vt = set(v.split())
        ct = set(nc.split())
        if vt and ct:
            inter = vt & ct
            ratio = len(inter) / min(len(vt), len(ct))
            if ratio >= 0.65 and (len(inter) >= 2 or len(next(iter(inter))) >= 4):
                return 0.8 * ratio
    return 0.0


def album_matches(expected_album: str, candidate_album: str) -> float:
    ne = norm(re.sub(r"\s*[\(\[].*?[\)\]]", "", expected_album))
    nc = norm(re.sub(r"\s*[\(\[].*?[\)\]]", "", candidate_album))
    if not ne or not nc:
        return 0.0
    if ne == nc or ne.replace(" ", "") == nc.replace(" ", ""):
        return 1.0
    if len(ne) >= 2 and (ne == nc.split()[0] or (len(ne) >= 3 and (ne in nc or nc in ne))):
        return 0.88
    et = {w for w in ne.split() if len(w) > 1}
    ct = {w for w in nc.split() if len(w) > 1}
    if not et or not ct:
        return 0.0
    inter = et & ct
    return len(inter) / max(len(et), 1)


def is_junk(artist: str, title: str) -> bool:
    comb = f"{artist} {title}".lower()
    return any(b in comb for b in BAD_KEYWORDS)


def http_json(url: str, timeout: int = 10) -> Any:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def search_deezer(artist: str, album: str) -> list[dict[str, Any]]:
    primary = re.split(r"[,&/+]", artist)[0].strip()
    out = []
    for q in [f"{primary} {album}", f'artist:"{primary}" album:"{album}"']:
        try:
            url = "https://api.deezer.com/search/album?" + urllib.parse.urlencode({"q": q, "limit": 12})
            data = http_json(url)
            for row in data.get("data") or []:
                cover = row.get("cover_xl") or row.get("cover_big")
                if not cover or "default" in cover:
                    continue
                out.append({
                    "source": "deezer",
                    "artist": (row.get("artist") or {}).get("name", ""),
                    "title": row.get("title", ""),
                    "cover": cover,
                })
            if out:
                break
        except Exception:
            continue
    return out


def search_itunes(artist: str, album: str) -> list[dict[str, Any]]:
    primary = re.split(r"[,&/+]", artist)[0].strip()
    out = []
    for country in ("BR", "US"):
        try:
            url = "https://itunes.apple.com/search?" + urllib.parse.urlencode({
                "term": f"{primary} {album}",
                "entity": "album",
                "country": country,
                "limit": 12,
            })
            data = http_json(url)
            for row in data.get("results") or []:
                art = (row.get("artworkUrl100") or "").replace("100x100bb", "600x600bb")
                if not art:
                    continue
                out.append({
                    "source": f"itunes-{country.lower()}",
                    "artist": row.get("artistName", ""),
                    "title": row.get("collectionName", ""),
                    "cover": art,
                })
            if out:
                break
        except Exception:
            continue
    return out


def search_musicbrainz(artist: str, album: str) -> list[dict[str, Any]]:
    primary = re.split(r"[,&/+]", artist)[0].strip()
    try:
        q = f'releasegroup:"{album}" AND artist:"{primary}"'
        url = "https://musicbrainz.org/ws/2/release-group/?" + urllib.parse.urlencode({"query": q, "fmt": "json", "limit": 5})
        data = http_json(url, timeout=10)
        out = []
        for rg in data.get("release-groups") or []:
            mbid = rg.get("id")
            ac = " ".join((c.get("name") or "") for c in (rg.get("artist-credit") or []))
            if mbid:
                out.append({
                    "source": "musicbrainz-caa",
                    "artist": ac,
                    "title": rg.get("title", ""),
                    "cover": f"https://coverartarchive.org/release-group/{mbid}/front-500",
                })
        return out
    except Exception:
        return []


def pick_verified_cover(expected_artist: str, expected_album: str, fallback_artist_only: bool = False) -> dict[str, Any] | None:
    verified = VERIFIED_COVERS.get((norm(expected_artist), norm(expected_album)))
    if verified:
        source, cover = verified
        return {"source": source, "artist": expected_artist, "title": expected_album, "cover": cover, "score": 1.0}

    candidates = search_deezer(expected_artist, expected_album) + search_itunes(expected_artist, expected_album)

    best = None
    best_score = 0.0
    for c in candidates:
        if is_junk(c["artist"], c["title"]):
            continue
        a_score = artist_matches(expected_artist, c["artist"])
        if a_score < 0.55:
            continue  # HARD REJECT: wrong artist!
        t_score = album_matches(expected_album, c["title"])
        total = a_score * 0.45 + t_score * 0.55
        if t_score < 0.35 and not fallback_artist_only:
            continue
        if total > best_score:
            best_score = total
            best = {**c, "artistScore": round(a_score, 2), "titleScore": round(t_score, 2), "score": round(total, 2)}

    if best and best["score"] >= 0.58:
        return best

    # Try MusicBrainz Cover Art Archive for exact rare/BR releases
    for c in search_musicbrainz(expected_artist, expected_album):
        a_score = artist_matches(expected_artist, c["artist"])
        t_score = album_matches(expected_album, c["title"])
        if a_score >= 0.55 and t_score >= 0.45:
            return {**c, "artistScore": round(a_score, 2), "titleScore": round(t_score, 2), "score": round(a_score * 0.45 + t_score * 0.55, 2)}

    # If still no exact album match and caller explicitly permits verified artist top album
    if fallback_artist_only and best:
        return best
    return None


def download_image(url: str, dest: pathlib.Path) -> bool:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=14) as r:
            raw = r.read()
        if len(raw) < 1500:
            return False
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(raw)
        return True
    except Exception:
        return False


def run_full_audit(catalog_path: pathlib.Path, data_dir: pathlib.Path, only_missing: bool = False) -> None:
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    items = catalog.get("items", [])
    covers_dir = data_dir / "covers"
    album_dir = data_dir / "album_covers"
    covers_dir.mkdir(parents=True, exist_ok=True)
    album_dir.mkdir(parents=True, exist_ok=True)

    # Limpa arquivos .miss antigos
    for m in album_dir.glob("*.miss"):
        m.unlink(missing_ok=True)

    existing_audit = json.loads((data_dir / "cover_audit.json").read_text(encoding="utf-8")) if (only_missing and (data_dir / "cover_audit.json").exists()) else {}
    audit: dict[str, Any] = {
        "items": dict(existing_audit.get("items", {})),
        "albums": dict(existing_audit.get("albums", {})),
        "summary": {},
    }

    # 1) Audita cada capa principal de item (93 itens)
    def process_item(it: dict[str, Any]) -> tuple[str, dict[str, Any]]:
        iid = it["id"]
        dest = covers_dir / f"{iid}.jpg"
        if only_missing and dest.exists() and dest.stat().st_size > 1500 and audit["items"].get(iid, {}).get("verified"):
            return iid, audit["items"][iid]
        raw_hl = (it.get("highlights") or [it["title"]])[0]
        eff_artist, eff_album, _ = parse_highlight(it["artist"], raw_hl)
        pick = pick_verified_cover(eff_artist, eff_album, fallback_artist_only=True)
        ok = False
        if pick:
            ok = download_image(pick["cover"], dest)
        if not ok:
            dest.unlink(missing_ok=True)
        return iid, {
            "expectedArtist": eff_artist,
            "expectedAlbum": eff_album,
            "verified": ok,
            "matchedArtist": pick["artist"] if pick else None,
            "matchedAlbum": pick["title"] if pick else None,
            "source": pick["source"] if pick else None,
            "score": pick["score"] if pick else 0,
        }

    # 2) Audita cada album individual dentro de highlights
    album_tasks: list[tuple[str, str, str, str]] = []
    seen_keys: set[str] = set()
    for it in items:
        for raw_hl in (it.get("highlights") or [it["title"]]):
            key = album_cache_key(it["artist"], raw_hl)
            if key not in seen_keys:
                seen_keys.add(key)
                eff_artist, eff_album, _ = parse_highlight(it["artist"], raw_hl)
                album_tasks.append((key, eff_artist, eff_album, raw_hl))

    def process_album(task: tuple[str, str, str, str]) -> tuple[str, dict[str, Any]]:
        key, eff_artist, eff_album, raw_hl = task
        dest = album_dir / f"{key}.jpg"
        if only_missing and dest.exists() and dest.stat().st_size > 1500 and audit["albums"].get(key, {}).get("verified"):
            return key, audit["albums"][key]
        pick = pick_verified_cover(eff_artist, eff_album, fallback_artist_only=False)
        ok = False
        if pick:
            ok = download_image(pick["cover"], dest)
        if not ok:
            dest.unlink(missing_ok=True)
        return key, {
            "raw": raw_hl,
            "expectedArtist": eff_artist,
            "expectedAlbum": eff_album,
            "verified": ok,
            "matchedArtist": pick["artist"] if pick else None,
            "matchedAlbum": pick["title"] if pick else None,
            "source": pick["source"] if pick else None,
            "score": pick["score"] if pick else 0,
        }

    print(f"==> Auditando {len(items)} capas principais e {len(album_tasks)} capas individuais de albuns...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        for iid, res in pool.map(process_item, items):
            audit["items"][iid] = res
        for key, res in pool.map(process_album, album_tasks):
            audit["albums"][key] = res

    ok_items = sum(1 for v in audit["items"].values() if v["verified"])
    ok_albums = sum(1 for v in audit["albums"].values() if v["verified"])
    audit["summary"] = {
        "itemsVerified": ok_items,
        "itemsTotal": len(items),
        "albumsVerified": ok_albums,
        "albumsTotal": len(album_tasks),
        "auditedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    (data_dir / "cover_audit.json").write_text(json.dumps(audit, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"==> Auditoria concluida: Itens {ok_items}/{len(items)} | Albuns individuais {ok_albums}/{len(album_tasks)}")
    # Mostra amostra dos nao verificados para revisao
    missed = [v for v in audit["albums"].values() if not v["verified"]]
    print(f"==> Albuns sem capa verificada (usando vinil tipografico limpo): {len(missed)}")
    for m in missed[:20]:
        print(f"   - {m['expectedArtist']} :: {m['expectedAlbum']}")


if __name__ == "__main__":
    cat = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path("/app/catalogo.json")
    dat = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else pathlib.Path("/data")
    only_missing = "--only-missing" in sys.argv
    run_full_audit(cat, dat, only_missing=only_missing)
