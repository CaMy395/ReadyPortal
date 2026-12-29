import { API_BASE_URL } from '../../apiConfig';
import { isCancelledQuote } from '../../utils/quoteStatus';
import RowActions from "../RowActions";
// QuotesPreviewPage.js
import React, { useEffect, useMemo, useState } from 'react';
import { useParams, useLocation, useNavigate } from 'react-router-dom';
import './QuotesPreviewPage.css';

const toISODate = (val) => {
  if (!val) return '';
  const dateOnlyMatch = String(val).match(/^(\d{4}-\d{2}-\d{2})/);
  if (dateOnlyMatch) return dateOnlyMatch[1];
  try {
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return String(val).slice(0, 10) || '';
    return d.toISOString().slice(0, 10);
  } catch {
    return String(val).slice(0, 10) || '';
  }
};

const emptyItem = () => ({
  name: '',
  description: '',
  quantity: 1,
  amount: ''
});

const calculateItemsTotal = (items = []) => items.reduce(
  (total, item) => total + (Number.parseFloat(item.amount) || 0),
  0
);

const Row = ({ label, children }) => (
  <div className="quote-detail-row">
    <div className="quote-detail-label">{label}</div>
    <div className="quote-detail-value">{children}</div>
  </div>
);

const SectionTitle = ({ children }) => (
  <h3 className="quote-section-title">{children}</h3>
);

const normalizeEditQuote = (data) => ({
  quote_number: data.quote_number || '',
  quote_date: toISODate(data.quote_date || data.date),
  client_name: data.client_name || '',
  client_email: data.client_email || '',
  client_phone: data.client_phone || '',
  client_id: data.client_id || null,

  event_date: toISODate(data.event_date),
  event_time: data.event_time || '',
  location: data.location || '',

  status: data.status || 'Pending',
  total_amount: data.total_amount || '',

  amount_paid: data.amount_paid || 0,
  balance_due: data.balance_due || 0,
  payments: Array.isArray(data.payments) ? data.payments : [],

  deposit_amount: data.deposit_amount || '',
  deposit_date: toISODate(data.deposit_date),
  paid_in_full: !!data.paid_in_full,

  items: Array.isArray(data.items)
    ? data.items.map((it) => ({
        name: it.name ?? '',
        description: it.description ?? '',
        quantity: it.quantity ?? 1,
        amount: it.amount ?? ''
      }))
    : []
});

