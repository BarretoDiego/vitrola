export type ParsedDeepLink =
  | { kind: 'album'; id: string; scheme: 'vitrola' | 'discoteca' }
  | { kind: 'artist'; id: string; scheme: 'vitrola' | 'discoteca' }
  | { kind: 'playlist'; id: string; scheme: 'vitrola' | 'discoteca' }
  | { kind: 'search'; query: string; autoplay: boolean; scheme: 'vitrola' | 'discoteca' }
  | {
      kind: 'pair';
      version: 1 | 2;
      rawUrl: string;
      server?: string;
      code?: string;
      secret?: string;
      name?: string;
      scheme: 'vitrola' | 'discoteca' | 'https';
    }
  | { kind: 'connect'; rawUrl: string; scheme: 'vitrola' | 'discoteca' };

const supportedSchemes = new Set(['vitrola:', 'discoteca:']);

function extractPathSegments(url: URL): string[] {
  const host = url.hostname.trim();
  const pathParts = url.pathname
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
  return host ? [host, ...pathParts] : pathParts;
}

/**
 * Parses `vitrola://` and legacy `discoteca://` deep links:
 * - `vitrola://album/<id>` / `discoteca://album/<id>`
 * - `vitrola://artist/<id>` / `discoteca://artist/<id>`
 * - `vitrola://playlist/<id>` / `discoteca://playlist/<id>`
 * - `vitrola://search?q=...(&autoplay=1)`
 * - `vitrola://pair?v=2...` / `discoteca://parear?v=1...` / `https://<host>/parear#...`
 * - `vitrola://conectar?server=...` / `discoteca://conectar?server=...`
 */
export function parseDeepLink(raw: string | null | undefined): ParsedDeepLink | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.username || url.password) return null;

  // HTTPS invite links (legacy /parear or /pair)
  if (url.protocol === 'https:') {
    if (url.pathname === '/parear' && !url.search) {
      const hash = new URLSearchParams(url.hash.slice(1));
      const secret = hash.get('pair') ?? undefined;
      if (hash.get('v') === '1' && secret && /^[a-f0-9]{32}$/.test(secret)) {
        return {
          kind: 'pair',
          version: 1,
          rawUrl: trimmed,
          server: url.origin,
          secret,
          name: hash.get('name')?.trim().slice(0, 64) || url.hostname,
          scheme: 'https',
        };
      }
    }
    return null;
  }

  if (!supportedSchemes.has(url.protocol)) return null;
  const scheme: 'vitrola' | 'discoteca' = url.protocol === 'vitrola:' ? 'vitrola' : 'discoteca';
  const segments = extractPathSegments(url);
  if (segments.length === 0) return null;

  const action = segments[0].toLowerCase();

  if (action === 'album' && segments[1]) {
    return { kind: 'album', id: segments[1], scheme };
  }

  if (action === 'artist' && segments[1]) {
    return { kind: 'artist', id: segments[1], scheme };
  }

  if (action === 'playlist' && segments[1]) {
    return { kind: 'playlist', id: segments[1], scheme };
  }

  if (action === 'search') {
    const query = (url.searchParams.get('q') ?? url.searchParams.get('query') ?? '').trim();
    if (!query) return null;
    const autoplayParam = (url.searchParams.get('autoplay') ?? '').toLowerCase();
    const autoplay = autoplayParam === '1' || autoplayParam === 'true';
    return { kind: 'search', query, autoplay, scheme };
  }

  if (action === 'pair' || action === 'parear') {
    const versionParam = url.searchParams.get('v');
    const server = url.searchParams.get('server') ?? url.searchParams.get('hub') ?? url.searchParams.get('host') ?? undefined;
    const secret = url.searchParams.get('pair') ?? url.searchParams.get('token') ?? undefined;
    const code = url.searchParams.get('code') ?? undefined;
    const name = url.searchParams.get('name')?.trim().slice(0, 64) || undefined;

    if (versionParam === '2') {
      return {
        kind: 'pair',
        version: 2,
        rawUrl: trimmed,
        server,
        secret,
        code,
        name,
        scheme,
      };
    }

    if (versionParam === '1' && secret && /^[a-f0-9]{32}$/.test(secret)) {
      return {
        kind: 'pair',
        version: 1,
        rawUrl: trimmed,
        server,
        secret,
        name,
        scheme,
      };
    }

    return null;
  }

  if (action === 'conectar' || action === 'connect') {
    const server = url.searchParams.get('server');
    if (!server) return null;
    return { kind: 'connect', rawUrl: trimmed, scheme };
  }

  return null;
}
