import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatOffsetSeconds, getActiveLyricIndex, getLyricsLines } from './lyrics.ts';

test('getLyricsLines applies OpenSubsonic structuredLyrics offset (ms) and manual offsetAdjustmentMs', () => {
  const structured = {
    synced: true,
    offset: 500, // 500ms earlier
    lang: 'pt',
    line: [
      { start: 10_000, value: 'Linha um' },
      { start: 20_000, value: 'Linha dois' },
    ],
  };

  const base = getLyricsLines(structured);
  assert.equal(base.length, 2);
  assert.equal(base[0].time, 9.5);
  assert.equal(base[1].time, 19.5);

  // Manual +500ms adjustment shifts lines later by 0.5s
  const shiftedPlus = getLyricsLines(structured, 500);
  assert.equal(shiftedPlus[0].time, 10);
  assert.equal(shiftedPlus[1].time, 20);

  // Manual -500ms adjustment shifts lines earlier by 0.5s
  const shiftedMinus = getLyricsLines(structured, -500);
  assert.equal(shiftedMinus[0].time, 9);
  assert.equal(shiftedMinus[1].time, 19);
});

test('getLyricsLines clamps negative timestamps to 0 and applies LRC [offset:] + manual adjustment', () => {
  const lrc = '[offset:1000]\n[00:00.50]Primeira\n[00:05.00]Segunda';
  const lines = getLyricsLines(lrc, -500);
  assert.equal(lines[0].time, 0);
  assert.equal(lines[1].time, 3.5);
});

test('getActiveLyricIndex selects the active timed line and ignores untimed lines', () => {
  const lines = getLyricsLines('[00:02.00]Intro\n[00:08.50]Verso\n[00:15.00]Refrão');
  assert.equal(getActiveLyricIndex(lines, 1.0), -1);
  assert.equal(getActiveLyricIndex(lines, 2.0), 0);
  assert.equal(getActiveLyricIndex(lines, 10.0), 1);
  assert.equal(getActiveLyricIndex(lines, 20.0), 2);
});

test('formatOffsetSeconds formats zero, positive and negative offsets in pt-BR', () => {
  assert.equal(formatOffsetSeconds(0), '0,0 s');
  assert.equal(formatOffsetSeconds(500), '+0,5 s');
  assert.equal(formatOffsetSeconds(-1500), '-1,5 s');
});
