// The furniture of the engine: what a block can name in its `model` field, each with the file it is drawn with and what it is
// for. Shared by the map operations, the renderer, the editor and scripts/bit4i.mjs; no three.js here.
import { DESK_TOP } from './kinds-schema.js';

/** A box part standing on the block's floor, or centred at height y. */
const box = (mat, [w, h, d], y = h / 2, z = 0) => ({ mat, size: [w, h, d], at: [0, y, z] });

/**
 * A model of kind `custom`: drawn as public/models/organico/<glb>.glb stretched to the block's parts, which also hold its size,
 * its screen and its light. Without a glb the parts themselves are drawn.
 */
const item = (name, category, glb, use, parts, y = 0) => ({ kind: 'custom', name, category, glb, use, y, starts: { category, parts } });

/** @type {Record<string, { kind: string, name: string, category: string, glb: string | null, use: string, y: number, starts: Record<string, any> }>}
 *   name: in the editor's catalogue; y: the usual height of a new one; starts: the fields a new one begins with */
export const FURNITURE = {
  // Seats and tables
  sofa: item('Divano nero', 'Arredo', 'sofa', 'black leather sofa for two', [box('leatherBlack', [1.6, 0.83, 0.76])]),
  'sofa-burgundy': item('Divano bordeaux', 'Arredo', 'sofa_burgundy', 'burgundy sofa for two', [box('cushionBurgundy', [1.6, 0.83, 0.76])]),
  beanbag: item('Pouf', 'Arredo', 'beanbag', 'blue beanbag', [box('poufBlue', [0.73, 0.63, 0.72])]),
  stool: item('Sgabello', 'Arredo', 'stool', 'high stool', [box('whiteFurn', [0.34, 0.67, 0.34])]),
  bleachers: item('Gradinata', 'Arredo', 'bleachers', 'wooden steps to sit on, three levels', [box('bleacherWood', [4.4, 1.08, 2.25])]),
  'bleacher-cushion': item('Cuscino', 'Oggetti', 'bleacher_cushion', 'cushion for a step of the bleachers', [box('cushionBurgundy', [0.52, 0.08, 0.54])], 0.36),
  'round-table': item('Tavolino', 'Arredo', 'round_table', 'small round table on one leg', [box('whiteFurn', [0.85, 0.755, 0.85])]),
  'cafe-table': item('Tavolo pausa', 'Arredo', 'cafe_table', 'light table for a break area', [box('whiteFurn', [2, 0.76, 0.95])]),
  'cafe-chair': item('Sedia pausa', 'Arredo', 'cafe_chair', 'chair for a break table', [box('chairGrey', [0.42, 0.85, 0.44])]),
  'meeting-table': { kind: 'desk', name: 'Tavolo riunioni', category: 'Arredo', glb: 'meeting_table', use: 'large table for a meeting room (kind desk, sized by w and d)', y: 0, starts: { w: 2.4, d: 1 } },
  'reception-desk': item('Banco accoglienza', 'Arredo', null, 'the desk visitors go to first; drawn with its own parts',
    [box('whiteFurn', [2.4, 1.05, 0.7]), box('receptionFront', [2.4, 0.9, 0.02], 0.5, 0.36)]),
  // Storage
  bookcase: item('Libreria bianca', 'Arredo', 'bookcase', 'white bookcase with books', [box('whiteFurn', [0.9, 1.9, 0.35])]),
  'bookcase-wood': item('Libreria in legno', 'Arredo', 'wood_bookcase', 'wooden bookcase with books', [box('bleacherWood', [0.9, 1.9, 0.35])]),
  'bookcase-wide': item('Libreria larga', 'Arredo', 'wide_bookcase', 'wide and tall bookcase for a corridor', [box('whiteFurn', [1.95, 2.47, 0.38])]),
  sideboard: item('Mobile basso', 'Arredo', 'sideboard', 'low cabinet with binders on top', [box('whiteWall', [1, 1.06, 0.36])]),
  'sideboard-wide': item('Mobile basso largo', 'Arredo', 'wide_sideboard', 'wider low cabinet with binders on top', [box('whiteFurn', [1.2, 1.08, 0.4])]),
  cupboards: item('Armadi', 'Arredo', 'cupboards', 'row of tall white wall cupboards', [box('whiteWall', [2.4, 1.95, 0.1])]),
  lockers: item('Armadietti', 'Arredo', 'lockers', 'block of metal lockers', [box('lockerFront', [1.32, 1.88, 0.49])]),
  drawers: item('Cassettiera', 'Arredo', 'drawers', 'grey drawers for beside a desk', [box('greyMetal', [0.42, 0.63, 0.5])]),
  'drawers-dark': item('Cassettiera nera', 'Arredo', 'dark_drawers', 'black drawers for beside a desk', [box('chairBlack', [0.42, 0.63, 0.5])]),
  'drawers-wide': item('Cassettiera larga', 'Arredo', 'wide_drawers', 'wider grey drawers', [box('greyMetal', [0.5, 0.645, 0.5])]),
  // Kitchen and break area
  kitchenette: item('Cucina', 'Arredo', 'kitchenette', 'kitchen counter with two sinks and a wall unit; people make coffee and eat here', [box('beigeWall', [2.24, 1.98, 0.65])]),
  'kitchen-shelf': item('Scaffale da cucina', 'Arredo', 'kitchen_shelf', 'narrow white shelf; counts as part of the kitchen', [box('whiteFurn', [0.5, 1.85, 0.38])]),
  fridge: item('Frigorifero', 'Arredo', 'fridge', 'small fridge', [box('whiteFurn', [0.54, 0.84, 0.52])]),
  microwave: item('Microonde', 'Tech', 'microwave', 'microwave oven for a counter; counts as part of the kitchen', [box('steelInox', [0.58, 0.36, 0.415])], 0.92),
  'coffee-machine': item('Macchina del caffè', 'Tech', 'coffee', 'standing coffee machine; people make coffee here', [box('chairBlack', [0.78, 1.86, 0.73])]),
  'snack-machine': item('Distributore di snack', 'Tech', null, 'snack vending machine; its glassExt part shows the snacks',
    [box('chairBlack', [0.86, 1.86, 0.72]), box('glassExt', [0.56, 1.15, 0.04], 1.15, 0.365)]),
  // Boards and screens
  whiteboard: item('Lavagna bianca', 'Oggetti', 'whiteboard', 'whiteboard for a wall', [box('whiteboard', [1.3, 0.9, 0.045])], 0.85),
  'whiteboard-framed': item('Lavagna con cornice', 'Oggetti', 'framed_board', 'whiteboard in a blue frame', [box('whiteboard', [1.4, 1, 0.06])], 0.85),
  'whiteboard-magnetic': item('Lavagna magnetica', 'Oggetti', 'magnetic_board', 'large magnetic board on a blue panel', [box('whiteboard', [1.65, 1.2, 0.08])], 0.75),
  tv: item('TV', 'Tech', 'office_tv', 'TV for a wall or a cabinet; its blueTv part shows the office live', [box('darkMetal', [1.3, 0.78, 0.07]), box('blueTv', [1.2, 0.68, 0.02], 0.39, 0.04)], 1),
  'tv-cart': item('TV su carrello', 'Tech', 'mobile_tv', 'large TV on wheels; its codeScreen part goes dark after hours',
    [box('darkMetal', [0.95, 1.9, 0.55]), box('chairBlack', [1.65, 0.96, 0.08], 1.45), box('codeScreen', [1.54, 0.86, 0.02], 1.45, 0.045)]),
  // Machines
  printer: item('Stampante', 'Tech', 'printer', 'printer on its cabinet', [box('whiteFurn', [0.6, 1.015, 0.5])]),
  copier: item('Fotocopiatrice', 'Tech', 'copier', 'large black copier', [box('chairBlack', [0.76, 1.22, 0.66])]),
  'server-rack': item('Armadio server', 'Tech', 'server_rack', 'cabinet of servers with small lights', [box('darkMetal', [0.6, 1.8, 0.83])]),
  'hand-dryer': item('Asciugamani', 'Tech', 'hand_dryer', 'hand dryer for a bathroom wall', [box('steelInox', [0.26, 0.32, 0.16])], 1.09),
  // Things
  backpack: item('Zaino', 'Oggetti', 'backpack', 'backpack left on the floor', [box('chairBlack', [0.3, 0.42, 0.215])]),
  bottle: item('Borraccia arancione', 'Oggetti', 'bottle', 'orange water bottle for a desk', [box('bottleOrange', [0.08, 0.24, 0.08])], DESK_TOP),
  'bottle-blue': item('Borraccia blu', 'Oggetti', 'blue_bottle', 'blue water bottle for a desk', [box('bottleBlue', [0.08, 0.24, 0.08])], DESK_TOP),
  cartons: item('Scatoloni', 'Oggetti', 'cartons', 'pile of cardboard boxes', [box('bleacherWood', [1.32, 0.705, 0.39])]),
  bicycle: item('Bicicletta', 'Oggetti', 'bicycle', 'bicycle leaning on a wall', [box('chairBlack', [1.79, 1.1, 0.58])]),
  picture: item('Quadro', 'Oggetti', 'picture', 'wide framed landscape', [box('bleacherWood', [0.9, 0.6, 0.043])], 1.25),
  'picture-square': item('Quadro quadrato', 'Oggetti', 'square_picture', 'square framed landscape', [box('whiteFurn', [0.5, 0.5, 0.043])], 1.25),
  // Green and lamps. The lamp part of a lamp (lampWarm, lampAmber or lampCool) is its light: without one it is drawn as boxes.
  'christmas-tree': item('Albero di Natale', 'Verde', 'christmas_tree', 'small Christmas tree with lights', [box('plantDark', [0.565, 1.16, 0.56])]),
  'floor-lamp': item('Lampada da terra', 'Luci', 'floor_lamp', 'floor lamp; under the ceiling lights of a room it is not drawn',
    [box('darkMetal', [0.28, 0.03, 0.28]), box('darkMetal', [0.035, 1.42, 0.035], 0.74), box('lampWarm', [0.34, 0.26, 0.34], 1.55)]),
  'desk-lamp': item('Lampada da tavolo', 'Luci', 'desk_lamp', 'lamp for a desk, cool light',
    [box('darkMetal', [0.14, 0.02, 0.14]), box('darkMetal', [0.025, 0.3, 0.025], 0.16), box('lampCool', [0.22, 0.14, 0.22], 0.36)], DESK_TOP),
  'shelf-lamp': item('Lampada da ripiano', 'Luci', 'shelf_lamp', 'lamp for the top of a bookcase, warm light',
    [box('darkMetal', [0.14, 0.02, 0.14]), box('darkMetal', [0.025, 0.3, 0.025], 0.16), box('lampWarm', [0.22, 0.14, 0.22], 0.36)], 1.9),
  'post-lantern': item('Lanterna su palo', 'Luci', 'post_lantern', 'tall lantern for a garden',
    [box('darkMetal', [0.3, 0.06, 0.3]), box('darkMetal', [0.06, 1.9, 0.06], 0.98), box('lampAmber', [0.22, 0.3, 0.22], 2.05), box('darkMetal', [0.3, 0.05, 0.3], 2.23)]),
  bollard: item('Lampioncino', 'Luci', 'bollard', 'low lamp for a garden path',
    [box('darkMetal', [0.16, 0.7, 0.16]), box('lampAmber', [0.2, 0.16, 0.2], 0.78), box('darkMetal', [0.24, 0.04, 0.24], 0.88)])
};

// The furniture people look for: its models, and the words of ids and labels, in English or Italian, for a map that names none.
export const KITCHEN = { models: ['kitchenette', 'microwave', 'kitchen-shelf'], words: /kitchen|cucin|microwave|microonde/i };
export const COFFEE = { models: ['coffee-machine'], words: /coffee|caff[eè]/i };
export const RECEPTION = { models: ['reception-desk'], words: /(bancone|banco|desk|counter)\W*reception|reception\W*(desk|counter)/i };

/** The blocks that name one of these models or, when none does, those whose id or label has the words. */
export function furnitureOf(blocks, { models, words }) {
  const named = blocks.filter(({ model }) => models.includes(model));
  return named.length ? named : blocks.filter(({ id, label = '' }) => words.test(`${id} ${label}`));
}
