// Soft lofi music under TV mode, made in the browser from the notes of `src/shared/lofi.js`: no
// audio files, so nothing to download and no rights to check. Browsers start sound only after a
// key or a click, unless they were told otherwise (a screen on a wall can start Chrome with
// --autoplay-policy=no-user-gesture-required): until then a small line asks for one. M turns it off and on.
import { BARS_PER_SONG, BEATS_PER_BAR, composeBar, createSong, frequencyOf } from '../shared/lofi.js';

const LOOKAHEAD_SECONDS = 0.6, TICK_MS = 150;
const VOLUME = 0.32, FADE_SECONDS = 3;

/** Two seconds of record noise: a low hiss with a few clicks, played in a loop. */
function crackleOf(context) {
  const length = context.sampleRate * 2, buffer = context.createBuffer(1, length, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    samples[i] = (Math.random() * 2 - 1) * 0.012;
    if (Math.random() < 0.00025) samples[i] += (Math.random() < 0.5 ? -1 : 1) * (0.25 + Math.random() * 0.35);
  }
  return buffer;
}

function noiseOf(context) {
  const buffer = context.createBuffer(1, context.sampleRate / 2, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  return buffer;
}

function createSound(context) {
  const master = context.createGain();
  master.gain.value = 0;
  const warmth = Object.assign(context.createBiquadFilter(), { type: 'lowpass' });
  warmth.frequency.value = 3200;
  const squash = context.createDynamicsCompressor();
  warmth.connect(squash).connect(master).connect(context.destination);

  // Tape wobble: the keys pass through a short delay whose length sways, so their pitch bends a little.
  const wobble = context.createDelay(0.05);
  wobble.delayTime.value = 0.012;
  const sway = context.createOscillator(), swayDepth = context.createGain();
  sway.frequency.value = 0.45;
  swayDepth.gain.value = 0.0022;
  sway.connect(swayDepth).connect(wobble.delayTime);
  sway.start();
  const keysBus = context.createGain();
  keysBus.connect(wobble).connect(warmth);

  const crackle = Object.assign(context.createBufferSource(), { buffer: crackleOf(context), loop: true });
  const crackleLevel = context.createGain();
  crackleLevel.gain.value = 0.5;
  crackle.connect(crackleLevel).connect(master);
  crackle.start();

  const noise = noiseOf(context);

  function envelope(at, peak, attack, decay, sustain, until, release) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(peak, at + attack);
    gain.gain.setTargetAtTime(peak * sustain, at + attack, decay);
    gain.gain.setTargetAtTime(0, until, release);
    return gain;
  }

  function tone(type, frequency, at, until, gain, destination) {
    const oscillator = Object.assign(context.createOscillator(), { type });
    oscillator.frequency.value = frequency;
    oscillator.connect(gain);
    oscillator.start(at);
    oscillator.stop(until + 1.5);
    gain.connect(destination);
  }

  const play = {
    keys(at, until, note, level) {
      // An electric piano, roughly: a sine with a quieter octave that fades faster.
      const body = envelope(at, level * 0.16, 0.01, 1.2, 0.35, until, 0.35);
      tone('sine', frequencyOf(note), at, until, body, keysBus);
      const bell = envelope(at, level * 0.05, 0.005, 0.25, 0, until, 0.2);
      tone('sine', frequencyOf(note) * 2, at, until, bell, keysBus);
    },
    melody(at, until, note, level) {
      const gain = envelope(at, level * 0.12, 0.02, 0.4, 0.4, until, 0.4);
      tone('triangle', frequencyOf(note), at, until, gain, keysBus);
    },
    bass(at, until, note, level) {
      const gain = envelope(at, level * 0.35, 0.01, 0.5, 0.6, until, 0.12);
      tone('sine', frequencyOf(note), at, until, gain, warmth);
    },
    kick(at, _until, _note, level) {
      const oscillator = context.createOscillator(), gain = context.createGain();
      oscillator.frequency.setValueAtTime(110, at);
      oscillator.frequency.exponentialRampToValueAtTime(42, at + 0.14);
      gain.gain.setValueAtTime(level * 0.55, at);
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.38);
      oscillator.connect(gain).connect(warmth);
      oscillator.start(at);
      oscillator.stop(at + 0.4);
    },
    snare(at, _until, _note, level) { hiss(at, level * 0.16, 'bandpass', 1700, 0.16); },
    hat(at, _until, _note, level) { hiss(at, level * 0.07, 'highpass', 7000, 0.045); }
  };

  function hiss(at, level, type, frequency, seconds) {
    const source = Object.assign(context.createBufferSource(), { buffer: noise });
    const filter = Object.assign(context.createBiquadFilter(), { type });
    filter.frequency.value = frequency;
    const gain = context.createGain();
    gain.gain.setValueAtTime(level, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + seconds);
    source.connect(filter).connect(gain).connect(warmth);
    source.start(at);
    source.stop(at + seconds + 0.05);
  }

  return {
    play,
    fadeTo(level) {
      master.gain.cancelScheduledValues(context.currentTime);
      master.gain.setTargetAtTime(level, context.currentTime, FADE_SECONDS / 3);
    }
  };
}

/**
 * @param {{ hint: (shown: boolean) => void }} screen where the line asking for a key goes
 * @returns {{ stop: () => void }}
 */
export function installTvMusic(screen) {
  if (!globalThis.AudioContext) return { stop() {} }; // no Web Audio: TV mode goes on in silence
  let context = null, sound = null, timer = 0, isOn = true;
  let song = createSong(Date.now() % 100_000), bar = 0, barAt = 0;

  function schedule() {
    const until = context.currentTime + LOOKAHEAD_SECONDS;
    while (barAt < until) {
      const beatSeconds = 60 / song.bpm;
      for (const { part, beat, beats, note, level } of composeBar(song, bar)) {
        const at = barAt + beat * beatSeconds;
        sound.play[part](at, at + beats * beatSeconds, note, level);
      }
      barAt += BEATS_PER_BAR * beatSeconds;
      if (++bar === BARS_PER_SONG) { song = createSong(song.seed + 1); bar = 0; }
    }
  }

  // The context starts suspended when the browser does not allow sound yet: the line stays until a
  // key or a click lets it run.
  function onState() {
    const isRunning = context.state === 'running';
    screen.hint(!isRunning && !document.hidden);
    if (!isRunning) return;
    if (!timer) {
      barAt = context.currentTime + 0.1;
      timer = window.setInterval(schedule, TICK_MS);
      schedule();
    }
    sound.fadeTo(isOn ? VOLUME : 0);
  }

  function begin() {
    if (!context) {
      context = new AudioContext();
      sound = createSound(context);
      context.addEventListener('statechange', onState);
    }
    if (!document.hidden) context.resume().catch(() => {});
    onState();
  }

  function onKey(event) {
    if (event.key === 'Escape') return;
    if ((event.key === 'm' || event.key === 'M') && timer) {
      isOn = !isOn;
      sound.fadeTo(isOn ? VOLUME : 0);
      return;
    }
    begin();
  }
  // Hidden, the page draws nothing: the music rests too and comes back where it was.
  function onVisibility() {
    if (!context) return;
    if (document.hidden) context.suspend();
    else context.resume().catch(() => {});
  }

  window.addEventListener('keydown', onKey);
  window.addEventListener('pointerdown', begin);
  document.addEventListener('visibilitychange', onVisibility);
  begin();

  return {
    stop() {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', begin);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(timer);
      context?.removeEventListener('statechange', onState);
      context?.close();
      screen.hint(false);
    }
  };
}
