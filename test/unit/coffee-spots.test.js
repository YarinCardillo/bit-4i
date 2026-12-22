// Where a coffee is made: the coffee machine and the kitchen counter, found by the blocks' models, or by the words of a map that names none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map } from '../support/office.js';
import { coffeeSpotsOf } from '../../src/shared/coffee-spots.js';

const without = (source, drop) => ({ ...source, zones: source.zones.map(zone => ({ ...zone, blocks: zone.blocks.filter(block => !drop(block)) })) });
const renamed = (source, id, to) => ({ ...source, zones: source.zones.map(zone => ({ ...zone, blocks: zone.blocks.map(block => block.id === id ? { ...block, id: to, label: to } : block) })) });

test('CoffeeSpots_BundledMap_AreTheMachineAndTheCountersEachWithAPlaceToStandFacingIt', () => {
  const spots = coffeeSpotsOf(map);
  assert.deepEqual([...new Set(spots.map(({ kind }) => kind))].sort(), ['counter', 'machine']);
  assert.equal(spots.filter(({ kind }) => kind === 'machine').length, 1);
  for (const { x, z, face, top } of spots) {
    assert.ok(Math.hypot(x - face.x, z - face.z) < 2.5, 'stands at it');
    assert.ok(top > 1.2);
  }
});

test('CoffeeSpots_NotTheTableOrTheMicrowaves_OnlyWhatStandsOnTheFloor', () => {
  const [machine] = coffeeSpotsOf(map).filter(({ kind }) => kind === 'machine'), at = map.zones.flatMap(({ blocks }) => blocks).find(({ id }) => id === machine.id).pos;
  const thing = (id, model, y) => ({ id, kind: 'custom', label: id, model, pos: [at[0], y, at[2]], rot: 0, parts: [{ mat: 'whiteFurn', size: [0.5, 0.4, 0.4], at: [0, 0.2, 0] }] });
  const added = [thing('coffee-table', undefined, 0), thing('oven', 'microwave', 0.9), thing('kitchen-roll', undefined, 0.9)];
  const ids = coffeeSpotsOf({ ...map, zones: [...map.zones, { name: 'Added', blocks: added }] }).map(({ id }) => id);
  assert.deepEqual(ids, coffeeSpotsOf(map).map(({ id }) => id));
});

test('CoffeeSpots_AMapWithNeither_HasNoCoffeeBreaks', () => {
  assert.deepEqual(coffeeSpotsOf(without(map, ({ id }) => /coffee|kitchen/i.test(id))), []);
});

test('CoffeeSpots_FoundByModel_WhateverTheIdAndTheLabelSay', () => {
  const machine = map.zones.flatMap(({ blocks }) => blocks).find(({ model }) => model === 'coffee-machine').id;
  assert.ok(coffeeSpotsOf(renamed(map, machine, 'thing-7')).some(({ kind, id }) => kind === 'machine' && id === 'thing-7'));
});

test('CoffeeSpots_AMapWithoutModels_GoesByTheWordsOfIdsAndLabels', () => {
  const machine = map.zones.flatMap(({ blocks }) => blocks).find(({ model }) => model === 'coffee-machine').id;
  const bare = { ...map, zones: map.zones.map(zone => ({ ...zone, blocks: zone.blocks.map(block => ({ ...block, model: undefined })) })) };
  assert.ok(coffeeSpotsOf(renamed(bare, machine, 'espresso-coffee-machine')).some(({ kind, id }) => kind === 'machine' && id === 'espresso-coffee-machine'));
  assert.equal(coffeeSpotsOf(renamed(bare, machine, 'vending-x')).some(({ kind }) => kind === 'machine'), false);
});
