import { CryptoDigestAlgorithm, digest, getRandomBytesAsync } from 'expo-crypto';
import { fetch } from 'expo/fetch';

export type PairInvite = { origin: string; secret: string; name: string };
export type PairClaim = { id: string; code: string };
export class PairNetworkError extends Error {}
const hex = (data: Uint8Array) => Array.from(data, byte => byte.toString(16).padStart(2, '0')).join('');

export function readPairInvite(raw: string): PairInvite | null {
  try {
    const link = new URL(raw.trim());
    if (link.username || link.password) return null;
    const isNativeScheme = link.protocol === 'discoteca:' || link.protocol === 'vitrola:';
    const native = isNativeScheme && (link.hostname === 'parear' || link.hostname === 'pair');
    if (!native && !(link.protocol === 'https:' && (link.pathname === '/parear' || link.pathname === '/pair') && !link.search)) return null;
    const terms = native ? link.searchParams : new URLSearchParams(link.hash.slice(1));
    const secret = terms.get('pair') ?? terms.get('token') ?? '';
    const version = terms.get('v');
    if ((version !== '1' && version !== '2') || !/^[a-f0-9]{32,64}$/.test(secret)) return null;
    const serverParam = terms.get('server') ?? terms.get('hub') ?? '';
    const server = native ? new URL(serverParam) : new URL(link.origin);
    if (server.protocol !== 'https:' || server.username || server.password || server.pathname !== '/' || server.search || server.hash) return null;
    return {origin: server.origin, secret, name: terms.get('name')?.trim().slice(0, 64) || server.hostname};
  } catch {
    return null;
  }
}

async function confirmationCode(secret: string, nonce: string) {
  const key = secret.match(/../g)!.map(byte => Number.parseInt(byte, 16));
  const inner = new Uint8Array(64 + nonce.length).fill(0x36, 0, 64);
  const outer = new Uint8Array(96).fill(0x5c, 0, 64);
  key.forEach((byte, index) => { inner[index] ^= byte; outer[index] ^= byte; });
  Array.from(nonce, char => char.charCodeAt(0)).forEach((byte, index) => { inner[64 + index] = byte; });
  outer.set(new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, inner)), 64);
  const result = await digest(CryptoDigestAlgorithm.SHA256, outer);
  return String(new DataView(result).getUint32(0) % 1_000_000).padStart(6, '0');
}

async function request<T>(invite: PairInvite, path: string, signal: AbortSignal, body?: object): Promise<T> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (signal.aborted) stop();
  signal.addEventListener('abort', stop, {once: true});
  const timer = setTimeout(stop, 8_000);
  try {
    const response = await fetch(invite.origin + '/api/pair/v1/' + path, {
      redirect: 'error', signal: controller.signal, method: body ? 'POST' : 'GET',
      headers: {'Content-Type': 'application/json', 'X-Pair-Secret': invite.secret},
      body: body ? JSON.stringify(body) : undefined,
    }).catch(error => {
      if (signal.aborted) throw error;
      throw new PairNetworkError('Servidor sem resposta. Confira o Tailscale e tente novamente.');
    });
    if (response.status >= 500) throw new PairNetworkError('Servidor indisponível. Tente novamente.');
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(typeof result?.error === 'string' ? result.error : 'O servidor recusou o pareamento.');
    if (!result) throw new Error('O endereço não respondeu com um pedido de pareamento válido.');
    return result as T;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

export async function requestPairing(invite: PairInvite, device: string, signal: AbortSignal): Promise<PairClaim> {
  const nonce = hex(await getRandomBytesAsync(16));
  const expected = await confirmationCode(invite.secret, nonce);
  const claim = () => request<{requestId: string; code: string}>(invite, 'claims', signal, {secret: invite.secret, device, nonce});
  const result = await claim().catch(error => {
    if (error instanceof PairNetworkError && !signal.aborted) return claim();
    throw error;
  });
  if (result.code !== expected || !/^[a-f0-9]{24}$/.test(result.requestId)) throw new Error('O código do servidor não confere.');
  return {id: result.requestId, code: expected};
}

export function pairStatus(invite: PairInvite, id: string, signal: AbortSignal) {
  return request<{status: 'pending' | 'approved' | 'denied'; key?: string; catalog?: boolean}>(invite, 'claims/' + id, signal);
}

export async function acknowledgePair(invite: PairInvite, id: string, signal: AbortSignal) {
  await request(invite, 'claims/' + id + '/ack', signal, {});
}
