// The map editor speaks the browser's language: Italian for an Italian browser, English otherwise.
import { test, expect } from '@playwright/test';

const LOADING_LEAVES_MS = 60000;
const PHONE = { width: 390, height: 844 };

const WORDS = {
  'it-IT': {
    tabs: ['Guarda', 'Modifica', 'Commenti'], saved: 'Salvato', undo: 'Annulla', add: 'Aggiungi', properties: 'Proprietà', duplicate: 'Duplica',
    remove: 'Elimina', two: '2 oggetti', oneByOne: 'Uno per uno', category: 'Arredo', desk: 'Scrivania', comments: 'Commenti', emptyList: 'Nessun commento aperto', oneReply: /1 risposta, ultima di Team 1/, position: 'Posizione', width: 'Larghezza'
  },
  'en-US': {
    tabs: ['View', 'Edit', 'Comments'], saved: 'Saved', undo: 'Undo', add: 'Add', properties: 'Properties', duplicate: 'Duplicate',
    remove: 'Delete', two: '2 objects', oneByOne: 'One by one', category: 'Furniture', desk: 'Desk', comments: 'Comments', emptyList: 'No open comments', oneReply: /1 reply, last from Team 1/, position: 'Position', width: 'Width'
  }
};

async function openEditor(page) {
  await page.goto('/?debug&draw=off');
  await page.waitForFunction(() => window.__dbg?.editor, null, { polling: 100 });
  await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: LOADING_LEAVES_MS });
}

const bottomBar = (page) => page.locator('.bottom-bar');

for (const [locale, words] of Object.entries(WORDS)) {
  test.describe(locale, () => {
    test.use({ locale, viewport: PHONE });

    test(`Editor_${locale}_ShowsItsMainLabelsInThatLanguage`, async ({ page, request }) => {
      await request.post('/api/history/0/restore', { data: { author: 'claude' } });
      await openEditor(page);
      await expect(page.getByRole('status').filter({ hasText: words.saved })).toBeVisible();
      await expect(page.getByRole('button', { name: words.undo, exact: true })).toBeVisible();
      for (const tab of words.tabs) await expect(bottomBar(page).getByRole('button', { name: tab, exact: true })).toBeVisible();

      await bottomBar(page).getByRole('button', { name: words.tabs[1], exact: true }).click();
      await page.getByRole('button', { name: words.add, exact: true }).click();
      const catalogue = page.locator('[data-sheet="catalogue"]');
      await expect(catalogue.getByRole('heading', { name: words.add })).toBeVisible();
      await expect(catalogue.locator('.group-label', { hasText: words.category })).toBeVisible();
      await expect(catalogue.locator('[data-kind="desk"]:not([data-model])')).toHaveText(words.desk);
      await expect(page.locator('html')).toHaveAttribute('lang', locale.slice(0, 2));

      // A block added from here gets its default label in the shown language; its stored category stays as saved.
      await catalogue.locator('[data-kind="desk"]:not([data-model])').click();
      const added = await page.evaluate(() => {
        const { selection, store } = window.__dbg.editor;
        const entry = store.entry(selection.ids[0]);
        return { label: entry.label, kind: entry.kind };
      });
      expect(added).toEqual({ label: expect.stringMatching(new RegExp(`^${words.desk} \\d+$`)), kind: 'desk' });

      await bottomBar(page).getByRole('button', { name: words.properties, exact: true }).click();
      const sheet = page.locator('[data-sheet="inspector"]');
      await expect(sheet.getByRole('heading', { name: added.label })).toBeVisible();
      await expect(sheet.locator('.group-label', { hasText: words.position })).toBeVisible();
      await expect(sheet.getByRole('textbox', { name: words.width })).toBeVisible();
      await expect(sheet.getByRole('button', { name: words.duplicate })).toBeVisible();
      await expect(sheet.getByRole('button', { name: words.remove })).toBeVisible();

      await page.evaluate(() => { const { selection, store } = window.__dbg.editor; selection.set(store.map.zones[0].blocks.filter(b => !b.isFloor).slice(0, 2).map(b => b.id)); });
      await expect(sheet.getByRole('heading', { name: words.two })).toBeVisible();
      await expect(sheet.locator('.group-label', { hasText: words.oneByOne })).toBeVisible();
    });

    test(`Editor_${locale}_CommentsListAndPhoneBarFit`, async ({ page, request }) => {
      await request.post('/api/history/0/restore', { data: { author: 'claude' } });
      for (const c of await (await request.get('/api/comments')).json()) await request.delete(`/api/comments/${c.id}`);
      await openEditor(page);
      await bottomBar(page).getByRole('button', { name: words.tabs[2], exact: true }).click();
      await page.getByRole('button', { name: /^(Elenco commenti|Comment list)$/ }).click();
      const sheet = page.locator('[data-sheet="comments"]');
      await expect(sheet.getByRole('heading', { name: words.comments })).toBeVisible();
      await expect(sheet.getByText(words.emptyList)).toBeVisible();
      const { id } = await (await request.post('/api/comments', { data: { author: 'Team 1', text: 'Move the plant', pos: [0, 0, 0] } })).json();
      await request.post(`/api/comments/${id}/replies`, { data: { author: 'Team 1', text: 'Done' } });
      await expect(sheet.getByText(words.oneReply)).toBeVisible();
      await sheet.locator('.comment-row').click();
      await page.keyboard.press('Escape');
      await expect(page.locator('.sheet')).toHaveCount(0);
      await bottomBar(page).getByRole('button', { name: words.tabs[1], exact: true }).click();
      await page.evaluate(() => { const { selection, store } = window.__dbg.editor; selection.set([store.map.zones[0].blocks.find(b => !b.isFloor).id]); });
      await expect(page.locator('.selection-chip')).toBeVisible();
      // The longer language still fits the phone: the bar is inside the screen and no label is cut.
      await expect.poll(() => bottomBar(page).evaluate((bar) => {
        const { left, right } = bar.getBoundingClientRect();
        return { isInside: left >= 0 && right <= innerWidth, isCut: [...bar.querySelectorAll('.bar-btn-label')].some(el => el.scrollWidth > el.clientWidth) };
      })).toEqual({ isInside: true, isCut: false });
      await request.delete(`/api/comments/${id}`);
    });
  });
}
