import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ANNOUNCE, createDirector, interestOf, MEETING, readingMs, subtitleParts, timedParts } from '../../src/shared/tv-director.js';

function setup() {
  const clock = { ms: 0 };
  const director = createDirector({ now: () => clock.ms });
  /** Moves the clock on and returns the id on screen. */
  const at = (seconds, idle) => { clock.ms = seconds * 1000; return director.update(idle)?.id ?? null; };
  return { director, at };
}
const shot = (id, priority, x, extra) => ({ id, priority, place: () => ({ x, z: 0 }), ...extra });
const stops = [shot('desk', 4, 100), shot('kitchen', 4, 200), shot('lounge', 4, 300)];

test('a shot stays for its dwell, then the next waits its turn; an announcement goes before a meeting', () => {
  const { director, at } = setup();
  director.add(shot('first', ANNOUNCE, 0));
  director.add(shot('meeting', MEETING, 20));
  director.add(shot('second', ANNOUNCE, 0));
  assert.equal(at(0), 'first');
  assert.equal(at(9.9), 'first');
  assert.equal(at(10), 'second');
  assert.equal(at(20), 'meeting');
  assert.equal(at(28), null);
});

test('a conversation is never interrupted, however long it is silent, and what waited for its end is still news', () => {
  const { director, at } = setup();
  const meeting = shot('meeting', MEETING, 0, { isOpen: true });
  director.add(meeting);
  assert.equal(at(0), 'meeting');
  director.add(shot('announcement', ANNOUNCE, 40));
  for (let s = 1; s <= 190; s++) assert.equal(at(s), 'meeting');
  director.close(meeting);
  assert.equal(at(191), 'announcement');
});

test('a meeting that ends before its turn is never shown', () => {
  const { director, at } = setup();
  const late = shot('late', MEETING, 20, { isOpen: true });
  director.add(shot('first', MEETING, 0));
  director.add(late);
  at(0);
  director.close(late);
  assert.equal(at(8), null);
});

test('a conversation waits until its two are near, however long they walk', () => {
  const { director, at } = setup();
  let isNear = false;
  director.add(shot('far', MEETING, 0, { isOpen: true, isReady: () => isNear }));
  assert.equal(at(0), null);
  assert.equal(at(90), null);
  isNear = true;
  assert.equal(at(91), 'far');
});

test('an announcement older than 60 seconds is skipped', () => {
  const { director, at } = setup();
  director.add(shot('long', ANNOUNCE, 0, { dwellMs: 61_000 }));
  assert.equal(at(0), 'long');
  director.add(shot('old', ANNOUNCE, 20));
  at(59);
  director.add(shot('fresh', ANNOUNCE, 40));
  assert.equal(at(61), 'fresh');
});

test('after 20 quiet seconds it goes round the stops, 15 seconds each, until something happens', () => {
  const { director, at } = setup();
  assert.equal(at(19.9, { tour: stops }), null);
  assert.deepEqual([20, 34.9, 35, 50, 65].map(s => at(s, { tour: stops })), ['desk', 'desk', 'kitchen', 'lounge', 'desk']);
  director.add(shot('meeting', MEETING, 0));
  assert.equal(at(66, { tour: stops }), 'meeting');
  assert.equal(at(74, { tour: stops }), null);
  assert.equal(at(94, { tour: stops }), 'kitchen');
});

test('the tour skips the place it is in and slows down to one a minute', () => {
  const { director, at } = setup();
  director.add(shot('meeting', MEETING, 100));
  at(0);
  at(8);
  assert.equal(at(28, { tour: stops, isSlow: true }), 'kitchen');
  assert.equal(at(87.9, { tour: stops, isSlow: true }), 'kitchen');
  assert.equal(at(88, { tour: stops, isSlow: true }), 'lounge');
});

test('with agents about it never rests and films only them, each in turn, however few they are', () => {
  for (const count of [1, 2, 4, 12]) {
    const { director, at } = setup();
    const agents = Array.from({ length: count }, (_, i) => ({ ...shot(`agent ${i}`, 0, i), interest: 1 + i }));
    const busy = { ...shot('busy', 0, 50), interest: 0 }, tour = [busy, ...agents, ...stops];
    assert.equal(at(0, { tour }), `agent ${count - 1}`, 'the most interesting first');
    let last = null;
    const seen = new Set();
    for (let s = 0; s < 180; s += 9) {
      const id = at(s, { tour });
      assert.match(id, /^agent/);
      if (count > 1) assert.notEqual(id, last);
      seen.add(id);
      last = id;
    }
    assert.ok(seen.size >= Math.min(count, 7));
    director.add(shot('meeting', MEETING, 0, { isOpen: true }));
    assert.equal(at(180, { tour }), 'meeting');
  }
});

test('when every agent is in a conversation that began unseen it goes on round the map at once', () => {
  const { at } = setup();
  const tour = [{ ...shot('busy', 0, 50), interest: 0 }, ...stops];
  assert.deepEqual([0, 9, 18].map(s => at(s, { tour })), ['desk', 'kitchen', 'lounge']);
});

test('who is on the way to a meeting is worth most, who is already talking nothing', () => {
  const view = (id, activity, extra) => ({ id, activity, position: { x: 0, z: 0 }, ...extra });
  assert.equal(interestOf(view('a', 'talk', { partnerId: 'b' }), []), 0);
  const ranked = [view('a', 'walk', { partnerId: 'b' }), view('c', 'calls', { moment: 'joy' }), view('d', 'walk'), view('e', 'code'), view('f', 'idle')];
  const worth = ranked.map(agent => interestOf(agent, []));
  assert.deepEqual(worth, [...worth].sort((a, b) => b - a));
  assert.ok(interestOf(ranked[3], ranked) > interestOf(ranked[3], []));
});

test('long texts become subtitles cut between words, each held long enough to read', () => {
  const words = 'one two three four five six seven';
  const parts = subtitleParts(words, 12);
  assert.equal(parts.join(' '), words);
  assert.ok(parts.every(part => part.length <= 12));
  assert.deepEqual(subtitleParts('hello', 90), ['hello']);
  assert.ok(readingMs('yes') >= 2500);
  assert.ok(readingMs('x'.repeat(90)) > readingMs('x'.repeat(50)));
});

test('the parts of a line share its time by their length', () => {
  const parts = timedParts('one two three four five six seven', 12, 9000);
  assert.ok(parts.length > 1);
  assert.ok(Math.abs(parts.reduce((sum, { ms }) => sum + ms, 0) - 9000) < 1e-6);
  assert.ok(parts.every(({ text, ms }) => Math.abs(ms / text.length - parts[0].ms / parts[0].text.length) < 1e-6));
});

test('empty and whitespace-only lines produce no subtitles', () => {
  for (const words of ['', ' \t\n ']) {
    assert.deepEqual(timedParts(words, 90, 4500), []);
  }
});
