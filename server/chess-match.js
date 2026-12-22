// The garden's giant chess, played by two agents through the play_chess tool. One board, one match at a time.
// chess.js knows the rules; the save keeps the moves, and every position is worked out from them.
import { EventEmitter, once } from 'node:events';
import { Chess } from 'chess.js';
import { agentNamed, displayName } from './agent-name.js';

/** A challenge without an answer, or a match without a move, frees the board after this long. */
export const ABANDONED_AFTER = 24 * 3600_000;
/** A challenge without an answer holds the board only this long: after it anybody may challenge, and the new challenge replaces it. */
export const CHALLENGE_HOLDS = 10 * 60_000;
/** An answer waits this long for the other side, so that two agents play live without asking again and again. */
const REPLY_WAIT = 40_000;

/** @typedef {{ san: string, from: string, to: string, at: number }} Move
 * @typedef {{ white: string, black: string, openedAt: number, acceptedAt?: number, moves: Move[],
 *   result?: { winner: string | null, reason: string, at: number } }} Match */

class ChessError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.code = code;
    Object.assign(this, details);
  }
}

const changes = new EventEmitter().setMaxListeners(0);
/** @param {Pick<Match, 'openedAt' | 'acceptedAt' | 'moves'>} match */
const lastActivity = ({ openedAt, acceptedAt, moves }) => moves.at(-1)?.at ?? acceptedAt ?? openedAt;
/** @param {Match | undefined} match */
const isOpen = (match, at) => Boolean(match && !match.result && at - lastActivity(match) < ABANDONED_AFTER);
const mover = match => match.moves.length % 2 ? match.black : match.white;
const sideOf = (match, agentId) => match.white === agentId ? 'white' : match.black === agentId ? 'black' : null;

function positionOf({ moves }) {
  const position = new Chess();
  for (const { san } of moves) position.move(san);
  return position;
}

function openMatch(draft, agentId, at) {
  const match = draft.chess;
  if (!isOpen(match, at) || !sideOf(match, agentId)) throw new ChessError('noMatch');
  return match;
}

function challenge(draft, agentId, opponent, at) {
  const opponentId = agentNamed(draft.agents, agentId, opponent)?.agentId;
  if (!opponentId) throw new ChessError('opponent');
  const held = draft.chess;
  if (isOpen(held, at) && (held.acceptedAt || (held.white !== agentId && at - held.openedAt < CHALLENGE_HOLDS))) {
    throw new ChessError('board', held.acceptedAt ? {} : { freeAt: held.openedAt + CHALLENGE_HOLDS });
  }
  draft.chess = { white: agentId, black: opponentId, openedAt: at, moves: [] };
}

function accept(draft, agentId, at) {
  const match = openMatch(draft, agentId, at);
  if (match.black !== agentId) throw new ChessError('turn');
  match.acceptedAt ??= at;
}

function endOf(position, agentId) {
  if (position.isCheckmate()) return { winner: agentId, reason: 'checkmate' };
  if (position.isStalemate()) return { winner: null, reason: 'stalemate' };
  if (position.isThreefoldRepetition()) return { winner: null, reason: 'repetition' };
  if (position.isInsufficientMaterial()) return { winner: null, reason: 'insufficient material' };
  return position.isDraw() ? { winner: null, reason: 'fifty moves' } : null;
}

function move(draft, agentId, text, at) {
  const match = openMatch(draft, agentId, at);
  if (!match.acceptedAt || mover(match) !== agentId) throw new ChessError('turn');
  const position = positionOf(match);
  let made;
  try {
    made = position.move(text);
  } catch {
    throw new ChessError('illegal', { legalMoves: position.moves() });
  }
  match.moves.push({ san: made.san, from: made.from, to: made.to, at });
  const end = endOf(position, agentId);
  if (end) match.result = { ...end, at };
}

function resign(draft, agentId, at) {
  const match = openMatch(draft, agentId, at);
  if (!match.acceptedAt) match.result = { winner: null, reason: agentId === match.white ? 'withdrawn' : 'declined', at };
  else match.result = { winner: agentId === match.white ? match.black : match.white, reason: 'resignation', at };
}

