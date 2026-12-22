// The picture of every droppable item, twelve pixels a side, in the colours the figure wears it in.
const INK = '#121010', CREAM = '#f4ede0', GOLD = '#f2b544', RED = '#d95f59', SKY = '#5fc4ff';

const BODY = [
  '............', '............', '....kkkk....', '...kaaaak...', '..kaaaaaak..', '..kakaakak..',
  '..kaaaaaak..', '..kaaaaaak..', '...kaaaak...', '....kkkk....', '............', '............'
];
const form = colour => ({ rows: BODY, colours: { a: colour, k: INK } });

export const ITEM_ART = {
  mint: form('#8fd17f'),
  coral: form('#ff7a66'),
  ink: form('#5fc4ff'),
  golden: form('#f2b544'),
  stripedBeanie: { colours: { a: RED, b: CREAM, k: INK }, rows: [
    '............', '.....bb.....', '....kbbk....', '...kaaaak...', '..kaaaaaak..', '..kbbbbbbk..',
    '.kaaaaaaaak.', '.kaaaaaaaak.', 'kbbbbbbbbbbk', 'kbbbbbbbbbbk', '.kkkkkkkkkk.', '............'] },
  paperPartyHat: { colours: { a: CREAM, b: SKY, c: RED, k: INK }, rows: [
    '.....cc.....', '.....cc.....', '....kaak....', '....kaak....', '...kaaaak...', '...kaaaak...',
    '..kbbbbbbk..', '..kbbbbbbk..', '.kaaaaaaaak.', '.kkkkkkkkkk.', '............', '............'] },
  unicornHorn: { colours: { a: '#ffe9b8', b: GOLD, k: INK }, rows: [
    '.......kk...', '......kak...', '......kbk...', '.....kaak...', '.....kbbk...', '....kaaak...',
    '....kbbbk...', '...kaaaak...', '...kkkkkk...', '............', '............', '............'] },
  emberMotes: { colours: { a: '#ff9258', b: GOLD }, rows: [
    '............', '..b.........', '.........a..', '.a..........', '..........b.', '......a.....',
    '...b........', '.........a..', '.a..........', '.......b....', '....a.......', '............'] }
};

const SVG = 'http://www.w3.org/2000/svg';

function element(tag, attributes) {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, String(value));
  return el;
}

/** An item's picture as an image with its name. */
export function itemArt(id, label) {
  const { rows, colours } = ITEM_ART[id];
  const svg = element('svg', { viewBox: '0 0 12 12', width: 48, height: 48, role: 'img', 'aria-label': label, 'shape-rendering': 'crispEdges' });
  rows.forEach((row, y) => [...row].forEach((cell, x) => {
    if (cell !== '.') svg.append(element('rect', { x, y, width: 1, height: 1, fill: colours[cell] }));
  }));
  return svg;
}
