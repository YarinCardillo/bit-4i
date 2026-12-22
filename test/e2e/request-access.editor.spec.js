// The whole "Request access" chain: the form on the gate, the admin sees the request, Approve mails the link,
// the link signs the person in. The mail goes to a file (see test/support/fake-resend.js).
import { test, expect } from '@playwright/test';
import { joinWithInvite, startGameServer } from '../support/game-server.js';
import { office } from '../support/office.js';

const EMAIL = 'mara@firm.test';

test.use({ locale: 'en-US', extraHTTPHeaders: { authorization: '' } });

test('RequestAccess_FormToApprovedLink_SignsThePersonIn', async ({ page, context }) => {
  const server = await startGameServer();
  try {
    expect((await context.request.get(server.base + '/api/map')).status(), 'closed before the request').toBe(401);

    await page.goto(server.base + '/');
    await page.getByLabel('Work email').fill(EMAIL);
    await page.getByRole('button', { name: 'Send link' }).click();
    await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();

    const adminPage = await (await page.context().browser().newContext({ locale: 'en-US' })).newPage();
    await adminPage.goto(server.admin + '/admin');
    await adminPage.getByLabel('Administration token').fill(server.adminToken);
    await adminPage.getByRole('button', { name: 'Sign in' }).click();
    await expect(adminPage.getByText(EMAIL)).toBeVisible();
    await adminPage.getByRole('button', { name: 'Approve' }).click();

    await expect.poll(async () => (await server.mails()).length).toBe(1);
    const [mail] = await server.mails();
    expect(mail.to).toEqual([EMAIL]);
    expect(mail.subject, 'in the language of the page that asked').toBe(`Your ${office.name} request is approved`);
    const link = new RegExp(`${server.base}/invite/[\\w-]+`).exec(mail.text)?.[0];
    expect(link, 'the mail carries the invite link').toBeTruthy();

    await joinWithInvite(page, link, 'Mara Rossi');
    expect((await context.request.get(server.base + '/api/map')).status(), 'signed in after the link').toBe(200);
  } finally {
    await server.stop();
  }
});

