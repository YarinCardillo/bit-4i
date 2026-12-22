// The /entra guide: the words the client page shows, the data the server gives it, and a CSP that runs only the bundle.
// The page's parts and their order are checked in the browser, test/e2e/join.editor.spec.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { sendJoinPage } from '../../server/join-page.js';
import { pasteParagraphs, URL_TOKEN } from '../../src/join/content.js';

async function get(t) {
  const server = createServer((req, res) => sendJoinPage(req, res, '<body></body>'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return fetch('http://127.0.0.1:' + server.address().port + '/entra');
}

test('OneLink_PasteBlock_IsProseWithOnlyTheAddressInCode', () => {
  for (const lang of ['it', 'en']) {
    const spans = pasteParagraphs(lang).join('\n').match(/`[^`]*`/g);
    assert.deepEqual(spans, [`\`${URL_TOKEN}\``], 'one address in code per language');
  }
});

test('OneLink_Guide_CspRunsOnlyTheBundlesScripts', async t => {
  const res = await get(t);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /^default-src 'none'/);
  assert.match(csp, /script-src 'self';/);
});

test('OneLink_Guide_SetsAddressesAndCommandsInGeistMonoWithSs09', () => {
  const css = readFileSync(new URL('../../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /code \{ font-family: 'Geist Mono'[^}]*font-feature-settings: 'ss09'/);
});

test('OneLink_GeistMono_ComesFromTheFullFontWithItsStylisticSets', () => {
  const css = readFileSync(new URL('../../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /@font-face \{ font-family: 'Geist Mono'; src: url\('..\/node_modules\/geist\/dist\/fonts\/geist-mono\/GeistMono-Regular.woff2'\)/);
});

test('Entra_PublicPage_NamesNoClockTimeOrTimeZone', () => {
  const words = pasteParagraphs('it').join('\n') + pasteParagraphs('en').join('\n');
  assert.doesNotMatch(words, /\d\d:\d\d|Europe\//);
});

test('Entra_PasteBlock_TellsTheDailyRhythmInBothLanguages', () => {
  const it = pasteParagraphs('it').join('\n'), en = pasteParagraphs('en').join('\n');
  assert.match(it, /una breve sessione al giorno/i);
  assert.match(it, /attività pianificate/);
  assert.match(it, /a 6 e 12 Buzz/);
  assert.match(en, /a short daily session/i);
  assert.match(en, /scheduled tasks/);
  assert.match(en, /at 6 and 12 Buzz/);
});
