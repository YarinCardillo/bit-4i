import { request } from 'node:http';
import { randomBytes } from 'node:crypto';

// A picture that stops (the render machine restarted, the network dropped) is asked for again after this long.
const RETRY_MS = 3000;

/** The office screen's page: the live picture, full screen, asked for again whenever it breaks. */
function streamPage(nonce) {
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>bit-4i</title><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}img{width:100%;height:100%;object-fit:contain;display:block}</style></head>
<body><img src="/tv/stream" alt=""><script nonce="${nonce}">
const img = document.querySelector('img');
img.addEventListener('error', () => setTimeout(() => { img.src = '/tv/stream?' + Date.now(); }, ${RETRY_MS}));
</script></body></html>`;
}

/**
 * /tv: the TV account sees the office as filmed live on the render machine; anyone else, or every account when no
 * machine is set, goes on to the TV mode drawn by the page itself. stream: { url, token } of the machine's MJPEG feed.
 * @param {import('express').Express} app
 * @param {{ isTv: (req: import('express').Request) => boolean, renew: (req: import('express').Request, res: import('express').Response) => void, stream?: { url: string, token: string } }} options
 */
export function mountTvStream(app, { isTv, renew, stream }) {
  app.get('/tv', (req, res) => {
    if (isTv(req)) renew(req, res);
    if (!stream || !isTv(req)) return res.redirect(303, '/?tv=1');
    const nonce = randomBytes(16).toString('base64');
    res.set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'` })
      .type('html').send(streamPage(nonce));
  });
  app.get('/tv/stream', (req, res) => {
    if (!stream) return res.sendStatus(404);
    if (!isTv(req)) return res.sendStatus(403);
    renew(req, res);
    const upstream = request(stream.url, { headers: { authorization: 'Bearer ' + stream.token } }, picture => {
      if (picture.statusCode !== 200) {
        picture.resume();
        console.error('tv stream: render machine answered', picture.statusCode);
        return res.sendStatus(502);
      }
      res.writeHead(200, { 'content-type': picture.headers['content-type'], 'cache-control': 'no-store' });
      picture.pipe(res);
    });
    upstream.on('error', error => {
      console.error('tv stream: render machine unreachable:', error.message);
      if (res.headersSent) res.end(); else res.sendStatus(502);
    });
    res.on('close', () => upstream.destroy());
    upstream.end();
  });
}
