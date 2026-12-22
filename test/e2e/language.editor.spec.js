import { test, expect } from '@playwright/test';

const open = async page => { await page.goto('/?debug&draw=off'); };

test.describe('English browser', () => {
  test.use({ locale: 'en-US' });
  test('the page is in English and the View panel offers the language selector', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Display', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Display' })).toBeVisible();
    await expect(page.getByRole('radio', { name: 'EN' })).toHaveAttribute('aria-checked', 'true');
  });
});

test.describe('Italian browser', () => {
  test.use({ locale: 'it-IT' });
  test('the page is in Italian', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Vista', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Vista' })).toBeVisible();
    await expect(page.getByRole('radio', { name: 'IT' })).toHaveAttribute('aria-checked', 'true');
  });
});
