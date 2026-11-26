import type { LyricLine } from './lyrics';
import type { StructuredLyricsTrack } from './lyrics-resolver';

export type TranslationLanguage = {
  code: string;
  label: string;
  nativeName: string;
};

export const TRANSLATION_LANGUAGES: readonly TranslationLanguage[] = [
  { code: 'pt-BR', label: 'Português', nativeName: 'Português (Brasil)' },
  { code: 'en', label: 'Inglês', nativeName: 'English' },
  { code: 'es', label: 'Espanhol', nativeName: 'Español' },
  { code: 'fr', label: 'Francês', nativeName: 'Français' },
  { code: 'it', label: 'Italiano', nativeName: 'Italiano' },
  { code: 'de', label: 'Alemão', nativeName: 'Deutsch' },
  { code: 'ja', label: 'Japonês', nativeName: '日本語' },
  { code: 'ko', label: 'Coreano', nativeName: '한국어' },
];

export type TranslationSource = 'opensubsonic' | 'ollama';

export type CachedTranslationEntry = {
  targetLang: string;
  source: TranslationSource;
  lines: string[];
  cachedAt: number;
};

export type TranslationCacheAdapter = {
  get(songId: string, targetLang: string): Promise<CachedTranslationEntry | null>;
  set(songId: string, targetLang: string, entry: CachedTranslationEntry): Promise<void>;
};

export type OllamaFetchLike = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export type TranslationResult =
  | {
      status: 'translated';
      source: TranslationSource;
      targetLang: string;
      lines: string[];
      fromCache: boolean;
    }
  | {
      status: 'unavailable';
      reason: 'no_source' | 'empty_lyrics';
      message: string;
    }
  | {
      status: 'error';
      error: string;
    };

export function normalizeLangCode(lang: string | undefined): string {
  if (!lang) return '';
  return lang.trim().toLowerCase().replace(/_/g, '-');
}

export function primaryLangSubtag(lang: string | undefined): string {
  const norm = normalizeLangCode(lang);
  if (!norm) return '';
  const iso3To2: Record<string, string> = {
    por: 'pt',
    eng: 'en',
    spa: 'es',
    fra: 'fr',
    fre: 'fr',
    ita: 'it',
    deu: 'de',
    ger: 'de',
    jpn: 'ja',
    kor: 'ko',
    zho: 'zh',
    chi: 'zh',
    und: '',
  };
  const primary = norm.split('-')[0];
  return iso3To2[primary] ?? primary;
}

export function languagesMatch(candidateLang: string | undefined, targetLang: string): boolean {
  const cNorm = normalizeLangCode(candidateLang);
  const tNorm = normalizeLangCode(targetLang);
  if (!cNorm || !tNorm) return false;
  if (cNorm === tNorm) return true;
  const cSub = primaryLangSubtag(cNorm);
  const tSub = primaryLangSubtag(tNorm);
  return Boolean(cSub && tSub && cSub === tSub);
}

/**
 * Finds all distinct language variants returned by OpenSubsonic `getLyricsBySongId`.
 */
export function listAvailableVariantLanguages(variants: readonly StructuredLyricsTrack[] | undefined): string[] {
  if (!variants?.length) return [];
  const seen = new Set<string>();
  const langs: string[] = [];
  for (const variant of variants) {
    const lang = variant.lang?.trim();
    if (!lang) continue;
    const sub = primaryLangSubtag(lang);
    if (!sub || seen.has(sub)) continue;
    seen.add(sub);
    langs.push(lang);
  }
  return langs;
}

/**
 * Aligns a translated OpenSubsonic `StructuredLyricsTrack` to the primary parsed lyric lines,
 * preserving exact line indices (matches by closest timestamp when both are timed, otherwise by index).
 */
