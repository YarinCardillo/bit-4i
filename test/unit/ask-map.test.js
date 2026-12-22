import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askForMap, reloadWhenBack } from '../../src/loading/ask-map.js';
import { ApiError } from '../../src/editor/api.js';

const ANSWER = { map: { zones: [] }, office: { name: 'Any' }, rev: 3 }, FOLDER = { map: { zones: [] }, office: { name: 'Folder' } };
const fail = status => () => { throw new ApiError(status, 'no'); };

/** Asks a server that answers each of `answers` in turn, the last one for ever. */
function ask(answers, options) {
  const waits = [];
  const folder = { asked: 0 };
  const asked = askForMap({
    getMap: async () => (answers.length > 1 ? answers.shift() : answers[0])(),
    getFolder: async () => { folder.asked++; return FOLDER; },
    isServed: true, wait: async ms => { waits.push(ms); }, ...options
  });
  return { asked, waits, folder };
}

test('AskForMap_AServerInTheMiddleOfARelease_IsAskedUntilItSendsTheOffice', async () => {
  const { asked, waits, folder } = ask([fail(502), fail(0), () => ({ map: ANSWER.map }), () => ({}), () => ANSWER]);
  assert.deepEqual(await asked, { server: ANSWER });
  assert.equal(waits.length, 4);
  assert.ok(waits.every(ms => ms >= 1000 && ms <= 5000), 'a few seconds each');
  assert.equal(folder.asked, 0, 'the folder is only for a page without a server');
});

test('AskForMap_TheServerOfAnotherVersion_IsAskedUntilTheNewOneAnswers', async () => {
  const mine = { ...ANSWER, build: 'mine' };
  const { asked, waits } = ask([() => ({ ...ANSWER, build: 'before' }), () => mine], { buildId: 'mine' });
  assert.deepEqual(await asked, { server: mine });
  assert.equal(waits.length, 1);
  const stale = { ...ANSWER, build: 'before' }, patient = ask([() => stale], { buildId: 'mine' });
  assert.deepEqual(await patient.asked, { server: stale }, 'not for ever: the server may only not have been started again');
  assert.equal(patient.waits.length, 10);
  assert.deepEqual(await ask([() => ANSWER], { buildId: 'mine' }).asked, { server: ANSWER }, 'a server that does not say is taken at its word');
});

test('AskForMap_SignedOut_StopsAsking', async () => {
  const { asked, waits, folder } = ask([fail(401)]);
  await assert.rejects(asked, { status: 401 });
  assert.deepEqual([waits.length, folder.asked], [0, 0]);
});

test('AskForMap_NoServer_TakesTheFolder', async () => {
  assert.deepEqual(await ask([fail(404)]).asked, { local: FOLDER }, 'the built page, on a host that only serves files');
  assert.deepEqual(await ask([fail(500)], { isServed: false }).asked, { local: FOLDER }, 'the page of the dev server');
});

test('AskForMap_ANotFoundWithoutAFolder_IsAskedAgain', async () => {
  const { asked, waits } = ask([fail(404), () => ANSWER], { getFolder: async () => { throw new Error('no folder'); } });
  assert.deepEqual(await asked, { server: ANSWER });
  assert.equal(waits.length, 1);
});

test('ReloadWhenBack_AServerThatStaysDown_IsTriedLessAndLessOften', async () => {
  const kept = new Map(), storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
  const waits = [], answers = [false, false, false, false, false, true];
  let reloads = 0;
  const tried = () => reloadWhenBack({ storage, isBack: async () => answers.length ? answers.shift() : true, reload: () => { reloads++; }, wait: async ms => { waits.push(ms / 1000); } });
  await tried();
  assert.deepEqual([waits, reloads], [[30, 60, 120, 240, 300, 300], 1]);
  await tried();
  assert.deepEqual([waits.at(-1), reloads], [300, 2], 'the delay is kept across the reload');
});
