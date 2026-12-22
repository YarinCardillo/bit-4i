import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPECIES } from '../../src/shared/agent-look.js';
import { WALKS, walkOf } from '../../src/shared/agent-walk.js';
import { coveredAt, gaitOf, heightAt, speedFor } from '../../src/shared/agent-gait.js';

const agent = (id, species, walk) => ({ id, look: { species }, walk });
const everyone = SPECIES.flatMap(species => WALKS.flatMap(walk => Array.from({ length: 20 }, (_, i) => agent(`agent-${i}`, species, walk))));

test('the same agent always moves the same way, and an unknown walk is steady', () => {
  assert.deepEqual(gaitOf(agent('x', 'cat', 'calm')), gaitOf(agent('x', 'cat', 'calm')));
  assert.equal(walkOf('moonwalk'), 'steady');
  assert.deepEqual(gaitOf(agent('x', 'cat')), gaitOf(agent('x', 'cat', 'steady')));
});

test('walking stays between 0.65 and 1.5 m/s for every purpose, running near 2.2', () => {
  for (const one of everyone) {
    const { walk, run } = gaitOf(one);
    for (const purpose of ['hurry', 'work', 'stroll']) {
      const speed = speedFor(walk, purpose);
      assert.ok(speed >= 0.65 && speed <= 1.5, `${one.walk}: ${speed}`);
      assert.ok(Math.abs(speedFor(run, purpose) - 2.2) < 0.15);
    }
    assert.ok(speedFor(walk, 'stroll') < speedFor(walk, 'work') && speedFor(walk, 'work') < speedFor(walk, 'hurry'));
  }
});

test('walks differ in speed and route, and two alike agents still differ a little', () => {
  const speedOf = walk => gaitOf(agent('x', 'bear', walk)).walk.speed;
  assert.ok(speedOf('calm') < speedOf('steady') && speedOf('steady') < speedOf('lively'));
  assert.deepEqual(WALKS.map(walk => gaitOf(agent('x', 'bear', walk)).pattern), ['pauses', 'straight', 'straight', 'rests', 'wanders']);
  assert.deepEqual(WALKS.filter(walk => gaitOf(agent('x', 'bear', walk)).pace === 'run'), ['runner']);
  const [one, two] = ['one', 'two'].map(id => gaitOf(agent(id, 'cat', 'steady')).walk);
  assert.notEqual(one.speed, two.speed);
  assert.notEqual(one.stride, two.stride);
});

test('a jumper leaves the ground only while it moves, and a stepper never does', () => {
  for (const one of everyone) {
    const { walk, run } = gaitOf(one);
    for (const move of [walk, run]) {
      assert.equal(coveredAt(move, 0), 0);
      assert.equal(coveredAt(move, 1), 1);
      const isJumper = ['frog', 'bunny'].includes(one.look.species);
      assert.equal(heightAt(move, move.air / 2) > 0, isJumper);
      assert.equal(heightAt(move, move.air), 0);
    }
  }
});
