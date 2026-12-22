// What TV mode draws over the map: two thin bars and one text at a time (a subtitle, an
// announcement or the idle caption), large enough to read across a room.
import { h } from './dom.js';
import { text } from './strings.js';

export function createTvScreen() {
  const name = h('span', { class: 'tv-name' }), words = h('span', { class: 'tv-words' });
  const panel = h('div', { class: 'tv-text', hidden: true }, name, words);
  const hint = h('div', { class: 'tv-hint', hidden: true }, text('tv-music-hint'));
  const root = h('div', { class: 'tv-screen' }, panel, hint);
  document.body.append(root);
  document.body.classList.add('tv');
  let lineTop = 1;
  function measureLine() {
    lineTop = !panel.hidden && panel.dataset.kind === 'line' ? panel.offsetTop / root.clientHeight : 1;
  }
  const layout = new ResizeObserver(measureLine);
  layout.observe(root);
  layout.observe(panel);
  return {
    get lineTop() { return panel.hidden ? 1 : lineTop; },
    /** @param {{ kind: 'line' | 'announce' | 'caption', name?: string, colour?: string, text: string }} content replaces what is shown */
    show({ kind, name: speaker = '', colour = '', text }) {
      panel.dataset.kind = kind;
      panel.style.setProperty('--speaker', colour);
      if (name.textContent !== speaker) name.textContent = speaker;
      if (words.textContent !== text) words.textContent = text;
      panel.hidden = false;
      if (kind === 'line') measureLine();
    },
    clear() { panel.hidden = true; },
    /** @param {boolean} shown the small line asking for a key, so the music can start */
    hint(shown) { hint.hidden = !shown; },
    remove() {
      layout.disconnect();
      root.remove();
      document.body.classList.remove('tv');
    }
  };
}
