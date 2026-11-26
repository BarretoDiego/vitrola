#!/usr/bin/env python3
"""
Homelab Music Importer — Web UI mobile-first (stdlib Python 3.12, zero deps)
Permite direto do celular (S24+) ou Mac via Tailscale HTTPS:
  1. Buscar e baixar albuns/shows FLAC publicos do Internet Archive (archive.org)
  2. Baixar direto no servidor links de compra/download (.zip/.flac/.alac) de
     lojas como Bandcamp, Qobuz Store, HDtracks etc.
  3. Subir arquivos/ZIPs do aparelho para ${MUSIC_ROOT}/inbox (montada em /inbox)
  4. Disparar importacao automatica (Beets + ReplayGain + Navidrome scan)
"""

from __future__ import annotations

import base64
import hmac
import http.server
import ipaddress
import json
import os
import pathlib
import re
import socket
import socketserver
import threading
import time
import urllib.parse
import urllib.request
import uuid
import zipfile
from typing import Any

INBOX_DIR = pathlib.Path(os.environ.get("INBOX_DIR", "/inbox")).resolve()
PORT = int(os.environ.get("IMPORTER_PORT", "8474"))
REQUIRE_AUTH = os.environ.get("REQUIRE_AUTH", "false").lower() == "true"
AUTH_USER = os.environ.get("IMPORTER_USER", "diego")
AUTH_PASS = os.environ.get("IMPORTER_PASS", "")
USER_AGENT = "HomelabMusicImporter/1.0 (+https://archive.org)"
MAX_ZIP_EXTRACT_BYTES = 4 * 1024 * 1024 * 1024  # 4 GiB

JOBS_LOCK = threading.Lock()
JOBS: list[dict[str, Any]] = []


def safe_name(name: str, fallback: str = "album") -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._\- ()\[\]]+", "_", name).strip(" .")
    return cleaned[:120] or fallback


def trigger_import() -> None:
    trigger = INBOX_DIR / ".trigger-import"
    trigger.write_text(f"{time.time()}\n", encoding="utf-8")


def add_job(kind: str, title: str) -> dict[str, Any]:
    job = {
        "id": uuid.uuid4().hex[:8],
        "kind": kind,
        "title": title,
        "status": "running",
        "detail": "Iniciando...",
        "started_at": time.strftime("%H:%M:%S"),
    }
    with JOBS_LOCK:
        JOBS.insert(0, job)
        del JOBS[25:]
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
    extracted_files = 0
    with zipfile.ZipFile(zip_path, "r") as zf:
        for member in zf.infolist():
            if member.is_dir():
                continue
            target = (dest_resolved / member.filename).resolve()
            if not str(target).startswith(str(dest_resolved) + os.sep):
                raise ValueError(f"ZIP invalido (path traversal): {member.filename}")
            total_bytes += member.file_size
            if total_bytes > MAX_ZIP_EXTRACT_BYTES:
                raise ValueError("ZIP excede limite de 4 GiB")
            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(member, "r") as src, open(target, "wb") as dst:
                while True:
                    chunk = src.read(1024 * 256)
                    if not chunk:
                        break
                    dst.write(chunk)
            extracted_files += 1
    return extracted_files


def download_file(url: str, dest_path: pathlib.Path, job: dict[str, Any] | None = None, label: str = "") -> int:
    validate_public_url(url)
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    tmp_path = dest_path.with_suffix(dest_path.suffix + ".part")
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    written = 0
    with urllib.request.urlopen(req, timeout=60) as resp, open(tmp_path, "wb") as out:
        total = int(resp.headers.get("Content-Length") or 0)
        while True:
            chunk = resp.read(1024 * 256)
            if not chunk:
                break
            out.write(chunk)
            written += len(chunk)
            if job and total > 0:
                pct = int(written * 100 / total)
                update_job(job, detail=f"{label} {pct}% ({written // (1024*1024)}/{total // (1024*1024)} MB)")
    tmp_path.replace(dest_path)
    return written


