import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALSO_IN_BUILD, COPIED_CODE, collectNotices, renderNotices } from '../../scripts/third-party-notices.mjs';

/** A project whose node_modules holds these packages: { name: { license, dependencies, text } } (no text: no licence file) */
function project(t, packages, { dependencies = Object.keys(packages), devDependencies = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bit4i-notices-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: Object.fromEntries(dependencies.map(name => [name, '1.0.0'])), devDependencies }));
  for (const [name, { license, dependencies: needs = [], text = `${name} licence text` }] of Object.entries(packages)) {
    const folder = join(root, 'node_modules', name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'package.json'), JSON.stringify({ name, version: '1.0.0', license, dependencies: Object.fromEntries(needs.map(need => [need, '1.0.0'])) }));
    if (text) writeFileSync(join(folder, 'LICENSE'), text);
  }
  return root;
}

test('CollectNotices_FollowsTheDependenciesOfTheProject_AndLeavesTheTestingToolsOut', t => {
  const root = project(t, { top: { license: 'MIT', dependencies: ['below'] }, below: { license: '(MIT OR Apache-2.0)' }, vite: { license: 'MIT' } }, { dependencies: ['top'], devDependencies: { vite: '1.0.0' } });
  assert.deepEqual(collectNotices(root).map(({ name, license }) => [name, license]), [['below', '(MIT OR Apache-2.0)'], ['top', 'MIT']]);
  const text = renderNotices(collectNotices(root));
  assert.match(text, /top 1\.0\.0\nLicense: MIT\n\ntop licence text/);
});

test('CollectNotices_APackageWithNoLicence_FailsWithItsName', t => {
  assert.throws(() => collectNotices(project(t, { fine: { license: 'ISC' }, nameless: {} })), /nameless@1\.0\.0: has no licence/);
});

test('CollectNotices_APackageOutsideTheAllowedList_FailsWithItsName', t => {
  assert.throws(() => collectNotices(project(t, { fine: { license: 'ISC' }, copyleft: { license: 'GPL-3.0-only' } })), /copyleft@1\.0\.0: GPL-3\.0-only is not an allowed licence/);
  assert.throws(() => collectNotices(project(t, { either: { license: '(GPL-3.0-only AND MIT)' } })), /either@1\.0\.0/);
});

test('CollectNotices_APackageWithoutALicenceText_FailsWithItsName', t => {
  assert.throws(() => collectNotices(project(t, { bare: { license: 'MIT', text: '' } })), /bare@1\.0\.0: has no licence file/);
});

test('CollectNotices_ToolsWhoseCodeEndsInTheBuild_AreNamedByHand_WithoutTheirOwnTools', t => {
  const root = project(t, { top: { license: 'MIT' }, tool: { license: 'MIT', dependencies: ['deep'] }, deep: { license: 'MIT' } }, { dependencies: ['top'], devDependencies: { tool: '1.0.0' } });
  assert.deepEqual(collectNotices(root, { also: ['tool'] }).map(({ name }) => name), ['tool', 'top']);
  assert.throws(() => collectNotices(root, { also: ['missing'] }), /missing: is not in node_modules/);
});

test('CollectNotices_CodeCopiedIntoTheRepository_KeepsItsLicenceFile', t => {
  const root = project(t, { top: { license: 'MIT' } });
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'LICENSE'), 'copied licence');
  const copied = [{ name: 'widgets', license: 'MIT', file: 'src/LICENSE' }];
  assert.deepEqual(collectNotices(root, { copied }).map(({ name, text }) => [name, text]), [['top', 'top licence text'], ['widgets', 'copied licence']]);
  assert.throws(() => collectNotices(root, { copied: [{ ...copied[0], file: 'src/NOPE' }] }), /widgets: has no licence file/);
});

test('NoticesOfThisRepository_NameTheToolsInTheBuild_AndTheCopiedComponents', () => {
  assert.deepEqual([ALSO_IN_BUILD, COPIED_CODE.map(({ name }) => name)], [['tailwindcss', 'vite'], ['shadcn/ui', 'Lucide icons']]);
});

test('NoticesOfThisRepository_HoldTheLucideLicenceText_ForTheIconsCopiedIntoTheSingleFileBuilds', () => {
  const lucide = collectNotices(new URL('../..', import.meta.url).pathname, { copied: COPIED_CODE }).find(({ name }) => name === 'Lucide icons');
  assert.match(lucide.text, /^ISC License\n\nCopyright \(c\) \d{4} Lucide Icons and Contributors/);
  assert.match(lucide.text, /Cole Bemis/);
});
