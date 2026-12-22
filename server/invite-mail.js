import { YELLOW } from '../src/brand/wordmark.js';
import { getOffice } from '../src/shared/office.js';
import { DEFAULT_INVITE_DAYS } from './invites.js';

const RESEND_URL = 'https://api.resend.com/emails';
const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4/accounts';
const COPY = {
  it: {
    button: 'Entra in {office}',
    fallback: 'Se il pulsante non funziona, copia questo link:',
    ignore: "Se non l'hai chiesto tu, ignora questa email"
  },
  en: {
    button: 'Sign in to {office}',
    fallback: 'If the button does not work, copy this link:',
    ignore: 'If you did not ask for it, ignore this email'
  }
};
const MAILS = {
  approved: {
    it: { subject: 'La tua richiesta per {office} è approvata', line: 'La tua richiesta è approvata', note: "Dopo l'accesso trovi i passaggi per collegare il tuo agente.", expiry: `Il link vale ${DEFAULT_INVITE_DAYS} giorni e funziona una volta sola` },
    en: { subject: 'Your {office} request is approved', line: 'Your request is approved', note: 'After you sign in you will find the steps to connect your agent.', expiry: `The link is valid for ${DEFAULT_INVITE_DAYS} days and works once` }
  },
  welcome: {
    it: { subject: 'Il tuo link per entrare in {office}', line: 'Ecco il link per entrare', note: "Dopo l'accesso trovi i passaggi per collegare il tuo agente.", expiry: `Il link vale ${DEFAULT_INVITE_DAYS} giorni e funziona una volta sola` },
    en: { subject: 'Your {office} sign-in link', line: 'Here is your sign-in link', note: 'After you sign in you will find the steps to connect your agent.', expiry: `The link is valid for ${DEFAULT_INVITE_DAYS} days and works once` }
  },
  signIn: {
    it: { subject: 'Il tuo link per entrare in {office}', line: 'Ecco il link per entrare', expiry: 'Il link vale 15 minuti e funziona una volta sola' },
    en: { subject: 'Your {office} sign-in link', line: 'Here is your sign-in link', expiry: 'The link is valid for 15 minutes and works once' }
  },
  confirm: {
    it: { subject: 'Conferma il tuo indirizzo per {office}', line: 'Questo account è tuo?', note: 'Qualcuno è entrato in {office} scrivendo questo indirizzo. Apri il link e rispondi: fino ad allora qui non arrivano link per entrare.', button: 'Rispondi', ignore: 'Se non sei tu rispondi di no: il tuo indirizzo torna libero', expiry: `Il link vale ${DEFAULT_INVITE_DAYS} giorni e non fa entrare nessuno` },
    en: { subject: 'Confirm your address for {office}', line: 'Is this account yours?', note: 'Somebody joined {office} and typed this address. Open the link and answer: until then no sign-in link comes here.', button: 'Answer', ignore: 'If it was not you, answer no: your address is free again', expiry: `The link is valid for ${DEFAULT_INVITE_DAYS} days and signs nobody in` }
  }
};

/** The language of a mail: the one asked, else the office's own, a missing value included. */
export const mailLanguage = value => value === 'en' || value === 'it' ? value : getOffice().language ?? 'en';

/** A mail's words with the office's name where they say {office}. */
const named = /** @param {Record<string, any>} words @returns {any} */ words => Object.fromEntries(Object.entries(words).map(([key, value]) => [key, typeof value === 'string' ? value.replaceAll('{office}', getOffice().name) : value]));

// The default mail is light, so a client that ignores prefers-color-scheme (Gmail on the web) still reads right. The dark
// version is the app's tokens (src/styles.css), switched on by the style block; most clients drop stylesheets, so the
// light values go inline and the dark ones carry !important.
const LIGHT = { bg: '#ffffff', ink: '#111113', ink2: '#4a4c55', primary: '#111113', onPrimary: '#ffffff' };
const DARK = { bg: '#000000', ink: '#ededee', ink2: '#c4c6d0', primary: '#d1d1d6', onPrimary: '#000000' };
const MARK_BG = '#000000'; // the mark's own black plate in both versions, as in the READMEs' light title
const MARK_WIDTH = 240; // CSS px; the file is twice that
const MARK_PATH = '/mail-mark.png';
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
const DARK_STYLE = `@media (prefers-color-scheme: dark) {
.bg { background-color: ${DARK.bg} !important; }
.ink { color: ${DARK.ink} !important; }
.ink2 { color: ${DARK.ink2} !important; }
.primary { background-color: ${DARK.primary} !important; }
.on-primary { color: ${DARK.onPrimary} !important; }
}`;

const escapeHtml = value => value.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** The mark as the image the login page's drawing is rendered to (scripts/mail-mark.mjs), served from the link's own origin. */
function markHtml(link) {
  const src = URL.canParse(link) ? new URL(MARK_PATH, link).href : '';
  // Blocked images leave the alt text, in the mark's yellow on its black plate.
  return `<img${src ? ` src="${escapeHtml(src)}"` : ''} width="${MARK_WIDTH}" style="display:block;width:${MARK_WIDTH}px;max-width:100%;height:auto;border:0;font-family:${FONT};font-size:28px;line-height:34px;color:${YELLOW}" alt="${escapeHtml(getOffice().name)}">`;
}

