// The sign-in pages: the mark repeated in bands behind the form, quiet behind its text, and the button under the form.
// The button sits under the form, on its left edge. The block rises over the keyboard only when it would cover the button.
import { test, expect } from '@playwright/test';
import { startGameServer } from '../support/game-server.js';
import { office } from '../support/office.js';

const PHONE = { width: 390, height: 844 };
const CLEARANCE = 12;
const OVERLAP_FREE = ['.login-label', '.login-input', '.login-hint'];

test.use({ locale: 'en-US', viewport: PHONE, extraHTTPHeaders: { authorization: '' } });

let server;
test.beforeAll(async () => { server = await startGameServer(); });
test.afterAll(async () => { await server.stop(); });

/** Desktop Chromium has no on-screen keyboard: the page gets the visual viewport Safari reports with one open. */
const openKeyboard = (page, height, offsetTop) => page.addInitScript(([h, top]) => {
  Object.defineProperty(window.visualViewport, 'height', { get: () => h });
  Object.defineProperty(window.visualViewport, 'offsetTop', { get: () => top });
  addEventListener('load', () => window.visualViewport.dispatchEvent(new Event('resize')));
}, [height, offsetTop]);

const boxOf = async (locator) => {
  const box = await locator.boundingBox();
  return { ...box, bottom: box.y + box.height };
};
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.bottom && b.y < a.bottom;
const lift = (page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--form-lift').trim());

for (const height of [390, 340]) {
  for (const offsetTop of [0, 120]) {
    for (const path of ['/invite-needed', 'invite']) {
      test(`SendButton_Keyboard${height}At${offsetTop}On${path === 'invite' ? 'Invite' : 'Request'}_StaysAboveTheKeyboardUnderTheForm`, async ({ page }) => {
        await openKeyboard(page, height, offsetTop);
        await page.goto(path === 'invite' ? await server.createInviteLink() : server.base + path);
        await expect(page.locator('.login-input').first()).toBeFocused();
        const button = page.locator('button[type="submit"]');
        await expect.poll(async () => (await boxOf(button)).bottom).toBeLessThanOrEqual(offsetTop + height - CLEARANCE + 1);
        await page.waitForTimeout(400); // the lift's transition
        const box = await boxOf(button);
        const parts = await Promise.all((await page.locator(OVERLAP_FREE.join(',')).all()).map(boxOf));
        for (const [i, part] of parts.entries()) expect(overlaps(box, part), `part ${i} under the button`).toBe(false);
        // The focused field and its label are in the visible part of the screen, above the button.
        for (const part of parts.slice(0, 2)) {
          expect(part.y).toBeGreaterThanOrEqual(offsetTop);
          expect(part.bottom).toBeLessThanOrEqual(box.y);
        }
      });
    }
  }
}

test('SendButton_NoKeyboard_SitsUnderTheFormOnItsLeftEdge', async ({ page }) => {
  await page.goto(server.base + '/invite-needed');
  const button = await boxOf(page.locator('button[type="submit"]'));
  const field = await boxOf(page.locator('.login-input'));
  const hint = await boxOf(page.locator('.login-hint'));
  expect(button.x).toBe(field.x);
  expect(button.y - hint.bottom).toBe(24);
});

test('Keyboard_FieldLetsGo_TheBlockReturnsAtOnce', async ({ page }) => {
  await openKeyboard(page, 340, 0);
  await page.goto(server.base + '/invite-needed');
  await expect.poll(() => lift(page)).not.toBe('0px');
  await page.locator('.login-input').blur();
  expect(await lift(page)).toBe('0px');
});

test('Type_OnThePhone_IsLargeEnoughToRead', async ({ page }) => {
  await page.goto(server.base + '/invite-needed');
  await expect(page.locator('.login-label')).toHaveCSS('font-size', '22px');
  await expect(page.locator('.login-hint')).toHaveCSS('font-size', '19px');
  await expect(page.locator('.login-input')).toHaveCSS('font-size', '36px');
});

test('DeadEnd_InvalidLink_HasTheBandsAndTheWayToTheMapUnderTheSentence', async ({ page }) => {
  await page.goto(server.base + '/invito/not-a-real-token');
  await expect(page.locator('.mark-field canvas')).toBeVisible();
  const sentence = page.locator('.login-question');
  await expect(sentence).toHaveText('This link is not valid. Ask whoever invited you for a new one');
  const link = page.getByRole('link', { name: 'Go to the map' });
  await expect(link).toHaveAttribute('href', '/');
  const [text, way] = [await boxOf(sentence), await boxOf(link)];
  expect(way.x).toBe(text.x);
  expect(way.y).toBeGreaterThan(text.bottom);
});

test('Arrow_Hover_SlidesTheArrowThrough', async ({ page }) => {
  await page.goto(server.base + '/invite-needed');
  const arrows = page.locator('button[type="submit"] .btn-arrow > span');
  await expect(arrows.nth(0)).toHaveCSS('transform', 'none');
  await page.locator('button[type="submit"]').hover();
  await expect(arrows.nth(1)).toHaveCSS('transform', 'none');
  await expect(arrows.nth(0)).not.toHaveCSS('transform', 'none');
});

const picture = (page) => page.locator('.mark-field canvas').evaluate((canvas) => canvas.toDataURL());

for (const [width, height] of [[390, 844], [1280, 800]]) {
  test(`MarkField_At${width}_CoversThePageDimmedAndKeepsMoving`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(server.base + '/invite-needed');
    const field = page.locator('.mark-field');
    await expect(field).toHaveAccessibleName(office.name);
    await expect(field).toHaveCSS('opacity', '0.36');
    // Quiet behind the text: the centre of the quiet area falls inside the line of the field's placeholder.
    const input = await boxOf(page.locator('.login-input'));
    const calmX = parseFloat(await field.evaluate((el) => el.style.getPropertyValue('--calm-x')));
    expect(calmX).toBeGreaterThan(input.x);
    expect(calmX).toBeLessThan(input.x + Math.min(input.width, width / 2));
    await expect(page.locator('.login-mark')).toHaveCount(0);
    const box = await boxOf(field.locator('canvas'));
    expect([box.x, box.y, box.width, box.height]).toEqual([0, 0, width, height]);
    const first = await picture(page);
    await expect.poll(() => picture(page)).not.toBe(first);
    // The form is in front, at its full ink.
    await expect(page.locator('.login-input')).toHaveCSS('color', 'rgb(237, 237, 238)');
    await expect(page.locator('.login-input')).toHaveCSS('opacity', '1');
    const button = page.locator('button[type="submit"]');
    expect(await button.evaluate((el) => {
      const { x, y, width: w, height: h } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x + w / 2, y + h / 2));
    })).toBe(true);
  });
}

test('MarkField_ReducedMotion_IsStill', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(server.base + '/invite-needed');
  await expect(page.locator('.mark-field canvas')).toBeVisible();
  const first = await picture(page);
  await page.waitForTimeout(1500);
  expect(await picture(page)).toBe(first);
});

test('MarkField_Join_HasTheSameBackground', async ({ page }) => {
  await page.goto(server.base + '/entra');
  await expect(page.locator('.mark-field canvas')).toBeVisible();
});
