import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { isFileLoadingAllowed, resolveConfig } from 'vite';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

test('DevServer_TheDataAndTheOwnOfficeFolder_AreNeverServedAndTheSourceIs', async () => {
  const config = await resolveConfig({ root: ROOT, configFile: ROOT + 'vite.config.js', logLevel: 'silent' }, 'serve');
  const isServed = file => isFileLoadingAllowed(config, ROOT + file);
  for (const file of ['data/admin-token', 'data/secret', 'data/auth.json', 'data/deep/new-file', 'DATA/secret', 'my-office/office.json', 'my-office.new/people.json', '.env', '.env.local', 'key.pem', '.git/config']) {
    assert.equal(isServed(file), false, file);
  }
  for (const file of ['index.html', 'src/data/people.json', 'offices/demo/map.json']) assert.equal(isServed(file), true, file);
});
