// The office folder gives the instance its name, caption, time zone, language, texts and theme; the instance module still wins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadOffice, OFFICE_DIR } from '../../server/office.js';
import { resolveInstance } from '../../server/game-runtime.js';
import { createResendSender } from '../../server/invite-mail.js';
import { withLinkTags } from '../../server/link-preview.js';
import { setOffice } from '../../src/shared/office.js';
import { applyBrand, STRINGS } from '../../src/ui/strings.js';

const SHELL = '<!DOCTYPE html><html><head><title>x</title></head><body></body></html>';
const brandOf = html => JSON.parse(/<script type="application\/json" id="office-brand">(.*?)<\/script>/.exec(html)[1]);

/** A copy of the office folder to change; `write(file, data)` replaces one of its files. */
function folder(t, { keep = true } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'bit4i-brand-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  cpSync(OFFICE_DIR, directory, { recursive: true });
  const read = file => JSON.parse(readFileSync(join(directory, file), 'utf8'));
  const write = (file, data) => writeFileSync(join(directory, file), JSON.stringify(data));
  if (!keep) { rmSync(join(directory, 'strings.json'), { force: true }); }
  return { directory, read, write };
}
/** The office with only this name, as a stranger would start one. */
function northwind(t) {
  const { directory, read, write } = folder(t, { keep: false });
  write('office.json', { name: 'Northwind', location: read('office.json').location });
  return loadOffice(directory);
}
const useBrand = (t, office) => { setOffice(office); applyBrand(office); t.after(() => { const { office } = loadOffice(); setOffice(office); applyBrand(office); }); };

test('LoadOffice_OnlyAName_TheRestIsTheEngines', t => {
  const { office, settings } = northwind(t);
  assert.deepEqual([office.name, office.timeZone, office.language, office.caption, office.strings], ['Northwind', 'UTC', 'en', undefined, {}]);
  assert.deepEqual([settings.companyNames, settings.allowedDomains, settings.theme], [{}, [], {}]);
});

test('LoadOffice_BrandMistakes_AreNamedAndRefused', t => {
  const { directory, read, write } = folder(t);
  write('office.json', { ...read('office.json'), caption: ' ', timeZone: 'Mars/Base', language: 'fr', companyNames: ['x'], cardCamera: [1, 2], allowedDomains: 'a.test' });
  write('strings.json', { noSuchKey: { en: 'x' }, linkSiteTitle: { de: 'x' }, tv_walk: 'x', 'mcp_bad': { en: 'x' }, shareButton: { en: 'x' } });
  write('theme.json', { colour: {}, rounds: 'red' });
  assert.throws(() => loadOffice(directory), ({ message }) => {
    for (const line of [/office\.json: caption must be a text/, /office\.json: timeZone must be a time zone/, /office\.json: language must be it or en/, /office\.json: cardCamera must be \[x, y, z\]/, /office\.json: companyNames must be an object of texts/,
      /office\.json: allowedDomains must be a list of domains/, /strings\.json: noSuchKey is not a known text/, /strings\.json: linkSiteTitle\.de is not a language/,
      /theme\.json: colour is not a known field/, /theme\.json: rounds must be an object/]) assert.match(message, line);
    return true;
  });
});

test('LoadOffice_AStringWithoutItsPlaceholder_IsRefused', t => {
  const { directory, write } = folder(t);
  const key = Object.keys(STRINGS).find(name => /\{url\}/.test(STRINGS[name].en));
  write('strings.json', { [key]: { en: 'no address here' } });
  assert.throws(() => loadOffice(directory), new RegExp(`strings\\.json: ${key}\\.en must keep the placeholder \\{url\\}`));
});

test('LoadOffice_ThemeJson_IsReadByKey', t => {
  const { directory, write } = folder(t);
  write('theme.json', { titles: { garage: { it: 'Cantina', en: 'Basement' } } });
  assert.equal(loadOffice(directory).settings.theme.titles.garage.en, 'Basement');
});

