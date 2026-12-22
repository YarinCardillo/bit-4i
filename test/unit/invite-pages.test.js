import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FALLBACK, loadShell, sendPage } from '../../server/invite-pages.js';
import { pageData } from '../support/page-data.js';

function send(shell, data, options) {
  let status, headers, html;
  const res = { statusCode: 200, writeHead: (code, values) => { status = code; headers = values; return res; }, end: body => { html = body; } };
  sendPage(res, shell, data, options);
  return { status, headers, html };
}

test('InvitePages_BuiltShell_IsServedWithTheRequestsDataAsInertJson', () => {
  const dist = mkdtempSync(join(tmpdir(), 'bit4i-dist-'));
  writeFileSync(join(dist, 'pages.html'), '<link rel="stylesheet" href="/assets/a.css"><body></body>');
  const { html } = send(loadShell(dist, 'pages.html')(), { clientName: '</script><b>$&</b>' });
  assert.match(html, /href="\/assets\/a\.css"/);
  assert.ok(!html.includes('<b>'), 'data cannot close its block');
  assert.equal(pageData(html).clientName, '</script><b>$&</b>');
});

test('InvitePages_ContentSecurityPolicy_LetsTheAppFontsLoad', () => {
  assert.match(send('<body></body>', {}).headers['content-security-policy'], /font-src 'self'/);
});

// A phone scrolls these pages only when the root stays visible: overflow:auto on html and body makes them
// nested scroll boxes as tall as the content, and a touch swipe then moves nothing (seen on /entra).
test('ClientPages_OnAPhone_LetThePageScroll', () => {
  const css = readFileSync(new URL('../../src/pages/page.css', import.meta.url), 'utf8');
  const root = /html:has\(body\.page\), body\.page \{([^}]*)\}/.exec(css)?.[1];
  assert.ok(root);
  assert.doesNotMatch(root, /overflow\s*:\s*auto/);
});

test('InvitePages_ShellRebuiltWhileRunning_IsReadAgainAndAMissingOneIsNotRemembered', () => {
  const dist = mkdtempSync(join(tmpdir(), 'bit4i-dist-'));
  const shell = loadShell(dist, 'pages.html');
  assert.equal(shell(), FALLBACK);
  writeFileSync(join(dist, 'pages.html'), 'first build');
  assert.equal(shell(), 'first build');
  writeFileSync(join(dist, 'pages.html'), 'second build');
  assert.equal(shell(), 'second build');
});

test('InvitePages_FormAction_AddsOnlyAPlainOrigin', () => {
  const posts = formAction => /form-action ([^;]*)/.exec(send('<body></body>', {}, { formAction }).headers['content-security-policy'])[1];
  assert.equal(posts('https://agent.example'), "'self' https://agent.example");
  for (const hostile of ['https://a.example; script-src *', 'https://a.example https://b.example', "https://a.example'", 'javascript:alert(1)', '']) {
    assert.equal(posts(hostile), "'self'", hostile);
  }
});
