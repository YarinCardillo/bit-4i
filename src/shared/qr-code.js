// A QR code for a short address, nothing more: bytes, the medium error correction (15%, so a mark can cover its middle),
// sizes 1 to 3, whose codewords are a single block.
// shortcut: 42 characters at most, add the block interleaving of size 4 for longer ones.
const SIZES = [{ total: 26, check: 10 }, { total: 44, check: 16 }, { total: 70, check: 26 }];
const HEADER_BITS = 12; // four for the mode, eight for the length
const PADDING = [0xec, 0x11];
const FORMAT = 0b101010000010010; // correction level M with mask 0, as the standard's table has it

/** Multiplies in the field of 256 elements that the check codewords are counted in. */
function times(a, b) {
  let product = 0;
  for (; b; b >>= 1) {
    if (b & 1) product ^= a;
    a = (a << 1) ^ (a & 0x80 ? 0x11d : 0);
  }
  return product;
}

/** The remainder of the data divided by the polynomial with roots 1, 2, 4 ... */
function checkWords(data, count) {
  let divisor = [1];
  for (let i = 0, root = 1; i < count; i++, root = times(root, 2)) {
    divisor = [...divisor, 0].map((value, at) => value ^ (at ? times(divisor[at - 1], root) : 0));
  }
  const rest = [...data, ...Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const factor = rest[i];
    divisor.forEach((value, at) => { rest[i + at] ^= times(value, factor); });
  }
  return rest.slice(data.length);
}

function codewords(bytes, { total, check }) {
  const bits = [0b0100, bytes.length, ...bytes].map((value, i) => value.toString(2).padStart(i ? 8 : 4, '0')).join('') + '0000';
  const data = bits.match(/.{8}/g).map(word => parseInt(word, 2));
  for (let i = 0; data.length < total - check; i++) data.push(PADDING[i % 2]);
  return [...data, ...checkWords(data, check)];
}

/**
 * @param {string} text
 * @returns {boolean[][] | null} rows of modules, true for a dark one, without the quiet border (four modules) they need
 *   around; null for a text too long
 */
export function qrCode(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const version = 1 + SIZES.findIndex(({ total, check }) => HEADER_BITS + bytes.length * 8 <= (total - check) * 8);
  if (!version) return null;
  const size = 17 + 4 * version;
  /** @type {boolean[][]} */
  const rows = Array.from({ length: size }, () => Array(size));
  const square = (row, column, reach, isDark) => {
    for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) {
      if (rows[row + y] && column + x >= 0 && column + x < size) rows[row + y][column + x] = isDark(Math.max(Math.abs(x), Math.abs(y)));
    }
  };
  for (let i = 0; i < size; i++) rows[6][i] = rows[i][6] = i % 2 === 0;
  for (const [row, column] of [[3, 3], [3, size - 4], [size - 4, 3]]) square(row, column, 4, ring => ring !== 2 && ring !== 4);
  if (version > 1) square(size - 7, size - 7, 2, ring => ring !== 1);
  for (let i = 0; i < 15; i++) {
    const isDark = Boolean(FORMAT >> i & 1);
    rows[i < 6 ? i : i < 8 ? i + 1 : size - 15 + i][8] = isDark;
    rows[8][i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i] = isDark;
  }
  rows[size - 8][8] = true;

  const words = codewords(bytes, SIZES[version - 1]);
  let bit = 0;
  // Two columns at a time from the right, up and down in turn, passing over the upright timing line.
  for (let right = size - 1, isUp = true; right > 0; right -= 2, isUp = !isUp) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) for (const column of [right, right - 1]) {
      const row = isUp ? size - 1 - i : i;
      if (rows[row][column] !== undefined) continue;
      const isSet = Boolean(words[bit >> 3] >> (7 - (bit & 7)) & 1);
      rows[row][column] = isSet !== ((row + column) % 2 === 0);
      bit++;
    }
  }
  return rows;
}
