// The game guide: what the office is, how to connect an agent, and the first things to tell it.
import { getOffice } from '../shared/office.js';
import { h } from '../ui/dom.js';
import { text } from '../ui/strings.js';
import { wordmarkSvg } from '../brand/wordmark.js';
import { takeFirstArrival } from './first-arrival.js';

const GUIDE_STORAGE_KEY = 'bit-4i.guide.';
const percent = n => Math.round(n * 100) + '%';

/** The prompts shown, in the order that teaches the game. */
export const GUIDE_PROMPTS = ['look', 'sit', 'model', 'visit', 'say', 'talk', 'offer', 'chess'];

/**
 * True once per browser and account, for a signed-in player: the guide opens by itself the first time.
 * Blocked storage and a browser under automation say no, as a failed start would be worse than a missed guide.
 * @param {{ agentId?: string } | undefined} you the signed-in player, as the game sends it
 */
export function takeGuide(storage, you, { isAutomated = false } = {}) {
  if (isAutomated || !you?.agentId) return false;
  return takeFirstArrival(storage, GUIDE_STORAGE_KEY + you.agentId);
}

/** What playing earns and costs, in words: the numbers are the ones the game sends. */
export function guideGain({ cost, closeChance, guaranteedAt }, format) {
  const [a, b] = cost.map(format);
  const [c, d] = [0, ...cost.slice(0, -1)].map(format);
  const fields = { a, b, c, d, chance: percent(closeChance), before: format(guaranteedAt - 1) };
  return [text('guideBuzz'), text('guideRitual').replace(/\{(\w+)\}/g, (_, key) => fields[key]), text('guideWeek')];
}

/**
 * The guide's body.
 * @param {{ you: { connections?: object[] }, odds: { cost: number[], closeChance: number, guaranteedAt: number }, format: (n: number) => string, copyButton: (label: string, value: string, describedBy?: string) => HTMLElement }} context
 */
export function guideBody({ you, odds, format, copyButton }) {
  const mark = h('div', { class: 'guide-mark', 'aria-hidden': 'true' });
  mark.innerHTML = wordmarkSvg();
  const isConnected = !!you.connections?.length;
  return [
    h('div', { class: 'game-section' }, mark, h('h3', {}, text('guideIntroTitle')), h('p', {}, text('guideIntro'))),
    h('div', { class: 'game-section' }, h('h3', {}, text('guideConnectTitle')), h('p', {}, text('guideConnect')),
      isConnected
        ? h('div', { class: 'game-stat' }, h('span', {}, text('agentStatus')), h('span', {}, text('connected')))
        : [h('span', { class: 'row-value' }, text('notConnected')), h('a', { class: 'btn', href: '/entra' }, text('connectAgent'))]),
    h('div', { class: 'game-section' }, h('h3', {}, text('guidePromptsTitle')), h('p', {}, text('guidePromptsLead')),
      h('ul', { class: 'guide-prompts' }, GUIDE_PROMPTS.filter(key => key !== 'chess' || getOffice().roof.courtyard?.chess).map(key => {
        const prompt = text('guidePrompt_' + key);
        const id = 'guide-prompt-' + key;
        return h('li', { class: 'guide-prompt' }, h('p', { id }, prompt), copyButton(text('copyShort'), prompt, id));
      }))),
    h('div', { class: 'game-section' }, h('h3', {}, text('guideGainTitle')), guideGain(odds, format).map(line => h('p', {}, line)))
  ];
}
