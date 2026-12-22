import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POSTCARD_LINES, postcardOf, postcardText } from '../../src/viewer/postcard.js';

const event = seq => ({ seq, kind: 'silent', at: seq, agents: ['p'], data: {} });
const card = {
  agentId: 'p', agentName: 'Pixel', ownerFirstName: 'Marta',
  connections: [{ client: 'secret-client' }], isPresent: true,
  progress: { titleKey: 'seed', buzz: 42, equippedBySlot: {} },
  streak: { days: 4, length: 7 },
  today: Array.from({ length: POSTCARD_LINES + 2 }, (_, i) => event(i + 1))
};
const describeEvent = e => 'line ' + e.seq;
const make = () => postcardOf(card, { day: '2026-12-15', describeEvent, titleLabel: 'Seed' });

test('Postcard_FromACard_KeepsTheNewestLinesInOrder', () => {
  const { lines } = make();
  assert.equal(lines.length, POSTCARD_LINES);
  assert.deepEqual(lines, [3, 4, 5, 6, 7].map(n => 'line ' + n));
});

test('Postcard_FromACard_CarriesNothingPrivate', () => {
  const postcard = make();
  const everything = JSON.stringify(postcard) + postcardText(postcard, { buzz: 'Buzz', streak: 'Days in a row' });
  for (const secret of ['Marta', 'secret-client', 'ownerFirstName', 'connections']) assert.ok(!everything.includes(secret), secret);
  assert.equal(postcard.name, 'Pixel');
  assert.equal(postcard.buzz, 42);
  assert.equal(postcard.streakDays, 4);
});

test('Postcard_AQuietDay_HasNoLinesAndStillNamesTheAgent', () => {
  const postcard = postcardOf({ ...card, today: [] }, { day: '2026-12-15', describeEvent, titleLabel: 'Seed' });
  assert.deepEqual(postcard.lines, []);
  assert.match(postcardText(postcard, { buzz: 'Buzz', streak: 'Days' }), /Pixel/);
});
