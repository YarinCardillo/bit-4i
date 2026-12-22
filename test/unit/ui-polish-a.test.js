import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = path => readFile(new URL('../../' + path, import.meta.url), 'utf8');

test('Feed_WithNoEvents_StillRendersItsEmptyLine', async () => {
  // [].join() is '', so a log that starts "already drawn" as '' never draws the empty state.
  assert.match(await source('src/viewer/game-panels.js'), /seqs: null/);
});

test('ConnectAgent_SharesTheToastStack_SoNeitherMovesWhenPressedOrTogether', async () => {
  const panels = await source('src/viewer/game-panels.js'), css = await source('src/styles.css');
  assert.match(panels, /getElementById\('toast-root'\)\.append\(connectBox\)/);
  // A translate that centres the button is overwritten by the press scale: it jumped half its width.
  assert.doesNotMatch(css.match(/\.connect-agent \{[^}]*\}/)[0], /translateX|position: fixed/);
  assert.match(css, /body\.has-sheet:has\(\.bottom-bar\) #toast-root:has\(\.is-persistent\)/);
});

test('ConnectAgent_EntersAndLeavesWithATransition_NeverASnap', async () => {
  const css = await source('src/styles.css');
  assert.match(css.match(/\.connect-agent \{[\s\S]*?\n\}/)[0], /display [^;]*allow-discrete[\s\S]*@starting-style/);
});

test('UpdateToast_AndReadOnlyChip_SpeakTheShownLanguage', async () => {
  assert.doesNotMatch(await source('src/main.js'), /'(Nuova versione|Aggiorna|Hai modifiche|Sola lettura)/);
});

test('FailedPanel_SaysItRetries_AndForgetsWhatItHadDrawn', async () => {
  const panels = await source('src/viewer/game-panels.js');
  // The feed and offerings are built once: without forgetting them the retry would never draw them again.
  assert.match(panels.match(/function failed\(error\) \{[\s\S]*?\n {2}\}/)[0], /panel\.feed = panel\.offerings = panel\.agent = panel\.postcard = panel\.model = undefined/);
  assert.match(await source('src/ui/strings.js'), /en: 'Data unavailable\. Trying again\.'/);
});

test('Leaderboard_WithNoTeams_SaysWhyOnce', async () => {
  assert.match(await source('src/viewer/game-panels.js'), /if \(!board\.rows\.length\)/);
});

test('GameNumbers_GoThroughOneFormat', async () => {
  const panels = await source('src/viewer/game-panels.js');
  assert.equal(panels.match(/new Intl\.NumberFormat/g).length, 1);
  assert.match(panels, /number\.format\(row\.activeCount\)/);
  assert.match(panels, /number\.format\(buzz\)/);
  assert.match(panels, /number\.format\(data\.prize\.buzz\)|number\.format\(buzz\)/);
});

test('Collection_ComingSoonOnce_AndNothingWornHasAWord', async () => {
  const panels = await source('src/viewer/game-panels.js');
  assert.equal(panels.match(/text\('comingSoon'\)/g).length, 1);
  assert.doesNotMatch(panels, /\|\| '0'/);
  assert.match(panels, /text\('nothing'\)/);
});

test('OwnOutcomes_DoNotRepeatTheAgentNamedAbove', async () => {
  const { STRINGS } = await import('../../src/ui/strings.js');
  const kinds = ['arrival', 'departure', 'visit', 'announce', 'line', 'offering', 'silent', 'round', 'title'];
  for (const kind of kinds) for (const template of Object.values(STRINGS['own_' + kind])) assert.doesNotMatch(template, /\{agent\}/, kind);
});

test('OpenPanel_MarksItsTab_AndTitleSharesTheContentEdge', async () => {
  const panels = await source('src/viewer/game-panels.js'), css = await source('src/styles.css');
  assert.match(panels, /setAttribute\('aria-pressed'/);
  assert.match(css, /\.game-nav button\[aria-pressed='true'\]/);
  assert.match(css.match(/\.sheet-header \{[^}]*\}/)[0], /padding: 14px 8px 0 16px;/);
});

test('PanelRows_FadeAtTheEdges_AndTheRosterKeepsTheGroupSpacing', async () => {
  const css = await source('src/styles.css');
  assert.match(css.match(/\.sheet-body \{[^}]*\}/)[0], /mask-image: linear-gradient/);
  assert.match(css, /\.game-roster \{[^}]*gap: 20px/);
});

test('FeedCrosshair_SaysWhatItDoes', async () => {
  assert.match(await source('src/viewer/game-panels.js'), /title: target && text\('showOnMap'\)/);
});

test('LoadingScreen_IsDarkOnALightDevice_AndOffersReloadWhenItFails', async () => {
  assert.doesNotMatch(await source('src/loading/screen.css'), /prefers-color-scheme/);
  assert.match(await source('src/loading/screen.js'), /text\('reload'\)/);
  assert.match(await source('src/loading/screen.js'), /location\.reload\(\)/);
});

test('ToastStack_BottomRule_YieldsToThePhoneRuleUnderAnOpenSheet', async () => {
  // With more weight it would win over `bottom: auto` and stretch the stack from the top of the screen to the bottom.
  assert.match(await source('src/styles.css'), /\n:where\(body:not\(:has\(\.bottom-bar\)\)\) #toast-root \{/);
});

test('TopMenu_ItemsNeverBreakInTwoLines', async () => {
  assert.match((await source('src/styles.css')).match(/\.game-nav button[^{}]*\{[^}]*\}/)[0], /white-space: nowrap/);
});

test('MyAgentControls_SitInTheToastStack_SoNoNoticeCoversThem', async () => {
  assert.match(await source('src/viewer/my-agent.js'), /getElementById\('toast-root'\)\.append\(el\)/);
  assert.doesNotMatch(await source('src/styles.css'), /\.my-agent \{[^}]*position: fixed/);
});

test('Toast_Background_IsOpaqueSoNothingBehindItReads', async () => {
  const css = await source('src/styles.css');
  const rule = css.match(/\.toast, \.toast\.is-persistent \{[^}]*\}/)?.[0] ?? '';
  assert.match(rule, /background: var\(--float-solid\)/);
  assert.match(css, /--float-solid: rgb\(14, 18, 32\)/);
});
