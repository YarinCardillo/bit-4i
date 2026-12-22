import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMailSender } from '../../server/invite-mail.js';
import { office } from '../support/office.js';
import { setOffice } from '../../src/shared/office.js';

setOffice({ ...office, name: 'bit-4i', language: 'it' });

const CLOUDFLARE = { CLOUDFLARE_EMAIL_ACCOUNT_ID: 'acc', CLOUDFLARE_EMAIL_API_TOKEN: 'tok', BIT4I_MAIL_FROM: 'bit-4i <a@b.test>' };

test('MailSender_CloudflareSet_PostsTheItalianMailToTheAccountSendEndpoint', async () => {
  const calls = [];
  const send = createMailSender({ ...CLOUDFLARE, RESEND_API_KEY: 'k' }, async (url, init) => {
    calls.push({ url, init });
    return { ok: true, json: async () => ({ success: true, result: { delivered: ['x@y.test'], permanent_bounces: [], suppressed_recipients: [] } }) };
  });
  await send({ to: 'x@y.test', link: 'https://g/invite/T', kind: 'signIn' });
  assert.equal(calls[0].url, 'https://api.cloudflare.com/client/v4/accounts/acc/email/sending/send');
  assert.equal(calls[0].init.headers.authorization, 'Bearer tok');
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body.from, { address: 'a@b.test', name: 'bit-4i' });
  assert.equal(body.to, 'x@y.test');
  assert.match(body.subject, /link per entrare/);
  assert.ok(body.text.includes('https://g/invite/T'));
  assert.match(body.html, /<html lang="it">/);
});

test('MailSender_BareSenderAddress_IsSentWithoutAName', async () => {
  let body;
  const send = createMailSender({ ...CLOUDFLARE, BIT4I_MAIL_FROM: 'a@b.test' }, async (url, init) => {
    body = JSON.parse(init.body);
    return { ok: true, json: async () => ({ success: true, result: { delivered: ['x@y.test'], permanent_bounces: [], suppressed_recipients: [] } }) };
  });
  await send({ to: 'x@y.test', link: 'l' });
  assert.deepEqual(body.from, { address: 'a@b.test' });
});

test('MailSender_CloudflareRefusesOrDoesNotDeliver_Throws', async () => {
  const answering = answer => createMailSender(CLOUDFLARE, async () => answer);
  await assert.rejects(answering({ ok: false, status: 403, json: async () => ({ success: false }) })({ to: 'x@y.test', link: 'l' }), { status: 403 });
  await assert.rejects(answering({ ok: true, status: 200, json: async () => ({ success: true, result: { delivered: [], permanent_bounces: [], suppressed_recipients: ['x@y.test'] } }) })({ to: 'x@y.test', link: 'l' }), /not delivered/);
});

test('MailSender_NoCloudflare_FallsBackToResendOrNothing', async () => {
  const calls = [];
  const send = createMailSender({ RESEND_API_KEY: 'k', BIT4I_MAIL_FROM: 'a@b.test' }, async url => { calls.push(url); return { ok: true }; });
  await send({ to: 'x@y.test', link: 'l' });
  assert.equal(calls[0], 'https://api.resend.com/emails');
  assert.equal(createMailSender({ CLOUDFLARE_EMAIL_ACCOUNT_ID: 'acc', CLOUDFLARE_EMAIL_API_TOKEN: 'tok' }), undefined);
  assert.equal(createMailSender({}), undefined);
});

test('MailSender_Cloudflare_AskedInEnglish_SendsTheEnglishMail', async () => {
  let body;
  const send = createMailSender(CLOUDFLARE, async (url, init) => {
    body = JSON.parse(init.body);
    return { ok: true, json: async () => ({ success: true, result: { delivered: ['x@y.test'], permanent_bounces: [], suppressed_recipients: [] } }) };
  });
  await send({ to: 'x@y.test', link: 'https://g/invite/T', lang: 'en', kind: 'signIn' });
  assert.equal(body.subject, 'Your bit-4i sign-in link');
  assert.match(body.html, /<html lang="en">/);
  assert.ok(body.text.includes('Sign in to bit-4i:\nhttps://g/invite/T'));
});
