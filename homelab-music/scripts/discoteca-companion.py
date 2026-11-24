#!/usr/bin/env python3
"""Cliente OpenSubsonic e diagnóstico do servidor da Discoteca."""

from __future__ import annotations

import argparse
import getpass
import hashlib
import http.client
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import warnings
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


class PairingConfiguration:
    @staticmethod
    def path():
        return Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / "discoteca" / "connection.json"

    @classmethod
    def read(cls):
        try:
            record = json.loads(cls.path().read_text())
            if len(record["key"]) != 64 or not record["server"].endswith("/paired"):
                raise ValueError
            return record
        except (OSError, ValueError, KeyError, TypeError):
            raise CompanionError("Use pair-connect para parear ou --server e --user para conectar manualmente.") from None

    @classmethod
    def save(cls, server, key):
        destination = cls.path()
        destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", dir=destination.parent, delete=False) as output:
                temporary = Path(output.name)
                json.dump({"server": server, "key": key}, output)
            os.replace(temporary, destination)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)


class CompanionError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # Credenciais e tokens ficam na origem HTTPS indicada pelo usuário.
        return None


def server_url(value: str) -> str:
    value = value.strip()
    try:
        url = urlsplit(value)
        port = url.port
    except ValueError as exc:
        raise argparse.ArgumentTypeError("Endereço HTTPS inválido.") from exc
    if (
        url.scheme != "https" or not url.hostname or port == 0
        or url.username is not None or url.password is not None
        or "?" in value or "#" in value
    ):
        raise argparse.ArgumentTypeError("Informe um endereço HTTPS sem credenciais ou parâmetros.")
    return value.rstrip("/")


def parse_response(raw: bytes) -> dict:
    try:
        data = json.loads(raw)
        payload = data["subsonic-response"]
        if not isinstance(payload, dict):
            raise ValueError
    except (ValueError, KeyError, TypeError) as exc:
        raise CompanionError("O servidor devolveu uma resposta diferente de OpenSubsonic.") from exc

    if payload.get("status") != "ok":
        error = payload.get("error")
        code = error.get("code") if isinstance(error, dict) else None
        if code in (40, 41, 42, 44, 50):
            raise CompanionError(f"Confira a conta e as permissões no servidor (OpenSubsonic {code}).")
        label = str(code) if type(code) is int else "sem código"
        raise CompanionError(f"O servidor recusou a operação (OpenSubsonic {label}).")
    return payload


class Client:
    def __init__(self, server: str, user: str, password: str, *, paired: bool = False):
        self.server = server
        self.user = user
        self.password = password
        self.paired = paired
        self.opener = build_opener(ProxyHandler({}), NoRedirect())

    def open(self, endpoint: str, **params):
        salt = secrets.token_hex(16)
        # A autenticação legada do protocolo exige MD5 sobre senha e salt.
        token = hashlib.md5((self.password + salt).encode(), usedforsecurity=False).hexdigest()
        auth = {"apiKey": self.password} if self.paired else {"u": self.user, "t": token, "s": salt}
        query = urlencode(dict(**auth, v="1.16.1", c="DiscotecaCompanion", f="json", **params))
        url = f"{self.server}/rest/{endpoint}.view?{query}"
        return self.opener.open(url, timeout=25)

    def request(self, endpoint: str, **params) -> dict:
        with self.open(endpoint, **params) as response:
            return parse_response(response.read())

    def search(self, query: str, limit: int, offset: int) -> list[dict]:
        payload = self.request("search3", query=query, songCount=limit, songOffset=offset, albumCount=0, artistCount=0)
        result = payload.get("searchResult3") or {}
        songs = result.get("song", []) if isinstance(result, dict) else None
        if not isinstance(songs, list) or not all(isinstance(song, dict) for song in songs):
            raise CompanionError("O servidor devolveu uma lista de faixas inválida.")
        return songs

    def download(self, song_id: str, path: Path) -> dict:
        if os.path.lexists(path):
            raise CompanionError("O destino já existe. Escolha outro caminho.")
        song = self.request("getSong", id=song_id).get("song")
        if not isinstance(song, dict) or song.get("id") != song_id or song.get("isDir"):
            raise CompanionError("O servidor não confirmou o identificador da faixa.")
        expected_size = song.get("size")
        temporary = None
        total = 0
        try:
            with self.open("download", id=song_id) as response:
                content_type = response.headers.get_content_type()
                if not (
                    content_type.startswith(("audio/", "video/"))
                    or content_type in {"application/octet-stream", "application/ogg", "application/x-flac"}
                ):
                    raise CompanionError("O servidor não entregou um arquivo de mídia.")
                if response.status != 200 or response.headers.get("Content-Range"):
                    raise CompanionError("O servidor enviou apenas parte do arquivo.")
                declared_size = response.headers.get("Content-Length")
                with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".discoteca-", suffix=".part", delete=False) as out:
                    temporary = Path(out.name)
                    while chunk := response.read(256 * 1024):
                        out.write(chunk)
                        total += len(chunk)
                    if (not total or (declared_size is not None and declared_size != str(total))
                            or (type(expected_size) is int and expected_size > 0 and total != expected_size)):
                        raise CompanionError("A transferência terminou com um tamanho diferente do original.")
                    out.flush()
                    os.fsync(out.fileno())
                try:
                    os.link(temporary, path)
                except FileExistsError as exc:
                    raise CompanionError("O destino já existe. Escolha outro caminho.") from exc
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
        return {"arquivo": str(path), "bytes": total, "id": song_id}


