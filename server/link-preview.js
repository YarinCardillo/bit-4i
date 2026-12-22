// What a chat app shows when a link to this server is sent: the Open Graph tags of the page, and who asks for them.
import { getOffice } from '../src/shared/office.js';
import { STRINGS } from '../src/ui/strings.js';

// iMessage asks as facebookexternalhit and Twitterbot. A crawler not listed here is treated as a person.
const PREVIEW_BOT = /facebookexternalhit|Facebot|Twitterbot|WhatsApp\/|Slackbot|Slack-ImgProxy|TelegramBot|Discordbot|LinkedInBot|SkypeUriPreview|Applebot/i;
const INVITE_PATH = /^\/invit[eo]\//;
export const IMAGE = '/link-preview-mark.png'; // a new name when the picture changes: chat apps keep the old one by address
export const IMAGE_SIZE = { width: 1200, height: 630 };
/** Served to anyone, signed in or not: the icons, the preview images and the notices of the packages, by name. */
export const PUBLIC_FILES = {
  '/favicon.svg': 'image/svg+xml',
  '/favicon-32.png': 'image/png',
  '/apple-touch-icon.png': 'image/png',
  '/mail-mark.png': 'image/png',
  [IMAGE]: 'image/png',
  '/THIRD_PARTY_NOTICES.txt': 'text/plain; charset=utf-8'
};

export const isPreviewBot = userAgent => PREVIEW_BOT.test(userAgent ?? '');

/** Crawlers send no Accept-Language, so the office's own language is the default. */
export const previewLanguage = acceptLanguage => /^\s*en\b/i.test(acceptLanguage ?? '') ? 'en' : /^\s*it\b/i.test(acceptLanguage ?? '') ? 'it' : getOffice().language ?? 'en';

const escapeHtml = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * The page with its preview tags in the head. origin is the configured public origin; without one the tags that need
 * an absolute address are left out.
 * @param {string} html
 * @param {{ origin?: string, path: string, acceptLanguage?: string }} request
 */
export function withLinkTags(html, { origin, path, acceptLanguage }) {
  const lang = previewLanguage(acceptLanguage);
  // The viewer's gate is served for the map's own address under an internal name.
  const pathname = path.split('?')[0].replace(/^\/invite-needed$/, '/');
  const title = STRINGS[INVITE_PATH.test(pathname) ? 'linkInviteTitle' : 'linkSiteTitle'][lang], description = STRINGS.linkDescription[lang];
  const tags = [
    ['name', 'description', description],
    ['property', 'og:type', 'website'],
    ['property', 'og:site_name', getOffice().name],
    ['property', 'og:locale', lang === 'en' ? 'en_US' : 'it_IT'],
    ['property', 'og:title', title],
    ['property', 'og:description', description],
    ['name', 'twitter:card', 'summary_large_image'],
    ...(origin ? [
      ['property', 'og:url', origin + pathname],
      ['property', 'og:image', origin + IMAGE],
      ['property', 'og:image:width', IMAGE_SIZE.width],
      ['property', 'og:image:height', IMAGE_SIZE.height],
      ['property', 'og:image:alt', STRINGS.linkImageAlt[lang]]
    ] : [])
  ].map(([attribute, name, content]) => `<meta ${attribute}="${name}" content="${escapeHtml(content)}">`).join('\n');
  // The office's own words, for a page that never asks for the map (src/ui/strings.js reads them first of all).
  const { name, caption, language, strings, markUrl } = getOffice();
  const brand = JSON.stringify({ name, caption, language, strings, markUrl }).replace(/</g, '\\u003c');
  return html.replace('</head>', () => `${tags}\n<script type="application/json" id="office-brand">${brand}</script>\n</head>`);
}
