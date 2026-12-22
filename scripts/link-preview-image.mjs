// The picture a chat app shows for a link, committed in public/: the loading screen's mark, some dots lit and the
// others grey, alone on black. `node scripts/link-preview-image.mjs`.
import { chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import png from 'upng-js';
import { IMAGE_SIZE, IMAGE } from '../server/link-preview.js';
import { COLUMNS, ROWS, wordmarkSvg } from '../src/brand/wordmark.js';
import { drawOptions, withBrowserLock } from './draws.mjs';

const COLOURS = 256;
const DOT_PX = 10; // whole pixels per dot: 590 wide stays inside the central square (630) that WhatsApp crops some previews to

const { launch, lock } = drawOptions();
await withBrowserLock(lock, async () => {
  const browser = await chromium.launch(launch);
  try {
    const page = await browser.newPage({ viewport: IMAGE_SIZE, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><style>
      body { margin: 0; height: 100vh; display: grid; place-items: center; background: #000; }
      div { width: ${COLUMNS * DOT_PX}px; height: ${ROWS * DOT_PX}px; }
    </style><div>${wordmarkSvg({ isDrawn: true })}</div>`);
    const shot = png.decode(Uint8Array.from(await page.screenshot()).buffer);
    // A palette keeps the file small: chat apps drop large preview images.
    const packed = Buffer.from(png.encode(png.toRGBA8(shot), shot.width, shot.height, COLOURS));
    await writeFile(new URL('../public' + IMAGE, import.meta.url), packed);
    console.log(`public${IMAGE}: ${packed.length} bytes`);
  } finally {
    await browser.close();
  }
});
