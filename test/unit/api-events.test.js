// One event stream per tab: the editor and the game panels share the server's single connection slot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from '../../src/editor/api.js';

test('Subscribe_TwoConsumers_ShareOneStreamAndTheLastOneClosesIt', () => {
  const sources = [];
  globalThis.EventSource = class { constructor(url) { this.url = url; this.closed = false; sources.push(this); } close() { this.closed = true; } };
  const api = createApi();
  const got = [[], []];
  const stops = got.map((list, i) => api.subscribe(event => list[i === 0 ? 'push' : 'push'](event)));
  assert.equal(sources.length, 1);
  sources[0].onmessage({ data: '{"type":"hello","rev":2}' });
  assert.deepEqual(got.map(list => list.length), [1, 1]);
  stops[0]();
  assert.equal(sources[0].closed, false);
  stops[1]();
  assert.equal(sources[0].closed, true);
  api.subscribe(() => {});
  assert.equal(sources.length, 2, 'a later subscriber opens a fresh stream');
  delete globalThis.EventSource;
});