function mailHtml(lang, mail, link) {
  const { subject, line, note, expiry, button, fallback, ignore } = { ...named(COPY[lang]), ...mail };
  const href = escapeHtml(link);
  const cell = (padding, style, content, tone = 'ink2') => `<tr><td class="bg ${tone}" bgcolor="${LIGHT.bg}" style="padding:${padding};background-color:${LIGHT.bg};font-family:${FONT};${style}">${content}</td></tr>`;
  const title = `font-size:28px;line-height:34px;font-weight:500;color:${LIGHT.ink}`;
  const muted = `font-size:13px;line-height:18px;color:${LIGHT.ink2}`;
  const body = `font-size:15px;line-height:22px;color:${LIGHT.ink2}`;
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<style>${DARK_STYLE}</style>
<title>${subject}</title>
</head>
<body class="bg" bgcolor="${LIGHT.bg}" style="margin:0;padding:0;background-color:${LIGHT.bg};color-scheme:light dark">
<table ${TABLE} width="100%" class="bg" bgcolor="${LIGHT.bg}" style="background-color:${LIGHT.bg}"><tr><td align="center" class="bg" bgcolor="${LIGHT.bg}" style="background-color:${LIGHT.bg}">
<table ${TABLE} width="100%" style="width:100%;max-width:480px;text-align:left">
<tr><td bgcolor="${MARK_BG}" style="padding:40px 24px;background-color:${MARK_BG}">${markHtml(link)}</td></tr>
${cell(note ? '32px 24px 8px' : '32px 24px 24px', title, line, 'ink')}
${note ? cell('0 24px 24px', body, note) : ''}
${cell('0 24px 16px', '', `<table ${TABLE}><tr><td class="primary" height="44" bgcolor="${LIGHT.primary}" style="height:44px;border-radius:12px;background-color:${LIGHT.primary}"><a class="on-primary" href="${href}" style="display:block;padding:0 24px;font-family:${FONT};font-size:16px;line-height:44px;font-weight:500;color:${LIGHT.onPrimary};text-decoration:none">${button}</a></td></tr></table>`)}
${cell('0 24px 48px', muted, expiry)}
${cell('0 24px 16px', muted, `${fallback}<br><a class="ink2" href="${href}" style="color:${LIGHT.ink2};word-break:break-all">${href}</a>`)}
${cell('0 24px 40px', muted, ignore)}
</table>
</td></tr></table>
</body>
</html>`;
}

function mailText(lang, mail, link) {
  const { line, note, expiry, button, ignore } = { ...named(COPY[lang]), ...mail };
  return `${line}\n\n${note ? `${note}\n\n` : ''}${button}:\n${link}\n\n${expiry}\n\n${ignore}\n`;
}

/**
 * The sender of the "access approved" and sign-in emails through Resend, or undefined when the key or the sender address is not set.
 * It returns send({ to, link, lang, kind }), which throws when Resend refuses; the caller then shows the link by hand.
 */
export function createResendSender(env, fetchFn = fetch) {
  const { RESEND_API_KEY: apiKey, BIT4I_MAIL_FROM: from } = env;
  if (!apiKey || !from) return undefined;
  return async ({ to, link, lang, kind = 'approved' }) => {
    const language = mailLanguage(lang), mail = named(MAILS[kind][language]);
    const res = await fetchFn(RESEND_URL, { method: 'POST', headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject: mail.subject, html: mailHtml(language, mail, link), text: mailText(language, mail, link) }) });
    if (!res.ok) {
      // Only the status and Resend's error name leave this function: the body could echo request details.
      const resendName = await res.json().then(body => typeof body?.name === 'string' ? body.name.slice(0, 64) : undefined, () => undefined);
      throw Object.assign(new Error('Resend answered ' + res.status), { status: res.status, resendName });
    }
  };
}

/**
 * The mail sender: Cloudflare Email Service when its account and token are set, else Resend, else undefined (Approve shows the link by hand).
 * Both take BIT4I_MAIL_FROM, as `address` or `Name <address>`.
 */
export function createMailSender(env, fetchFn = fetch) {
  return createCloudflareSender(env, fetchFn) ?? createResendSender(env, fetchFn);
}

function createCloudflareSender(env, fetchFn) {
  const { CLOUDFLARE_EMAIL_ACCOUNT_ID: account, CLOUDFLARE_EMAIL_API_TOKEN: token, BIT4I_MAIL_FROM: from } = env;
  if (!account || !token || !from) return undefined;
  const [, name, address] = /^\s*(?:(.*?)\s*<([^>]+)>|(.+?))\s*$/.exec(from).map(part => part?.trim());
  const sender = name ? { address, name } : { address: address ?? from.trim() };
  return async ({ to, link, lang, kind = 'approved' }) => {
    const language = mailLanguage(lang), mail = named(MAILS[kind][language]);
    const res = await fetchFn(`${CLOUDFLARE_API}/${encodeURIComponent(account)}/email/sending/send`, { method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ to, from: sender, subject: mail.subject, html: mailHtml(language, mail, link), text: mailText(language, mail, link) }) });
    // Only the status leaves this function: the body could echo request details.
    if (!res.ok) throw Object.assign(new Error('Cloudflare mail answered ' + res.status), { status: res.status });
    const result = await res.json().then(body => body?.success ? body.result : undefined, () => undefined);
    if (!result?.delivered?.length && !result?.queued?.length) throw Object.assign(new Error('Cloudflare mail not delivered'), { status: res.status });
  };
}
