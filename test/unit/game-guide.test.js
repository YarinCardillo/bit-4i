import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../support/office.js';
import { takeGuide, guideGain, GUIDE_PROMPTS } from '../../src/viewer/game-guide.js';
import { STRINGS } from '../../src/ui/strings.js';
import { INTENT_KINDS, inputs } from '../../server/agent-turns.js';

const memory = () => {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
};
const you = { agentId: 'a' };

test('Guide_SignedInPlayer_OpensOncePerBrowserAndAccount', () => {
  const storage = memory();
  assert.equal(takeGuide(storage, you), true);
  assert.equal(takeGuide(storage, you), false);
  assert.equal(takeGuide(storage, { agentId: 'b' }), true, 'another account on the same browser has its own');
});

test('Guide_SignedOutPage_NeverOpens', () => {
  assert.equal(takeGuide(memory(), undefined), false);
  assert.equal(takeGuide(memory(), {}), false, 'no account to remember it under');
});

test('Guide_BrowserUnderAutomation_NeverOpensByItselfAndKeepsTheFirstTime', () => {
  const storage = memory();
  assert.equal(takeGuide(storage, you, { isAutomated: true }), false);
  assert.equal(takeGuide(storage, you), true, 'a real browser with the same storage still gets it');
});

test('Guide_BlockedStorage_NeverOpens', () => {
  const blocked = { getItem() { throw new DOMException('denied', 'SecurityError'); }, setItem() { throw new DOMException('denied', 'SecurityError'); } };
  assert.equal(takeGuide(blocked, you), false);
  assert.equal(takeGuide(undefined, you), false);
});

test('Guide_Gain_QuotesThePricesAndOddsTheGameSends', () => {
  const odds = { cost: [6, 12], closeChance: 0.25, guaranteedAt: 5 };
  const lines = guideGain(odds, n => String(n)).join(' ');
  for (const wanted of ['6', '12', '0', '25%', '4']) assert.ok(lines.includes(wanted), wanted);
  const dearer = guideGain({ ...odds, cost: [15, 30], closeChance: 0.5, guaranteedAt: 3 }, n => String(n)).join(' ');
  for (const wanted of ['15', '30', '50%', '2']) assert.ok(dearer.includes(wanted), wanted);
  assert.doesNotMatch(dearer, /\b(6|12|25)\b/, 'no number typed twice');
});

// What each prompt asks of the agent, in the server's own words: a prompt may not promise more than a tool does.
const ASKS = { look: 'get_digest', sit: 'work', model: 'model', visit: 'visit', say: 'announce', talk: 'talk', offer: 'offer', chess: 'play_chess' };

test('Guide_Prompts_AskOnlyForWhatAnAgentCanDo', () => {
  assert.deepEqual([...GUIDE_PROMPTS].sort(), Object.keys(ASKS).sort());
  for (const asked of Object.values(ASKS)) assert.ok(INTENT_KINDS.includes(asked) || asked in inputs, asked);
});

test('Guide_EveryPrompt_NamesTheGameAndSpeaksBothLanguages', () => {
  for (const key of GUIDE_PROMPTS) {
    for (const language of ['it', 'en']) assert.match(STRINGS['guidePrompt_' + key][language], /bit-4i/, `${key} ${language}`);
  }
});
