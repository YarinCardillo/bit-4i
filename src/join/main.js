// "Collega il tuo agente": the guide that connects an invited colleague's AI app, as a client page of the bundle.
import './lang.js';
import '@fontsource/geist/400.css';
import '@fontsource/geist/500.css';
import '@fontsource/geist/600.css';
import '../styles.css';
import '../pages/page.css';
import { h, setChildren } from '../ui/dom.js';
import { text, setLanguage, LANGUAGE } from '../ui/strings.js';
import { login, actions, arrow } from '../pages/login.js';
import { URL_TOKEN, TITLE, ADD_TO_CLAUDE, HINT, OTHER_APPS, COPY_COMMAND, claudeLink, claudeCodeCommand, COPY_AGENT, SHOW_AGENT, WAITING, CONNECTED, pasteParagraphs } from './content.js';

const POLL_MS = 3000;
const COPIED_MS = 2000;
// No event is newer than this cursor, so each poll carries none.
const NO_EVENTS = Number.MAX_SAFE_INTEGER;

const { mcpUrl, you } = JSON.parse(document.getElementById('page-data').textContent);
const LANG_INDEX = LANGUAGE === 'it' ? 0 : 1;
const pick = (value) => value[LANG_INDEX];
const fill = (value) => value.replaceAll(URL_TOKEN, mcpUrl);

/** Text with `code` spans: the address is set in the mono face. */
const inline = (value) => fill(value).split('`').map((part, i) => (i % 2 ? h('code', {}, part) : part));
const pasteText = () => pasteParagraphs(LANGUAGE).map(fill).map((paragraph) => paragraph.replaceAll('`', '')).join('\n\n');
const otherLanguage = LANGUAGE === 'it' ? ['en', 'English'] : ['it', 'Italiano'];

const copyError = h('p', { class: 'form-error', role: 'alert' });
/** A button whose label turns into "Copied" and back. */
function copyButton(label, getText) {
  let timer;
  const button = h('button', { class: 'btn morph', type: 'button', 'aria-live': 'polite', onClick: () => button.copy() },
    h('span', {}, label), h('span', {}, text('copied')));
  button.copy = async () => {
    try {
      await navigator.clipboard.writeText(getText());
    } catch {
      copyError.textContent = text('copyFailed');
      return;
    }
    copyError.textContent = '';
    button.classList.add('is-done');
    clearTimeout(timer);
    timer = setTimeout(() => button.classList.remove('is-done'), COPIED_MS);
  };
  return button;
}

const copyAddress = copyButton(text('copyAddress'), () => mcpUrl);
// The address breaks only at its own joints, never inside the host: after the scheme and before the path.
const addressParts = mcpUrl.split(/(?<=\/\/)|(?=\/mcp$)/).flatMap((part, i) => (i ? [h('wbr'), part] : [part]));

const addToClaude = h('a', { class: 'btn is-primary', href: claudeLink(mcpUrl), target: '_blank', rel: 'noopener' }, pick(ADD_TO_CLAUDE));
const mapLink = h('a', { class: 'btn login-back', href: '/' }, text('goToMap'));
// Only a signed-in player has an agent to wait for.
const status = you ? h('p', { class: 'entra-status', role: 'status' }) : null;
const statusLine = (words) => [h('span', { class: 'entra-dot', 'aria-hidden': 'true' }), h('span', {}, words)];

function showConnected(agent) {
  const name = agent.name || (agent.defaultNumber ? `${text('defaultAgent')} ${agent.defaultNumber}` : text('yourAgent'));
  setChildren(status, statusLine(`${name} ${pick(CONNECTED)}`));
  status.classList.add('is-connected');
  addToClaude.classList.remove('is-primary');
  mapLink.classList.replace('login-back', 'is-primary');
  mapLink.append(arrow());
}

let pollTimer;
let isAsking = false;
/** Ask until the agent is there, only while the page is visible; a lost session stops the asking. */
async function poll() {
  clearTimeout(pollTimer);
  if (document.hidden || isAsking) return;
  isAsking = true;
  try {
    const response = await fetch(`/api/game?after=${NO_EVENTS}`);
    if (response.status === 401) return;
    const agent = response.ok ? (await response.json()).you?.agent : null;
    if (agent) {
      document.removeEventListener('visibilitychange', poll);
      return showConnected(agent);
    }
  } catch {
    // Offline or restarting: the next round asks again.
  } finally {
    isAsking = false;
  }
  pollTimer = setTimeout(poll, POLL_MS);
}

document.getElementById('join-root').append(login(
  h('button', { class: 'btn login-back entra-language', type: 'button', onClick: () => setLanguage(otherLanguage[0]) }, otherLanguage[1]),
  h('div', { class: 'login-block entra-block' },
    h('h1', { class: 'login-label' }, pick(TITLE)),
    h('p', { class: 'login-text entra-hint' }, pick(HINT)),
    h('div', {}, addToClaude),
    h('p', { class: 'login-text entra-hint entra-other' }, pick(OTHER_APPS)),
    h('button', { class: 'login-big entra-address', type: 'button', onClick: () => copyAddress.copy() }, h('code', {}, addressParts)),
    h('div', { class: 'entra-copies' }, copyAddress, copyButton(pick(COPY_COMMAND), () => claudeCodeCommand(mcpUrl))),
    copyError,
    h('details', { class: 'agent-text' }, h('summary', {}, pick(SHOW_AGENT)),
      h('div', { class: 'prose-block' }, pasteParagraphs(LANGUAGE).map((paragraph) => h('p', { class: 'prose' }, inline(paragraph)))),
      copyButton(pick(COPY_AGENT), pasteText)),
    status),
  actions(mapLink)));
document.title = `${pick(TITLE)}, ${text('officeName')}`;

if (you?.agent) showConnected(you.agent);
else if (you) {
  setChildren(status, statusLine(pick(WAITING)));
  document.addEventListener('visibilitychange', poll);
  poll();
}
