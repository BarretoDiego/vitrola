import type { MediaTrack } from './types';

export type LyricLine = { text: string; time: number | null };

const timestamp = /\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const wordTimestamp = /<\d+:\d{1,2}(?:[.:]\d{1,3})?>/g;

export function getLyricsLines(lyrics: MediaTrack['lyrics'], offsetAdjustmentMs = 0): LyricLine[] {
  if (!lyrics) return [];
  const manualOffsetSeconds = Number.isFinite(offsetAdjustmentMs) ? offsetAdjustmentMs / 1000 : 0;

  if (typeof lyrics !== 'string') {
    const serverOffsetMs = typeof lyrics.offset === 'number' && Number.isFinite(lyrics.offset) ? lyrics.offset : 0;
    const lines = lyrics.line.flatMap(({ start, value }) => {
      const text = value.trim();
      if (!text) return [];
      const time = lyrics.synced && typeof start === 'number' && Number.isFinite(start)
        ? Math.max(0, (start - serverOffsetMs) / 1000 + manualOffsetSeconds)
        : null;
      return [{ text, time }];
    });
    return sortTimedLines(lines);
  }

  const lrcOffsetSeconds = Number(lyrics.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1] ?? 0) / 1000;
  const lines = lyrics.split(/\r\n?|\n/).flatMap<LyricLine>((line) => {
    const matches = Array.from(line.matchAll(timestamp));
    const text = line.replace(timestamp, '').replace(wordTimestamp, '').trim();
    if (!text || /^\[[a-z][a-z0-9_-]*:.*\]$/i.test(text)) return [];
    if (!matches.length) return [{ text, time: null }];

    return matches.map(([, minutes, seconds, fraction]) => {
      const fractionSeconds = fraction ? Number(`0.${fraction}`) : 0;
      const baseTime = Number(minutes) * 60 + Number(seconds) + fractionSeconds - lrcOffsetSeconds;
      return {
        text,
        time: Math.max(0, baseTime + manualOffsetSeconds),
      };
    });
  });
  return sortTimedLines(lines);
}

function sortTimedLines(lines: LyricLine[]): LyricLine[] {
  // Untimed annotations and translations keep their position in a mixed lyric.
  const timed = lines.filter((line) => line.time !== null).sort((a, b) => a.time! - b.time!);
  let timedIndex = 0;
  return lines.map((line) => (line.time === null ? line : timed[timedIndex++]));
}

export function getActiveLyricIndex(lines: readonly LyricLine[], positionSeconds: number): number {
  if (!Number.isFinite(positionSeconds)) return -1;
  let active = -1;
  for (let index = 0; index < lines.length; index++) {
    const { time } = lines[index];
    if (time === null) continue;
    if (time > positionSeconds) break;
    active = index;
  }
  return active;
}

export function formatOffsetSeconds(offsetMs: number): string {
  const rounded = Math.round(offsetMs / 100) / 10;
  if (rounded === 0) return '0,0 s';
  const sign = rounded > 0 ? '+' : '-';
  return `${sign}${Math.abs(rounded).toFixed(1).replace('.', ',')} s`;
}
