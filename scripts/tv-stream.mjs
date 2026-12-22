// Films the game's TV mode in a headless browser and serves the picture as an MJPEG feed, for a screen too weak to
// draw the office itself: the server's /tv page shows this feed to the TV account (server/tv-stream.js).
// Settings, all from the environment:
//   BIT4I_TV_BASE        the game's address, e.g. https://game.example
//   BIT4I_TV_STATE       a file with the TV account's browser session (Playwright storage state); written on first sign-in
//   BIT4I_TV_LINK_FILE   a file holding a sign-in link for the TV account, used once when there is no session yet
//   BIT4I_TV_LISTEN      host:port the feed listens on (a private address: the game's server is its only reader)
//   BIT4I_TV_TOKEN       the bearer token the game's server sends
//   BIT4I_TV_SIZE        picture size, default 1280x720; BIT4I_TV_QUALITY JPEG quality, default 70
// Run it under xvfb-run where there is no GPU: see the launch below.
// It exits on a lost session or a stalled picture, for the service manager to start it again.
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';

const BASE = required('BIT4I_TV_BASE');
const STATE = required('BIT4I_TV_STATE');
const TOKEN = Buffer.from(required('BIT4I_TV_TOKEN'));
const [HOST, PORT] = required('BIT4I_TV_LISTEN').split(':');
const [WIDTH, HEIGHT] = (process.env.BIT4I_TV_SIZE ?? '1280x720').split('x').map(Number);
const QUALITY = Number(process.env.BIT4I_TV_QUALITY ?? 70);
// The screencast sends a picture only when the page changes; a still screen is sent again this often, so a screen
// that joins late, or a proxy that closes idle connections, still gets one.
const RESEND_MS = 1000;
// No new picture for this long means the browser hung: exit and be started again.
const STALL_MS = 5 * 60_000;
// A fresh page every hour picks up a new release and drops whatever a long-lived WebGL page piles up.
const RELOAD_MS = 60 * 60_000;
const BOUNDARY = 'frame';

function required(name) {
  const value = process.env[name];
  if (!value) { console.error(`tv-stream: ${name} is required`); process.exit(1); }
  return value;
}

const viewers = new Set();
let latest = null, latestAt = Date.now();

function part(jpeg) {
  return Buffer.concat([Buffer.from(`--${BOUNDARY}\r\ncontent-type: image/jpeg\r\ncontent-length: ${jpeg.length}\r\n\r\n`), jpeg, Buffer.from('\r\n')]);
}
function broadcast(jpeg) {
  const chunk = part(jpeg);
  // A viewer still busy with the last picture skips this one instead of queueing pictures in memory.
  for (const res of viewers) if (!res.writableNeedDrain) res.write(chunk);
}
const isToken = header => {
  const sent = Buffer.from((header ?? '').replace(/^Bearer /, ''));
  return sent.length === TOKEN.length && timingSafeEqual(sent, TOKEN);
};

createServer((req, res) => {
  if (req.url === '/health') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ viewers: viewers.size, pictureAgeMs: Date.now() - latestAt }));
  if (req.url !== '/stream') return res.writeHead(404).end();
  if (!isToken(req.headers.authorization)) return res.writeHead(401).end();
  res.writeHead(200, { 'content-type': `multipart/x-mixed-replace; boundary=${BOUNDARY}`, 'cache-control': 'no-store' });
  if (latest) res.write(part(latest));
  viewers.add(res);
  req.on('close', () => viewers.delete(res));
}).listen(Number(PORT), HOST, () => console.log(`tv-stream: feed on ${HOST}:${PORT}, ${WIDTH}x${HEIGHT}`));

// With a display (xvfb-run on a machine with no GPU) Chromium draws with Mesa's llvmpipe, measured at 2.6 new pictures a
// second against 1.1 with its built-in SwiftShader on the same machine; without one it runs headless on SwiftShader.
const hasDisplay = !!process.env.DISPLAY;
const browser = await chromium.launch({
  headless: !hasDisplay,
  args: [...(hasDisplay ? ['--use-gl=angle', '--use-angle=gl'] : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']), '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required']
});
// The service manager stops this with SIGTERM: close the browser so no Chromium is left behind.
process.on('SIGTERM', () => { browser.close().finally(() => process.exit(0)); });
const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, locale: 'it-IT', ...(existsSync(STATE) && { storageState: STATE }) });
const page = await context.newPage();
page.on('pageerror', error => console.error('tv-stream: page error:', error.message));
page.on('crash', () => { console.error('tv-stream: page crashed'); process.exit(1); });

if (!existsSync(STATE)) {
  const linkFile = process.env.BIT4I_TV_LINK_FILE;
  if (!linkFile || !existsSync(linkFile)) { console.error('tv-stream: no session and no sign-in link'); process.exit(2); }
  await page.goto(readFileSync(linkFile, 'utf8').trim(), { waitUntil: 'load' });
  await page.getByRole('button').first().click();
  await page.waitForLoadState('load');
  await context.storageState({ path: STATE });
  chmodSync(STATE, 0o600); // it holds the session cookie
  console.log('tv-stream: signed in');
}

async function open() {
  await page.goto(new URL('/?tv=1', BASE).href, { waitUntil: 'load' });
  // A lost session lands on the invite gate, which answers 401 and has no canvas.
  if (!(await page.locator('canvas').count())) { console.error('tv-stream: signed out, the TV account needs a new sign-in link'); process.exit(2); }
}
await open();

const cdp = await context.newCDPSession(page);
cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
  latest = Buffer.from(data, 'base64');
  latestAt = Date.now();
  broadcast(latest);
  cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: QUALITY, maxWidth: WIDTH, maxHeight: HEIGHT });

setInterval(() => { if (latest) broadcast(latest); }, RESEND_MS);
setInterval(() => {
  if (Date.now() - latestAt > STALL_MS) { console.error('tv-stream: no new picture for', STALL_MS / 1000, 's'); process.exit(1); }
}, RESEND_MS * 10);
setInterval(() => { open().catch(error => { console.error('tv-stream: reload failed:', error.message); process.exit(1); }); }, RELOAD_MS);
