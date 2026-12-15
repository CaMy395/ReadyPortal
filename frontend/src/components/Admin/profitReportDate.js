export const getReportDate = profit => String(profit.report_date || profit.paid_at || profit.created_at || '').slice(0, 10);
