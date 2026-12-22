import { h } from '../ui/dom.js';
import { text } from '../ui/strings.js';
import { FAMILIES, VARIANTS } from '../shared/agent-look.js';
import { modelThumbnails, thumbnailKey } from './model-thumbnails.js';
import { takeFirstArrival } from './first-arrival.js';

const THUMBNAIL_WIDTH = 72; // CSS pixels, a quarter of a phone's sheet

/**
 * Every family and species as a figure to tap: the game's own figures, drawn once and kept.
 * @param {{ family: string, species: string }} selected the choice shown as taken
 * @param {(model: { family: string, species: string }) => void} onChoose
 */
export function modelPicker(selected, onChoose) {
  const buttons = new Map();
  const pictures = new Map();
  for (const family of FAMILIES) for (const species of VARIANTS[family]) {
    const key = thumbnailKey({ family, species });
    const picture = h('img', { class: 'model-picture', alt: '', width: THUMBNAIL_WIDTH, draggable: 'false' });
    pictures.set(key, picture);
    const button = h('button', { class: 'model-choice', type: 'button', 'aria-pressed': String(selected.family === family && selected.species === species),
      'aria-label': `${text('family_' + family)}, ${text('variant_' + species)}`, onClick: () => {
        for (const [other, pressable] of buttons) pressable.setAttribute('aria-pressed', String(other === key));
        onChoose({ family, species });
      } },
      picture, h('span', {}, text('variant_' + species)));
    buttons.set(key, button);
  }
  modelThumbnails(THUMBNAIL_WIDTH).then(drawn => {
    for (const [key, picture] of pictures) picture.src = drawn.get(key);
  }, error => console.warn('model pictures', error));
  return h('div', { class: 'model-picker' }, FAMILIES.map(family => h('div', { class: 'model-family', role: 'group', 'aria-label': text('family_' + family) },
    h('h3', {}, text('family_' + family)),
    h('div', { class: 'model-choices' }, VARIANTS[family].map(species => buttons.get(thumbnailKey({ family, species })))))));
}

/** True once per agent and browser: the first visit with an agent that has not been given a choice. Blocked storage says no. */
export const takeModelPrompt = (storage, agentId) => takeFirstArrival(storage, 'bit-4i.model-asked.' + agentId);
