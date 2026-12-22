import { test } from 'node:test';
import assert from 'node:assert/strict';
import { movedLocation } from '../../server/old-address.js';

test('OldAddress_RequestToTheOldHost_GoesToTheSamePathOnTheNewOne', () => {
  const moved = movedLocation('https://old.example.com', 'https://new.example.com');
  assert.equal(moved({ headers: { host: 'old.example.com' }, url: '/invito/T?x=1' }), 'https://new.example.com/invito/T?x=1');
  assert.equal(moved({ headers: { host: 'OLD.example.com' }, url: '/mcp' }), 'https://new.example.com/mcp');
});

test('OldAddress_OtherHostsOrNoSetting_StayWhereTheyAre', () => {
  const moved = movedLocation('https://old.example.com', 'https://new.example.com');
  assert.equal(moved({ headers: { host: 'new.example.com' }, url: '/' }), undefined);
  assert.equal(moved({ headers: { host: '127.0.0.1:8080' }, url: '/' }), undefined);
  assert.equal(moved({ headers: {}, url: '/' }), undefined);
  assert.equal(movedLocation(undefined, 'https://new.example.com')({ headers: { host: 'old.example.com' }, url: '/' }), undefined);
});