def search_internet_archive(query: str, rows: int = 20) -> list[dict[str, Any]]:
    q = query.strip()
    if not q:
        return []
    ia_query = f'({q}) AND mediatype:(audio) AND format:("Flac" OR "24bit Flac")'
    params = urllib.parse.urlencode({
        "q": ia_query,
        "fl[]": ["identifier", "title", "creator", "date", "downloads", "collection"],
        "sort[]": "downloads desc",
        "rows": rows,
        "page": 1,
        "output": "json",
    }, doseq=True)
    url = f"https://archive.org/advancedsearch.php?{params}"
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=20) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    docs = payload.get("response", {}).get("docs", [])
    results = []
    for doc in docs:
        creator = doc.get("creator", "")
        if isinstance(creator, list):
            creator = ", ".join(str(x) for x in creator[:2])
        results.append({
            "identifier": doc.get("identifier", ""),
            "title": doc.get("title", doc.get("identifier", "")),
            "creator": str(creator or "Desconhecido"),
            "date": str(doc.get("date", ""))[:10],
            "downloads": doc.get("downloads", 0),
            "url": f"https://archive.org/details/{doc.get('identifier', '')}",
        })
    return results


def download_ia_album_worker(identifier: str, title: str, job: dict[str, Any]) -> None:
    try:
        meta_url = f"https://archive.org/metadata/{urllib.parse.quote(identifier)}"
        req = urllib.request.Request(meta_url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=25) as resp:
            meta = json.loads(resp.read().decode("utf-8"))

        files = meta.get("files", [])
        flac_files = [
            f for f in files
            if str(f.get("name", "")).lower().endswith(".flac")
            and not str(f.get("name", "")).startswith("__")
        ]
        # Prefer original 24bit or 16bit flac; avoid duplicate derivatives if originals exist
        originals = [f for f in flac_files if f.get("source") == "original"]
        chosen = originals or flac_files
        if not chosen:
            raise ValueError("Nenhum arquivo .flac encontrado neste item do Internet Archive.")

        album_dir = INBOX_DIR / safe_name(f"{title}_{identifier}", identifier)
        album_dir.mkdir(parents=True, exist_ok=True)

        # Also fetch cover image if available
        covers = [f for f in files if str(f.get("name", "")).lower().endswith((".jpg", ".jpeg", ".png")) and "thumb" not in str(f.get("name", "")).lower()]
        if covers:
            cov_name = covers[0]["name"]
            cov_url = f"https://archive.org/download/{urllib.parse.quote(identifier)}/{urllib.parse.quote(cov_name)}"
            try:
                download_file(cov_url, album_dir / "cover.jpg")
            except Exception:
                pass

        total_tracks = len(chosen)
        for idx, item in enumerate(chosen, start=1):
            fname = item["name"]
            base_fname = safe_name(pathlib.Path(fname).name, f"track_{idx:02d}.flac")
            dl_url = f"https://archive.org/download/{urllib.parse.quote(identifier)}/{urllib.parse.quote(fname)}"
            update_job(job, detail=f"Baixando faixa {idx}/{total_tracks}: {base_fname}")
            download_file(dl_url, album_dir / base_fname, job=job, label=f"Faixa {idx}/{total_tracks}")

        trigger_import()
        update_job(job, status="done", detail=f"{total_tracks} faixas FLAC baixadas e enviadas para Beets + Navidrome!")
    except Exception as exc:
        update_job(job, status="error", detail=str(exc))


def download_direct_url_worker(url: str, folder_name: str, job: dict[str, Any]) -> None:
    try:
        parsed = validate_public_url(url)
        raw_name = pathlib.Path(urllib.parse.unquote(parsed.path)).name or "download.zip"
        fname = safe_name(raw_name, "download.bin")
        is_zip = fname.lower().endswith(".zip")

        if is_zip:
            zip_dest = INBOX_DIR / f".dl_{uuid.uuid4().hex[:6]}_{fname}"
            update_job(job, detail=f"Baixando ZIP: {fname}")
            download_file(url, zip_dest, job=job, label="Baixando ZIP")
            target_dir = INBOX_DIR / safe_name(folder_name or zip_dest.stem, "album")
            update_job(job, detail="Extraindo arquivos lossless...")
            count = safe_extract_zip(zip_dest, target_dir)
            zip_dest.unlink(missing_ok=True)
            trigger_import()
            update_job(job, status="done", detail=f"ZIP extraido ({count} arquivos) e enviado para Beets + Navidrome!")
        else:
            target_dir = INBOX_DIR / safe_name(folder_name or "direct_downloads", "direct_downloads")
            target_file = target_dir / fname
            update_job(job, detail=f"Baixando arquivo: {fname}")
            download_file(url, target_file, job=job, label=fname)
            trigger_import()
            update_job(job, status="done", detail=f"{fname} baixado e enviado para Beets + Navidrome!")
    except Exception as exc:
        update_job(job, status="error", detail=str(exc))


