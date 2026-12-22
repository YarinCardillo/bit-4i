import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withLinkTags } from './link-preview.js';

export const FALLBACK = '<!doctype html><meta charset="utf-8"><title>bit-4i</title><body><p>This page is not built.</p></body>';
const DATA_ID = 'page-data';
const SAFE_ORIGIN = /^[\w.+-]+:\/\/[^\s;,'"]+$/;

/**
 * One client page of the bundle as the build leaves it in the built folder; an unbuilt checkout gets a plain note.
 * Read on every request, so a rebuild never leaves a shell pointing at deleted hashed scripts.
 */
export function loadShell(dist, file) {
  return () => {
    try { return readFileSync(join(dist, file), 'utf8'); } catch { return FALLBACK; }
  };
}

/**
 * Send a client page: the build's shell, with this request's data as a JSON block the page reads (it never runs).
 * The pages carry tokens in their address, so nothing is cached and the referrer stays on the site.
 * Not no-referrer: Chromium then sends Origin: null on the form posts, which the origin checks refuse.
 * Options: formAction is one more origin a form may post to (the agent's redirect); canFetch lets the page call its
 * own server.
 */
export function sendPage(res, shell, data, { status = res.statusCode, formAction = '', referrer = 'same-origin', canFetch = false } = {}) {
  const posts = ["'self'", SAFE_ORIGIN.test(formAction) && formAction].filter(Boolean).join(' ');
  const json = JSON.stringify(data ?? null).replace(/</g, '\\u003c');
  const block = data === undefined ? '' : `<script type="application/json" id="${DATA_ID}">${json}</script>`;
  // The server puts its public origin on the response; the preview tags need no other data from the caller.
  const { publicOrigin, req } = /** @type {any} */ (res);
  const page = req ? withLinkTags(shell, { origin: publicOrigin, path: req.originalUrl ?? req.url, acceptLanguage: req.headers['accept-language'] }) : shell;
  // Node's own response calls: the join page is served outside Express.
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': referrer,
    'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src ${canFetch ? "'self'" : "'none'"}; form-action ${posts}; frame-ancestors 'none'; base-uri 'none'` })
    .end(page.replace('</body>', () => block + '</body>'));
}
