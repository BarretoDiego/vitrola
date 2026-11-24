import type { MediaTrack } from './types';

export type LyricLine = { text: string; time: number | null };

const timestamp = /\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const wordTimestamp = /<\d+:\d{1,2}(?:[.:]\d{1,3})?>/g;

export function getLyricsLines(lyrics: MediaTrack['lyrics']): LyricLine[] {
  if (!lyrics) return [];
  if (typeof lyrics !== 'string') {
    const lines = lyrics.line.flatMap(({ start, value }) => {
      const text = value.trim();
      const time = lyrics.synced && typeof start === 'number' && Number.isFinite(start) ? Math.max(0, start / 1000) : null;
      return text ? [{ text, time }] : [];
    });
    return sortTimedLines(lines);
  }

  const offset = Number(lyrics.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1] ?? 0) / 1000;
  const lines = lyrics.split(/\r\n?|\n/).flatMap<LyricLine>((line) => {
    const matches = Array.from(line.matchAll(timestamp));
    const text = line.replace(timestamp, '').replace(wordTimestamp, '').trim();
    if (!text || /^\[[a-z][a-z0-9_-]*:.*\]$/i.test(text)) return [];
    if (!matches.length) return [{ text, time: null }];

    return matches.map(([, minutes, seconds, fraction]) => ({
      text,
      time: Math.max(0, Number(minutes) * 60 + Number(seconds) + Number(`0.${fraction ?? '0'}`) - offset),
    }));
  });
  return sortTimedLines(lines);
}

function sortTimedLines(lines: LyricLine[]) {
  // Untimed annotations and translations keep their position in a mixed lyric.
  const timed = lines.filter((line) => line.time !== null).sort((a, b) => a.time! - b.time!);
  let timedIndex = 0;
  return lines.map((line) => line.time === null ? line : timed[timedIndex++]);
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
