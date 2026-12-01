export const isCancelledQuote = (status) =>
  ['cancelled', 'canceled'].includes(String(status || '').trim().toLowerCase());
