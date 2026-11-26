import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDeepLink } from './deep-link.ts';

test('parseDeepLink parses vitrola:// and legacy discoteca:// album, artist and playlist links', () => {
  assert.deepEqual(parseDeepLink('vitrola://album/alb-42'), {
    kind: 'album',
    id: 'alb-42',
    scheme: 'vitrola',
  });
  assert.deepEqual(parseDeepLink('discoteca://album/alb-42'), {
    kind: 'album',
    id: 'alb-42',
    scheme: 'discoteca',
  });
  assert.deepEqual(parseDeepLink('vitrola://artist/art-99'), {
    kind: 'artist',
    id: 'art-99',
    scheme: 'vitrola',
  });
  assert.deepEqual(parseDeepLink('discoteca://artist/art%2099'), {
    kind: 'artist',
    id: 'art 99',
    scheme: 'discoteca',
  });
  assert.deepEqual(parseDeepLink('vitrola://playlist/pl-7'), {
    kind: 'playlist',
    id: 'pl-7',
    scheme: 'vitrola',
  });
});

test('parseDeepLink parses search links with query and optional autoplay', () => {
  assert.deepEqual(parseDeepLink('vitrola://search?q=Miles+Davis'), {
    kind: 'search',
    query: 'Miles Davis',
    autoplay: false,
    scheme: 'vitrola',
  });
  assert.deepEqual(parseDeepLink('discoteca://search?q=Chico+Buarque&autoplay=1'), {
    kind: 'search',
    query: 'Chico Buarque',
    autoplay: true,
    scheme: 'discoteca',
  });
  assert.equal(parseDeepLink('vitrola://search?q=%20%20'), null);
});

test('parseDeepLink parses pair v2 (vitrola://) and legacy v1 (discoteca://parear & https)', () => {
  const v2 = parseDeepLink('vitrola://pair?v=2&server=https%3A%2F%2Fmusic.example.org%3A8475&pair=0123456789abcdef0123456789abcdef&name=Meu+Lab');
  assert.ok(v2);
  assert.equal(v2.kind, 'pair');
  if (v2.kind === 'pair') {
    assert.equal(v2.version, 2);
    assert.equal(v2.scheme, 'vitrola');
    assert.equal(v2.server, 'https://music.example.org:8475');
    assert.equal(v2.name, 'Meu Lab');
  }

  const v1 = parseDeepLink('discoteca://parear?v=1&server=https%3A%2F%2Fmusic.example.org%3A8475&pair=0123456789abcdef0123456789abcdef');
  assert.ok(v1);
  assert.equal(v1.kind, 'pair');
  if (v1.kind === 'pair') {
    assert.equal(v1.version, 1);
    assert.equal(v1.scheme, 'discoteca');
  }

  const httpsV1 = parseDeepLink('https://music.example.org:8475/parear#v=1&pair=0123456789abcdef0123456789abcdef');
  assert.ok(httpsV1);
  assert.equal(httpsV1.kind, 'pair');
  if (httpsV1.kind === 'pair') {
    assert.equal(httpsV1.scheme, 'https');
  }
});

test('parseDeepLink rejects unknown schemes, credentials in URL, and malformed paths', () => {
  assert.equal(parseDeepLink('http://example.com/album/1'), null);
  assert.equal(parseDeepLink('vitrola://user:pass@album/1'), null);
  assert.equal(parseDeepLink('vitrola://album/'), null);
  assert.equal(parseDeepLink('not-a-url'), null);
});