export function alignVariantToLines(
  primaryLines: readonly LyricLine[],
  variant: StructuredLyricsTrack,
  manualOffsetMs = 0,
): string[] {
  const serverOffsetMs = typeof variant.offset === 'number' && Number.isFinite(variant.offset) ? variant.offset : 0;
  const variantLines = variant.line
    .map((entry) => ({
      text: entry.value.trim(),
      time:
        variant.synced && typeof entry.start === 'number' && Number.isFinite(entry.start)
          ? Math.max(0, (entry.start - serverOffsetMs) / 1000 + manualOffsetMs / 1000)
          : null,
    }))
    .filter((entry) => entry.text.length > 0);

  if (variantLines.length === 0) {
    return primaryLines.map(() => '');
  }

  const bothTimed =
    primaryLines.some((line) => line.time !== null) &&
    variantLines.some((line) => line.time !== null);

  if (!bothTimed) {
    return primaryLines.map((_, idx) => variantLines[idx]?.text ?? '');
  }

  return primaryLines.map((line, idx) => {
    if (line.time === null) return variantLines[idx]?.text ?? '';
    let bestText = '';
    let bestDelta = 1.5; // up to 1.5s timestamp drift tolerance
    for (const candidate of variantLines) {
      if (candidate.time === null) continue;
      const delta = Math.abs(candidate.time - line.time);
      if (delta < bestDelta) {
        bestDelta = delta;
        bestText = candidate.text;
      }
    }
    if (bestText) return bestText;
    // Fallback to same-index match when lengths match closely
    if (variantLines.length === primaryLines.length) {
      return variantLines[idx]?.text ?? '';
    }
    return '';
  });
}

function findMatchingVariant(
  variants: readonly StructuredLyricsTrack[] | undefined,
  targetLang: string,
): StructuredLyricsTrack | undefined {
  if (!variants?.length) return undefined;
  const exact = variants.find(
    (v) => normalizeLangCode(v.lang) === normalizeLangCode(targetLang) && v.line.some((l) => l.value.trim().length > 0),
  );
  if (exact) return exact;
  return variants.find(
    (v) => languagesMatch(v.lang, targetLang) && v.line.some((l) => l.value.trim().length > 0),
  );
}

export function parseOllamaTranslatedLines(content: string, expectedCount: number): string[] {
  const trimmed = content.trim();
  if (!trimmed) return Array.from({ length: expectedCount }, () => '');

  // Strip optional markdown code fences
  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  // 1. Try JSON array or object { lines: [...] }
  try {
    const parsed = JSON.parse(unwrapped) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { lines?: unknown }).lines)
        ? (parsed as { lines: unknown[] }).lines
        : null;
    if (arr) {
      return Array.from({ length: expectedCount }, (_, idx) => {
        const val = arr[idx];
        return typeof val === 'string' ? val.trim() : '';
      });
    }
  } catch {
    // Fall through to indexed line parsing.
  }

  // 2. Parse numbered lines "0: ...", "1| ...", "[0] ..."
  const byIndex = new Map<number, string>();
  const rawLines = unwrapped.split(/\r\n?|\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of rawLines) {
    const match = line.match(/^\[?(\d+)\]?\s*[:|.)\-]\s*(.*)$/);
    if (match) {
      const idx = Number.parseInt(match[1], 10);
      if (idx >= 0 && idx < expectedCount) {
        byIndex.set(idx, match[2].trim());
      }
    }
  }

  if (byIndex.size > 0) {
    // Detect if model used 1-based numbering when index 0 is missing and index expectedCount exists
    if (!byIndex.has(0) && rawLines.some((l) => new RegExp(`^\\[?${expectedCount}\\]?\\s*[:|.)\\-]`).test(l))) {
      const shifted = new Map<number, string>();
      for (const line of rawLines) {
        const match = line.match(/^\[?(\d+)\]?\s*[:|.)\-]\s*(.*)$/);
        if (match) {
          const idx = Number.parseInt(match[1], 10) - 1;
          if (idx >= 0 && idx < expectedCount) shifted.set(idx, match[2].trim());
        }
      }
      return Array.from({ length: expectedCount }, (_, idx) => shifted.get(idx) ?? '');
    }
    return Array.from({ length: expectedCount }, (_, idx) => byIndex.get(idx) ?? '');
  }

  // 3. Plain line-for-line fallback
  return Array.from({ length: expectedCount }, (_, idx) => rawLines[idx] ?? '');
}

function languageDisplayName(code: string): string {
  const found = TRANSLATION_LANGUAGES.find((item) => languagesMatch(item.code, code));
  return found ? `${found.nativeName} (${found.code})` : code;
}

