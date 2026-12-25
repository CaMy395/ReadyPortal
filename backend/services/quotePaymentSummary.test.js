import test from 'node:test';
import assert from 'node:assert/strict';
import { ledgerQuoteState, normalizeLedgerQuote, quoteAmountPaidSQL } from './quotePaymentSummary.js';

test('a previously paid quote with a $160 added service owes $160', () => {
  const quote = { total_amount: '360', amount_paid: '200', paid_in_full: true, status: 'Paid', payments: [{ amount: '200' }] };
  assert.deepEqual(normalizeLedgerQuote(quote), { ...quote, amount_paid: 200, balance_due: 160, paid_in_full: false, status: 'Deposit Paid' });
  assert.equal(ledgerQuoteState(360, 360, 'Paid').paid_in_full, true);
});
test('legacy no-ledger quotes retain their previous meaning and cancelled quotes retain status', () => {
  const legacy = { total_amount: '200', paid_in_full: true, status: 'Paid', payments: [] };
  assert.equal(normalizeLedgerQuote(legacy), legacy);
  assert.equal(ledgerQuoteState(360, 200, 'Cancelled').status, 'Cancelled');
  assert.equal(ledgerQuoteState(360, 200, 'Confirmed').status, 'Confirmed');
  assert.match(quoteAmountPaidSQL, /COUNT\(qp.id\) > 0[\s\S]+q.paid_in_full/);
});
