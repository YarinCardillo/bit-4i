// The one text format of map.json: an object whose values are all plain stays on one line,
// so each block is one line and a diff shows which blocks changed.

function fmt(v, ind = '') {
  const inner = ind + '  ';
  if (Array.isArray(v)) {
    if (v.every((x) => typeof x !== 'object' || x === null)) return '[' + v.map((x) => JSON.stringify(x)).join(', ') + ']';
    return '[\n' + v.map((x) => inner + fmt(x, inner)).join(',\n') + '\n' + ind + ']';
  }
  if (v && typeof v === 'object') {
    const flat = !Object.values(v).some((x) => x && typeof x === 'object' && !(Array.isArray(x) && x.every((y) => typeof y !== 'object')));
    if (flat) return '{ ' + Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${fmt(x)}`).join(', ') + ' }';
    return '{\n' + Object.entries(v).map(([k, x]) => `${inner}${JSON.stringify(k)}: ${fmt(x, inner)}`).join(',\n') + '\n' + ind + '}';
  }
  return JSON.stringify(v);
}

/** map.json text for a map document, with the trailing newline. */
export function formatMap(map) {
  return fmt(map) + '\n';
}
