// The admin state stays bounded however many invites are past; the rest is paged, newest first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInviteBook } from '../../server/invites.js';

const PAST = 500;

function bookWithPast() {
  let at = 1_000_000;
  const book = createInviteBook(() => at);
  const revoked = [];
  for (let i = 0; i < PAST; i++) {
    // Every five share one timestamp: the cursor must not lose or repeat any of them.
    if (i % 5 === 0) at++;
    const { id } = book.create(7);
    book.revokeInvite(id);
    revoked.push(id);
  }
  const open = book.create(7).id;
  return { book, revoked, open };
}

test('InviteHistory_With500PastInvites_PagesEachOnceNewestFirstAndStops', () => {
  const { book, revoked } = bookWithPast();
  const seen = [], stamps = [];
  let cursor, pages = 0;
  do {
    const page = book.pastInvites({ before: cursor, limit: 20 });
    assert.equal(page.total, PAST);
    assert.ok(page.invites.length <= 20);
    seen.push(...page.invites.map(invite => invite.id));
    stamps.push(...page.invites.map(invite => invite.createdAt));
    cursor = page.cursor;
    assert.ok(++pages <= PAST / 20, 'paging stops');
  } while (cursor);
  assert.equal(seen.length, PAST);
  assert.deepEqual([...seen].sort(), [...revoked].sort());
  assert.deepEqual(stamps, [...stamps].sort((a, b) => b - a));
});

test('OpenInvites_LeaveThePastOnesOut', () => {
  const { book, open } = bookWithPast();
  assert.deepEqual(book.openInvites().map(invite => invite.id), [open]);
});