test('Strings_AnOfficeName_FillsTheOfficeWordsOnly', t => {
  useBrand(t, northwind(t).office);
  assert.equal(STRINGS.linkInviteTitle.en, 'You are invited to Northwind');
  assert.match(STRINGS.linkSiteTitle.en, /^bit-4i: /);
  assert.equal(STRINGS.pageTitle.en, 'Northwind');
  assert.match(STRINGS.guidePrompt_look.en, /^On bit-4i/);
});

test('Strings_ACaption_IsTheLinksText_AndAnOverrideBeatsIt', t => {
  const { directory, read, write } = folder(t);
  write('office.json', { ...read('office.json'), caption: 'Pixels at Northwind' });
  write('strings.json', { linkDescription: { en: 'Only English' } });
  useBrand(t, loadOffice(directory).office);
  assert.deepEqual([STRINGS.linkDescription.it, STRINGS.linkDescription.en], ['Pixels at Northwind', 'Only English']);
});

test('LinkTags_AnOffice_NamesItselfInTagsAndInThePageBlock', t => {
  useBrand(t, northwind(t).office);
  const html = withLinkTags(SHELL, { origin: 'https://game.example', path: '/invite/x', acceptLanguage: 'en' });
  assert.match(html, /property="og:site_name" content="Northwind"/);
  assert.match(html, /property="og:title" content="You are invited to Northwind"/);
  assert.deepEqual(Object.keys(brandOf(html)).sort(), ['language', 'name', 'strings']);
  assert.equal(brandOf(html).name, 'Northwind');
});

test('LinkTags_ACrawlerWithoutALanguage_GetsTheOfficesFirstLanguage', t => {
  const { directory, read, write } = folder(t);
  write('office.json', { ...read('office.json'), language: 'it' });
  useBrand(t, loadOffice(directory).office);
  assert.match(withLinkTags(SHELL, { path: '/' }), /property="og:locale" content="it_IT"/);
});

test('Mail_AnOfficeName_IsTheButtonAndTheSubject', async t => {
  const sent = [];
  const send = createResendSender({ RESEND_API_KEY: 'k', BIT4I_MAIL_FROM: 'a@example.test' }, async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true }; });
  useBrand(t, northwind(t).office);
  await send({ to: 'x@example.test', link: 'https://game.example/l', lang: 'en', kind: 'welcome' });
  assert.equal(sent[0].subject, 'Your Northwind sign-in link');
  assert.match(sent[0].html, /alt="Northwind"/);
  assert.match(sent[0].text, /Sign in to Northwind:/);
});

test('ResolveInstance_TheInstanceModule_WinsWhereBothSay', () => {
  const settings = { companyNames: { 'a.test': 'Folder A' }, allowedDomains: ['folder.test'], theme: { titles: { garage: { en: 'Folder' } } }, showOwnerFirstName: false };
  const office = { timeZone: 'Europe/Paris' };
  const today = resolveInstance({ office, settings, module: { zone: 'Europe/Paris', allowedDomains: ['m.test'], companyNames: { 'a.test': 'Module A' } }, location: { lat: 1, lon: 2 }, defaultTheme: { titles: { garage: { en: 'Engine' }, seed: { en: 'Engine seed' } } } });
  assert.deepEqual([today.zone, today.allowedDomains, today.companyNames], ['Europe/Paris', ['m.test'], { 'a.test': 'Module A' }]);
  assert.equal(today.theme.titles.garage.en, 'Folder');
  assert.equal(today.theme.titles.seed.en, 'Engine seed');
  assert.equal(today.showOwnerFirstName, false);
  const bare = resolveInstance({ office, settings, module: {}, location: { lat: 1, lon: 2 }, defaultTheme: {} });
  assert.deepEqual([bare.zone, bare.allowedDomains, bare.companyNames], ['Europe/Paris', ['folder.test'], { 'a.test': 'Folder A' }]);
  const own = resolveInstance({ office, settings, module: { theme: { titles: 'mine' } }, location: {}, defaultTheme: {} });
  assert.equal(own.theme.titles, 'mine');
});
