// Preloaded into a test server (node --import): the "access approved" mail goes to a file instead of Resend.
import { appendFileSync } from 'node:fs';

const RESEND_URL = 'https://api.resend.com/emails';
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url) !== RESEND_URL) return realFetch(url, init);
  appendFileSync(process.env.BIT4I_FAKE_MAIL_FILE, init.body + '\n');
  return new Response('{}', { status: 200 });
};
