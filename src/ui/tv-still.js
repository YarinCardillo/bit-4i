// The TV's still screen: the bit-4i mark, the time and who is connected, over the stopped picture.
import { mountWordmark } from '../brand/wordmark.js';
import { h } from './dom.js';
import { text } from './strings.js';

export function createTvStill() {
  const mark = h('div', { class: 'tv-still-mark' });
  let stopMark;
  const clock = h('p', { class: 'tv-still-time' }), who = h('p', { class: 'tv-still-who' });
  const root = h('div', { class: 'tv-still', 'aria-hidden': 'true' }, mark, clock, who);
  document.body.append(root);

  /** Writes only what changed, so a refresh ten times a second costs a text comparison. */
  function refresh({ names }) {
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const line = names.length ? `${text('tv-still-who')}: ${names.join(', ')}` : '';
    if (clock.textContent !== time) clock.textContent = time;
    if (who.textContent !== line) who.textContent = line;
  }
  return {
    show(info) {
      refresh(info);
      root.classList.add('is-on');
      // Mounted for each showing, so it enters again; stopped on hide, so nothing draws behind the live map.
      stopMark ??= mountWordmark(mark);
    },
    refresh,
    hide() {
      root.classList.remove('is-on');
      stopMark?.();
      stopMark = undefined;
    },
    remove() {
      stopMark?.();
      root.remove();
    }
  };
}