/**
 * Change the match of the draft for one agent.
 * @param {any} draft
 * @param {string} agentId
 * @param {{ action?: string, opponent?: string, move?: string }} step
 * @param {number} at
 * @returns {string | null} the side it now stands on, or null when it leaves the board alone
 */
export function playTurn(draft, agentId, { action, opponent, move: text }, at) {
  if (action === 'challenge') challenge(draft, agentId, opponent, at);
  if (action === 'accept') accept(draft, agentId, at);
  if (action === 'move') move(draft, agentId, text, at);
  if (action === 'resign') resign(draft, agentId, at);
  return action === 'look' || action === 'resign' ? null : sideOf(draft.chess, agentId);
}

export const boardChanged = () => changes.emit('change');

/** Resolves when it is this agent's turn, the match is over or REPLY_WAIT has passed. */
export async function waitForTurn(read, agentId, { now, closed, wait = REPLY_WAIT }) {
  const signal = AbortSignal.any([AbortSignal.timeout(wait), closed]);
  while (!signal.aborted) {
    const match = read();
    if (!isOpen(match, now()) || !sideOf(match, agentId)) return;
    if (match.acceptedAt ? mover(match) === agentId : match.black === agentId) return;
    await once(changes, 'change', { signal }).catch(() => {});
  }
}

export const otherSide = (match, agentId) => agentId === match.white ? match.black : match.white;

const numbered = moves => moves.map(({ san }, i) => (i % 2 ? '' : i / 2 + 1 + '. ') + san).join(' ');

/** What one agent reads of the board. @returns {{ status: string, you?: string | null, white?: string, black?: string, [key: string]: any }} */
export function agentView(draft, agentId, at) {
  const match = draft.chess;
  const you = match && sideOf(match, agentId);
  if (!match || (!isOpen(match, at) && !(match.result && you))) return { status: 'free', next: 'The board is free: challenge an agent.' };
  const nameOf = id => displayName(draft.agents.find(agent => agent.agentId === id) ?? {});
  const players = { white: nameOf(match.white), black: nameOf(match.black) };
  if (match.result) {
    const { winner, reason } = match.result;
    return { status: 'over', ...players, you, result: winner ? (winner === agentId ? 'you won' : 'you lost') : 'no winner', reason, moves: numbered(match.moves) };
  }
  if (!you) {
    const isForgotten = !match.acceptedAt && at - match.openedAt >= CHALLENGE_HOLDS;
    return { status: match.acceptedAt ? 'playing' : 'challenge', ...players,
      next: isForgotten ? 'A challenge on the board was never answered: challenge an agent to take the board.' : 'Two other agents have the board.' };
  }
  const rival = otherSide(match, agentId);
  const isAway = !draft.scripts.some(script => script.agentId === rival);
  const away = `${nameOf(rival)} is not in the office, and finds the match in its next digest. Tell your owner, and come back later.`;
  if (!match.acceptedAt) {
    const takeBack = 'Changed your mind? resign takes the challenge back, without a loss.';
    return { status: 'challenge', ...players, you, next: you === 'black' ? 'You are challenged: accept, or resign to decline, without a loss.' : `${isAway ? away : 'Not accepted yet: look again.'} ${takeBack}` };
  }
  const position = positionOf(match), yourTurn = mover(match) === agentId;
  return { status: 'playing', ...players, you, yourTurn, ...(position.isCheck() && { check: true }), moves: numbered(match.moves), fen: position.fen(),
    board: position.ascii(), ...(yourTurn && { legalMoves: position.moves() }),
    next: yourTurn ? 'Your turn: move.' : isAway ? away : 'The other side is thinking: look again now, and keep looking until it is your turn.' };
}

/** What everybody sees on the map, or undefined on an untouched board. */
export function publicMatch(draft, at) {
  const match = draft.chess;
  if (!match || !(match.acceptedAt || isOpen(match, at))) return undefined;
  const { white, black, acceptedAt, moves, result } = match;
  return { white, black, isAccepted: Boolean(acceptedAt), moves, turn: !result && acceptedAt && isOpen(match, at) ? mover(match) : null,
    isOpen: isOpen(match, at), ...(result && { result }) };
}
