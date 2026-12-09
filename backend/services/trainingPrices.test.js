import assert from 'node:assert/strict';
import test from 'node:test';
import { REFRESHER_TITLE, TRAINING_PRICE, refresherTotal } from '../../frontend/src/trainingPrices.mjs';
import { normalizeBookingType } from './bookingVenue.js';

test('training prices and refresher quantities match the public offerings', () => {
  assert.deepEqual(TRAINING_PRICE, { 'READY-24': 500, RAS: 100, 'RAS-MGR': 120, REFRESHER: 50 });
  assert.equal(refresherTotal(1), 50);
  assert.equal(refresherTotal('2'), 100);
  for (const value of [null, '', -1, 0, 1.5, 'two']) assert.equal(refresherTotal(value), 0);
});

test('the new refresher title uses the existing calendar slots', () => {
  assert.equal(normalizeBookingType(REFRESHER_TITLE), 'Bartending Class (2 hours, @ $60.00)');
});
