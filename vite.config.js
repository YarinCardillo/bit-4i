import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { ALSO_IN_BUILD, COPIED_CODE, collectNotices, renderNotices } from './scripts/third-party-notices.mjs';
import { modelVersions } from './server/model-version.js';
import { loadOffice } from './server/office.js';
import { withLinkTags } from './server/link-preview.js';
import { LOCAL_OFFICE, OFFICE_MODELS, setOffice } from './src/shared/office.js';

const SERVER = `http://127.0.0.1:${process.env.BIT4I_PORT ?? 8080}`;

/** What a folder of this repository holds, for Vite's deny list: a sign in the path that means something in a pattern is taken as written. */
const inFolder = name => fileURLToPath(new URL(name, import.meta.url)).replace(/[^\w/.: -]/g, '\\$&') + '/**';

function buildSha() {
  // Source archives can supply their revision without a Git checkout.
  if (process.env.BIT4I_BUILD_SHA) return process.env.BIT4I_BUILD_SHA;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'unknown';
  }
}

const loadOfficeModel = url => url.startsWith(`/${OFFICE_MODELS}`) ? loadOffice().settings.modelFiles[url] : undefined;
const folderForPage = () => { const { office, map } = loadOffice(); return JSON.stringify({ office, map }); };
// A page without the bit-4i server reads the office folder here, never from the build.
const answerOffice = server => {
  server.middlewares.use((req, res, next) => {
    const file = loadOfficeModel(req.url.split('?')[0]);
    if (!file) return next();
    res.setHeader('Content-Type', 'model/gltf-binary').setHeader('Cache-Control', 'no-cache').end(readFileSync(file));
  });
  server.middlewares.use(LOCAL_OFFICE, (req, res) => {
    res.setHeader('Content-Type', 'application/json').setHeader('Cache-Control', 'no-store').end(folderForPage());
  });
};
// The dev server writes the office's words into the page as the real server does; a build never holds them.
const officeBrand = { name: 'bit4i-office-brand', transformIndexHtml: (html, { server }) => {
  if (!server) return html;
  setOffice(loadOffice().office);
  return withLinkTags(html, { path: '/' });
} };
const officeFolder = { name: 'bit4i-office-folder', configureServer: answerOffice, configurePreviewServer(server) {
  answerOffice(server);
  // Vite would answer the page itself here: the built page must be told that no server is behind it.
  server.middlewares.use('/api', (req, res) => { res.writeHead(404).end(); });
} };
// The page opened from disk has no server to ask: it carries the folder.
const officeInPage = { name: 'bit4i-office-in-page', transformIndexHtml: () => [{ tag: 'script', attrs: { type: 'application/json', id: 'office-folder' },
  children: folderForPage().replaceAll('<', '\\u003c'), injectTo: 'body-prepend' }], generateBundle() {
  for (const [url, path] of Object.entries(loadOffice().settings.modelFiles)) this.emitFile({ type: 'asset', fileName: url.slice(1), source: readFileSync(path) });
} };

// Every build carries the notices of what it holds, the single-file ones too.
const thirdPartyNotices = { name: 'bit4i-third-party-notices', generateBundle() {
  this.emitFile({ type: 'asset', fileName: 'THIRD_PARTY_NOTICES.txt', source: renderNotices(collectNotices(fileURLToPath(new URL('.', import.meta.url)), { also: ALSO_IN_BUILD, copied: COPIED_CODE })) });
} };

export default defineConfig(({ command }) => {
  const entry = process.env.BIT4I_ENTRY;
  const buildId = command === 'build' && !entry ? `${buildSha()}-${new Date().toISOString()}` : null;
  return {
    // Tailwind only touches the CSS that imports it: the admin page's. The "@" alias is shadcn's, for that page too.
    plugins: entry ? [viteSingleFile(), thirdPartyNotices, ...(entry === 'index.html' ? [officeInPage] : [])] : [tailwindcss(), officeFolder, officeBrand, thirdPartyNotices, {
      name: 'bit4i-build-version',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: buildId }) });
      },
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url?.split('?')[0] === '/version.json') res.setHeader('Cache-Control', 'no-store');
          next();
        });
      }
    }],
    resolve: { alias: { '@': fileURLToPath(new URL('src/admin', import.meta.url)) } },
    esbuild: { jsx: 'automatic' },
    define: {
      'import.meta.env.BIT4I_BUILD_ID': JSON.stringify(buildId),
      'import.meta.env.BIT4I_MODEL_VERSIONS': JSON.stringify(modelVersions(new URL('public/', import.meta.url), 'models/organico'))
    },
    // `npm run dev` next to `npm run serve`: the editor talks to the local server.
    // `npm start` keeps its secrets, the accounts and the office's own folder here: never served. The first four are Vite's own.
    server: { proxy: { '/api': { target: SERVER, changeOrigin: false } },
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', inFolder('data'), inFolder('my-office'), inFolder('my-office.new')] } },
    // `vite preview` would inherit that proxy; the preview is the server-less, read-only page.
    preview: { proxy: {} },
    build: {
      minify: false, // exports stay readable
      rollupOptions: { input: entry ?? { main: 'index.html', admin: 'admin.html', pages: 'pages.html', join: 'join.html' } }
    }
  };
});