test('SignInForm_AccountMadeFromAnInviteLink_ConfirmsItsAddressAndIsMailedItsSignInLink', async ({ page, browser }) => {
  const server = await startGameServer();
  try {
    await joinWithInvite(page, await server.createInviteLink(), 'Mara Rossi', EMAIL);
    const elsewhere = await (await browser.newContext({ locale: 'en-US' })).newPage();
    await expect.poll(async () => (await server.mails()).map(mail => [mail.to, mail.subject])).toEqual([[[EMAIL], `Confirm your address for ${office.name}`]]);
    await elsewhere.goto(/http\S+\/invite\/[\w-]+/.exec((await server.mails())[0].text)[0]);
    await expect(elsewhere.getByRole('heading', { name: 'Is this account yours?' })).toBeVisible();
    await expect(elsewhere.getByText('Mara Rossi')).toBeVisible();
    await expect(elsewhere.getByText(EMAIL)).toBeVisible();
    // Held on its way, so the page is still there: neither button can be pressed again.
    const answers = [], held = Promise.withResolvers();
    await elsewhere.route('**/invite/*', async route => { answers.push(route.request().postData()); await held.promise; await route.continue(); });
    await elsewhere.getByRole('button', { name: 'Yes, it is mine' }).click({ noWaitAfter: true });
    for (const name of ['Yes, it is mine', 'No, it is not mine']) await expect(elsewhere.getByRole('button', { name })).toBeDisabled();
    held.resolve();
    await expect(elsewhere.getByText('Address confirmed.')).toBeVisible();
    expect(answers).toEqual(['answer=yes']);
    for (const email of ['nobody@elsewhere.test', EMAIL]) {
      await elsewhere.goto(server.base + '/invite-needed');
      await elsewhere.getByLabel('Work email').fill(email);
      await elsewhere.getByRole('button', { name: 'Send link' }).click();
      await expect(elsewhere.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
    }
    await expect.poll(async () => (await server.mails()).map(mail => mail.to)).toEqual([[EMAIL], [EMAIL]]);
    expect((await server.mails())[1].subject).toBe(`Your ${office.name} sign-in link`);
  } finally {
    await server.stop();
  }
});

const GATE = {
  'en-US': { title: 'Log in', ask: 'Ask whoever runs this office for a link', send: 'Send link', invalid: 'Type a valid email address' },
  'it-IT': { title: 'Accedi', ask: 'Chiedi un link a chi gestisce questo ufficio', send: 'Invia link', invalid: 'Scrivi un indirizzo email valido' }
};

test('Gate_WithTheForm_ShowsItInBothLanguagesWithTheHoneypotHiddenAndTheServersError', async ({ browser }) => {
  const server = await startGameServer();
  try {
    for (const [locale, words] of Object.entries(GATE)) {
      const context = await browser.newContext({ locale });
      const page = await context.newPage();
      await page.goto(server.base + '/invite-needed');
      await expect(page.getByRole('button', { name: words.send })).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(words.title);
      await expect(page.getByText(words.ask)).toHaveCount(0);
      const honeypot = page.locator('input[name="website"]');
      await expect(honeypot).toHaveAttribute('tabindex', '-1');
      await expect(honeypot).toHaveAttribute('aria-hidden', 'true');
      expect((await honeypot.boundingBox()).width).toBeLessThanOrEqual(1);
      await expect(page.getByRole('alert')).toHaveCount(0);
      // The browser accepts an address without a dot, the server does not.
      await page.locator('input[name="email"]').fill('a@b');
      await page.getByRole('button', { name: words.send }).click();
      await expect(page.getByRole('alert')).toHaveText(words.invalid);
      await context.close();
    }
  } finally {
    await server.stop();
  }
});

test('Gate_WithoutTheForm_AsksForALinkInstead', async ({ page }) => {
  const server = await startGameServer();
  try {
    // The server here has an admin, so the page's data is rewritten to the no-admin answer.
    await page.route('**/invite-needed', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace('"hasForm":true', '"hasForm":false') });
    });
    await page.goto(server.base + '/invite-needed');
    await expect(page.getByText(GATE['en-US'].ask)).toBeVisible();
    await expect(page.locator('form')).toHaveCount(0);
  } finally {
    await server.stop();
  }
});

test('Gate_EnterInTheEmailField_ShowsTheConfirmation', async ({ browser }) => {
  const server = await startGameServer();
  try {
    const page = await (await browser.newContext({ locale: 'en-US' })).newPage();
    await page.goto(server.base + '/invite-needed');
    await page.getByLabel('Work email').fill(EMAIL);
    await page.getByLabel('Work email').press('Enter');
    await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
    await expect(page.getByText(`Request received for ${EMAIL}`)).toBeVisible();
    await expect(page.getByText('If you or a colleague already have access and a link can be sent now, it arrives in a few minutes.')).toBeVisible();
    await expect(page.getByRole('button', { name: /Send again/ })).toBeDisabled();
  } finally {
    await server.stop();
  }
});

for (const [name, size] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 800 }]]) {
  test(`Gate_${name}_SentPage_SendAgainSitsOneBlockGapBelowTheNoteAndAboveBack`, async ({ browser }) => {
    const server = await startGameServer();
    try {
      const page = await (await browser.newContext({ locale: 'en-US', viewport: size })).newPage();
      await page.goto(server.base + '/invite-needed');
      await page.getByLabel('Work email').fill(EMAIL);
      await page.getByLabel('Work email').press('Enter');
      const note = await page.getByText('If you or a colleague already have access').boundingBox();
      const again = await page.getByRole('button', { name: /Send again/ }).boundingBox();
      const back = await page.getByRole('button', { name: 'Back' }).boundingBox();
      expect(again.y - (note.y + note.height)).toBeCloseTo(24, 0);
      expect(back.y - (again.y + again.height)).toBeCloseTo(24, 0);
      expect(back.width).toBeGreaterThanOrEqual(44);
      const label = await page.getByRole('button', { name: 'Back' }).evaluate(el => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().left; });
      expect(label).toBeCloseTo(note.x, 0);
    } finally {
      await server.stop();
    }
  });
}
