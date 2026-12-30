import { isCancelledQuote } from './quoteStatus';
export const isDraftQuote = (row) => /^AQ-\d+$/.test(String(row.quote_number || '')) && String(row.status || '').trim().toLowerCase()==='draft';
export const isPendingQuote = (row) => String(row.status || '').trim().toLowerCase() === 'pending' || isDraftQuote(row);
// Preserve legacy paid-in-full and deposit records alongside the newer ledger.
export const normalizeQuotePayment = (row) => {
  const total = Number(row.total_amount || 0);
  const pendingApproval = isPendingQuote(row);
  const cancelled = isCancelledQuote(row.status);
  const hasLedger = Array.isArray(row.payments) && row.payments.length > 0;
  const recordedPaid = hasLedger ? row.payments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0) : null;
  return {
    ...row,
    amount_paid: hasLedger ? recordedPaid : row.paid_in_full === true
      ? Math.max(total, Number(row.amount_paid || 0))
      : Number(row.amount_paid || 0) || (Array.isArray(row.payments) && row.payments.length ? 0 : Number(row.deposit_amount || 0)),
    status: cancelled ? 'Cancelled' : row.status,
    track_balance: total > 0 && !cancelled && !isDraftQuote(row),
    cancelled,
    pending_approval: pendingApproval,
  };
};
export const balanceOf = (row) => row.track_balance
  ? Math.max(0, row.source === 'appointment' && row.balance_due != null
    ? Number(row.balance_due) : Number(row.total_amount || 0) - Number(row.amount_paid || 0))
  : 0;
