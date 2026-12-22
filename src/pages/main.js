// The server's small pages as client pages of the bundle: the invite, the request for access, the sign-in and consent steps.
// The server sends this shell and the page's data as a JSON block; every control is the app's own, at the sheet's measures.
import '@fontsource/geist/400.css';
import '@fontsource/geist/500.css';
import '@fontsource/geist/600.css';
import '../styles.css';
import './page.css';
import { h } from '../ui/dom.js';
import { text, LANGUAGE } from '../ui/strings.js';
import { login, actions, arrow } from './login.js';
import { rideKeyboard } from './keyboard.js';

const data = JSON.parse(document.getElementById('page-data').textContent);
// The instance's own wording (sign-in pages) comes with both languages; the rest is the app's table.
const say = (key) => data.labels?.[key]?.[LANGUAGE] ?? text(key);

const error = (content) => h('p', { class: 'form-error', role: 'alert' }, content);

const title = (content) => h('h1', { class: 'visually-hidden' }, content);
const bigField = (label, attributes) => [
  h('label', { class: 'login-label', for: `login-${attributes.name}` }, label),
  h('input', { class: 'login-input', id: `login-${attributes.name}`, ...attributes })];
const emailField = (label, value) => bigField(label, { type: 'email', name: 'email', value, placeholder: text('emailPlaceholder'), maxlength: '254', required: true, autocomplete: 'email', spellcheck: 'false' });
const sendButton = (label) => h('button', { class: 'btn is-primary', type: 'submit' }, label, arrow());
/** For forms the browser posts itself: from the submit on the buttons wait, so one press is one request. */
function onePress(...buttons) {
  const setDisabled = (isDisabled) => () => { for (const button of buttons) button.disabled = isDisabled; };
  addEventListener('pageshow', setDisabled(false));
  return setDisabled(true);
}
function postingForm(attributes, fields, label) {
  const button = sendButton(label);
  return h('form', { class: 'login-block', method: 'post', ...attributes, onSubmit: onePress(button) }, fields, actions(button));
}

