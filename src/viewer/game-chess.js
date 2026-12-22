import { h } from '../ui/dom.js';
import { text } from '../ui/strings.js';
import { moveText } from './game-speech.js';

const SHOWN_MOVES = 3;
const RESULT_MS = 30 * 60_000;

/**
 * What to say of a match while it is on and for a while after it, or null: the title in parts, a player's with
 * their id, and the last moves or the result.
 */
function chessWords({ white, black, isAccepted, isOpen, moves, result }, creatures, now) {
  if (result ? now - result.at > RESULT_MS : !isOpen) return null;
  const nameOf = id => creatures.find(({ agentId }) => agentId === id)?.agentName ?? '';
  const ids = { '{white}': white, '{black}': black };
  const title = text('chessAgainst').split(/(\{\w+\})/).map(part => ids[part] ? { id: ids[part], words: nameOf(ids[part]) } : { words: part });
  const first = Math.max(0, moves.length - SHOWN_MOVES);
  const last = moves.slice(first).map(({ san }, i) => i && (first + i) % 2 ? san : moveText(moves, first + i)).join(' ');
  const news = result ? (result.winner ? text('chessWon').replace('{name}', () => nameOf(result.winner)) : text('chessDrawn'))
    : !isAccepted ? text('chessWaiting') : last || text('chessOpening');
  return { title, news };
}

/** The label under the garden's board, or null. The names are plain text. */
export function chessLabel(match, creatures, now) {
  const words = chessWords(match, creatures, now);
  return words && h('div', { class: 'game-chess' },
    h('div', {}, words.title.map(part => part.id ? h('span', part.id === match.turn ? { class: 'is-turn' } : {}, part.words) : part.words)), h('div', {}, words.news));
}

/** The same in one line, for the TV. */
export function chessLine(match, creatures, now) {
  const words = chessWords(match, creatures, now);
  return words && `${words.title.map(part => part.words).join('')}: ${words.news}`;
}
