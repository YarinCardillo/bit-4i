// The music of TV mode, as notes: soft seventh chords, a bass, a few melody notes and a lazy
// swung beat, slow enough to sit under the office all day. Nothing here makes a sound or reads
// the page: `src/viewer/tv-music.js` plays what these functions write.

export const BEATS_PER_BAR = 4;
export const BARS_PER_SONG = 16;
const INTRO_BARS = 2; // chords and crackle only, then the beat comes in
const SWING = 0.12; // in beats: the off eighths come this late

/** Chords as steps of the major scale from the key, with the notes above the root in semitones. */
const CHORDS = {
  I: { root: 0, notes: [4, 7, 11, 14] }, // maj9
  ii: { root: 2, notes: [3, 7, 10, 14] }, // m9
  iii: { root: 4, notes: [3, 7, 10] }, // m7
  IV: { root: 5, notes: [4, 7, 11, 14] }, // maj9
  V: { root: 7, notes: [4, 10, 14, 21] }, // 13
  vi: { root: 9, notes: [3, 7, 10, 14] } // m9
};
const PROGRESSIONS = [
  ['ii', 'V', 'I', 'vi'],
  ['I', 'vi', 'ii', 'V'],
  ['IV', 'iii', 'ii', 'I'],
  ['vi', 'IV', 'I', 'V'],
  ['I', 'iii', 'IV', 'V']
];
const KEYS = [57, 58, 60, 62, 63, 65]; // A3 to F4: the keys that keep the chords warm, not muddy
const PENTATONIC = [0, 2, 4, 7, 9];
const LOWEST_CHORD_NOTE = 52, HIGHEST_CHORD_NOTE = 76, LOWEST_BASS_NOTE = 33;

/** A small seeded generator: the same seed always gives the same song. */
export function randomOf(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {number} seed
 * @returns {{ seed: number, key: number, progression: string[], bpm: number }}
 */
export function createSong(seed) {
  const random = randomOf(seed);
  const pick = list => list[Math.floor(random() * list.length)];
  return { seed, key: pick(KEYS), progression: pick(PROGRESSIONS), bpm: 70 + Math.floor(random() * 9) };
}

/** Moves each note by octaves into the range where the chords sound soft. */
function voice(notes) {
  return notes.map(note => {
    while (note < LOWEST_CHORD_NOTE) note += 12;
    while (note > HIGHEST_CHORD_NOTE) note -= 12;
    return note;
  }).sort((a, b) => a - b);
}

/**
 * @typedef {{ part: 'keys' | 'bass' | 'melody' | 'kick' | 'snare' | 'hat', beat: number, beats: number, note?: number, level: number }} Note
 * `beat` counts from the start of the bar, `level` goes from 0 to 1.
 */

/**
 * The notes of one bar.
 * @param {{ seed: number, key: number, progression: string[] }} song
 * @param {number} bar from 0 to BARS_PER_SONG - 1
 * @returns {Note[]}
 */
export function composeBar(song, bar) {
  const random = randomOf(song.seed * 1000 + bar + 1);
  const chord = CHORDS[song.progression[bar % song.progression.length]];
  const root = song.key + chord.root;
  const notes = [];

  // The chord, a little rolled, held for the bar; on some bars it comes back on the "and" of 3.
  const chordNotes = voice(chord.notes.map(step => root + step));
  chordNotes.forEach((note, i) => notes.push({ part: 'keys', beat: i * 0.03, beats: 3.8, note, level: 0.55 + random() * 0.15 }));
  if (random() < 0.4) chordNotes.forEach((note, i) => notes.push({ part: 'keys', beat: 2.5 + SWING + i * 0.02, beats: 1.3, note, level: 0.3 }));

  const bass = root - 24 < LOWEST_BASS_NOTE ? root - 12 : root - 24;
  notes.push({ part: 'bass', beat: 0, beats: 1.8, note: bass, level: 0.8 });
  if (random() < 0.5) notes.push({ part: 'bass', beat: 2.5 + SWING, beats: 1.2, note: bass + 7, level: 0.55 });

  // A few melody notes on the pentatonic, on some bars only, and never in the intro.
  if (bar >= INTRO_BARS && random() < 0.6) {
    const count = 1 + Math.floor(random() * 3);
    let beat = Math.floor(random() * 2);
    for (let i = 0; i < count && beat < BEATS_PER_BAR; i++) {
      const step = PENTATONIC[Math.floor(random() * PENTATONIC.length)];
      notes.push({ part: 'melody', beat: beat % 1 ? beat + SWING : beat, beats: 0.9, note: song.key + 12 + step, level: 0.35 + random() * 0.15 });
      beat += [0.5, 1, 1.5][Math.floor(random() * 3)];
    }
  }

  if (bar < INTRO_BARS) return notes;
  // The beat: kick on 1 and around 3, snare on 2 and 4, hats on the swung eighths.
  notes.push({ part: 'kick', beat: 0, beats: 0.5, level: 0.9 });
  notes.push({ part: 'kick', beat: random() < 0.5 ? 2.5 + SWING : 2, beats: 0.5, level: 0.7 });
  notes.push({ part: 'snare', beat: 1, beats: 0.3, level: 0.6 });
  notes.push({ part: 'snare', beat: 3, beats: 0.3, level: 0.6 });
  for (let eighth = 0; eighth < BEATS_PER_BAR * 2; eighth++) {
    if (random() < 0.12) continue; // a few left out, so it breathes
    const isOff = eighth % 2 === 1;
    notes.push({ part: 'hat', beat: eighth / 2 + (isOff ? SWING : 0), beats: 0.1, level: isOff ? 0.25 : 0.4 });
  }
  return notes;
}

/** @param {number} note MIDI number @returns {number} hertz */
export const frequencyOf = note => 440 * 2 ** ((note - 69) / 12);
