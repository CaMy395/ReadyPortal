import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { API_BASE_URL } from '../apiConfig';
import './StaffRequests.css';

const categories = {
  uniform: 'Uniform / shirt',
  supplies: 'Tools, supplies or equipment',
  scheduling: 'Scheduling / availability',
  payout: 'Payout / reimbursement question',
  portal: 'Portal or technical issue',
  training: 'Training / support',
  other: 'Other',
};
const statuses = { submitted: 'New', in_progress: 'In progress', resolved: 'Resolved', declined: 'Declined' };
const initial = { category: '', subject: '', details: '', priority: 'normal', needed_by: '' };
const dateTime = value => value ? new Date(value).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }) : '';

async function request(path, options) {
  const response = await fetch(`${API_BASE_URL}/api/staff-requests${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options?.headers },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

function useRequests(path) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try { const data = await request(path); setRows(data.requests || []); }
    catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }, [path]);
  useEffect(() => { refresh(); }, [refresh]);
  return { rows, setRows, loading, error, refresh };
}

export function StaffRequestsNav() {
  const [count, setCount] = useState(null);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const data = await request('/admin/count');
        if (active) setCount(data.openCount);
      } catch { if (active) setCount(null); }
    };
    refresh();
    const timer = setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
    window.addEventListener('ready:staff-requests-changed', refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('ready:staff-requests-changed', refresh);
    };
  }, []);
  return <Link to="/admin/staff-requests">Staff Requests{count > 0 && <span className="sr-nav-badge" aria-label={`${count} open requests`}>{count}</span>}</Link>;
}

function RequestDetails({ row, admin }) {
  return <>
    <div className="sr-card-heading">
      <div><small>#{row.id} · {categories[row.category] || row.category}</small><h3>{row.subject}</h3></div>
      <span className={`sr-status sr-status-${row.status}`}>{statuses[row.status]}</span>
    </div>
    {admin && <p className="sr-meta"><strong>Requested by:</strong> {row.requester_name}</p>}
    <p className="sr-meta">{row.priority === 'urgent' ? 'Urgent' : 'Normal priority'} · Submitted {dateTime(row.created_at)}
      {row.needed_by && <> · Needed by {row.needed_by}</>}
    </p>
    <p className="sr-details">{row.details}</p>
    {!admin && row.response && <section className="sr-reply"><strong>Ready management response</strong><p>{row.response}</p></section>}
    {row.status !== 'submitted' && <small className="sr-meta">Updated {dateTime(row.updated_at)}</small>}
  </>;
}

export function StaffRequests() {
  const { rows, setRows, loading, error, refresh } = useRequests('/mine');
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [submitError, setSubmitError] = useState('');
  const change = e => setForm(previous => ({ ...previous, [e.target.name]: e.target.value }));
  const submit = async e => {
    e.preventDefault();
    setSaving(true);
    setSubmitError('');
    setNotice('');
    try {
      const data = await request('/mine', { method: 'POST', body: JSON.stringify(form) });
      setRows(previous => [data.request, ...previous.filter(row => row.id !== data.request.id)]);
      setForm(initial);
      setNotice(`Request #${data.request.id} submitted. You can track its status below.`);
    } catch (err) { setSubmitError(err.message); }
    finally { setSaving(false); }
  };
  return <main className="sr-page">
    <header className="sr-header"><small>READY STAFF PORTAL</small><h1>My Requests</h1><p>Send management a request and track its progress here instead of relying on text messages.</p></header>
    <section className="sr-panel">
      <h2>Submit a request</h2>
      <form onSubmit={submit} className="sr-form">
        <label>Request type<select name="category" value={form.category} onChange={change} required>
          <option value="">Select a category</option>{Object.entries(categories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Subject<input name="subject" value={form.subject} onChange={change} required minLength={3} maxLength={120} placeholder="e.g. Need a replacement uniform shirt" /></label>
        <label>Details<textarea name="details" value={form.details} onChange={change} required minLength={5} maxLength={3000} rows={5} placeholder="Tell us what you need and include relevant gig/date details." /></label>
        <div className="sr-two">
          <label>Priority<select name="priority" value={form.priority} onChange={change}><option value="normal">Normal</option><option value="urgent">Urgent</option></select></label>
          <label>Needed by (optional)<input type="date" name="needed_by" value={form.needed_by} onChange={change} /></label>
        </div>
        <p className="sr-meta">For an immediate safety issue or urgent on-shift problem, contact your supervisor directly. Do not include passwords, tax IDs, or bank/card details here.</p>
        {submitError && <p role="alert" className="sr-error">{submitError}</p>}
        {notice && <p role="status" className="sr-success">{notice}</p>}
        <button className="sr-primary" type="submit" disabled={saving || loading}>{saving ? 'Submitting…' : 'Submit request'}</button>
      </form>
    </section>
    <section className="sr-panel">
      <div className="sr-toolbar"><h2>Request history</h2><button type="button" onClick={refresh} disabled={loading}>Refresh</button></div>
      {error && <p role="alert" className="sr-error">{error}</p>}
      {loading ? <p role="status">Loading requests…</p> : !error && rows.length === 0 ? <p>No requests yet.</p> : null}
      {rows.map(row => <article className="sr-card" key={row.id}><RequestDetails row={row} /></article>)}
    </section>
  </main>;
}

function AdminRequest({ row, onSave }) {
  const [status, setStatus] = useState(row.status);
  const [response, setResponse] = useState(row.response);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => { setStatus(row.status); setResponse(row.response); }, [row.status, row.response]);
  const save = async e => {
    e.preventDefault();
    setSaving(true); setError(''); setNotice('');
    try {
      const data = await request(`/admin/${row.id}`, { method: 'PATCH', body: JSON.stringify({ status, response }) });
      onSave(data.request);
      setNotice('Updated. The staff member can see your response.');
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };
  return <article className="sr-card">
    <RequestDetails row={row} admin />
    <form onSubmit={save} className="sr-form sr-response">
      <label>Status<select value={status} onChange={e => setStatus(e.target.value)}>
        {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Response visible to staff<textarea rows={3} maxLength={3000} value={response} onChange={e => setResponse(e.target.value)} placeholder="Write an update or resolution." /></label>
      {error && <p role="alert" className="sr-error">{error}</p>}
      {notice && <p role="status" className="sr-success">{notice}</p>}
      <button className="sr-primary" disabled={saving || (status === row.status && response === row.response)}>{saving ? 'Saving…' : 'Save update'}</button>
    </form>
  </article>;
}

export function AdminStaffRequests() {
  const { rows, setRows, loading, error, refresh } = useRequests('/admin');
  const [filter, setFilter] = useState('open');
  const [search, setSearch] = useState('');
  const openCount = rows.filter(row => ['submitted', 'in_progress'].includes(row.status)).length;
  const filtered = rows.filter(row => (filter === 'all' || (filter === 'open' ? ['submitted', 'in_progress'].includes(row.status) : row.status === filter)) &&
    [row.requester_name, row.subject, row.details, categories[row.category], String(row.id)].some(value => String(value || '').toLowerCase().includes(search.trim().toLowerCase())));
  function onSave(updated) {
    setRows(previous => previous.map(row => row.id === updated.id ? { ...row, ...updated } : row));
    window.dispatchEvent(new Event('ready:staff-requests-changed'));
  }
  return <main className="sr-page">
    <header className="sr-header"><small>READY MANAGEMENT</small><h1>Staff Requests</h1><p>Review, prioritize and respond to staff requests. All requests stay in one place.</p></header>
    <section className="sr-panel">
      <div className="sr-toolbar"><h2>{openCount} open {openCount === 1 ? 'request' : 'requests'}</h2><button type="button" disabled={loading} onClick={refresh}>Refresh</button></div>
      <div className="sr-form sr-two">
        <label>Filter<select value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="open">Open (new &amp; in progress)</option><option value="all">All requests</option>
          {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Search<input value={search} onChange={e => setSearch(e.target.value)} placeholder="Staff name, subject, category…" /></label>
      </div>
      {error && <p role="alert" className="sr-error">{error}</p>}
      {loading ? <p role="status">Loading requests…</p> : !error && filtered.length === 0 ? <p>No matching requests.</p> : null}
      {filtered.map(row => <AdminRequest key={row.id} row={row} onSave={onSave} />)}
    </section>
  </main>;
}