def inspect_command(command: list[str]) -> str:
    try:
        return subprocess.run(command, check=True, capture_output=True, text=True, timeout=10).stdout.strip()
    except (OSError, subprocess.SubprocessError) as exc:
        raise CompanionError(f"Falha ao consultar {command[0]}. Confira se está instalado e acessível.") from exc


def inspect_server(project: Path, https_port: int) -> dict:
    project = project.resolve()
    address = inspect_command([
        "docker", "compose", "--project-directory", str(project),
        "-f", str(project / "docker-compose.yml"), "port", "navidrome", "4533",
    ])
    bind_host, _, local_port = address.rpartition(":")
    if bind_host != "127.0.0.1" or not local_port.isdigit():
        raise CompanionError("Confirme que a porta do contêiner Navidrome está publicada apenas em 127.0.0.1.")

    try:
        status = json.loads(inspect_command(["tailscale", "status", "--json"]))
        if status.get("BackendState") != "Running":
            raise CompanionError("O Tailscale não está conectado.")
        host = status["Self"]["DNSName"].rstrip(".")
        if not host.endswith(".ts.net"):
            raise CompanionError("O Tailscale não informou o nome DNS HTTPS deste servidor.")
        serve = json.loads(inspect_command(["tailscale", "serve", "status", "--json"]))
        route = f"{host}:{https_port}"
        if (serve.get("AllowFunnel") or {}).get(route):
            raise CompanionError("O Funnel está habilitado na rota de música. Revise a publicação no Tailscale.")
        listener = (serve.get("TCP") or {}).get(str(https_port), {})
        virtual_host = (serve.get("Web") or {}).get(route, {})
        handlers = virtual_host.get("Handlers") or {}
        proxy = handlers.get("/", {}).get("Proxy", "").rstrip("/")
        https = listener.get("HTTPS") is True
    except (AttributeError, KeyError, TypeError, ValueError) as exc:
        raise CompanionError("O Tailscale não informou o estado da rota de música.") from exc
    expected = f"http://{address}"
    if not https or set(handlers) != {"/"} or proxy != expected:
        raise CompanionError("O HTTPS Serve não está encaminhando esta porta exclusivamente ao Navidrome local.")
    return {"navidrome": expected, "tailscale_serve": f"https://{route}", "funnel_na_rota": False}


def bounded_integer(minimum: int, maximum: int):
    def parse(value: str) -> int:
        number = int(value)
        if not minimum <= number <= maximum:
            raise argparse.ArgumentTypeError(f"Use um inteiro entre {minimum} e {maximum}.")
        return number
    return parse


def server_command(project: Path, *command: str):
    try:
        out = subprocess.run(["docker", "compose", "--project-directory", str(project),
                              "-f", str(project / "docker-compose.yml"), "exec", "-T", "discoteca",
                              "python3", "/app/pairing.py", *command],
                             text=True, capture_output=True, timeout=20, check=True).stdout
        return json.loads(out)
    except subprocess.CalledProcessError as exc:
        raise CompanionError(exc.stderr.strip() or "O serviço Discoteca está indisponível.") from exc
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        raise CompanionError("Não foi possível acessar o servidor local da Discoteca.") from exc


