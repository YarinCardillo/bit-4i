// Reads links the way a chat app does (no cookies, a preview bot's user agent) and draws the card each would show:
// `node scripts/check-link-preview.mjs <out.png> <url>...`. An image on the configured public origin is read from the
// url's own server, so a local server can be checked before it is published.
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { drawOptions } from './draws.mjs';

const BOT = 'WhatsApp/2.24.1 A';
const WIDTH = 390;
const REQUIRED = ['description', 'og:title', 'og:description', 'og:url', 'og:image', 'og:site_name', 'twitter:card'];
const unescapeHtml = value => value.replace(/&(amp|lt|gt|quot);/g, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"' })[name]);
const escapeHtml = value => value.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

/** The tags and the image of one link, or an error saying what a crawler would miss. */
export async function readPreview(url, userAgent = BOT) {
  const response = await fetch(url, { redirect: 'manual', headers: { 'user-agent': userAgent } });
  if (response.status !== 200) throw new Error(`${url} answered ${response.status}`);
  const tags = Object.fromEntries([...(await response.text()).matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)">/g)]
    .map(match => [match[1], unescapeHtml(match[2])]));
  const missing = REQUIRED.filter(name => !tags[name]);
  if (missing.length) throw new Error(`${url} lacks ${missing.join(', ')}`);
  const image = await fetch(new URL(new URL(tags['og:image']).pathname, url), { headers: { 'user-agent': userAgent } });
  if (image.status !== 200) throw new Error(`${tags['og:image']} answered ${image.status}`);
  return { tags, image: 'data:image/png;base64,' + Buffer.from(await image.arrayBuffer()).toString('base64') };
}

function cards({ tags, image }) {
  const title = escapeHtml(tags['og:title']), description = escapeHtml(tags['og:description']);
  const domain = new URL(tags['og:url']).host;
  return `<div class="whatsapp"><img src="${image}"><div><b>${title}</b><p>${description}</p><small>${domain}</small></div></div>
    <div class="slack"><small>${escapeHtml(tags['og:site_name'])}</small><b>${title}</b><p>${description}</p><img src="${image}"></div>`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [out, ...urls] = process.argv.slice(2);
  if (!urls.length) throw new Error('usage: check-link-preview.mjs <out.png> <url>...');
  const previews = [];
  for (const url of urls) {
    const preview = await readPreview(url);
    console.log(url, JSON.stringify(preview.tags, null, 2));
    previews.push(preview);
  }
  const browser = await chromium.launch(drawOptions().launch);
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: 800 }, deviceScaleFactor: 2 });
    await page.setContent(`<!doctype html><style>
      body { margin: 0; padding: 12px; background: #0b141a; color: #e9edef; font: 14px/19px sans-serif; }
      img { display: block; width: 100%; } p { margin: 2px 0; } small { display: block; color: #8696a0; font-size: 12px; }
      .whatsapp { margin: 0 0 16px 40px; background: #005c4b; border-radius: 8px; overflow: hidden; }
      .whatsapp div { padding: 8px 10px; } .whatsapp p, .whatsapp small { color: #b9d0ca; }
      .slack { margin-bottom: 28px; padding-left: 10px; border-left: 4px solid #565856; }
      .slack b { display: block; color: #1d9bd1; } .slack img { margin-top: 6px; border-radius: 6px; }
    </style>${previews.map(cards).join('')}`);
    await page.screenshot({ path: out, fullPage: true });
  } finally {
    await browser.close();
  }
}
