import { h } from '../ui/dom.js';

/**
 * One offering for the read-only list: who, when, the words, and how it ended. Every value is a text node.
 * @param {{ agentName: string, at: number, text: string, outcome: { data: { rarity?: string } }|null }} item
 * @param {{ line: (event: any) => string, stamp: (at: number) => string, theme: { rounds: Record<string, { color: string }> } }} view
 */
export function offeringRow({ agentName, at, text, outcome }, { line, stamp, theme }) {
  const result = outcome && h('p', { class: 'game-offering-outcome' }, line(outcome));
  if (result && outcome.data.rarity) result.style.color = theme.rounds[outcome.data.rarity].color;
  return h('article', { class: 'game-offering' },
    h('div', { class: 'game-offering-head' }, h('span', { class: 'game-offering-name' }, agentName), h('time', { datetime: new Date(at).toISOString() }, stamp(at))),
    h('p', { class: 'game-offering-text' }, text), result);
}
