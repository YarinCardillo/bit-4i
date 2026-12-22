// The pictures of an office's brand/ folder: checked at the start, served to anybody, and nothing else of the folder is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadOffice, OFFICE_DIR } from '../../server/office.js';
import { pngSize } from '../../server/brand-files.js';

const ROOT = new URL('../../', import.meta.url);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>';

/** The bytes a PNG starts with: its signature and a header of this size (enough for the checks). */
function png(width, height) {
  const bytes = Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(bytes);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}
function office(t, files) {
  const directory = mkdtempSync(join(tmpdir(), 'bit4i-brand-files-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  cpSync(OFFICE_DIR, directory, { recursive: true });
  mkdirSync(join(directory, 'brand'));
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(directory, 'brand', name), bytes);
  return directory;
}

test('PngSize_ReadsTheHeader_AndRefusesOtherBytes', () => {
  assert.deepEqual(pngSize(png(1200, 630)), [1200, 630]);
  assert.equal(pngSize(Buffer.from('GIF89a......................')), undefined);
});

test('LoadOffice_BrandFolder_AnswersByTheEnginesAddresses', t => {
  const { office: loaded, settings } = loadOffice(office(t, { 'mark.svg': SVG, 'share.png': png(1200, 630), 'touch-icon.png': png(180, 180) }));
  assert.deepEqual(Object.keys(settings.brandFiles).sort(), ['/apple-touch-icon.png', '/link-preview-mark.png', '/mark.svg']);
  assert.equal(loaded.markUrl, '/mark.svg');
  assert.equal(loadOffice().office.markUrl, undefined);
});

test('LoadOffice_BrandFolder_NamesAnyFileThatIsWrong', t => {
  const directory = office(t, { 'logo.gif': 'x', 'share.png': png(100, 100), 'favicon.png': 'not a picture', 'mail.png': png(472, 152), 'favicon.svg': '<svg><script>x()</script></svg>', 'mark.svg': SVG, 'mark.png': png(10, 10) });
  assert.throws(() => loadOffice(directory), ({ message }) => {
    for (const line of [/brand\/logo\.gif: is not a known file/, /brand\/share\.png: must be 1200 by 630 pixels, not 100 by 100/, /brand\/favicon\.png: is not a PNG/,
      /brand\/favicon\.svg: must be an SVG without scripts/, /only one of them/]) assert.match(message, line);
    assert.doesNotMatch(message, /brand\/mail\.png:/);
    return true;
  });
});

/** The real server on this folder, with a built folder of stubs. */
async function serve(t, directory) {
  const dist = join(directory, '..', 'dist-' + Date.now());
  mkdirSync(dist);
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  for (const file of ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png', 'link-preview-mark.png', 'mail-mark.png']) writeFileSync(join(dist, file), 'engine ' + file);
  writeFileSync(join(directory, 'secret.txt'), 'not a picture');
  const proc = spawn(process.execPath, [new URL('server/server.js', ROOT).pathname], { stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, BIT4I_PORT: '0', BIT4I_DATA: join(directory, 'data'), BIT4I_DIST: dist, BIT4I_OFFICE: directory } });
  t.after(() => proc.kill());
  return new Promise((resolve, reject) => {
    let out = '';
    proc.stdout.on('data', chunk => { out += chunk; const base = /on (http:\/\/[\d.]+:\d+)/.exec(out)?.[1]; if (base) resolve(base); });
    proc.on('exit', code => reject(new Error('server exited with ' + code)));
  });
}

test('Server_OfficePictures_AreServedWithoutASession_TheEnginesStayWhereTheOfficeHasNone_NothingElseIs', async t => {
  const base = await serve(t, office(t, { 'mark.svg': SVG, 'share.png': png(1200, 630) }));
  const share = await fetch(base + '/link-preview-mark.png');
  assert.equal(share.status, 200);
  assert.deepEqual(pngSize(Buffer.from(await share.arrayBuffer())), [1200, 630]);
  const mark = await fetch(base + '/mark.svg');
  assert.equal(await mark.text(), SVG);
  assert.match(mark.headers.get('content-security-policy'), /sandbox/);
  assert.equal(await (await fetch(base + '/favicon.svg')).text(), 'engine favicon.svg');
  for (const path of ['/secret.txt', '/brand/share.png', '/mark.png', '/office.json', '/brand/../office.json']) assert.notEqual((await fetch(base + path)).status, 200, path);
});
