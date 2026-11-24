"""Device pairing and a read-only OpenSubsonic gateway, shared by Linux and macOS."""

from __future__ import annotations

import argparse
from contextlib import closing, contextmanager
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import unicodedata
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

INVITE_SECONDS = 600
REQUEST_SECONDS = 120
DELIVERY_SECONDS = 90
HEX32 = re.compile(r"[0-9a-f]{32}")
HEX64 = re.compile(r"[0-9a-f]{64}")
REQUEST_ID = re.compile(r"[0-9a-f]{24}")
PAIR_ROOT = "/api/pair/v1"
MEDIA_ROOT = "/paired/rest/"
ALLOWED = {
    "ping": set(), "search3": {"query", "artistCount", "artistOffset", "albumCount", "albumOffset", "songCount", "songOffset"},
    "getAlbumList2": {"type", "size", "offset", "fromYear", "toYear", "genre"}, "getArtists": set(),
    "getAlbum": {"id"}, "getArtist": {"id"}, "getSong": {"id"}, "getLyricsBySongId": {"id"},
    "getInternetRadioStations": set(), "getCoverArt": {"id", "size"},
    "stream": {"id", "format", "maxBitRate", "timeOffset"}, "download": {"id"},
}
MEDIA = {"getCoverArt", "stream", "download"}

LANDING = b'''<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Parear com a Discoteca</title>
<style>
:root{color-scheme:light dark;font:16px system-ui}body{margin:10vh auto;padding:1.5rem;max-width:28rem}
h1{line-height:1.1}p{line-height:1.55}a,button{display:inline-block;padding:.85rem 1rem;border-radius:.75rem;
font:inherit;font-weight:700;margin:.4rem .4rem .4rem 0}a{color:white;background:#6345a1;text-decoration:none}
input{box-sizing:border-box;width:100%;margin:.5rem 0;padding:.7rem;font:inherit} [hidden]{display:none!important}
</style>
<main><h1>Parear com a Discoteca</h1>
<p>Abra o convite no app e compare o c&oacute;digo com o que aparece no servidor.</p>
<a id="open" hidden>Abrir Discoteca</a><button id="copy" hidden>Copiar convite</button>
<p id="status" role="status"></p><input id="invite" aria-label="Link de pareamento" readonly hidden></main>
<script>
const p=new URLSearchParams(location.hash.slice(1)), secret=p.get('pair');
const open=document.querySelector('#open'), copy=document.querySelector('#copy');
const status=document.querySelector('#status'), invite=document.querySelector('#invite');
if(p.get('v')==='1' && /^[a-f0-9]{32}$/.test(secret||'')){
  const link=location.href;
  history.replaceState(null,'',location.pathname);
  open.href='discoteca://parear?'+new URLSearchParams({v:'1',server:location.origin,pair:secret,name:p.get('name')||'Discoteca'});
  invite.value=link;open.hidden=copy.hidden=false;
  copy.onclick=async()=>{try{await navigator.clipboard.writeText(link);status.textContent='Convite copiado.';}
    catch{invite.hidden=false;invite.select();status.textContent='Copie o link e cole em Ajustes no app.';}};
}else{status.textContent='Abra o QR ou o link exibido no servidor.';}
</script></html>'''


class PairError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def code_for(secret: str, nonce: str) -> str:
    mac = hmac.digest(bytes.fromhex(secret), nonce.encode(), "sha256")
    return f"{int.from_bytes(mac[:4], 'big') % 1_000_000:06d}"


def clean_name(value) -> str:
    value = value if isinstance(value, str) else ""
    return "".join(c for c in value if unicodedata.category(c)[0] != "C").strip()[:64] or "Discoteca"


