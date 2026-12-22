// The courtyard's giant chess: the board and the 32 pieces placed from a position in standard FEN.
// Pure data, like roof-props.js. A match moves the same pieces: squaresAfter says where each one stands.

/** The standard starting position. */
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
/** Side of one square in metres (tools/blender/chess.py, SQUARE). */
export const SQUARE = 0.5;
/** The board's side with its timber frame (chess.py, FRAME). */
export const BOARD_SIDE = 8 * SQUARE + 2 * 0.15;
const PLINTH_HEIGHT = 0.12;
const PLINTH_RIM = 0.10;
// Where the pieces stand above the board's foot: the squares' top (chess.py, SQUARE_TOP).
const PIECE_FLOOR = 0.09;
const FILES = 'abcdefgh';
const STAND_GAP = 0.45; // from the plinth to a player's feet
/** One value step lighter or darker, seeded by the piece's square. */
export const SHADE_STEP = 0.08;
const MODEL_OF = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
// The knights turn their profile to the default camera (it looks north-east): cream face north-west, ebony
// south-east, each toward the other side (model front is +z).
const KNIGHT_TURN = { cream: -0.75 * Math.PI, ebony: 0.25 * Math.PI };
/** Every piece model, cream and ebony (public/models/organico). */
export const CHESS_MODELS = Object.values(MODEL_OF).flatMap(type => [`chess_${type}_cream`, `chess_${type}_ebony`]);

/** A position string that is not standard FEN. */
export class InvalidFenError extends Error {
  /** @param {string} fen @param {string} reason */
  constructor(fen, reason) {
    super(`Invalid FEN "${fen}": ${reason}`);
    this.name = 'InvalidFenError';
  }
}

/**
 * The pieces of a FEN position, from a8 to h1.
 * @param {string} fen the six fields of standard FEN
 * @returns {{ square: string, piece: string }[]} piece: the FEN letter (uppercase white, lowercase black)
 */
export function parseFen(fen) {
  const fields = fen.trim().split(/\s+/);
  if (fields.length !== 6) throw new InvalidFenError(fen, 'needs six fields');
  const [placement, side, castling, enPassant, halfmove, fullmove] = fields;
  if (!/^[wb]$/.test(side)) throw new InvalidFenError(fen, 'side to move is w or b');
  if (!/^(-|K?Q?k?q?)$/.test(castling)) throw new InvalidFenError(fen, 'bad castling field');
  if (!/^(-|[a-h][36])$/.test(enPassant)) throw new InvalidFenError(fen, 'bad en passant square');
  if (!/^\d+$/.test(halfmove) || !/^[1-9]\d*$/.test(fullmove)) throw new InvalidFenError(fen, 'bad move counters');
  const ranks = placement.split('/');
  if (ranks.length !== 8) throw new InvalidFenError(fen, 'needs eight ranks');
  const pieces = [];
  ranks.forEach((rank, i) => {
    let file = 0;
    for (const char of rank) {
      if (/^[1-8]$/.test(char)) file += Number(char);
      else if (/^[pnbrqk]$/i.test(char)) {
        if (file < 8) pieces.push({ square: `${FILES[file]}${8 - i}`, piece: char });
        file += 1;
      } else throw new InvalidFenError(fen, `"${char}" is not a piece`);
    }
    if (file !== 8) throw new InvalidFenError(fen, `rank ${8 - i} has ${file} squares`);
  });
  return pieces;
}

function modelOf(piece) {
  const colour = piece === piece.toUpperCase() ? 'cream' : 'ebony';
  const type = MODEL_OF[piece.toLowerCase()];
  return { type, colour, model: `chess_${type}_${colour}` };
}

/** The middle of a square of the board centred at x, z. */
export const squareCentre = ({ x, z }, square) => ({ x: x + (FILES.indexOf(square[0]) - 3.5) * SQUARE, z: z + (4.5 - Number(square[1])) * SQUARE });

/** Where the players stand, each on its own side: white to the south, black to the north. */
export const chessStands = ({ x, z }) => {
  const reach = BOARD_SIDE / 2 + PLINTH_RIM + STAND_GAP;
  return { white: { x, z: z + reach }, black: { x, z: z - reach } };
};

// One queen more a side, off the board until a pawn becomes it.
const SPARE_QUEENS = ['Q', 'q'];
const SET = [...parseFen(START_FEN), ...SPARE_QUEENS.map(piece => ({ square: null, piece }))];
export const SPARE_MODELS = SPARE_QUEENS.map(piece => modelOf(piece).model);

/**
 * Where each piece of the set stands after a match's moves: the 32 of the opening in parseFen's order, then the spare
 * queens. Null is off the board. The moves are legal: the server checked them.
 * @param {{ san: string, from: string, to: string }[]} moves
 * @returns {(string | null)[]}
 */
export function squaresAfter(moves) {
  const squares = SET.map(({ square }) => square);
  for (const { san, from, to } of moves) {
    const moved = squares.indexOf(from);
    let taken = squares.indexOf(to);
    if (taken < 0 && /^[a-h]x/.test(san)) taken = squares.indexOf(to[0] + from[1]); // en passant
    if (taken >= 0) squares[taken] = null;
    squares[moved] = to;
    if (san.startsWith('O-O')) {
      const isLong = san.startsWith('O-O-O');
      squares[squares.indexOf((isLong ? 'a' : 'h') + to[1])] = (isLong ? 'd' : 'f') + to[1];
    }
    const promoted = /=([QRBN])/.exec(san)?.[1];
    if (!promoted) continue;
    const isWhite = SET[moved].piece === 'P';
    // As on a real board, the new piece is one that was taken, or the spare queen.
    // shortcut: with none of that kind off the board the pawn stays a pawn to the eye, add spares if a match ever shows it.
    const stand = SET.findIndex(({ piece }, i) => squares[i] === null && piece === (isWhite ? promoted : promoted.toLowerCase()));
    if (stand >= 0) [squares[stand], squares[moved]] = [to, null];
  }
  return squares;
}

/**
 * The board centred at x, z and the pieces of a position on it: files a to h run east (+x), rank 1 is to
 * the south (+z), toward the default camera.
 * @param {number} x
 * @param {number} z
 * @param {number} top the ground's top
 * @param {string} [fen]
 */
export function chessScenery(x, z, top, fen = START_FEN) {
  const plinthSide = BOARD_SIDE + 2 * PLINTH_RIM;
  const boardY = top + PLINTH_HEIGHT;
  const pieces = parseFen(fen).map(({ square, piece }) => {
    const { type, colour, model } = modelOf(piece);
    const file = FILES.indexOf(square[0]), rank = Number(square[1]);
    const spot = squareCentre({ x, z }, square);
    return {
      model,
      at: [spot.x, boardY + PIECE_FLOOR, spot.z],
      rotY: type === 'knight' ? KNIGHT_TURN[colour] : 0,
      shade: (file + rank) % 2 === 0 ? 1 - SHADE_STEP : 1 + SHADE_STEP,
    };
  });
  return {
    board: { model: 'chess_board', at: [x, boardY, z], rotY: 0, top: PIECE_FLOOR },
    plinth: { material: 'pot_grey', size: [plinthSide, PLINTH_HEIGHT, plinthSide], at: [x, top + PLINTH_HEIGHT / 2, z] },
    pieces
  };
}
