import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApiLimits } from '../../server/api-limits.js';

test('ApiLimits_SessionOverItsBudget_IsRefusedWhileAnotherSessionIsNot', () => {
  const limits = createApiLimits({ now: () => 0 });
  for (let i = 0; i < 60; i++) assert.ok(limits.spend('game', 'a'));
  assert.equal(limits.spend('game', 'a'), false);
  assert.ok(limits.spend('game', 'b'));
  assert.ok(limits.spend('game', undefined), 'no session key is not limited here');
});

test('ApiLimits_PerfWrites_AreFewPerHourPerSession', () => {
  let at = 0;
  const limits = createApiLimits({ now: () => at });
  for (let i = 0; i < 10; i++) assert.ok(limits.spend('perf', 'a'));
  assert.equal(limits.spend('perf', 'a'), false);
  at = 60 * 60_000 + 1;
  assert.ok(limits.spend('perf', 'a'));
});

test('ApiLimits_EventStreams_AreCappedPerSessionAndGlobally', () => {
  const limits = createApiLimits({ streamsTotal: 4 });
  const held = [limits.openStream('a'), limits.openStream('a'), limits.openStream('a')];
  assert.equal(limits.openStream('a'), null);
  held[0]();
  held[0]();
  assert.ok(limits.openStream('a'), 'a released slot frees exactly one stream');
  assert.ok(limits.openStream('b'));
  assert.equal(limits.openStream('c'), null, 'the global cap holds');
});

test('ApiLimits_AnonymousStreams_HaveTheirOwnPoolAndCannotStarveSessions', () => {
  const limits = createApiLimits({ streamsAnonymous: 2 });
  assert.ok(limits.openStream(undefined));
  assert.ok(limits.openStream(undefined));
  assert.equal(limits.openStream(undefined), null);
  assert.ok(limits.openStream('a'), 'a signed-in viewer still gets a stream');
});