const QuotesPreviewPage = () => {
  const { id } = useParams();
  const { search } = useLocation();
  const navigate = useNavigate();

  const params = new URLSearchParams(search);
  const startInEdit = params.get('edit') === 'true';

  const [quote, setQuote] = useState(null);
  const [editQuote, setEditQuote] = useState(null);
  const [isEditing, setIsEditing] = useState(startInEdit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [editingPaymentId, setEditingPaymentId] = useState(null);
  const [paymentForm, setPaymentForm] = useState({
    amount: '',
    payment_method: 'Manual',
    payment_date: '',
    note: ''
  });
  const [paymentSaving, setPaymentSaving] = useState(false);

  const apiUrl = API_BASE_URL;

  const loadQuote = async () => {
    const res = await fetch(`${apiUrl}/api/quotes/${id}`);
    const data = await res.json();

    if (!res.ok) {
      throw new Error(data?.error || 'Failed to load quote');
    }

    setQuote(data);
    setEditQuote(normalizeEditQuote(data));
    return data;
  };

  useEffect(() => {
    const fetchQuote = async () => {
      try {
        await loadQuote();
      } catch (e) {
        console.error('Failed to fetch quote:', e);
        setError('Failed to load quote.');
      }
    };

    fetchQuote();
  }, [id, apiUrl]);

  const calculatedTotal = useMemo(() => {
    if (!quote) return 0;

    return calculateItemsTotal(quote.items);
  }, [quote]);

  const editingCalculatedTotal = useMemo(() => {
    if (!editQuote) return 0;

    return calculateItemsTotal(editQuote.items);
  }, [editQuote]);

  const payments = Array.isArray(quote?.payments) ? quote.payments : [];

  const amountPaid = useMemo(() => {
    if (!quote) return 0;
    return parseFloat(quote.amount_paid || 0) || 0;
  }, [quote]);

  const balance = useMemo(() => {
    if (!quote || isCancelledQuote(quote.status)) return '0.00';

    const dbBalance = quote.balance_due;
    if (dbBalance !== null && dbBalance !== undefined) {
      return parseFloat(dbBalance || 0).toFixed(2);
    }

    return Math.max(calculatedTotal - amountPaid, 0).toFixed(2);
  }, [quote, calculatedTotal, amountPaid]);

  const isPaid = !isCancelledQuote(quote?.status) && parseFloat(balance) <= 0;

  const editingBalance = useMemo(() => {
    if (isCancelledQuote(editQuote?.status)) return '0.00';
    const paid = parseFloat(editQuote?.amount_paid || 0) || 0;
    return Math.max(editingCalculatedTotal - paid, 0).toFixed(2);
  }, [editingCalculatedTotal, editQuote]);

  const handleItemChange = (idx, field, value) => {
    setEditQuote((q) => {
      const next = { ...q };
      const items = [...(next.items || [])];

      items[idx] = {
        ...items[idx],
        [field]: field === 'quantity' ? (value === '' ? '' : parseInt(value || 0, 10)) : value
      };

      next.items = items;
      return next;
    });
  };

  const addItem = () => {
    setEditQuote((q) => ({ ...q, items: [...(q.items || []), emptyItem()] }));
  };

  const removeItem = (idx) => {
    setEditQuote((q) => {
      const next = { ...q, items: [...(q.items || [])] };
      next.items.splice(idx, 1);
      return next;
    });
  };

  const handleSave = async () => {
    if (!editQuote) return;
    if (/^AQ-\d+$/.test(String(quote?.quote_number || '')) && editQuote.status === 'Accepted' && quote?.status !== 'Accepted' &&
        !window.confirm('Have you verified availability, final pricing and client acceptance? Accepted enables payment instructions on resend; no date is reserved.')) return;

    setSaving(true);
    setError('');

    try {
      const payload = {
        client_id: editQuote.client_id ?? null,
        quoteDate: editQuote.quote_date || null,
        total_amount: editingCalculatedTotal.toFixed(2),
        status: editQuote.status || 'Pending',
        quote_number: editQuote.quote_number || '',
        items: editQuote.items || [],

        clientName: editQuote.client_name || '',
        clientEmail: editQuote.client_email || '',
        clientPhone: editQuote.client_phone || '',

        eventDate: editQuote.event_date || null,
        eventTime: editQuote.event_time || '',
        location: editQuote.location || '',

        deposit_amount: editQuote.deposit_amount === '' ? null : editQuote.deposit_amount,
        deposit_date: editQuote.deposit_date || null,
        paid_in_full: !!editQuote.paid_in_full
      };

      const res = await fetch(`${apiUrl}/api/quotes/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || 'Failed to save');
      }

      const freshRes = await fetch(`${apiUrl}/api/quotes/${id}`);
      const freshData = await freshRes.json();

      if (!freshRes.ok) {
        throw new Error(freshData?.error || 'Saved, but failed to reload quote');
      }

      setQuote(freshData);
      setEditQuote(normalizeEditQuote(freshData));
      setIsEditing(false);
    } catch (e) {
      console.error(e);
      setError('Failed to save changes.');
    } finally {
      setSaving(false);
    }
  };

  const cancelEdit = () => {
    if (quote) {
      setEditQuote(normalizeEditQuote(quote));
    }

    setIsEditing(false);
    setError('');
  };


  const startEditingPayment = (payment) => {
    setEditingPaymentId(payment.id);
    setPaymentForm({
      amount: payment.amount ?? '',
      payment_method: payment.payment_method || 'Manual',
      payment_date: toISODate(payment.payment_date),
      note: payment.note || ''
    });
    setError('');
  };

  const cancelEditingPayment = () => {
    setEditingPaymentId(null);
    setPaymentForm({
      amount: '',
      payment_method: 'Manual',
      payment_date: '',
      note: ''
    });
  };

  const savePayment = async (paymentId) => {
    const paymentAmount = Number(paymentForm.amount || 0);

    if (!paymentAmount || paymentAmount <= 0) {
      setError('Enter a valid payment amount.');
      return;
    }

    setPaymentSaving(true);
    setError('');

    try {
      const res = await fetch(
        `${apiUrl}/api/quotes/${id}/payments/${paymentId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: paymentAmount,
            payment_method: paymentForm.payment_method || 'Manual',
            payment_date: paymentForm.payment_date || null,
            note: paymentForm.note || ''
          })
        }
      );

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || 'Failed to update payment');
      }

      await loadQuote();
      cancelEditingPayment();
    } catch (e) {
      console.error('Failed to update payment:', e);
      setError(e.message || 'Failed to update payment.');
    } finally {
      setPaymentSaving(false);
    }
  };

  const deletePayment = async (paymentId) => {
    const confirmed = window.confirm(
      'Delete this payment? This will also remove its matching profit entry.'
    );

    if (!confirmed) return;

    setPaymentSaving(true);
    setError('');

    try {
      const res = await fetch(
        `${apiUrl}/api/quotes/${id}/payments/${paymentId}`,
        {
          method: 'DELETE'
        }
      );

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || 'Failed to delete payment');
      }

      await loadQuote();

      if (editingPaymentId === paymentId) {
        cancelEditingPayment();
      }
    } catch (e) {
      console.error('Failed to delete payment:', e);
      setError(e.message || 'Failed to delete payment.');
    } finally {
      setPaymentSaving(false);
    }
  };

  if (!quote || !editQuote) {
    return <p style={{ padding: 20 }}>Loading quote...</p>;
  }

  return (
    <div className="quote-preview-page">
      <div className="quote-preview-toolbar">
        <div>
          <div className="quote-preview-eyebrow">Ready Bartending Services</div>
          <h2>Quote {isEditing ? 'Editor' : 'Preview'}</h2>
        </div>

        <div className="quote-preview-actions">
          <button
            onClick={() => navigate(-1)}
            style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #ccc', cursor: 'pointer' }}
          >
            ← Back
          </button>

          {!isEditing && (
            <button
              onClick={() => setIsEditing(true)}
              style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #ccc', cursor: 'pointer' }}
            >
              ✏️ Edit
            </button>
          )}

          {isEditing && (
            <>
              <button
                onClick={cancelEdit}
                disabled={saving}
                style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #ccc', cursor: 'pointer', background: '#fafafa' }}
              >
                Cancel
              </button>

              <button
                onClick={handleSave}
                disabled={saving}
                style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #1b7', background: '#1b7', color: 'white', cursor: 'pointer' }}
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </>
          )}
        </div>
      </div>

      <div className="quote-preview-body">
      {error && <div className="quote-error">{error}</div>}

      <SectionTitle>Header</SectionTitle>

      {isEditing ? (
        <>
          <Row label="Quote #">
            <input
              value={editQuote.quote_number}
              readOnly={/^AQ-\d+$/.test(String(quote.quote_number || ''))}
              onChange={(e) => setEditQuote((q) => ({ ...q, quote_number: e.target.value }))}
              style={{ width: '100%' }}
              placeholder="e.g. RB-2025-0012"
            />
          </Row>

          <Row label="Quote Date">
            <input
              type="date"
              value={editQuote.quote_date || ''}
              onChange={(e) => setEditQuote((q) => ({ ...q, quote_date: e.target.value }))}
            />
          </Row>

          <Row label="Status">
            <select
              value={editQuote.status}
              onChange={(e) => setEditQuote((q) => ({ ...q, status: e.target.value }))}
            >
              <option>Pending</option>
              <option>Sent</option>
              <option>Deposit Paid</option>
              <option>Confirmed</option>
              <option>Accepted</option>
              <option>Declined</option>
              <option>Cancelled</option>
            </select>
          </Row>
        </>
      ) : (
        <>
          <Row label="Quote #">{quote.quote_number}</Row>
          <Row label="Quote Date">{quote.quote_date || quote.date}</Row>
          <Row label="Status">{quote.status}</Row>
        </>
      )}

      {/^AQ-\d+$/.test(String(quote.quote_number || '')) && <p role="note"><strong>Automatic quote:</strong> Confirm availability, final pricing and client acceptance, then Edit → Accepted → Save. Open Quotes &amp; Client Balances and email the saved quote to release payment instructions. Do not mark Confirmed before booking requirements are satisfied.</p>}
      <SectionTitle>Bill To</SectionTitle>

      {isEditing ? (
        <>
          <Row label="Name">
            <input
              value={editQuote.client_name}
              onChange={(e) => setEditQuote((q) => ({ ...q, client_name: e.target.value }))}
              style={{ width: '100%' }}
            />
          </Row>

          <Row label="Email">
            <input
              type="email"
              value={editQuote.client_email}
              onChange={(e) => setEditQuote((q) => ({ ...q, client_email: e.target.value }))}
              style={{ width: '100%' }}
            />
          </Row>

          <Row label="Phone">
            <input
              value={editQuote.client_phone}
              onChange={(e) => setEditQuote((q) => ({ ...q, client_phone: e.target.value }))}
              style={{ width: '100%' }}
            />
          </Row>
        </>
      ) : (
        <>
          <Row label="Name">{quote.client_name}</Row>
          <Row label="Email">{quote.client_email}</Row>
          <Row label="Phone">{quote.client_phone}</Row>
        </>
      )}

      <SectionTitle>Event</SectionTitle>

      {isEditing ? (
        <>
          <Row label="Event Date">
            <input
              type="date"
              value={editQuote.event_date || ''}
              onChange={(e) => setEditQuote((q) => ({ ...q, event_date: e.target.value }))}
            />
          </Row>

          <Row label="Event Time">
            <input
              value={editQuote.event_time}
              onChange={(e) => setEditQuote((q) => ({ ...q, event_time: e.target.value }))}
              placeholder="e.g. 11:30am - 3:30pm"
              style={{ width: '100%' }}
            />
          </Row>

          <Row label="Location">
            <input
              value={editQuote.location}
              onChange={(e) => setEditQuote((q) => ({ ...q, location: e.target.value }))}
              style={{ width: '100%' }}
            />
          </Row>
        </>
      ) : (
        <>
          <Row label="Event Date">{quote.event_date}</Row>
          <Row label="Event Time">{quote.event_time}</Row>
          <Row label="Location">{quote.location}</Row>
        </>
      )}

      <SectionTitle>Items</SectionTitle>

      {isEditing ? (
        <>
          {(editQuote.items || []).length === 0 && <p style={{ marginTop: 0 }}>No items yet.</p>}

          {(editQuote.items || []).map((item, idx) => (
            <div key={idx} className="quote-item-editor">
              <Row label="Name">
                <input
                  value={item.name}
                  onChange={(e) => handleItemChange(idx, 'name', e.target.value)}
                  style={{ width: '100%' }}
                />
              </Row>

              <Row label="Description">
                <input
                  value={item.description}
                  onChange={(e) => handleItemChange(idx, 'description', e.target.value)}
                  style={{ width: '100%' }}
                />
              </Row>

              <Row label="Quantity">
                <input
                  type="number"
                  min="0"
                  value={item.quantity}
                  onChange={(e) => handleItemChange(idx, 'quantity', e.target.value)}
                  style={{ width: 120 }}
                />
              </Row>

              <Row label="Amount ($)">
                <input
                  type="number"
                  step="0.01"
                  value={item.amount}
                  onChange={(e) => handleItemChange(idx, 'amount', e.target.value)}
                  style={{ width: 160 }}
                />
              </Row>

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  onClick={() => removeItem(idx)}
                  style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid #c33', background: '#fff', color: '#c33', cursor: 'pointer' }}
                >
                  Remove
                </button>
              </div>
            </div>
          ))}

          <button
            onClick={addItem}
            style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #555', cursor: 'pointer' }}
          >
            + Add Item
          </button>
        </>
      ) : (
        <>
          {quote.items && quote.items.length > 0 ? (
            <div className="quote-items-table">
              <div className="quote-items-header">
                <span>Qty</span><span>Item</span><span>Description</span><span>Amount</span>
              </div>
              {quote.items.map((item, i) => (
                <div className="quote-items-row" key={i}>
                  <span>{item.quantity}</span>
                  <strong>{item.name || 'Untitled item'}</strong>
                  <span>{item.description || '—'}</span>
                  <strong>${(parseFloat(item.amount) || 0).toFixed(2)}</strong>
                </div>
              ))}
            </div>
          ) : (
            <p>No items listed.</p>
          )}
        </>
      )}

      <div className="quote-totals-card">
      <SectionTitle>Totals</SectionTitle>

      {isEditing ? (
        <>
          <Row label="Total Amount ($)">
            <input
              type="number"
              step="0.01"
              value={editingCalculatedTotal.toFixed(2)}
              readOnly
              style={{ width: 220 }}
            />
          </Row>

          <Row label="Amount Paid">
            <span style={{ color: amountPaid > 0 ? 'green' : '#333', fontWeight: 600 }}>
              ${amountPaid.toFixed(2)}
            </span>
          </Row>

          <Row label="Balance (view)">
            <div style={{ color: parseFloat(editingBalance) > 0 ? 'red' : 'green', fontWeight: 600 }}>
              ${editingBalance}
            </div>
          </Row>
        </>
      ) : (
        <>
          <Row label="Total">${calculatedTotal.toFixed(2)}</Row>

          <Row label="Amount Paid">
            <span style={{ color: amountPaid > 0 ? 'green' : '#333', fontWeight: 600 }}>
              ${amountPaid.toFixed(2)}
            </span>
          </Row>

          <Row label="Balance">
            <span style={{ color: parseFloat(balance) > 0 ? 'red' : 'green', fontWeight: 600 }}>
              ${balance}
            </span>
          </Row>

          <Row label="Paid in Full">
            <input type="checkbox" checked={isPaid} readOnly />
          </Row>
        </>
      )}

      </div>

      <SectionTitle>Payment History</SectionTitle>

      {payments.length > 0 ? (
        <div style={{ width: '100%', overflowX: 'auto' }}>
          <table
            style={{
              width: '100%',
              minWidth: 760,
              borderCollapse: 'collapse',
              marginBottom: 20
            }}
          >
            <thead>
              <tr>
                <th style={{ textAlign: 'left', borderBottom: '1px solid #ddd', padding: '6px' }}>Date</th>
                <th style={{ textAlign: 'left', borderBottom: '1px solid #ddd', padding: '6px' }}>Amount</th>
                <th style={{ textAlign: 'left', borderBottom: '1px solid #ddd', padding: '6px' }}>Method</th>
                <th style={{ textAlign: 'left', borderBottom: '1px solid #ddd', padding: '6px' }}>Note</th>
                <th style={{ textAlign: 'left', borderBottom: '1px solid #ddd', padding: '6px' }}>Actions</th>
              </tr>
            </thead>

            <tbody>
              {payments.map((p) => {
                const isEditingPayment = editingPaymentId === p.id;

                return (
                  <tr key={p.id}>
                    <td style={{ padding: '6px', borderBottom: '1px solid #eee' }}>
                      {isEditingPayment ? (
                        <input
                          type="date"
                          value={paymentForm.payment_date}
                          onChange={(e) =>
                            setPaymentForm((prev) => ({
                              ...prev,
                              payment_date: e.target.value
                            }))
                          }
                        />
                      ) : (
                        p.payment_date ? toISODate(p.payment_date) : 'N/A'
                      )}
                    </td>

                    <td style={{ padding: '6px', borderBottom: '1px solid #eee' }}>
                      {isEditingPayment ? (
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={paymentForm.amount}
                          onChange={(e) =>
                            setPaymentForm((prev) => ({
                              ...prev,
                              amount: e.target.value
                            }))
                          }
                          style={{ width: 110 }}
                        />
                      ) : (
                        `$${parseFloat(p.amount || 0).toFixed(2)}`
                      )}
                    </td>

                    <td style={{ padding: '6px', borderBottom: '1px solid #eee' }}>
                      {isEditingPayment ? (
                        <input
                          value={paymentForm.payment_method}
                          onChange={(e) =>
                            setPaymentForm((prev) => ({
                              ...prev,
                              payment_method: e.target.value
                            }))
                          }
                          style={{ width: 120 }}
                        />
                      ) : (
                        p.payment_method || 'Manual'
                      )}
                    </td>

                    <td style={{ padding: '6px', borderBottom: '1px solid #eee' }}>
                      {isEditingPayment ? (
                        <input
                          value={paymentForm.note}
                          onChange={(e) =>
                            setPaymentForm((prev) => ({
                              ...prev,
                              note: e.target.value
                            }))
                          }
                          style={{ width: '100%', minWidth: 160 }}
                        />
                      ) : (
                        p.note || ''
                      )}
                    </td>

                    <td style={{ padding: '6px', borderBottom: '1px solid #eee', whiteSpace: 'nowrap' }}><RowActions label={`Payment actions`} inline={isEditingPayment}>
                      {isEditingPayment ? (
                        <>
                          <button
                            onClick={() => savePayment(p.id)}
                            disabled={paymentSaving}
                            style={{
                              padding: '6px 9px',
                              marginRight: 6,
                              borderRadius: 6,
                              border: '1px solid #1b7',
                              background: '#1b7',
                              color: 'white',
                              cursor: paymentSaving ? 'not-allowed' : 'pointer'
                            }}
                          >
                            {paymentSaving ? 'Saving…' : 'Save'}
                          </button>

                          <button
                            onClick={cancelEditingPayment}
                            disabled={paymentSaving}
                            style={{
                              padding: '6px 9px',
                              borderRadius: 6,
                              border: '1px solid #999',
                              background: 'white',
                              cursor: paymentSaving ? 'not-allowed' : 'pointer'
                            }}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            onClick={() => startEditingPayment(p)}
                            disabled={paymentSaving}
                            style={{
                              padding: '6px 9px',
                              marginRight: 6,
                              borderRadius: 6,
                              border: '1px solid #555',
                              background: 'white',
                              color: 'black',
                              cursor: paymentSaving ? 'not-allowed' : 'pointer'
                            }}
                          >
                            Edit
                          </button>

                          <button
                            onClick={() => deletePayment(p.id)}
                            disabled={paymentSaving}
                            style={{
                              padding: '6px 9px',
                              borderRadius: 6,
                              border: '1px solid #c33',
                              background: 'white',
                              color: '#c33',
                              cursor: paymentSaving ? 'not-allowed' : 'pointer'
                            }}
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </RowActions></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p>No payments recorded yet.</p>
      )}
      </div>
    </div>
  );
};

export default QuotesPreviewPage;
