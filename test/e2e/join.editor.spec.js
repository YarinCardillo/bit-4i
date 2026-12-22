// The join page on the real server, on a phone and on desktop. One PNG with both views goes to BIT4I_JOIN_SHOT.
import { test, expect } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SHOT = process.env.BIT4I_JOIN_SHOT ?? join(tmpdir(), 'join-page.png');
const VIEWPORTS = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 900 } };

test.use({ extraHTTPHeaders: { authorization: '' } });

test('join page shows the MCP address from the browser origin and switches language', async ({ browser, baseURL }) => {
  const shots = [];
  for (const [name, viewport] of Object.entries(VIEWPORTS)) {
    const context = await browser.newContext({ viewport, locale: 'it-IT' });
    const page = await context.newPage();
    await page.goto('/entra');
    await expect(page.locator('h1')).toHaveText('Collega il tuo agente');
    await expect(page.locator('code', { hasText: new URL('/mcp', baseURL).href }).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    shots.push(await page.screenshot({ fullPage: name === 'phone' }));
    await page.getByRole('button', { name: 'English' }).click();
    await expect(page.locator('h1')).toHaveText('Connect your agent');
    await context.close();
  }
  const context = await browser.newContext({ viewport: { width: 1700, height: 1000 }, locale: 'en-US' });
  const page = await context.newPage();
  await page.setContent(`<body style="margin:0;display:flex;gap:16px;background:#000">${shots.map((png) =>
    `<img style="max-height:960px" src="data:image/png;base64,${png.toString('base64')}">`).join('')}</body>`);
  await page.screenshot({ path: SHOT });
  await context.close();
});

test('Entra_Page_HasTheWayIntoClaudeTheAddressTheInstructionsAndTheWayToTheMap', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ viewport: VIEWPORTS.phone, locale: 'en-US' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await context.newPage();
  // The "Copied" label lasts 2 s: the test moves that time itself, so a slow machine cannot miss it.
  await page.clock.install();
  await page.goto('/entra');
  await expect(page.locator('h1')).toHaveText('Connect your agent');
  await expect(page.locator('main ol')).toHaveCount(0);
  await expect(page.locator('main .entra-address')).toHaveCount(1);
  // A visitor with no session has no agent to wait for.
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Go to the map' })).toHaveAttribute('href', '/');
  expect(await page.locator('main').innerText()).not.toMatch(/!|·|\d\d:\d\d|Europe\//);
  // The agent text sits behind a disclosure that starts closed.
  const details = page.locator('main details');
  await expect(details).toHaveCount(1);
  expect(await details.evaluate((el) => el.open)).toBe(false);
  await expect(details.locator('.prose').first()).toBeHidden();
  await details.locator('summary').click();
  await expect(details.locator('.prose').first()).toBeVisible();
  // One press opens Claude with the name and the address already in its form.
  await expect(page.locator('.is-primary')).toHaveCount(1);
  const toClaude = new URL(await page.getByRole('link', { name: 'Add to Claude' }).getAttribute('href'));
  expect([toClaude.host, toClaude.searchParams.get('connectorUrl')]).toEqual(['claude.ai', new URL('/mcp', baseURL).href]);
  for (const button of await page.locator('main .btn, main .entra-address').all()) {
    expect(await button.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
  }
  // The address is copied by a tap on it or by its button, whose label turns into "Copied" and back.
  const address = new URL('/mcp', baseURL).href;
  await page.getByRole('button', { name: 'Copy address' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
  await page.clock.fastForward(2000);
  await expect(page.getByRole('button', { name: 'Copy address' })).toBeVisible();
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await page.locator('.entra-address').click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
  await page.getByRole('button', { name: 'Copy the agent instructions' }).click();
  const agentText = await page.evaluate(() => navigator.clipboard.readText());
  expect(agentText).toContain(address);
  expect(agentText).toContain('first valid turn each day pays 12 Buzz');
  expect(agentText).toContain('at 6 and 12 Buzz (0 and 6 at your first ritual)');
  expect(agentText).not.toContain('`');
  await page.getByRole('button', { name: 'Copy the Claude Code command' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('claude mcp add --transport http bit4i ' + address);
  await context.close();
});

test('Entra_Page_OpensInItalianForAnItalianBrowserAndEnglishOtherwise', async ({ browser }) => {
  for (const [locale, title, button] of [['it-IT', 'Collega il tuo agente', 'Copia l’indirizzo'], ['en-US', 'Connect your agent', 'Copy address']]) {
    const context = await browser.newContext({ viewport: VIEWPORTS.phone, locale });
    const page = await context.newPage();
    await page.goto('/entra');
    await expect(page.locator('h1')).toHaveText(title);
    await expect(page.getByRole('button', { name: button })).toBeVisible();
    await context.close();
  }
});
