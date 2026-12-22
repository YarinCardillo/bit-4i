// The gate page reads as a log in, and its fields are the only filled boxes on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STRINGS } from '../../src/ui/strings.js';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

test('GateCopy_PresentsALogInAndNeverTellsWhichAddressHasAnAccount', () => {
  assert.deepEqual(STRINGS.gateTitle, { it: 'Accedi', en: 'Log in' });
  assert.deepEqual(STRINGS.requestSend, { it: 'Invia link', en: 'Send link' });
  assert.match(STRINGS.requestReceived.it, /^Se hai già accesso.*15 minuti\. Se è la prima volta.*approvata\.$/);
  assert.match(STRINGS.requestReceived.en, /^If you already have access.*15 minutes\. If this is your first time.*approved\.$/);
  for (const key of ['sentNote', 'openSentNote']) {
    assert.match(STRINGS[key].it, /^Se .*possiamo mandarti un link/, 'a mail is a condition, not a promise');
    assert.match(STRINGS[key].en, /^If .*a link can be sent/);
  }
  for (const key of ['needInvite', 'requestNext', 'requestReceivedNote']) assert.equal(STRINGS[key], undefined, key);
});

test('GateForms_HaveOneFilledFieldWithItsLabelOnTheTitleEdge', () => {
  assert.doesNotMatch(read('src/pages/main.js'), /class: 'rows'/);
  const css = read('src/pages/page.css');
  assert.match(css, /\.page-sheet\.is-gate \{ background: none; \}/);
  assert.match(css, /\.page-sheet\.is-gate \.group-label \{ padding-left: 0; \}/);
});

test('GateFields_ShowTheFocusRingOnlyAfterTab', () => {
  assert.match(read('src/pages/page.css'), /\.is-tabbing \.text-input:focus-visible \{ outline: 2px solid var\(--ring\); outline-offset: 2px; \}/);
});
