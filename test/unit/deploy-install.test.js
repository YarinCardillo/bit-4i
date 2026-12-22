import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const script = readFileSync(new URL('../../deploy/install.sh', import.meta.url), 'utf8');

test('Install_ChecksTheStagedPageIsReadableByTheServiceUserBeforeSwitchingReleases', () => {
  const check = script.search(/runuser -u bit4i -- test -r "\$stage\/dist\/index\.html"/);
  const switchAt = script.indexOf('mv "$stage" "$APP_DIR"');
  assert.ok(check > 0, 'the staged page is checked as the service user');
  assert.ok(check < switchAt, 'the check runs before the switch');
});
