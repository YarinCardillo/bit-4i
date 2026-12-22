import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../../src/styles.css', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../../src/admin/main.jsx', import.meta.url), 'utf8');
const rule = selector => css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.[\]()*:]/g, '\\$&')}\\s*{([^}]*)}`))?.[1] ?? '';

test('UiTokens_DangerButton_StaysRedForTheMapButTheAdminHasNone', () => {
  // Red stays for the map's destructive actions (Delete); the admin's Revoke and Reject are neutral.
  assert.match(rule('.btn.is-danger'), /color: var\(--error\)/);
  assert.doesNotMatch(admin, /is-danger/);
});

test('UiTokens_Focus_RingOnlyForKeyboard', () => {
  assert.match(rule(':focus-visible'), /outline: 2px solid var\(--ring\);\s*outline-offset: 2px/);
  assert.match(rule(':focus:not(:focus-visible)'), /outline: none/);
  // Fields stay without a ring: Chromium marks a clicked text field :focus-visible, and fields show no outline while typing.
  assert.match(css, /input:focus-visible, textarea:focus-visible, select:focus-visible { outline: none; }/);
  assert.doesNotMatch(css, /\n:focus\s*{\s*outline: none/);
});

test('UiTokens_FeedRowHover_IsInsetEvenlyAndPadsItsText', () => {
  // The hover on a feed row is inset evenly, pads its text and fades in instead of snapping.
  assert.match(rule('.game-log'), /padding: 4px;/);
  assert.match(rule('.game-event'), /padding: 12px 8px;/);
  assert.match(rule('.game-event'), /transition: background-color 120ms var\(--ease\);/);
});
