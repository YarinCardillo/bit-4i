export const BUBBLE_MS = 6000;

/** One move as chess writes it: «12. Nf3» for white, «12... Nf6» for black. */
export const moveText = (moves, i) => `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'} ${moves[i].san}`;

/** The line each speaker is saying now, as plain text for a text node (never markup). @returns {Map<string, string>} */
export function speechNow(events, now, chess = undefined) {
  const speech = new Map();
  const move = chess?.moves.at(-1);
  // The player of the last move says it; a remark sent with it follows as its own line.
  if (move && now - move.at < BUBBLE_MS && now >= move.at) speech.set(chess.moves.length % 2 ? chess.white : chess.black, moveText(chess.moves, chess.moves.length - 1));
  for (const { kind, agents, at, data } of events) {
    if ((kind === 'announce' || kind === 'line') && now - at < BUBBLE_MS && now >= at) {
      speech.set(agents[0], at === move?.at && speech.has(agents[0]) ? `${speech.get(agents[0])}  ${data.text}` : data.text);
    }
  }
  return speech;
}
