import { h } from '../ui/dom.js';
import { text } from '../ui/strings.js';

/** Update an existing dot while keeping its name and tooltip in place. */
export function updatePresenceDot(dot, isPresent) {
  if (!dot) return;
  const label = text(isPresent ? 'present' : 'away');
  dot.dataset.state = isPresent ? 'present' : 'away';
  dot.setAttribute('aria-label', label);
  dot.title = label;
}

/** A name with a static filled or hollow dot and an accessible state label. */
export function presenceName(name, isPresent) {
  const dot = h('span', { class: 'game-presence-dot', role: 'img' });
  updatePresenceDot(dot, isPresent);
  return h('span', { class: 'game-presence-name' }, dot, h('span', {}, name));
}
