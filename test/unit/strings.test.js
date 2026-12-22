import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS, LANGUAGE, text, pickLanguage, setLanguage } from '../../src/ui/strings.js';

const everyText = value => (Array.isArray(value) ? value.flat(Infinity) : [value]);

test('every visible text has a non-empty Italian and English version', () => {
  for (const [key, entry] of Object.entries(STRINGS)) {
    for (const language of ['it', 'en']) {
      const parts = everyText(entry[language]);
      assert.ok(parts.length > 0, `${key} ${language}`);
      for (const part of parts) assert.ok(typeof part === 'string' && part.trim(), `${key} ${language}`);
    }
  }
});

test('text() reads the shown language', () => {
  assert.equal(text('saturationLabel'), STRINGS.saturationLabel[LANGUAGE]);
});

test('pickLanguage: an Italian browser gets Italian, any other gets English', () => {
  assert.equal(pickLanguage(null, ['it-IT', 'en']), 'it');
  assert.equal(pickLanguage(null, ['it']), 'it');
  assert.equal(pickLanguage(null, ['en-US', 'it']), 'en');
  assert.equal(pickLanguage(null, ['de-DE']), 'en');
  assert.equal(pickLanguage(null, []), 'en');
});

test('pickLanguage: a saved choice wins over the browser, a bad one is ignored', () => {
  assert.equal(pickLanguage('en', ['it-IT']), 'en');
  assert.equal(pickLanguage('it', ['en-US']), 'it');
  assert.equal(pickLanguage('fr', ['it-IT']), 'it');
});

test('setLanguage reports false and does not reload when the choice cannot be saved', () => {
  let reloads = 0;
  globalThis.localStorage = { setItem() { throw new Error('blocked'); } };
  globalThis.location = { reload() { reloads++; } };
  assert.equal(setLanguage('it'), false);
  assert.equal(reloads, 0);
});

test('setLanguage saves the choice and reloads once', () => {
  const saved = {};
  let reloads = 0;
  globalThis.localStorage = { setItem(key, value) { saved[key] = value; } };
  globalThis.location = { reload() { reloads++; } };
  assert.equal(setLanguage('it'), true);
  assert.deepEqual(Object.values(saved), ['it']);
  assert.equal(reloads, 1);
  assert.equal(setLanguage(LANGUAGE), false);
});

test('the page declares the active language', async () => {
  globalThis.document = { documentElement: {} };
  await import('../../src/ui/strings.js?declare');
  assert.equal(globalThis.document.documentElement.lang, LANGUAGE);
});

test('the neutral agent name is Agente in Italian and Agent in English', () => {
  assert.deepEqual(STRINGS.defaultAgent, { it: 'Agente', en: 'Agent' });
});

test('Strings_NoText_UsesAMiddleDotAsASeparator', () => {
  for (const [key, entry] of Object.entries(STRINGS)) {
    for (const language of ['it', 'en']) {
      for (const part of everyText(entry[language])) assert.doesNotMatch(part, /\u00b7/, `${key} ${language}`);
    }
  }
});
