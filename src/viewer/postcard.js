// The agent's postcard: a short card of its day, built from the public card only, to copy or save as an image.
import { h } from '../ui/dom.js';
import { toast } from '../ui/toast.js';
import { text } from '../ui/strings.js';

/** How many of the day's lines fit a card; the newest are kept. */
export const POSTCARD_LINES = 5;
const IMAGE = { width: 720, pad: 48, scale: 2, lineHeight: 30, titleSize: 40, bodySize: 22 };
const SAVED_NAME = 'postcard.png';

/** The fields of a card that may leave the game. Nothing else (owner, connections) is read. */
export function postcardOf({ agentName, today, progress, streak }, { day, describeEvent, titleLabel }) {
  return { name: agentName, day, title: titleLabel, buzz: progress.buzz, streakDays: streak?.days ?? 0,
    lines: today.slice(-POSTCARD_LINES).map(describeEvent) };
}

/** The card as plain text, for the clipboard. */
export function postcardText({ name, day, title, buzz, streakDays, lines }, labels) {
  return [`${name}, ${day}`, title, ...lines, `${labels.buzz}: ${buzz}`, `${labels.streak}: ${streakDays}`].filter(Boolean).join('\n');
}

function wrap(context, words, maxWidth) {
  const rows = [];
  let row = '';
  for (const word of words.split(' ')) {
    if (row && context.measureText(row + ' ' + word).width > maxWidth) { rows.push(row); row = word; } else row = row ? row + ' ' + word : word;
  }
  return row ? [...rows, row] : rows;
}

/** Draw the card on a canvas in the page's own colours and fonts, and return it as a PNG. */
export function postcardImage(postcard, labels) {
  const style = getComputedStyle(document.documentElement);
  const font = getComputedStyle(document.body).fontFamily;
  const { width, pad, scale, lineHeight, titleSize, bodySize } = IMAGE;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  context.font = `${bodySize}px ${font}`;
  const body = postcard.lines.flatMap(line => wrap(context, line, width - 2 * pad));
  const facts = [`${labels.buzz}: ${postcard.buzz}`, `${labels.streak}: ${postcard.streakDays}`];
  const height = pad * 2 + titleSize + lineHeight * (2 + body.length + facts.length) + 32;
  canvas.width = width * scale;
  canvas.height = height * scale;
  context.scale(scale, scale);
  context.fillStyle = style.getPropertyValue('--canvas').trim() || '#0e1220';
  context.fillRect(0, 0, width, height);
  const ink = style.getPropertyValue('--ink').trim() || '#ededee';
  const quiet = style.getPropertyValue('--ink-2').trim() || '#c4c6d0';
  let y = pad + titleSize;
  context.fillStyle = ink;
  context.font = `600 ${titleSize}px ${font}`;
  context.fillText(postcard.name, pad, y);
  context.font = `${bodySize}px ${font}`;
  context.fillStyle = quiet;
  y += lineHeight + 8;
  context.fillText([postcard.day, postcard.title].filter(Boolean).join(', '), pad, y);
  context.fillStyle = ink;
  for (const row of body) context.fillText(row, pad, y += lineHeight + (row === body[0] ? 16 : 0));
  context.fillStyle = quiet;
  y += 16;
  for (const fact of facts) context.fillText(fact, pad, y += lineHeight);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Postcard image failed')), 'image/png'));
}

function download(blob) {
  const link = h('a', { href: URL.createObjectURL(blob), download: SAVED_NAME });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

/** The card on screen with its two actions. It settles in once; under reduced motion it is simply there. */
export function postcardView(postcard) {
  const labels = { buzz: text('buzz'), streak: text('streak') };
  const act = async run => { try { await run(); } catch (error) { console.warn('postcard', error); toast(text('postcardFailed')); } };
  return [
    h('article', { class: 'game-postcard' },
      h('h3', {}, postcard.name),
      h('span', { class: 'row-value' }, [postcard.day, postcard.title].filter(Boolean).join(', ')),
      postcard.lines.length ? h('div', { class: 'game-postcard-lines' }, postcard.lines.map(line => h('p', {}, line)))
        : h('span', { class: 'row-value' }, text('postcardQuiet')),
      h('div', { class: 'game-stat' }, h('span', {}, labels.buzz), h('span', {}, postcard.buzz)),
      h('div', { class: 'game-stat' }, h('span', {}, labels.streak), h('span', {}, postcard.streakDays))),
    h('div', { class: 'game-postcard-actions' },
      h('button', { class: 'btn', type: 'button', onClick: () => act(async () => {
        await navigator.clipboard.writeText(postcardText(postcard, labels));
        toast(text('copied'));
      }) }, text('postcardCopy')),
      h('button', { class: 'btn', type: 'button', onClick: () => act(async () => download(await postcardImage(postcard, labels))) }, text('postcardSave')))
  ];
}
