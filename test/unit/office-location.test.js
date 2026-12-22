import { test } from 'node:test';
import assert from 'node:assert/strict';
import { civilMinute } from '../../src/shared/office-location.js';
import { office } from '../support/office.js';
import { setOffice } from '../../src/shared/office.js';

test('CivilMinute_FollowsEveryChangeOfMinute_WhateverTheOrder', () => {
  const at = iso => civilMinute(new Date(iso));
  assert.equal(at('2026-12-21T14:20:59.999Z'), '2026-12-21T14:20');
  assert.equal(at('2026-12-21T14:20:01Z'), '2026-12-21T14:20');
  assert.equal(at('2026-12-21T14:21:00Z'), '2026-12-21T14:21');
  assert.equal(at('2026-07-01T14:20:00Z'), '2026-07-01T15:20', 'summer time');
  assert.equal(civilMinute(+new Date('2026-12-21T14:20:00Z')), '2026-12-21T14:20', 'from milliseconds');
});

test('CivilMinute_InvalidTime_Throws', () => {
  assert.throws(() => civilMinute(new Date(NaN)), RangeError);
});

test('CivilMinute_FollowsTheOfficesTimeZone_WhateverItWasBefore', t => {
  t.after(() => setOffice(office));
  const time = new Date('2026-12-22T12:00:00Z');
  assert.equal(civilMinute(time), '2026-12-22T12:00');
  setOffice({ ...office, timeZone: 'Asia/Tokyo' });
  assert.equal(civilMinute(time), '2026-12-22T21:00', 'the answer kept for this minute is not the old zone\'s');
});
