import { normalizeQuotePayment, balanceOf } from './quotePayments';

test('recorded payments override a stale paid-in-full marker after an add-on', () => {
  const quote = normalizeQuotePayment({ total_amount: 360, amount_paid: 360, paid_in_full: true, status: 'Paid', payments: [{ amount: 200 }] });
  expect(quote.amount_paid).toBe(200);
  expect(balanceOf(quote)).toBe(160);
});

test('legacy paid-in-full and cancelled quotes retain their meaning', () => {
  expect(balanceOf(normalizeQuotePayment({ total_amount: 200, paid_in_full: true, status: 'Paid', payments: [] }))).toBe(0);
  expect(balanceOf(normalizeQuotePayment({ total_amount: 360, paid_in_full: false, status: 'Cancelled', payments: [{ amount: 200 }] }))).toBe(0);
});
