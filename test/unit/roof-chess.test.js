import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../support/office.js';
import { START_FEN, InvalidFenError, parseFen, chessScenery, SQUARE, SHADE_STEP } from '../../src/scene/roof-chess.js';

test('ParseFen_StartPosition_Lists32PiecesOnTheirSquares', () => {
  const pieces = parseFen(START_FEN);
  assert.equal(pieces.length, 32);
  const at = Object.fromEntries(pieces.map(({ square, piece }) => [square, piece]));
  assert.equal(at.a1, 'R');
  assert.equal(at.b1, 'N');
  assert.equal(at.e1, 'K');
  assert.equal(at.d8, 'q');
  assert.equal(at.h7, 'p');
  assert.equal(at.e4, undefined);
});

test('ParseFen_AfterAMove_ReadsDigitsAsEmptySquares', () => {
  const pieces = parseFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1');
  const at = Object.fromEntries(pieces.map(({ square, piece }) => [square, piece]));
  assert.equal(at.e4, 'P');
  assert.equal(at.e2, undefined);
  assert.equal(pieces.length, 32);
});

test('ParseFen_InvalidFen_ThrowsInvalidFenError', () => {
  for (const fen of [
    '',
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP w KQkq - 0 1', // seven ranks
    'rnbqkbnr/pppppppp/9/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', // a rank of nine
    'rnbqkbnr/ppppxppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', // not a piece
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1', // no side to move
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -', // fields missing
  ]) assert.throws(() => parseFen(fen), InvalidFenError, JSON.stringify(fen));
});

test('ChessScenery_StartPosition_PiecesOnTheBoardWhiteNearTheCamera', () => {
  const { board, pieces } = chessScenery(10, 20, 0.5);
  assert.equal(pieces.length, 32);
  assert.deepEqual(board.at, [10, 0.62, 20]);
  const of = name => pieces.find(p => p.model === name);
  assert.ok(of('chess_king_cream').at[2] > 20 && of('chess_king_ebony').at[2] < 20, 'rank 1 to the south (+z), toward the camera');
  const a1 = pieces.find(p => p.model === 'chess_rook_cream' && p.at[0] < 10);
  assert.deepEqual(a1.at, [10 - 3.5 * SQUARE, board.at[1] + board.top, 20 + 3.5 * SQUARE]);
  for (const { at } of pieces) assert.ok(Math.abs(at[0] - 10) < 4 * SQUARE && Math.abs(at[2] - 20) < 4 * SQUARE);
});

test('ChessScenery_NeighbouringPieces_UseOppositeValueSteps', () => {
  const { pieces } = chessScenery(0, 0, 0);
  const pawns = pieces.filter(p => p.model === 'chess_pawn_cream').sort((a, b) => a.at[0] - b.at[0]);
  for (let i = 1; i < pawns.length; i++) assert.notEqual(pawns[i].shade, pawns[i - 1].shade, 'side by side pawns part by value');
  for (const { shade } of pieces) assert.ok([1 - SHADE_STEP, 1 + SHADE_STEP].includes(shade));
});

test('ChessScenery_SameFileDifferentRanks_VaryBySquare', () => {
  const { pieces } = chessScenery(0, 0, 0, '8/8/8/8/8/8/P7/P7 w - - 0 1');
  assert.notEqual(pieces[0].shade, pieces[1].shade);
});
