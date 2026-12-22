import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BARS_PER_SONG, BEATS_PER_BAR, composeBar, createSong, frequencyOf } from '../../src/shared/lofi.js';

const songs = Array.from({ length: 40 }, (_, seed) => createSong(seed));
const barsOf = song => Array.from({ length: BARS_PER_SONG }, (_, bar) => composeBar(song, bar));

test('the same seed always writes the same song', () => {
  assert.deepEqual(createSong(7), createSong(7));
  assert.deepEqual(barsOf(createSong(7)), barsOf(createSong(7)));
});

test('songs are slow and not all alike', () => {
  for (const { bpm } of songs) assert.ok(bpm >= 70 && bpm <= 78, `bpm ${bpm}`);
  assert.ok(new Set(songs.map(song => song.key)).size > 2);
  assert.ok(new Set(songs.map(song => song.progression.join())).size > 2);
});

test('every note starts inside its bar, at a level between 0 and 1', () => {
  for (const song of songs) for (const notes of barsOf(song)) for (const { beat, beats, level } of notes) {
    assert.ok(beat >= 0 && beat < BEATS_PER_BAR, `beat ${beat}`);
    assert.ok(beats > 0 && level > 0 && level <= 1);
  }
});

test('chords stay in the soft middle range and the bass stays under them', () => {
  for (const song of songs) for (const notes of barsOf(song)) {
    const keys = notes.filter(({ part }) => part === 'keys').map(({ note }) => note);
    const bass = notes.filter(({ part }) => part === 'bass').map(({ note }) => note);
    assert.ok(keys.length >= 3);
    for (const note of keys) assert.ok(note >= 52 && note <= 76, `chord note ${note}`);
    for (const note of bass) assert.ok(note >= 33 && note < Math.min(...keys), `bass ${note}`);
  }
});

test('the first two bars have no beat, then kick, snare and hats come in', () => {
  for (const song of songs) {
    const bars = barsOf(song);
    for (const notes of bars.slice(0, 2)) assert.ok(!notes.some(({ part }) => ['kick', 'snare', 'hat', 'melody'].includes(part)));
    for (const notes of bars.slice(2)) {
      assert.deepEqual(notes.filter(({ part }) => part === 'snare').map(({ beat }) => beat), [1, 3]);
      assert.ok(notes.some(({ part, beat }) => part === 'kick' && beat === 0));
      assert.ok(notes.some(({ part }) => part === 'hat'));
    }
  }
});

test('the chord follows the progression bar by bar', () => {
  const song = { seed: 1, key: 60, progression: ['ii', 'V', 'I', 'vi'], bpm: 72 };
  const lowest = bar => composeBar(song, bar).find(({ part }) => part === 'bass').note;
  assert.deepEqual([0, 1, 2, 3, 4].map(lowest), [38, 43, 36, 45, 38]);
});

test('A4 is 440 Hz and an octave doubles it', () => {
  assert.equal(frequencyOf(69), 440);
  assert.equal(frequencyOf(81), 880);
});