HTML_PAGE = """<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1" />
<title>Homelab Music Importer</title>
<style>
  :root {
    --bg: #0f1115; --card: #181b22; --muted: #9aa3b2; --fg: #f3f5f8;
    --accent: #1db954; --accent-h: #1ed760; --border: #272c36; --err: #ef4444;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
         background: var(--bg); color: var(--fg); padding: 16px; max-width: 820px; margin-inline: auto; }
  h1 { font-size: 1.35rem; margin: 0 0 4px; display: flex; align-items: center; gap: 8px; }
  .sub { color: var(--muted); font-size: .88rem; margin: 0 0 16px; }
  .links { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
  .chip { background: var(--card); border: 1px solid var(--border); color: var(--fg); text-decoration: none;
          padding: 6px 12px; border-radius: 999px; font-size: .82rem; }
  .tabs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 14px; }
  .tab { background: var(--card); border: 1px solid var(--border); color: var(--muted);
         padding: 10px 8px; border-radius: 10px; font-weight: 600; cursor: pointer; font-size: .88rem; }
  .tab.active { background: var(--accent); color: #08120b; border-color: var(--accent); }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 14px; margin-bottom: 14px; }
  label { display: block; font-size: .82rem; color: var(--muted); margin-bottom: 6px; }
  input[type=text], input[type=url], input[type=file] {
    width: 100%; background: #0d1016; border: 1px solid var(--border); color: var(--fg);
    border-radius: 10px; padding: 11px 12px; font-size: .95rem; margin-bottom: 10px;
  }
  button.primary {
    background: var(--accent); color: #08120b; border: none; border-radius: 10px;
    padding: 11px 16px; font-weight: 700; cursor: pointer; font-size: .92rem; width: 100%;
  }
  button.primary:hover { background: var(--accent-h); }
  button.sec {
    background: transparent; border: 1px solid var(--border); color: var(--fg);
    border-radius: 10px; padding: 8px 12px; cursor: pointer; font-size: .84rem;
  }
  .row { display: flex; gap: 8px; }
  .row input { flex: 1; margin-bottom: 0; }
  .row button { width: auto; white-space: nowrap; }
  .item { display: flex; justify-content: space-between; align-items: center; gap: 10px;
          padding: 10px 0; border-bottom: 1px solid var(--border); }
  .item:last-child { border-bottom: none; }
  .meta { min-width: 0; }
  .title { font-weight: 600; font-size: .92rem; overflow: hidden; text-overflow: ellipsis; }
  .small { font-size: .78rem; color: var(--muted); margin-top: 2px; }
  .badge { display: inline-block; padding: 2px 7px; border-radius: 6px; font-size: .72rem; font-weight: 700; }
  .running { background: #1e3a8a; color: #bfdbfe; }
  .done { background: #14532d; color: #bbf7d0; }
  .error { background: #7f1d1d; color: #fecaca; }
  .hidden { display: none; }
  pre { background: #0b0d12; border: 1px solid var(--border); border-radius: 10px; padding: 10px;
        font-size: .75rem; color: #cbd5e1; overflow-x: auto; max-height: 180px; margin: 8px 0 0; }
</style>
</head>
<body>
  <h1>🎵 Homelab Music Importer</h1>
  <p class="sub">Baixe FLAC lossless direto pro servidor → Beets (tags + capa HD + ReplayGain) → Navidrome / Tempo / Feishin</p>

  <div class="links">
    <a class="chip" href="https://homelab.sua-tailnet.ts.net:8470" target="_blank">▶ Navidrome</a>
    <a class="chip" href="https://homelab.sua-tailnet.ts.net:8471" target="_blank">📀 Lidarr</a>
    <a class="chip" href="https://homelab.sua-tailnet.ts.net:8472" target="_blank">🏷 Beets</a>
    <a class="chip" href="https://homelab.sua-tailnet.ts.net:8473" target="_blank">📁 FileBrowser</a>
  </div>

  <div class="tabs">
    <button class="tab active" onclick="showTab('ia', this)">Internet Archive</button>
    <button class="tab" onclick="showTab('url', this)">Link Direto / ZIP</button>
    <button class="tab" onclick="showTab('upload', this)">Upload Celular</button>
  </div>

  <div id="tab-ia" class="card">
    <label>Buscar FLAC lossless no Internet Archive (Live Music Archive, Jazz, Clássica, Netlabels, Creative Commons)</label>
    <div class="row">
      <input id="ia-q" type="text" placeholder="Ex: Miles Davis, Bach, Grateful Dead, Lo-Fi..." onkeydown="if(event.key==='Enter')searchIA()" />
      <button class="primary" onclick="searchIA()">Buscar</button>
    </div>
    <div id="ia-results" style="margin-top:10px"></div>
  </div>

  <div id="tab-url" class="card hidden">
    <label>URL direta de download (.zip / .flac / .alac — ex: link de compra Bandcamp, Qobuz Store, HDtracks)</label>
    <input id="dl-url" type="url" placeholder="https://..." />
    <label>Nome da pasta/álbum (opcional)</label>
    <input id="dl-name" type="text" placeholder="Ex: Artista - Album (FLAC)" />
    <button class="primary" onclick="startDirectUrl()">Baixar direto no servidor</button>
  </div>

  <div id="tab-upload" class="card hidden">
    <label>Enviar .flac, .alac, .wav, .mp3 ou .zip direto do celular para a inbox</label>
    <input id="up-folder" type="text" placeholder="Nome do álbum (opcional)" />
    <input id="up-files" type="file" multiple accept=".flac,.alac,.wav,.mp3,.m4a,.ogg,.opus,.zip" />
    <button class="primary" onclick="uploadFiles()">Enviar para o servidor</button>
    <div id="up-status" class="small" style="margin-top:8px"></div>
  </div>

  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
      <strong>Fila &amp; Status de Importação</strong>
      <button class="sec" onclick="triggerNow()">⚡ Importar Inbox Agora</button>
    </div>
    <div id="jobs"><span class="small">Nenhum download recente.</span></div>
    <pre id="import-log">Aguardando importações...</pre>
  </div>

<script>
function showTab(name, btn) {
  for (const id of ['ia','url','upload']) document.getElementById('tab-'+id).classList.add('hidden');
  document.getElementById('tab-'+name).classList.remove('hidden');
  document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
}

async function searchIA() {
  const q = document.getElementById('ia-q').value.trim();
  if (!q) return;
  const box = document.getElementById('ia-results');
  box.innerHTML = '<span class="small">Buscando no Internet Archive...</span>';
  const res = await fetch('/api/ia/search?q=' + encodeURIComponent(q));
  const data = await res.json();
  if (!data.items || !data.items.length) {
    box.innerHTML = '<span class="small">Nenhum álbum FLAC encontrado para essa busca.</span>';
    return;
  }
  box.innerHTML = data.items.map(it => `
    <div class="item">
      <div class="meta">
        <div class="title">${esc(it.title)}</div>
        <div class="small">${esc(it.creator)} ${it.date ? '• ' + esc(it.date) : ''} • ${it.downloads} downloads</div>
      </div>
      <button class="sec" onclick="downloadIA('${escAttr(it.identifier)}','${escAttr(it.title)}')">⬇ FLAC</button>
    </div>`).join('');
}

async function downloadIA(identifier, title) {
  await fetch('/api/ia/download', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({identifier, title})
  });
  refreshStatus();
}

async function startDirectUrl() {
  const url = document.getElementById('dl-url').value.trim();
  const name = document.getElementById('dl-name').value.trim();
  if (!url) return;
  const res = await fetch('/api/direct', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({url, name})
  });
  if (!res.ok) {
    const err = await res.json();
    alert(err.error || 'Erro ao iniciar download');
    return;
  }
  document.getElementById('dl-url').value = '';
  document.getElementById('dl-name').value = '';
  refreshStatus();
}

async function uploadFiles() {
  const input = document.getElementById('up-files');
  const folder = document.getElementById('up-folder').value.trim();
  const status = document.getElementById('up-status');
  if (!input.files.length) return;
  for (let i = 0; i < input.files.length; i++) {
    const file = input.files[i];
    status.textContent = `Enviando ${i+1}/${input.files.length}: ${file.name}...`;
    const res = await fetch('/api/upload?filename=' + encodeURIComponent(file.name) + '&folder=' + encodeURIComponent(folder), {
      method: 'POST',
      body: file
    });
    if (!res.ok) {
      status.textContent = 'Erro no upload de ' + file.name;
      return;
    }
  }
  status.textContent = `✅ ${input.files.length} arquivo(s) enviados! Beets + Navidrome já estão importando.`;
  input.value = '';
  refreshStatus();
}

async function triggerNow() {
  await fetch('/api/trigger', {method: 'POST'});
  refreshStatus();
}

async function refreshStatus() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    const box = document.getElementById('jobs');
    if (data.jobs && data.jobs.length) {
      box.innerHTML = data.jobs.map(j => `
        <div class="item">
          <div class="meta">
            <div class="title">${esc(j.title)}</div>
            <div class="small">${esc(j.started_at)} • ${esc(j.detail)}</div>
          </div>
          <span class="badge ${esc(j.status)}">${esc(j.status)}</span>
        </div>`).join('');
    }
    if (data.import_log) {
      document.getElementById('import-log').textContent = data.import_log;
    }
  } catch (e) {}
}

function esc(s) { return String(s||'').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
function escAttr(s) { return esc(s).replace(/'/g, '&#39;'); }

refreshStatus();
setInterval(refreshStatus, 3000);
</script>
</body>
</html>
"""


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


class ImporterHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args: Any) -> None:
        return  # quiet logs

    def check_auth(self) -> bool:
        if not REQUIRE_AUTH or not AUTH_PASS:
            return True
        header = self.headers.get("Authorization", "")
        if not header.startswith("Basic "):
            self.send_response(401)
            self.send_header("WWW-Authenticate", 'Basic realm="Homelab Music Importer"')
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
            self.send_header("WWW-Authenticate", 'Basic realm="Homelab Music Importer"')
            self.end_headers()
            return False
        return True

    def send_json(self, code: int, payload: Any) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_HEAD(self) -> None:
        if not self.check_auth():
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()

    def do_GET(self) -> None:
        if not self.check_auth():
            return
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/" or parsed.path == "/index.html":
            body = HTML_PAGE.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == "/api/health":
            self.send_json(200, {"ok": True})
            return

        if parsed.path == "/api/status":
            log_file = INBOX_DIR / ".import-status.log"
            log_text = log_file.read_text(encoding="utf-8", errors="replace")[-4000:] if log_file.exists() else "Sem importações registradas ainda."
            with JOBS_LOCK:
                jobs_copy = list(JOBS)
            self.send_json(200, {"jobs": jobs_copy, "import_log": log_text})
            return

        if parsed.path == "/api/ia/search":
            qs = urllib.parse.parse_qs(parsed.query)
            q = (qs.get("q") or [""])[0]
            try:
                items = search_internet_archive(q)
                self.send_json(200, {"items": items})
            except Exception as exc:
                self.send_json(502, {"error": str(exc), "items": []})
            return

        self.send_json(404, {"error": "not found"})

    def do_POST(self) -> None:
        if not self.check_auth():
            return
        parsed = urllib.parse.urlparse(self.path)
        length = int(self.headers.get("Content-Length") or 0)

        if parsed.path == "/api/upload":
            qs = urllib.parse.parse_qs(parsed.query)
            filename = safe_name((qs.get("filename") or ["upload.flac"])[0], "upload.flac")
            folder = safe_name((qs.get("folder") or [""])[0], "") if (qs.get("folder") or [""])[0].strip() else ""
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
                add_job("upload", f"{filename} ({count} arquivos)")["status"] = "done"
            else:
                add_job("upload", filename)["status"] = "done"
            trigger_import()
            self.send_json(200, {"ok": True})
            return

        body_bytes = self.rfile.read(length) if length > 0 else b"{}"
        try:
            body = json.loads(body_bytes.decode("utf-8"))
        except Exception:
            body = {}

        if parsed.path == "/api/ia/download":
            identifier = str(body.get("identifier", "")).strip()
            title = str(body.get("title", identifier)).strip()
            if not identifier:
                self.send_json(400, {"error": "identifier obrigatorio"})
                return
            job = add_job("internet-archive", title)
            threading.Thread(target=download_ia_album_worker, args=(identifier, title, job), daemon=True).start()
            self.send_json(202, {"ok": True, "job": job})
            return

        if parsed.path == "/api/direct":
            url = str(body.get("url", "")).strip()
            name = str(body.get("name", "")).strip()
            try:
                validate_public_url(url)
            except Exception as exc:
                self.send_json(400, {"error": str(exc)})
                return
            job = add_job("direct-url", name or url[:60])
            threading.Thread(target=download_direct_url_worker, args=(url, name, job), daemon=True).start()
            self.send_json(202, {"ok": True, "job": job})
            return

        if parsed.path == "/api/trigger":
            trigger_import()
            self.send_json(200, {"ok": True})
            return

        self.send_json(404, {"error": "not found"})


def main() -> None:
    INBOX_DIR.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("0.0.0.0", PORT), ImporterHandler)
    print(f"Homelab Music Importer listening on 0.0.0.0:{PORT} (inbox={INBOX_DIR})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