def server_pair(project: Path, origin: str | None):
    if not origin:
        status = json.loads(inspect_command(["tailscale", "status", "--json"]))
        dns = str((status.get("Self") or {}).get("DNSName", "")).rstrip(".")
        if status.get("BackendState") != "Running" or not dns.endswith(".ts.net"):
            raise CompanionError("Conecte a Tailscale ou informe o endereço publicado em --origin.")
        origin = f"https://{dns}:8475"
    expected = server_command(project, "local-health")
    try:
        with build_opener(ProxyHandler({}), NoRedirect()).open(origin.rstrip("/") + "/api/pair/v1/health", timeout=5) as reply:
            exposed = json.load(reply)
            if exposed.get("version") != 1 or not expected.get("instance") or exposed.get("instance") != expected["instance"]:
                raise ValueError
    except (ValueError, OSError) as exc:
        raise CompanionError("O endereço HTTPS do pareamento não respondeu. Confira a publicação do servidor.") from exc
    invitation = server_command(project, "invite", origin, "--name", "Discoteca do Homelab")
    print("Parear outro aparelho", flush=True)
    encoder = shutil.which("qrencode")
    env = None
    local_encoder = project / ".qr-runtime/usr/bin/qrencode"
    if encoder is None and local_encoder.is_file():
        encoder = str(local_encoder)
        libraries = sorted((project / ".qr-runtime/usr/lib").glob("*/libqrencode.so.4"))
        if libraries:
            env = dict(os.environ, LD_LIBRARY_PATH=str(libraries[0].parent))
    qr_shown = False
    if encoder and sys.stdout.isatty():
        qr_shown = subprocess.run([encoder, "-t", "ANSIUTF8", "-o", "-"], input=invitation["url"],
                                  env=env, text=True, check=False).returncode == 0
    print(("Leia o QR ou copie este convite para o app." if qr_shown else "Copie este convite para o app.")
          + " Válido por 10 min e de uso único.", flush=True)
    print(invitation["url"], flush=True)
    announced = set()
    while time.time() < invitation["expiresAt"]:
        for request in server_command(project, "pending"):
            if request["id"] in announced:
                continue
            announced.add(request["id"])
            code = request["code"]
            answer = input(f'{request["device"]} quer conectar. Código {code[:3]} {code[3:]}. Aprovar? [s/N] ')
            approve = answer.strip().lower() in {"s", "sim"}
            result = server_command(project, "approve" if approve else "deny", request["id"])
            if approve:
                return result
        time.sleep(2)
    raise CompanionError("O convite de pareamento expirou.")


def pair_connect():
    link = getpass.getpass("Cole o convite de pareamento: ")
    try:
        url = urlsplit(link.strip())
        terms = parse_qs(url.fragment)
        secret = terms["pair"][0]
        if url.path != "/parear" or url.query or terms["v"] != ["1"] or len(secret) != 32:
            raise ValueError
        bytes.fromhex(secret)
        origin = server_url(f"{url.scheme}://{url.netloc}")
    except (ValueError, KeyError, IndexError, argparse.ArgumentTypeError) as exc:
        raise CompanionError("Convite de pareamento inválido.") from exc
    nonce = secrets.token_hex(16)
    opener = build_opener(ProxyHandler({}), NoRedirect())

    def pair_request(suffix, body=None):
        raw = json.dumps(body).encode() if body is not None else None
        request = Request(origin + "/api/pair/v1/" + suffix, data=raw,
                          headers={"Content-Type": "application/json", "X-Pair-Secret": secret})
        with opener.open(request, timeout=8) as response:
            return json.load(response)

    import hmac
    result = pair_request("claims", {"secret": secret, "nonce": nonce, "device": socket.gethostname()})
    message = hmac.digest(bytes.fromhex(secret), nonce.encode(), "sha256")
    code = f"{int.from_bytes(message[:4], 'big') % 1_000_000:06d}"
    request_id = result.get("requestId", "")
    if code != result.get("code") or len(request_id) != 24 or any(c not in "0123456789abcdef" for c in request_id):
        raise CompanionError("O código do servidor não confere.")
    print(f"Confira {code[:3]} {code[3:]} e aprove o pedido no servidor.", flush=True)
    deadline = time.monotonic() + 124
    while time.monotonic() < deadline:
        time.sleep(1.4)
        try:
            status = pair_request("claims/" + request_id)
        except HTTPError as exc:
            if exc.code < 500:
                raise
            exc.close()
            continue
        except (URLError, TimeoutError):
            continue
        if status.get("status") == "pending":
            continue
        if status.get("status") == "denied":
            raise CompanionError("O servidor recusou o pedido.")
        key = status.get("key", "")
        if status.get("status") != "approved" or len(key) != 64 or any(c not in "0123456789abcdef" for c in key):
            break
        url = origin + "/paired"
        Client(url, "", key, paired=True).request("ping")
        PairingConfiguration.save(url, key)
        try:
            pair_request("claims/" + request_id + "/ack", {})
        except OSError:
            pass
        return {"status": "pareado", "servidor": origin}
    raise CompanionError("O pedido venceu. Gere outro convite no servidor.")


def arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    status = commands.add_parser("server-status", help="Inspeciona o Navidrome e a rota HTTPS no host.")
    status.add_argument("--project-directory", type=Path, default=Path(__file__).resolve().parent.parent)
    status.add_argument("--https-port", type=bounded_integer(1, 65535), default=8470)
    commands.add_parser("pair-connect", help="Cole o convite e aguarde a aprovação do servidor.")
    host_commands = argparse.ArgumentParser(add_help=False)
    host_commands.add_argument("--project-directory", type=Path, default=Path(__file__).resolve().parent.parent)
    pair = commands.add_parser("server-pair", parents=[host_commands], help="Gera o convite e aprova no servidor.")
    pair.add_argument("--origin", type=server_url, help="Avançado: endereço HTTPS publicado para a Discoteca.")
    commands.add_parser("server-devices", parents=[host_commands], help="Lista os aparelhos pareados.")
    revoke = commands.add_parser("server-revoke", parents=[host_commands], help="Revoga o acesso de um aparelho.")
    revoke.add_argument("id")
    connection = argparse.ArgumentParser(add_help=False)
    connection.add_argument("--server", type=server_url, help="Avançado: conexão manual pela URL HTTPS do Navidrome.")
    connection.add_argument("--user", help="Avançado: usuário para a conexão manual.")
    commands.add_parser("ping", parents=[connection], help="Verifica a conexão usando sua conta.")
    listing = commands.add_parser("list", parents=[connection], help="Lista uma página de faixas.")
    search = commands.add_parser("search", parents=[connection], help="Busca faixas por texto.")
    search.add_argument("query")
    for command in (listing, search):
        command.add_argument("--limit", type=bounded_integer(1, 500), default=50)
        command.add_argument("--offset", type=bounded_integer(0, 2147483647), default=0)
    download = commands.add_parser("download", parents=[connection], help="Baixa uma faixa no formato original.")
    download.add_argument("id", help="Identificador da faixa em list ou search.")
    download.add_argument("output", type=Path, help="Arquivo novo com a extensão original.")
    return parser.parse_args()


def run(args: argparse.Namespace):
    if args.command == "server-status":
        return inspect_server(args.project_directory, args.https_port)

    if args.command == "server-pair":
        return server_pair(args.project_directory, args.origin)
    if args.command == "server-devices":
        return server_command(args.project_directory, "devices")
    if args.command == "server-revoke":
        if input("Revogar o acesso deste aparelho? [s/N] ").strip().lower() not in {"s", "sim"}:
            return {"status": "cancelado"}
        return server_command(args.project_directory, "revoke", args.id)
    if args.command == "pair-connect":
        return pair_connect()

    if args.server or args.user:
        if not (args.server and args.user):
            raise CompanionError("Na conexão manual, informe --server e --user.")
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            password = getpass.getpass("Senha do Navidrome: ")
        if not password:
            raise CompanionError("Informe a senha da conta do Navidrome.")
        client = Client(args.server, args.user, password)
    else:
        saved = PairingConfiguration.read()
        client = Client(server_url(saved["server"]), "", saved["key"], paired=True)
    if args.command == "ping":
        response = client.request("ping")
        return {"status": "ok", "protocolo": response.get("version"), "versão": response.get("serverVersion")}
    if args.command == "download":
        return client.download(args.id, args.output)
    songs = client.search(getattr(args, "query", ""), args.limit, args.offset)
    fields = ("id", "title", "artist", "displayArtist", "album", "year", "track", "discNumber", "suffix", "duration", "size")
    return [{key: song[key] for key in fields if key in song} for song in songs]


def main() -> int:
    args = arguments()
    try:
        print(json.dumps(run(args), ensure_ascii=False, indent=2))
    except CompanionError as exc:
        print(exc, file=sys.stderr)
        return 1
    except HTTPError as exc:
        exc.close()
        print(f"O servidor HTTPS respondeu com HTTP {exc.code}. Confira o endereço e sua conta.", file=sys.stderr)
        return 1
    except (getpass.GetPassWarning, EOFError, KeyboardInterrupt):
        print("A operação precisa de uma senha informada em um terminal interativo.", file=sys.stderr)
        return 1
    except (OSError, http.client.HTTPException):
        print("A conexão ou a gravação falhou. Confira o Tailscale, o HTTPS e o destino.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
