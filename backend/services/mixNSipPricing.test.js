import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { mixNSipBaseTotal, mixNSipInPersonPricing } from '../../frontend/src/mixNSipPricing.mjs';
import { renderDiscovery } from './publicDiscovery.js';

test('in-person Mix N’ Sip charges $75 per guest subject to the $200 minimum', () => {
  assert.deepEqual([1, 2, 3, 4, 8].map(count => mixNSipBaseTotal('in_person', count)), [200, 200, 225, 300, 600]);
  assert.deepEqual([1, 2, 3, 4].map(count => mixNSipBaseTotal('virtual', count)), [50, 100, 150, 200]);
});

test('the public Mix N’ Sip page exposes the booking minimum without JavaScript', async () => {
  const template = await readFile(new URL('../../frontend/public/index.html', import.meta.url), 'utf8');
  const html = renderDiscovery(template, '/rb/mix-n-sip');
  assert.ok(html.includes(mixNSipInPersonPricing));
  assert.doesNotMatch(html, /flat rate of \$200/);
  assert.ok(!renderDiscovery(template, '/rb/crafts-cocktails').includes(mixNSipInPersonPricing));
});
