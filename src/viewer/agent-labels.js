import * as THREE from 'three';
import { placeLabels } from '../shared/label-layout.js';
import { h } from '../ui/dom.js';

const HEAD_Y = 1.45;
const GAP = 4;
// Room for the interface bars above and below the map.
export const MARGIN = { side: 8, top: 68, bottom: 88 };

/** Name tags and speech bubbles over the agents, kept apart and inside the window on every frame. */
export function createAgentLabels(viewer) {
  const elements = new Map(); // id -> { tag, bubble }
  const head = new THREE.Vector3();

  function elementsOf({ id }) {
    if (!elements.has(id)) {
      const pair = { tag: h('div', { class: 'agent-tag' }), bubble: h('div', { class: 'agent-bubble', hidden: true }) };
      document.getElementById('overlay-root').append(pair.tag, pair.bubble);
      elements.set(id, pair);
    }
    return elements.get(id);
  }

  function write(element, text) {
    if (element.textContent !== text) element.textContent = text;
  }

  function remove(id) {
    const { tag, bubble } = elements.get(id);
    tag.remove();
    bubble.remove();
    elements.delete(id);
  }

  /** @param {{ id: string, name: string, colour: string, position: THREE.Vector3, text: string | null, isLoud: boolean }[]} agents */
  function update(agents) {
    const ids = new Set(agents.map(({ id }) => id));
    for (const id of [...elements.keys()]) if (!ids.has(id)) remove(id);
    const shown = agents.map(agent => {
      const { tag, bubble } = elementsOf(agent);
      const at = viewer.toScreen(head.copy(agent.position).setY(agent.position.y + HEAD_Y), 0);
      // An announcement reaches everybody, so it stays at the edge when its agent is out of view.
      const hasBubble = agent.text !== null && (at.visible || agent.isLoud);
      write(tag, agent.name);
      if (hasBubble) write(bubble, agent.text);
      for (const element of [tag, bubble]) element.style.setProperty('--agent', agent.colour);
      tag.hidden = !at.visible;
      bubble.hidden = !hasBubble;
      bubble.classList.toggle('is-loud', agent.isLoud);
      return { tag, bubble, at, isLoud: agent.isLoud };
    });
    // Read every size after every write, so the page is laid out once per frame.
    const boxOf = (element, at, bottom) => ({ element, width: element.offsetWidth, height: element.offsetHeight,
      x: at.x - element.offsetWidth / 2, y: bottom - element.offsetHeight });
    const boxes = [
      ...shown.filter(({ bubble }) => !bubble.hidden).sort((a, b) => Number(b.isLoud) - Number(a.isLoud))
        .map(({ tag, bubble, at }) => boxOf(bubble, at, at.y - tag.offsetHeight - 2 * GAP)),
      ...shown.filter(({ tag }) => !tag.hidden).map(({ tag, at }) => boxOf(tag, at, at.y))
    ];
    const places = placeLabels(boxes, { left: MARGIN.side, top: MARGIN.top, right: innerWidth - MARGIN.side, bottom: innerHeight - MARGIN.bottom });
    boxes.forEach(({ element }, i) => {
      const place = places[i];
      element.style.visibility = place ? '' : 'hidden';
      if (place) element.style.transform = `translate(${Math.round(place.x)}px, ${Math.round(place.y)}px)`;
    });
  }

  return { update };
}