/** The request for a link: posted from the page, so the answer replaces the form where it stands. */
function gatePage() {
  if (!data.hasForm) return login(h('div', { class: 'login-block' }, title(text('gateTitle')), h('p', { class: 'login-text' }, text('needInviteAsk'))));
  const block = h('div', { class: 'login-slot' });
  let timer;
  /** Returns the key of what went wrong, or nothing. */
  async function post(email, website = '') {
    try {
      const response = await fetch('/request-access', { method: 'POST', body: new URLSearchParams({ email, website, lang: LANGUAGE }) });
      if (!response.ok) return response.status === 400 ? 'requestInvalid' : 'adminFailed';
    } catch { return 'adminFailed'; }
  }
  function ask(email = '', errorKey) {
    clearInterval(timer);
    const button = sendButton(text('requestSend'));
    const alert = error(errorKey ? text(errorKey) : '');
    // A field only a bot fills: out of sight, out of the tab order.
    const trap = h('input', { class: 'visually-hidden', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' });
    const form = h('form', { class: 'login-block', method: 'post', action: '/request-access', onSubmit: async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      const address = form.elements.email.value.trim();
      const failed = await post(address, trap.value);
      button.disabled = false;
      if (failed) alert.textContent = text(failed); else sent(address);
    } }, title(text('gateTitle')), data.forAgent ? h('p', { class: 'login-question' }, text('gateForAgent')) : null, emailField(text(data.isOpen ? 'openEmail' : 'requestEmail'), email), h('p', { class: 'login-hint' }, text(data.isOpen ? 'openEmailHint' : 'emailHint')), alert, trap, actions(button));
    block.replaceChildren(form);
    form.elements.email.focus();
  }
  function sent(email) {
    const again = h('button', { class: 'btn login-again', type: 'button' });
    const alert = error('');
    // The server mails one link per address in this window; the button says how long is left of it.
    function wait() {
      const until = Date.now() + data.resendSeconds * 1000;
      const tick = () => {
        const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
        again.disabled = left > 0;
        again.textContent = left ? `${text('sendAgainIn')} ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : text('sendAgain');
        if (!left) clearInterval(timer);
      };
      clearInterval(timer);
      timer = setInterval(tick, 1000);
      tick();
    }
    again.addEventListener('click', async () => {
      again.disabled = true;
      const failed = await post(email);
      alert.textContent = failed ? text(failed) : '';
      if (failed) again.disabled = false; else wait();
    });
    const heading = h('h1', { class: 'login-big', tabindex: '-1' }, text('checkInbox'));
    block.replaceChildren(h('div', { class: 'login-block' },
      h('p', { class: 'login-label' }, `${text('linkSentTo')} `, h('strong', {}, email)), heading, h('p', { class: 'login-hint' }, text(data.isOpen ? 'openSentNote' : 'sentNote')), actions(again), alert,
      actions(h('button', { class: 'btn login-back', type: 'button', onClick: () => ask(email) }, text('back')))));
    wait();
    heading.focus();
  }
  ask('', data.hasError ? 'requestInvalid' : undefined);
  return login(block);
}

/** A renewal has nothing to type: who is coming back, and the agent that waits for them. */
function welcomeBack() {
  const { name, defaultNumber } = data.agent ?? {};
  const agentName = name || (defaultNumber && `${text('defaultAgent')} ${defaultNumber}`);
  return [h('h1', { class: 'login-big' }, `${text('welcomeBack')}, ${data.name}`),
    agentName ? h('p', { class: 'login-text' }, `${text('yourAgent')}: ${agentName}`) : null];
}

/** The office screen's sign-in: one field for the short code, nothing else. */
const tvCodePage = () => login(postingForm({ action: '/tv' }, [
  title(text('tvCodeTitle')),
  bigField(text('tvCodeLabel'), { name: 'code', class: 'login-input tv-code-input', placeholder: 'XXXX-XXXX', maxlength: '16', required: true, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' }),
  data.hasError ? error(text('tvCodeWrong')) : null], text('signIn')));

/** The owner of an address somebody typed says whether that account is theirs. */
function addressPage() {
  const answers = ['yes', 'no'];
  const buttons = answers.map((value) => h('button', { class: value === 'yes' ? 'btn is-primary' : 'btn', type: 'submit' }, text(value === 'yes' ? 'addressYes' : 'addressNo')));
  const onSubmit = onePress(...buttons);
  return login(h('div', { class: 'login-block' }, h('h1', { class: 'login-question' }, text('addressTitle')),
    h('p', { class: 'login-hint' }, `${text('addressName')}: `, h('strong', {}, data.name)),
    h('p', { class: 'login-hint' }, 'Email: ', h('strong', {}, data.email)),
    actions(...answers.map((value, i) => h('form', { method: 'post', action: data.action, onSubmit }, h('input', { type: 'hidden', name: 'answer', value }), buttons[i])))));
}

const DEAD_ENDS = new Set(['invalid', 'pageNotFound', 'addressConfirmed', 'addressReleased']);

const PAGES = {
  invite: () => login(postingForm({ action: data.action }, data.isRenewal ? welcomeBack() : [
    title(text('inviteTitle')),
    data.errorKey ? error(text(data.errorKey)) : null,
    bigField(text('inviteName'), { name: 'name', value: data.name ?? '', placeholder: 'Mara Rossi', maxlength: '24', required: true, autocomplete: 'nickname' }),
    data.isNamePublic ? h('p', { class: 'login-hint' }, text('invitePublicName')) : null,
    data.askEmail ? [emailField(text('requestEmail'), data.email ?? ''), h('input', { type: 'hidden', name: 'lang', value: LANGUAGE }), h('p', { class: 'login-hint' }, text(data.hasMail ? 'inviteEmailHint' : 'inviteEmailNoMailHint'))] : null],
  text(data.isRenewal ? 'signIn' : 'inviteJoin'))),
  // A dead end names its way on: the map, whose gate holds the request for access when the human has no session.
  message: () => login(h('div', { class: 'login-block' }, title(text('officeName')), h('p', { class: 'login-question' }, text(data.key)),
    DEAD_ENDS.has(data.key) ? actions(h('a', { class: 'btn is-primary', href: '/' }, text('goToMap'), arrow())) : null)),
  gate: gatePage,
  address: addressPage,
  tvCode: tvCodePage,
  email: () => login(postingForm({ action: '/login' }, [title(text('officeName')), emailField(say('email'), '')], say('send'))),
  consent: () => login(postingForm(data.action ? { action: data.action } : {}, [
    h('h1', { class: 'login-question' }, say('consent')),
    // The origin is where the browser will be sent: it stands alone and carries the weight. The client names itself,
    // so its name goes on a line of its own, where a name written to look like an address cannot read as part of it.
    h('p', { class: 'login-hint' }, h('strong', { class: 'consent-destination' }, data.destination)),
    data.clientName ? h('p', { class: 'login-hint consent-client' }, data.clientName) : null,
    h('p', { class: 'login-hint consent-warn' }, say('warn')),
    data.flow ? h('input', { type: 'hidden', name: 'flow', value: data.flow }) : null,
    bigField(say('agentName'), { name: 'name', value: data.name ?? data.suggest?.[LANGUAGE] ?? '', maxlength: '24', autocomplete: 'off' }),
    data.nameError ? error(text('nameRefused')) : null],
  say('allow'))),
  text: () => login(h('div', { class: 'login-block' }, h('h1', { class: 'login-question' }, say(data.key))))
};

// Browsers match :focus-visible on a clicked text field too, so the field's ring waits for Tab.
addEventListener('keydown', (e) => { if (e.key === 'Tab') document.documentElement.classList.add('is-tabbing'); });
addEventListener('pointerdown', () => document.documentElement.classList.remove('is-tabbing'));

// The first frame is drawn in Geist: shown in the fallback and swapped later, every line moves and resizes.
// On a slow network the page waits for the font at most FONT_WAIT_MS, then draws with what it has.
const FONT_WAIT_MS = 1500;
function mount() {
  document.getElementById('page-root').append(PAGES[data.page]());
  // The caret is in the first field on open, ready to type.
  /** @type {HTMLInputElement | null} */ (document.querySelector('.login-input'))?.focus();
  rideKeyboard();
}
Promise.race([
  Promise.all(['400 1em Geist', '500 1em Geist'].map((font) => document.fonts.load(font))),
  new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS))
]).catch(() => {}).then(mount);
document.title = text('officeName');