export async function translateLyricsLines(params: {
  songId: string;
  lines: readonly LyricLine[];
  targetLang: string;
  variants?: readonly StructuredLyricsTrack[];
  manualOffsetMs?: number;
  ollamaUrl?: string;
  ollamaModel?: string;
  cache?: TranslationCacheAdapter;
  fetchFn?: OllamaFetchLike;
  forceRefresh?: boolean;
  now?: () => number;
}): Promise<TranslationResult> {
  const {
    songId,
    lines,
    targetLang,
    variants,
    manualOffsetMs = 0,
    ollamaUrl,
    ollamaModel,
    cache,
    fetchFn,
    forceRefresh = false,
  } = params;
  const now = params.now ?? Date.now;
  const normalizedTarget = normalizeLangCode(targetLang);

  if (lines.length === 0) {
    return {
      status: 'unavailable',
      reason: 'empty_lyrics',
      message: 'Não há versos carregados para traduzir.',
    };
  }

  // 1. Check OpenSubsonic embedded/multi-lang variants first (zero network/LLM cost)
  const matchingVariant = findMatchingVariant(variants, normalizedTarget);
  if (matchingVariant) {
    const aligned = alignVariantToLines(lines, matchingVariant, manualOffsetMs);
    if (aligned.some((l) => l.length > 0)) {
      if (cache) {
        void cache.set(songId, normalizedTarget, {
          targetLang: normalizedTarget,
          source: 'opensubsonic',
          lines: aligned,
          cachedAt: now(),
        }).catch(() => {});
      }
      return {
        status: 'translated',
        source: 'opensubsonic',
        targetLang: normalizedTarget,
        lines: aligned,
        fromCache: false,
      };
    }
  }

  // 2. Check disk/local cache by (songId, targetLang)
  if (!forceRefresh && cache) {
    try {
      const cached = await cache.get(songId, normalizedTarget);
      if (cached && cached.lines.length === lines.length && cached.lines.some((l) => l.length > 0)) {
        return {
          status: 'translated',
          source: cached.source,
          targetLang: normalizedTarget,
          lines: cached.lines,
          fromCache: true,
        };
      }
    } catch {
      // Cache failure is non-fatal
    }
  }

  // 3. Optional Ollama fallback (/api/chat) when configured by user
  const endpointBase = ollamaUrl?.trim().replace(/\/+$/, '') ?? '';
  if (!endpointBase) {
    return {
      status: 'unavailable',
      reason: 'no_source',
      message: 'Esta faixa não possui tradução embutida. Configure um servidor Ollama em Ajustes › Avançado para traduzir sob demanda.',
    };
  }

  let endpoint: string;
  try {
    const parsed = new URL(endpointBase);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Protocolo inválido');
    }
    endpoint = `${parsed.href.replace(/\/+$/, '')}/api/chat`;
  } catch {
    return {
      status: 'error',
      error: 'Endereço do Ollama inválido. Verifique a URL em Ajustes › Avançado.',
    };
  }

  if (!fetchFn) {
    return {
      status: 'error',
      error: 'Cliente HTTP indisponível para tradução.',
    };
  }

  const numberedSource = lines.map((line, idx) => `${idx}: ${line.text}`).join('\n');
  const model = ollamaModel?.trim() || 'llama3.2';
  const targetLabel = languageDisplayName(targetLang);

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const timer = controller ? setTimeout(() => controller.abort(), 35_000) : undefined;

  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller?.signal,
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          {
            role: 'system',
            content:
              `You are a song lyrics translator. Translate every line naturally into ${targetLabel}. ` +
              `Return ONLY a JSON array of exactly ${lines.length} strings preserving the exact line-by-line index order. ` +
              `Do not add commentary, markdown, or merge/split lines.`,
          },
          {
            role: 'user',
            content: numberedSource,
          },
        ],
      }),
    });

    if (!response.ok) {
      return {
        status: 'error',
        error: `Ollama retornou HTTP ${response.status}. Confira o modelo e o servidor.`,
      };
    }

    const payload = (await response.json()) as {
      message?: { content?: string };
      response?: string;
    };
    const rawContent = payload.message?.content ?? payload.response ?? '';
    const translated = parseOllamaTranslatedLines(rawContent, lines.length);

    if (!translated.some((line) => line.length > 0)) {
      return {
        status: 'error',
        error: 'O Ollama não retornou linhas traduzidas válidas.',
      };
    }

    if (cache) {
      await cache
        .set(songId, normalizedTarget, {
          targetLang: normalizedTarget,
          source: 'ollama',
          lines: translated,
          cachedAt: now(),
        })
        .catch(() => {});
    }

    return {
      status: 'translated',
      source: 'ollama',
      targetLang: normalizedTarget,
      lines: translated,
      fromCache: false,
    };
  } catch {
    return {
      status: 'error',
      error: 'Não foi possível conectar ao Ollama. Confira a URL e a rede.',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
