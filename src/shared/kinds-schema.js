// The kinds of map blocks: their catalogue name, category and editable parameters.
// Shared by the editor (inspector, catalogue) and the server (validation); no three.js here.

const num = (label, value, min, max, step) => ({ type: 'number', label, value, min, max, step });
const bool = (label, value) => ({ type: 'boolean', label, value });
const color = (label, value) => ({ type: 'color', label, value });
const choice = (label, value, options) => ({ type: 'choice', label, value, options });

export const BIN_COLORS = { yellow: 'Giallo', blue: 'Blu', grey: 'Grigio', brown: 'Marrone' };
export const WALL_MATERIALS = { beigeWall: 'Beige', navyWall: 'Blu notte', whiteWall: 'Bianco', glassExt: 'Vetrata', frosted: 'Satinato', banner: 'Banner' };

export const DESK_OPEN_ENDS = { none: 'Nessuno', '-x': 'Sinistra', '+x': 'Destra', both: 'Entrambi' };

const rect = (w, d, cx = 0, cz = 0, minY = 0) => ({ w, d, cx, cz, minY });
const noFootprint = () => null;
/** The height of a desk's top, metres. */
export const DESK_TOP = 0.76;

function wallFootprint({ len = KINDS.wall.fields.len.value, thick = KINDS.wall.fields.thick.value,
  frostedBand, isExteriorGlass, withMullions }) {
  const frame = frostedBand ? 0.02 : isExteriorGlass && withMullions ? 0.04 : 0;
  return rect(len, thick + frame);
}

function customFootprint({ parts }) {
  let left = Infinity, right = -Infinity, back = Infinity, front = -Infinity, bottom = Infinity;
  for (const { at: [x, y, z], size: [w, h, d] } of parts) {
    left = Math.min(left, x - Math.abs(w) / 2);
    right = Math.max(right, x + Math.abs(w) / 2);
    back = Math.min(back, z - Math.abs(d) / 2);
    front = Math.max(front, z + Math.abs(d) / 2);
    bottom = Math.min(bottom, y - Math.abs(h) / 2);
  }
  return rect(right - left, front - back, (left + right) / 2, (back + front) / 2, bottom);
}

/**
 * kind -> { name, category, inCatalogue, y (default height of a new one), fields }.
 * footprint(entry) gives local bounds in metres, or null for a kind walkers ignore.
 * A field's value is the default for a new block and the fallback for a missing one.
 */
export const KINDS = {
  desk: {
    footprint: ({ w = KINDS.desk.fields.w.value, d = KINDS.desk.fields.d.value }) => rect(w, d),
    name: 'Scrivania', category: 'Arredo', fields: { w: num('Larghezza', 1.55, 0.4, 4, 0.05), d: num('Profondità', 0.78, 0.3, 2, 0.02),
      openEnds: choice('Lati aperti', 'none', DESK_OPEN_ENDS) }
  },
  chair: {
    footprint: () => rect(0.53, 0.48, 0, 0, 0.02),
    name: 'Sedia', category: 'Arredo', fields: {}
  },
  monitor: {
    footprint: noFootprint,
    name: 'Monitor', category: 'Tech', y: DESK_TOP, fields: { ultrawide: bool('Ultrawide', false) }
  },
  laptop: {
    footprint: noFootprint,
    name: 'Portatile', category: 'Tech', y: DESK_TOP, fields: {}
  },
  phoneBooth: {
    footprint: () => rect(1.22, 1.22),
    name: 'Phone booth', category: 'Arredo', fields: {}
  },
  bubbleDivider: {
    footprint: () => rect(1.88, 0.52),
    name: 'Divisorio', category: 'Arredo', fields: {}
  },
  coatStand: {
    footprint: ({ hasCoats = true }) => hasCoats ? rect(0.43, 0.36, -0.005) : rect(0.36, 0.36),
    name: 'Appendiabiti', category: 'Arredo', fields: { hasCoats: bool('Con cappotti', true), white: bool('Bianco', false) }
  },
  plant: {
    footprint: ({ isTall = true }) => isTall ? rect(0.68, 0.68) : rect(0.34, 0.34),
    name: 'Pianta', category: 'Verde', fields: { isTall: bool('Alta', true), isTree: bool('Albero', false) }
  },
  extinguisher: {
    footprint: () => rect(0.24, 0.16, 0, 0, 0.38),
    name: 'Estintore', category: 'Oggetti', fields: {}
  },
  bin: {
    footprint: () => rect(0.33, 0.35, 0, 0.005),
    name: 'Bidone', category: 'Oggetti', fields: { color: choice('Colore', 'yellow', BIN_COLORS) }
  },
  binSign: {
    footprint: noFootprint,
    name: 'Cartello riciclo', category: 'Oggetti', fields: { color: choice('Colore', 'yellow', BIN_COLORS) }
  },
  person: {
    footprint: noFootprint,
    name: 'Persona', category: 'Persone', fields: {
      shirtColor: color('Maglia', '#2563eb'), pantsColor: color('Pantaloni', '#1e293b'), hairColor: color('Capelli', '#27272a'),
      seated: bool('Seduta', false), thumbsUp: bool('Pollici su', false), headCam: bool('Camera in fronte', false)
    }
  },
  wall: {
    footprint: wallFootprint,
    name: 'Parete', category: 'Struttura', fields: {
      len: num('Lunghezza', 2, 0.1, 40, 0.05), thick: num('Spessore', 0.12, 0.02, 1, 0.01),
      mat: choice('Materiale', 'beigeWall', WALL_MATERIALS),
      isExteriorGlass: bool('Vetrata esterna', false), withMullions: bool('Montanti', false), frostedBand: bool('Vetro satinato', false)
    }
  },
  // Made of explicit parts; edited in the data, not in the inspector.
  custom: {
    footprint: customFootprint,
    name: 'Oggetto composto', category: 'Struttura', inCatalogue: false, fields: { isPassable: bool('Attraversabile', false) }
  }
};
