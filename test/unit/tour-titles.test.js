// The tour's stops are stored in one language; an English page shows their names in English.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stopTitle } from '../../src/ui/strings.js';
import { setOffice } from '../../src/shared/office.js';
import { office } from '../support/office.js';

test('StopTitle_AnOfficeInEnglish_ShowsItsOwnNamesInBothLanguages', () => {
  for (const { title } of office.tour.stops) for (const language of ['it', 'en']) assert.equal(stopTitle(title, language), title);
});

test('StopTitle_ItalianOrAnUnknownStop_ShowsItsOwnName', t => {
  setOffice({ ...office, tour: { ...office.tour, titlesEn: { 'Sala Grande': 'Large Room' } } });
  t.after(() => setOffice(office));
  assert.equal(stopTitle('Sala Grande', 'it'), 'Sala Grande');
  assert.equal(stopTitle('Sala Grande', 'en'), 'Large Room');
  assert.equal(stopTitle('Sala Nuova', 'en'), 'Sala Nuova');
});
