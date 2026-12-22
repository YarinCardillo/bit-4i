import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../scripts/publish-check.mjs', import.meta.url));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
// Planted mistakes are put together here, so that this file holds none.
const MISTAKES = {
  'a home folder path': '/Us' + 'ers/mara/work',
  'a private network address': 'host ' + ['192', '168', '1', '20'].join('.'),
  'a mail address outside example domains': 'write to mara' + '@' + 'acme-corp.io',
  'a key or token shaped string': 'ghp' + '_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'
};
// More shapes, each put together here too.
const SHAPES = {
  'a home folder path': ['cd /Us' + 'ers/mara', 'C:' + '\\Us' + 'ers\\mara'],
  'a key or token shaped string': ['STRIPE_SECRET_KEY' + '=' + 'abcd1234efgh5678ijkl9012', 'sk_' + 'live_' + 'abcdefgh12345678ABCDEFGH', 'key re_' + 'abcdEFGH1234abcdEFGH1234', 'AI' + 'za' + 'SyA1234567890abcdefghijklmnopqrstuv', 'Bearer ' + 'abcdef1234567890abcdef1234567890', 'https://hooks.' + 'slack.com/services/T000/B000/xyz'],
  'a private network address': ['fd7a:' + '115c:a1e0::1', 'host.tail1234.' + 'ts.net'],
};
const FINE = ['git' + '@github.com:owner/repo.git', 'icon' + '@2x.png', 'ssh name' + '@office.service', 'version 10.2.3.4 and v10.2.3.4 and pkg' + '@10.2.3.4 and 1.10.2.3.4', 'KEY_NAME=short', 'API_TOKEN="quoted-value-with-digits-1234567"', 'Bearer token', "'Bearer ' + token"];

/** The tracked files of a new repository, and what the check says about it. */
function check(t, files, env = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bit4i-publish-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  const { status, stdout } = spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } });
  return { status, lines: stdout.split('\n').filter(Boolean) };
}
const CLEAN = { 'CREDITS.md': '| Mark | [mark](public/mark.png) |\n', 'public/mark.png': PNG, 'offices/demo/office.json': '{}', 'test/unit/a.test.js': 'test();\n', 'mail.txt': 'ana@example.com\n' };

test('PublishCheck_AFolderWithNothingWrong_Passes', t => {
  assert.deepEqual(check(t, CLEAN), { status: 0, lines: ['ok'] });
});

test('PublishCheck_ABinaryFileNobodyCredited_FailsWithItsName_AndAFolderLineCreditsAllInIt', t => {
  const bare = check(t, { ...CLEAN, 'CREDITS.md': 'nothing\n' });
  assert.equal(bare.status, 1);
  assert.match(bare.lines[0], /^public\/mark\.png: .*not credited.*CREDITS\.md/);
  assert.equal(check(t, { ...CLEAN, 'CREDITS.md': '| Pictures | public/ |\n', 'public/deeper/b.png': PNG }).status, 0);
  assert.equal(check(t, { ...CLEAN, 'public/marks.png': PNG }).status, 1, 'a name that only starts like a credited one is not credited');
});

test('PublishCheck_AnOfficeOtherThanDemo_Fails_UnlessTheEnvironmentAllowsIt', t => {
  const files = { ...CLEAN, 'offices/other/office.json': '{}' };
  const refused = check(t, files);
  assert.equal(refused.status, 1);
  assert.match(refused.lines[0], /^offices\/other: .*BIT4I_PUBLISH_ALLOW_OFFICES=1/);
  assert.equal(check(t, files, { BIT4I_PUBLISH_ALLOW_OFFICES: '1' }).status, 0);
});

for (const [kind, text] of Object.entries(MISTAKES)) {
  test(`PublishCheck_${kind.replaceAll(' ', '')}_FailsWithFileAndLine_NeverWithTheText`, t => {
    const { status, lines } = check(t, { ...CLEAN, 'docs/note.md': `fine\n${text}\n` });
    assert.equal(status, 1);
    assert.equal(lines.length, 1);
    assert.match(lines[0], new RegExp(`^docs/note\\.md:2: ${kind}`));
    assert.ok(!lines[0].includes(text.split(' ').at(-1)), 'the line does not repeat what it found');
  });
}

test('PublishCheck_AnEmptyTestFile_Fails', t => {
  const { status, lines } = check(t, { ...CLEAN, 'test/unit/empty.test.js': '\n' });
  assert.equal(status, 1);
  assert.match(lines[0], /^test\/unit\/empty\.test\.js: .*empty/);
});

test('PublishCheck_WhenOfficesAreAllowed_TheirFilesAreForThePrivateCheck', t => {
  const files = { ...CLEAN, 'offices/other/notes.md': MISTAKES['a home folder path'] + '\n', 'offices/other/a.png': PNG };
  assert.equal(check(t, files, { BIT4I_PUBLISH_ALLOW_OFFICES: '1' }).status, 0);
});

for (const [kind, texts] of Object.entries(SHAPES)) {
  for (const text of texts) {
    test(`PublishCheck_${kind.replaceAll(' ', '')}_Shape_${texts.indexOf(text)}_Fails`, t => {
      const { status, lines } = check(t, { ...CLEAN, 'docs/note.md': `${text}\n` });
      assert.deepEqual([status, lines.length], [1, 1], text.slice(0, 6));
      assert.match(lines[0], new RegExp(`^docs/note\\.md:1: ${kind}`));
    });
  }
}

test('PublishCheck_OrdinaryShapesThatLookLikeLeaks_Pass', t => {
  assert.deepEqual(check(t, { ...CLEAN, 'docs/note.md': FINE.join('\n') + '\n' }), { status: 0, lines: ['ok'] });
});

test('PublishCheck_ASymbolicLink_IsReadByItsTarget_EvenWhenItPointsNowhere', t => {
  const root = mkdtempSync(join(tmpdir(), 'bit4i-publish-link-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = () => {
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['add', '-A'], { cwd: root });
    const { status, stdout } = spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf8' });
    return { status, lines: stdout.split('\n').filter(Boolean) };
  };
  writeFileSync(join(root, 'real.txt'), 'x\n');
  symlinkSync('real.txt', join(root, 'fine'));
  assert.equal(run().status, 0);
  symlinkSync('/Us' + 'ers/mara/notes', join(root, 'away'));
  assert.deepEqual(run(), { status: 1, lines: ['away: a symbolic link whose target is a home folder path, point it inside the repository or remove it'] });
});

test('CheckWorkflow_RunsThePublicCheckWhateverChanged', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/check.yml', import.meta.url), 'utf8');
  const step = workflow.split('\n      - ').find(text => text.includes('publish-check.mjs'));
  assert.ok(step && !/\bif:/.test(step), 'no condition on the step');
  assert.ok(workflow.indexOf('publish-check.mjs') > workflow.indexOf('actions/setup-node'), 'node is there before it');
  assert.doesNotMatch(workflow.split('actions/setup-node')[1].split('\n      - ')[0], /\bif:/, 'and not only for code changes');
});
