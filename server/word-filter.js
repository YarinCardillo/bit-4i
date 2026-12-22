const BLOCKED = new Set(['fuck', 'shit', 'bitch', 'asshole', 'cazzo', 'merda', 'stronzo', 'vaffanculo']);

/** Match whole words without changing the original text that viewers will read. */
export function hasBlockedWord(text) {
  const normalized = text.normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu, '');
  return normalized.split(/[^\p{L}\p{M}\p{N}]+/u).some(word => BLOCKED.has(word));
}
