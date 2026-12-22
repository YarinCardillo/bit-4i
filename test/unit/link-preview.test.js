// A link sent in a chat shows a card: the tags, the public files, and crawlers that never spend an invite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { faviconSvg, MARK } from '../../scripts/brand-icons.mjs';
import { DOTS, LILAC, GREY } from '../../src/brand/wordmark.js';
import { IMAGE, isPreviewBot, withLinkTags } from '../../server/link-preview.js';
import { STRINGS } from '../../src/ui/strings.js';
import { office } from '../support/office.js';

const PUBLIC = 'https://game.example';
const TOKEN = 'admin-token-for-tests-only';
const BOTS = ['WhatsApp/2.24.1 A', 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)', 'TelegramBot (like TwitterBot)',
  'Mozilla/5.0 (Macintosh) AppleWebKit/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0'];
const BROWSER = 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const ROOT = new URL('../../', import.meta.url);
const SHELL = '<!DOCTYPE html><html><head><title>bit-4i</title></head><body></body></html>';
const tagsOf = html => Object.fromEntries([...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)">/g)].map(m => [m[1], m[2]]));

test('PreviewBot_IsRecognised_AndABrowserIsNot', () => {
  for (const bot of BOTS) assert.ok(isPreviewBot(bot), bot);
  assert.ok(!isPreviewBot(BROWSER));
  assert.ok(!isPreviewBot(undefined));
});

test('LinkTags_TheOfficesLanguageByDefault_TheOtherWhenAsked_AndInviteWordingOnInvites', () => {
  const site = tagsOf(withLinkTags(SHELL, { origin: PUBLIC, path: '/?tv=1' }));
  assert.equal(site['og:title'], STRINGS.linkSiteTitle.en);
  assert.equal(site['og:url'], PUBLIC + '/');
  assert.equal(site['og:image'], PUBLIC + IMAGE);
  assert.equal(site['og:locale'], 'en_US');
  assert.equal(site['twitter:card'], 'summary_large_image');
  for (const key of ['description', 'og:description', 'og:image:width', 'og:image:height', 'og:image:alt', 'og:site_name']) assert.ok(site[key], key);
  const invite = tagsOf(withLinkTags(SHELL, { origin: PUBLIC, path: '/invite/abc', acceptLanguage: 'it-IT,it;q=0.9' }));
  assert.equal(invite['og:title'], STRINGS.linkInviteTitle.it);
  assert.equal(invite['og:image'], PUBLIC + IMAGE);
  assert.equal(invite['og:locale'], 'it_IT');
  for (const tags of [site, invite]) assert.equal(tags['og:description'], office.caption);
});

test('LinkTags_HostilePathIsEscaped_AndNoOriginMeansNoAddress', () => {
  assert.doesNotMatch(withLinkTags(SHELL, { origin: PUBLIC, path: '/"><script>x</script>' }), /<script>/);
  const bare = tagsOf(withLinkTags(SHELL, { path: '/' }));
  assert.equal(bare['og:url'], undefined);
  assert.equal(bare['og:image'], undefined);
  assert.ok(bare['og:title']);
});

test('LinkCopy_FitsTheLimits', () => {
  for (const key of ['linkSiteTitle', 'linkInviteTitle']) for (const value of Object.values(STRINGS[key])) assert.ok(value.length <= 60, value);
  for (const value of Object.values(STRINGS.linkDescription)) assert.ok(value.length <= 150, value);
});

test('Icons_CommittedSvgMatchesTheGenerator_AndEveryEntryLinksThem', async () => {
  assert.equal(await readFile(new URL('public/favicon.svg', ROOT), 'utf8'), faviconSvg());
  for (const entry of ['index.html', 'pages.html', 'join.html', 'admin.html', 'ui-kit.html']) {
    const html = await readFile(new URL(entry, ROOT), 'utf8');
    for (const file of ['/favicon.svg', '/favicon-32.png', '/apple-touch-icon.png']) assert.ok(html.includes(`href="${file}"`), `${entry} ${file}`);
  }
});

test('Icons_AreGreyDotsOfTheWordmarkFourOnARoundedLilacField', () => {
  const svg = faviconSvg();
  assert.match(svg, new RegExp(`<rect[^>]* rx="[^"]+"[^>]* fill="${LILAC}"`));
  assert.ok(svg.includes(`fill="${GREY}"`));
  assert.ok(MARK.dots.length >= 10 && MARK.dots.length < 20);
  for (const [x, y] of MARK.dots) assert.ok(DOTS.some(dot => dot.x === x && dot.y === y && dot.x >= 39 && dot.x <= 52), `${x},${y}`);
});

/** The real server, invite-only, with a built folder of stubs. */
async function serve(t) {
  const dir = await mkdtemp(join(tmpdir(), 'bit4i-preview-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dist = join(dir, 'dist');
  await mkdir(dist);
  for (const file of ['index.html', 'pages.html', 'join.html']) await writeFile(join(dist, file), SHELL);
  for (const file of ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png', IMAGE.slice(1), 'mail-mark.png', 'THIRD_PARTY_NOTICES.txt']) await writeFile(join(dist, file), file);
  const config = join(dir, 'instance.mjs');
  await writeFile(config, "export const secret = 'test-only-instance-secret';\nexport const issuerUrl = 'https://private.invalid';\n");
  const proc = spawn(process.execPath, [new URL('server/server.js', ROOT).pathname], { stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, BIT4I_PORT: '0', BIT4I_DATA: join(dir, 'data'), BIT4I_DIST: dist, BIT4I_INSTANCE: config,
      BIT4I_ADMIN_TOKEN: TOKEN, BIT4I_PUBLIC_URL: PUBLIC, BIT4I_REQUIRE_INVITE: '1', BIT4I_ADMIN_PORT: '0' } });
  t.after(() => proc.kill());
  return new Promise((resolve, reject) => {
    let out = '';
    proc.stdout.on('data', chunk => {
      out += chunk;
      const base = /on (http:\/\/[\d.]+:\d+)/.exec(out)?.[1], admin = /admin page at (http:\/\/[\d.]+:\d+)/.exec(out)?.[1];
      if (base && admin) resolve({ base, admin });
    });
    proc.on('exit', code => reject(new Error('server exited with ' + code)));
  });
}

test('Crawler_GetsTagsAndPublicFiles_AndNeverSpendsAnInvite', async t => {
  const { base, admin } = await serve(t);
  const get = (path, agent, headers = {}) => fetch(base + path, { redirect: 'manual', headers: { 'user-agent': agent, ...headers } });
  const form = (url, fields, headers) => fetch(url, { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams(fields) });
  const session = await form(admin + '/admin/login', { token: TOKEN }, { origin: admin });
  const headers = { origin: admin, cookie: session.headers.getSetCookie()[0].split(';')[0] };
  const invite = async fields => new URL((await (await form(admin + '/admin/invites', fields, headers)).json()).link).pathname;

  const gate = await get('/', BOTS[0]);
  assert.equal(gate.status, 200);
  assert.equal(tagsOf(await gate.text())['og:url'], PUBLIC + '/');
  assert.equal((await get('/', BROWSER)).status, 401, 'people still meet the gate as before');
  assert.equal((await get('/api/map', BOTS[0])).status, 401, 'a bot name opens nothing else');
  assert.equal(tagsOf(await (await get('/entra', BOTS[0])).text())['og:url'], PUBLIC + '/entra');
  for (const [file, type] of [['/favicon.svg', 'image/svg+xml'], ['/favicon-32.png', 'image/png'], ['/apple-touch-icon.png', 'image/png'],
    [IMAGE, 'image/png'], ['/mail-mark.png', 'image/png'], ['/THIRD_PARTY_NOTICES.txt', 'text/plain; charset=utf-8']]) {
    const res = await get(file, BOTS[1]);
    assert.equal(res.status, 200, file);
    assert.equal(res.headers.get('content-type'), type, file);
  }

  const path = await invite({});
  for (const bot of [BOTS[0], BOTS[0]]) {
    const res = await get(path, bot);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('set-cookie'), null);
    assert.match(res.headers.get('content-security-policy'), /img-src 'self' data:/);
    assert.equal(tagsOf(await res.text())['og:title'], STRINGS.linkInviteTitle.en);
  }
  const joined = await form(base + path, { name: 'Mara', email: 'mara@example.test' }, { origin: PUBLIC });
  assert.equal(joined.status, 303, 'the invite is still unused');
  const signedIn = await get('/', BROWSER, { cookie: joined.headers.getSetCookie()[0].split(';')[0], 'accept-language': 'it' });
  assert.equal(signedIn.status, 200);
  assert.equal(tagsOf(await signedIn.text())['og:title'], STRINGS.linkSiteTitle.it);

  const tv = await invite({ tv: '1' }) + '?tv=1';
  for (const bot of BOTS) {
    const res = await get(tv, bot);
    assert.equal(res.status, 200, bot);
    assert.equal(res.headers.get('set-cookie'), null);
  }
  assert.equal((await get(tv, BROWSER)).status, 303, 'the screen still signs in with one visit');
});