def https_origin(value: str) -> str:
    try:
        url = urlsplit(value.strip())
        port = url.port
    except (AttributeError, ValueError) as exc:
        raise PairError(400, "Informe o endereço HTTPS do servidor.") from exc
    if (url.scheme != "https" or not url.hostname or url.username is not None or url.password is not None
            or url.path not in ("", "/") or url.query or url.fragment or port == 0
            or not re.fullmatch(r"(?:[a-zA-Z0-9.-]+|\[[a-fA-F0-9:]+\])(?::[0-9]+)?", url.netloc)):
        raise PairError(400, "Informe o endereço HTTPS do servidor, sem caminho ou credenciais.")
    return f"https://{url.netloc.lower()}"


def valid(value, pattern) -> bool:
    return isinstance(value, str) and pattern.fullmatch(value) is not None


class Pairing:
    def __init__(self, store: Path, upstream: str, username: str, password: str, catalog: bool = False):
        self.store = store
        self.upstream = upstream.rstrip("/")
        self.username = username
        self.password = password
        self.catalog = catalog
        self.instance = secrets.token_hex(16)
        self.http = build_opener(ProxyHandler({}), NoRedirect())

    @contextmanager
    def transaction(self):
        self.store.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd = os.open(self.store, os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
        try:
            os.fchmod(fd, 0o600)
        finally:
            os.close(fd)
        db = sqlite3.connect(self.store, timeout=10, isolation_level=None)
        db.row_factory = sqlite3.Row
        try:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS invites (
                    hash TEXT PRIMARY KEY, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS requests (
                    id TEXT PRIMARY KEY, invite TEXT NOT NULL, nonce TEXT NOT NULL, device TEXT NOT NULL,
                    code TEXT NOT NULL, expires INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
                    delivery INTEGER, UNIQUE(invite, nonce)
                );
                CREATE TABLE IF NOT EXISTS devices (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, created INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS signing (key TEXT PRIMARY KEY);
            """)
            db.execute("BEGIN IMMEDIATE")
            now = int(time.time())
            db.execute("DELETE FROM invites WHERE expires <= ?", (now,))
            db.execute("DELETE FROM requests WHERE expires <= ? AND COALESCE(delivery, 0) <= ?", (now, now))
            yield db, now
            db.commit()
        finally:
            db.close()

    def invite(self, origin: str, name: str) -> dict:
        origin, name = https_origin(origin), clean_name(name)
        secret = secrets.token_hex(16)
        with self.transaction() as (db, now):
            db.execute("DELETE FROM invites WHERE used=0")
            db.execute("UPDATE requests SET status='denied' WHERE status='pending'")
            expires = now + INVITE_SECONDS
            db.execute("INSERT INTO invites(hash, expires) VALUES (?, ?)", (digest(secret), expires))
        fragment = urlencode({"v": 1, "name": name, "pair": secret})
        return {"url": f"{origin}/parear#{fragment}", "expiresAt": expires}

    def claim(self, body: dict) -> dict:
        secret, nonce = body.get("secret"), body.get("nonce")
        if not valid(secret, HEX32) or not valid(nonce, HEX32):
            raise PairError(400, "Convite inválido.")
        invite = digest(secret)
        with self.transaction() as (db, now):
            old = db.execute("SELECT id, code FROM requests WHERE invite=? AND nonce=?", (invite, nonce)).fetchone()
            if old:
                return {"requestId": old["id"], "code": old["code"]}
            slot = db.execute("SELECT expires, used FROM invites WHERE hash=?", (invite,)).fetchone()
            if not slot or slot["used"]:
                raise PairError(410, "Convite vencido ou já utilizado. Gere outro no servidor.")
            if db.execute("SELECT count(*) FROM requests WHERE invite=?", (invite,)).fetchone()[0] >= 5:
                raise PairError(429, "Muitas tentativas neste convite. Gere outro no servidor.")
            request_id, code = secrets.token_hex(12), code_for(secret, nonce)
            db.execute("INSERT INTO requests(id, invite, nonce, device, code, expires) VALUES (?, ?, ?, ?, ?, ?)",
                       (request_id, invite, nonce, clean_name(body.get("device")), code, min(slot["expires"], now + REQUEST_SECONDS)))
        return {"requestId": request_id, "code": code}

    def pending(self) -> list[dict]:
        with self.transaction() as (db, _):
            return [dict(row) for row in db.execute(
                "SELECT id, device, code, expires AS expiresAt FROM requests WHERE status='pending' ORDER BY expires"
            )]

    def devices(self) -> list[dict]:
        with self.transaction() as (db, _):
            return [dict(row) for row in db.execute("SELECT id, name, created AS createdAt FROM devices ORDER BY created")]

    @staticmethod
    def device_key(db, row) -> str:
        signing = db.execute("SELECT key FROM signing").fetchone()
        if signing is None:
            signing = (secrets.token_hex(32),)
            db.execute("INSERT INTO signing VALUES (?)", signing)
        return hmac.digest(bytes.fromhex(signing[0]), f'{row["id"]}:{row["nonce"]}'.encode(), "sha256").hex()

    def decide(self, request_id: str, approve: bool) -> dict:
        if approve and not (self.upstream and self.username and self.password):
            raise PairError(503, "Configure a conta da biblioteca no servidor antes de aprovar.")
        with self.transaction() as (db, now):
            row = db.execute("SELECT * FROM requests WHERE id=? AND status='pending'", (request_id,)).fetchone()
            if not row:
                raise PairError(404, "Pedido vencido ou inexistente.")
            if approve:
                if db.execute("SELECT count(*) FROM devices").fetchone()[0] >= 64:
                    raise PairError(409, "Revogue um aparelho antes de aprovar outro.")
                key = self.device_key(db, row)
                db.execute("INSERT INTO devices VALUES (?, ?, ?, ?)", (request_id, row["device"], digest(key), now))
                db.execute("UPDATE invites SET used=1 WHERE hash=?", (row["invite"],))
                db.execute("UPDATE requests SET status='denied' WHERE invite=? AND status='pending'", (row["invite"],))
            db.execute("UPDATE requests SET status=?, delivery=? WHERE id=?",
                       ("approved" if approve else "denied", now + DELIVERY_SECONDS if approve else None, request_id))
        return {"status": "approved" if approve else "denied"}

    def revoke(self, device_id: str) -> dict:
        with self.transaction() as (db, _):
            if not db.execute("DELETE FROM devices WHERE id=?", (device_id,)).rowcount:
                raise PairError(404, "Aparelho não encontrado.")
            db.execute("UPDATE requests SET status='denied', delivery=NULL WHERE id=?", (device_id,))
        return {"status": "revoked"}

    def result(self, request_id: str, secret: str, acknowledge: bool = False) -> dict:
        if not valid(secret, HEX32) or not valid(request_id, REQUEST_ID):
            raise PairError(400, "Pedido inválido.")
        with self.transaction() as (db, now):
            row = db.execute("SELECT * FROM requests WHERE id=? AND invite=?", (request_id, digest(secret))).fetchone()
            if not row:
                raise PairError(410, "Pedido vencido ou inválido.")
            status = row["status"]
            if status == "approved":
                if acknowledge:
                    db.execute("UPDATE requests SET delivery=NULL WHERE id=?", (request_id,))
                elif (row["delivery"] or 0) > now:
                    return {"status": status, "key": self.device_key(db, row), "catalog": self.catalog}
            return {"status": status}

    def fetch(self, endpoint: str, query: str, range_value: str | None = None):
        try:
            args = parse_qs(query, max_num_fields=24, keep_blank_values=True)
        except ValueError as exc:
            raise PairError(400, "Parâmetros inválidos.") from exc
        keys = args.get("apiKey", [])
        if len(keys) != 1 or not valid(keys[0], HEX64):
            raise PairError(401, "Aparelho sem autorização.")
        key = keys[0]
        # Read-only lookup on every request, including each new playback range.
        if not self.store.is_file():
            raise PairError(401, "Aparelho sem autorização.")
        with closing(sqlite3.connect(f"{self.store.resolve().as_uri()}?mode=ro", uri=True)) as db:
            device = db.execute("SELECT id FROM devices WHERE token=?", (digest(key),)).fetchone()
        if device is None:
            raise PairError(401, "Aparelho revogado ou sem autorização.")
        if endpoint not in ALLOWED:
            raise PairError(403, "Este pareamento permite apenas ler e reproduzir a biblioteca.")
        if not (self.upstream and self.username and self.password):
            raise PairError(503, "A biblioteca deste servidor está indisponível.")
        salt = secrets.token_hex(16)
        token = hashlib.md5((self.password + salt).encode(), usedforsecurity=False).hexdigest()
        fields = [("u", self.username), ("t", token), ("s", salt), ("v", "1.16.1"), ("c", "DiscotecaPair"), ("f", "json")]
        fields.extend((name, value) for name in ALLOWED[endpoint] for value in args.get(name, ()))
        headers = {}
        if endpoint in MEDIA and range_value and re.fullmatch(r"bytes=(?:[0-9]+-[0-9]*|-[0-9]+)", range_value):
            headers["Range"] = range_value
        destination = f"{self.upstream}/rest/{endpoint}.view?{urlencode(fields)}"
        try:
            return self.http.open(Request(destination, headers=headers), timeout=20)
        except HTTPError as exc:
            code = exc.code
            exc.close()
            raise PairError(416 if code == 416 else 502, "O Navidrome não conseguiu entregar a faixa.") from exc
        except (URLError, OSError) as exc:
            raise PairError(502, "A biblioteca deste servidor está indisponível.") from exc

    def handle(self, handler: BaseHTTPRequestHandler) -> bool:
        path = urlsplit(handler.path)
        if path.path == "/parear" and handler.command == "GET":
            handler.send_response(200)
            handler.send_header("Content-Type", "text/html; charset=utf-8")
            handler.send_header("Cache-Control", "no-store")
            handler.send_header("Referrer-Policy", "no-referrer")
            handler.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
            handler.end_headers()
            handler.wfile.write(LANDING)
            return True
        if not (path.path.startswith(PAIR_ROOT + "/") or path.path.startswith(MEDIA_ROOT)):
            return False
        try:
            if len(handler.path) > 8192:
                raise PairError(414, "Endereço muito longo.")
            if path.path == f"{PAIR_ROOT}/health" and handler.command == "GET":
                send_json(handler, 200, {"version": 1, "instance": self.instance})
            elif path.path == f"{PAIR_ROOT}/claims" and handler.command == "POST":
                handler.connection.settimeout(15)
                try:
                    length = int(handler.headers.get("Content-Length", "0"))
                    if not 0 < length <= 2048 or handler.headers.get_content_type() != "application/json":
                        raise ValueError
                    body = json.loads(handler.rfile.read(length))
                    if not isinstance(body, dict):
                        raise ValueError
                except (ValueError, UnicodeError) as exc:
                    raise PairError(400, "Pedido inválido.") from exc
                send_json(handler, 201, self.claim(body))
            elif match := re.fullmatch(PAIR_ROOT + r"/claims/([a-f0-9]{24})(/ack)?", path.path):
                ack = match[2] is not None
                if handler.command != ("POST" if ack else "GET"):
                    raise PairError(405, "Método inválido.")
                send_json(handler, 200, self.result(match[1], handler.headers.get("X-Pair-Secret", ""), ack))
            elif (media := re.fullmatch(MEDIA_ROOT + r"([A-Za-z0-9]+)\.view", path.path)) and handler.command in ("GET", "HEAD"):
                with self.fetch(media[1], path.query, handler.headers.get("Range")) as upstream:
                    handler.send_response(upstream.status)
                    for key in ("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"):
                        value = upstream.headers.get(key)
                        if value:
                            handler.send_header(key, value)
                    handler.send_header("Cache-Control", "private, no-store")
                    handler.send_header("X-Content-Type-Options", "nosniff")
                    handler.send_header("Referrer-Policy", "no-referrer")
                    handler.end_headers()
                    if handler.command == "GET":
                        shutil.copyfileobj(upstream, handler.wfile, 128 * 1024)
            else:
                send_json(handler, 404, {"error": "Rota de pareamento inexistente."})
        except PairError as exc:
            send_json(handler, exc.status, {"error": str(exc)})
        except sqlite3.Error:
            send_json(handler, 503, {"error": "Pareamento indisponível. Tente novamente."})
        except TimeoutError:
            handler.close_connection = True
        except (BrokenPipeError, ConnectionResetError):
            pass
        return True


def send_json(handler, status: int, payload: dict):
    data = json.dumps(payload, ensure_ascii=False).encode()
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Content-Length", str(len(data)))
    handler.end_headers()
    if handler.command != "HEAD":
        handler.wfile.write(data)


def from_env(store: Path, catalog: bool = False) -> Pairing:
    return Pairing(store, os.environ.get("NAVIDROME_INTERNAL", ""),
                   os.environ.get("DISCOTECA_PAIR_USER") or os.environ.get("NAVIDROME_ADMIN_USER", ""),
                   os.environ.get("DISCOTECA_PAIR_PASSWORD") or os.environ.get("NAVIDROME_ADMIN_PASS", ""), catalog)


def serve(pair: Pairing, port: int, parent: int | None):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def dispatch(self):
            self.connection.settimeout(15)
            if not pair.handle(self):
                send_json(self, 404, {"error": "Rota inexistente."})

        do_GET = do_HEAD = do_POST = dispatch

    with ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
        if parent is not None:
            def watch_parent():
                while os.getppid() == parent:
                    time.sleep(2)
                server.shutdown()
            threading.Thread(target=watch_parent, daemon=True).start()
        server.serve_forever()


def main():
    parser = argparse.ArgumentParser(description="Pareamento de aparelhos da Discoteca")
    parser.add_argument("--store", type=Path, default=Path(os.environ.get("DATA_DIR", "/data")) / "pairing.sqlite3")
    sub = parser.add_subparsers(dest="command", required=True)
    invite = sub.add_parser("invite", help="Gera um convite de uso único.")
    invite.add_argument("origin")
    invite.add_argument("--name", default="Discoteca")
    invite.add_argument("--qr", action="store_true", help="Exibe o QR no terminal com qrencode, quando instalado.")
    for command in ("pending", "devices"):
        sub.add_parser(command)
    health = sub.add_parser("local-health")
    health.add_argument("--port", type=int, default=8475)
    for command in ("approve", "deny", "revoke"):
        sub.add_parser(command).add_argument("id")
    daemon = sub.add_parser("serve")
    daemon.add_argument("--port", type=int, default=4535)
    daemon.add_argument("--parent", type=int)
    args = parser.parse_args()
    pair = from_env(args.store)
    try:
        if args.command == "serve":
            serve(pair, args.port, args.parent)
            return
        if args.command == "invite":
            result = pair.invite(args.origin, args.name)
            if args.qr and shutil.which("qrencode"):
                subprocess.run(["qrencode", "-t", "ANSIUTF8", "-o", "-"], input=result["url"], text=True, check=True)
        elif args.command in ("pending", "devices"):
            result = getattr(pair, args.command)()
        elif args.command == "local-health":
            with pair.http.open(f"http://127.0.0.1:{args.port}{PAIR_ROOT}/health", timeout=5) as reply:
                result = json.load(reply)
        elif args.command == "revoke":
            result = pair.revoke(args.id)
        else:
            result = pair.decide(args.id, args.command == "approve")
        print(json.dumps(result, ensure_ascii=False))
    except (PairError, OSError, sqlite3.Error) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
