// Existing quote-payment rows are the source of truth. Preserve the legacy
// paid flag and deposit fallback only for quotes without a payment ledger.
export const quoteAmountPaidSQL = `CASE WHEN COUNT(qp.id) > 0
  THEN COALESCE(SUM(qp.amount), 0)
  WHEN q.paid_in_full = TRUE THEN GREATEST(COALESCE(q.total_amount, 0), 0)
  ELSE GREATEST(COALESCE(q.deposit_amount, 0), 0) END`;

export function ledgerQuoteState(total, paid, status) {
  const amount = Number(paid || 0);
  const totalAmount = Number(total || 0);
  const balance = Math.max(totalAmount - amount, 0);
  const paidInFull = totalAmount > 0 && balance < 0.005;
  const nextStatus = !paidInFull && String(status || '').trim().toLowerCase() === 'paid'
    ? (amount > 0 ? 'Deposit Paid' : 'Pending') : status;
  return { amount_paid: amount, balance_due: balance, paid_in_full: paidInFull, status: nextStatus };
}

export function normalizeLedgerQuote(row) {
  if (!Array.isArray(row.payments) || row.payments.length === 0) return row;
  return { ...row, ...ledgerQuoteState(row.total_amount, row.amount_paid, row.status) };
}
