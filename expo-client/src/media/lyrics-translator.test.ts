import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LyricLine } from './lyrics.ts';
import type { StructuredLyricsTrack } from './lyrics-resolver.ts';
import {
  listAvailableVariantLanguages,
  parseOllamaTranslatedLines,
  translateLyricsLines,
  type CachedTranslationEntry,
  type TranslationCacheAdapter,
} from './lyrics-translator.ts';

function memoryCache(): TranslationCacheAdapter & { store: Map<string, CachedTranslationEntry> } {
  const store = new Map<string, CachedTranslationEntry>();
  return {
    store,
    async get(songId, targetLang) {
      return store.get(`${songId}:${targetLang}`) ?? null;
    },
    async set(songId, targetLang, entry) {
      store.set(`${songId}:${targetLang}`, entry);
    },
  };
}

const primaryLines: LyricLine[] = [
  { text: 'Hello darkness, my old friend', time: 1.0 },
  { text: "I've come to talk with you again", time: 4.5 },
  { text: 'Because a vision softly creeping', time: 8.2 },
];

test('translateLyricsLines uses matching OpenSubsonic lang layer and aligns by timestamp', async () => {
  const variants: StructuredLyricsTrack[] = [
    {
      synced: true,
      lang: 'eng',
      line: [
        { start: 1000, value: 'Hello darkness, my old friend' },
        { start: 4500, value: "I've come to talk with you again" },
        { start: 8200, value: 'Because a vision softly creeping' },
      ],
    },
    {
      synced: true,
      lang: 'por',
      line: [
        { start: 1050, value: 'Olá escuridão, minha velha amiga' },
        { start: 4600, value: 'Vim conversar com você de novo' },
        { start: 8150, value: 'Porque uma visão suavemente rastejando' },
      ],
    },
  ];

  assert.deepEqual(listAvailableVariantLanguages(variants), ['eng', 'por']);

  const cache = memoryCache();
  const res = await translateLyricsLines({
    songId: 'song-1',
    lines: primaryLines,
    targetLang: 'pt-BR',
    variants,
    cache,
  });

  assert.equal(res.status, 'translated');
  if (res.status === 'translated') {
    assert.equal(res.source, 'opensubsonic');
    assert.equal(res.lines.length, 3);
    assert.equal(res.lines[0], 'Olá escuridão, minha velha amiga');
    assert.equal(res.lines[2], 'Porque uma visão suavemente rastejando');
  }
});

test('translateLyricsLines calls Ollama /api/chat, preserves line index order, and caches by (songId, targetLang)', async () => {
  const cache = memoryCache();
  let calls = 0;

  const fetchFn = async (url: string, init?: { body?: string }) => {
    calls += 1;
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    const body = JSON.parse(init?.body ?? '{}') as { model: string; stream: boolean };
    assert.equal(body.model, 'llama3.2');
    assert.equal(body.stream, false);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          message: {
            content: JSON.stringify([
              'Olá escuridão, minha velha amiga',
              'Vim falar com você novamente',
              'Pois uma visão chegando de mansinho',
            ]),
          },
        };
      },
    };
  };

  const first = await translateLyricsLines({
    songId: 'song-2',
    lines: primaryLines,
    targetLang: 'pt-BR',
    ollamaUrl: 'http://127.0.0.1:11434/',
    ollamaModel: 'llama3.2',
    cache,
    fetchFn,
  });

  assert.equal(first.status, 'translated');
  if (first.status === 'translated') {
    assert.equal(first.source, 'ollama');
    assert.equal(first.fromCache, false);
    assert.deepEqual(first.lines, [
      'Olá escuridão, minha velha amiga',
      'Vim falar com você novamente',
      'Pois uma visão chegando de mansinho',
    ]);
  }
  assert.equal(calls, 1);

  // Second call reads directly from cache without hitting Ollama
  const second = await translateLyricsLines({
    songId: 'song-2',
    lines: primaryLines,
    targetLang: 'pt-BR',
    ollamaUrl: 'http://127.0.0.1:11434',
    cache,
    fetchFn,
  });
  assert.equal(second.status, 'translated');
  if (second.status === 'translated') {
    assert.equal(second.fromCache, true);
  }
  assert.equal(calls, 1);
});

test('translateLyricsLines returns unavailable when no variant and no Ollama configured', async () => {
  const res = await translateLyricsLines({
    songId: 'song-3',
    lines: primaryLines,
    targetLang: 'es',
    ollamaUrl: '',
  });
  assert.equal(res.status, 'unavailable');
});

test('parseOllamaTranslatedLines handles JSON arrays, fenced JSON, and numbered lines', () => {
  assert.deepEqual(parseOllamaTranslatedLines('```json\n["Linha 1", "Linha 2"]\n```', 2), ['Linha 1', 'Linha 2']);
  assert.deepEqual(parseOllamaTranslatedLines('0: Primeira\n1: Segunda', 2), ['Primeira', 'Segunda']);
  assert.deepEqual(parseOllamaTranslatedLines('1. Primeira\n2. Segunda', 2), ['Primeira', 'Segunda']);
});
