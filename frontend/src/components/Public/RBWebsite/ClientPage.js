import ExpressBooking from './ExpressBooking';
import { API_BASE_URL } from "../../../apiConfig";
import React, { useEffect, useMemo, useState } from "react";
import axios from "axios";

const API_BASE = API_BASE_URL;

function money(n) {
  const x = Number(n || 0);
  return x.toLocaleString(undefined, { style: "currency", currency: "USD" });
}

function fmtDate(d) {
  if (!d) return '—';
  try {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T12:00:00` : d;
    return new Date(date).toLocaleDateString();
  } catch {
    return d || "";
  }
}

// ✅ Works with BrowserRouter AND HashRouter
function getTokenFromUrl() {
  // normal: /client/preferences?token=abc
  let t = new URLSearchParams(window.location.search).get("token");
  if (t) return t;

  // hash: /#/client/preferences?token=abc
  const hash = window.location.hash || "";
  t = new URLSearchParams(hash.slice(1)).get("token");
  if (t) return t;
  const idx = hash.indexOf("?");
  if (idx !== -1) {
    const query = hash.slice(idx + 1);
    t = new URLSearchParams(query).get("token");
  }
  return t;
}

export default function ClientPage({ preferencesOnly = false }) {
  const token = useMemo(() => getTokenFromUrl(), []);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("");

  const [client, setClient] = useState(null);
  const [stats, setStats] = useState({ totalSpent: 0, totalBookings: 0, upcomingBookings: 0 });
  const [futureBookings, setFutureBookings] = useState([]);
  const [pastBookings, setPastBookings] = useState([]);
  const [saving, setSaving] = useState(false);
  const [linkEmail, setLinkEmail] = useState('');
  const [requesting, setRequesting] = useState(false);
  const [linkStatus, setLinkStatus] = useState('');

  const loadProfile = async () => {
    if (!token) {
      if (preferencesOnly) setStatus("❌ Missing token.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setStatus("");

    try {
      const res = preferencesOnly
        ? await axios.post(`${API_BASE}/api/client-communication-preferences`, { token })
        : await axios.get(`${API_BASE}/client/profile`, { headers: { Authorization: `Bearer ${token}` } });
      setClient(res.data.client || null);
      setStats(res.data.stats || { totalSpent: 0, totalBookings: 0, upcomingBookings: 0 });
      setFutureBookings(res.data.futureBookings || []);
      setPastBookings(res.data.pastBookings || []);
    } catch (e) {
      setStatus("❌ This link is invalid or expired.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function requestLink(event) {
    event.preventDefault();
    if (requesting) return;
    setRequesting(true);
    setLinkStatus('');
    try {
      await axios.post(`${API_BASE}/api/client-bookings/request-link`, { email: linkEmail.trim() });
      setLinkStatus('If this email matches a booking or an Express Booking profile, we’ll send you a private link. The link expires in 30 minutes.');
    } catch (error) {
      setLinkStatus(error.response?.data?.error || 'Could not request a link. Try again.');
    } finally {
      setRequesting(false);
    }
  }

  const updatePreference = async (preference, changedValue) => {
    if (!token || !client) return;
    setSaving(true);
    setStatus("Saving…");

    try {
      const res = await axios.patch(`${API_BASE}/client/preferences`, {
        token,
        [preference]: changedValue,
      });
      const optedIn = res.data[preference] === true;
      setClient((prev) => ({
        ...prev,
        [preference]: optedIn,
        ...(preference === "sms_opt_in" && { sms_campaign_opt_in: optedIn }),
      }));
      setStatus(res.data.pending ? "Check your email to confirm your subscription within 24 hours." : "✅ Communication preference updated.");
    } catch (error) {
      setStatus(error.response?.data?.error || "Could not save your preference. Try again.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div style={{ padding: 24 }}>Loading…</div>;

  return (
    <div className="client-pref-page">
      <div className="client-pref-shell">
        <div className="client-pref-card">
          <div className="client-pref-header">
            <div className="client-pref-brand">
              <div className="client-pref-mark" aria-hidden="true">🍸</div>
              <div>
                <div className="client-pref-title">Ready Bartending</div>
                <div className="client-pref-subtitle">{preferencesOnly ? "Communication preferences" : "My Bookings"}</div>
              </div>
            </div>

            {client && <button className="client-pref-refresh" onClick={loadProfile}>
              Refresh
            </button>}
          </div>

          {status ? (
            <div role="status" className={`client-pref-status ${status.startsWith("✅") ? "ok" : "bad"}`}>
              {status}
            </div>
          ) : null}

          {!client && !preferencesOnly ? (
            <form className="client-pref-section" onSubmit={requestLink}>
              <h1 className="client-pref-section-title">Find your bookings</h1>
              <p>Enter your booking email for a private link. Returning clients can request another event with Express Booking.</p>
              <label htmlFor="booking-email">Booking email</label>
              <input id="booking-email" type="email" autoComplete="email" maxLength={254} required
                value={linkEmail} onChange={event => setLinkEmail(event.target.value)} />
              <button className="client-pref-refresh" type="submit" disabled={requesting}>
                {requesting ? 'Requesting…' : 'Email me a private link'}
              </button>
              {linkStatus && <p role="status">{linkStatus}</p>}
            </form>
          ) : !client ? (
            <div className="client-pref-help">
              This link is missing or expired. Please use the most recent link we sent you.
            </div>
          ) : (
            <>
              {!preferencesOnly && (
                <>
                  {client.express && <ExpressBooking client={client} token={token} past={pastBookings} />}
                  <div className="client-profile-stats">
                    <div className="stat-card">
                      <div className="stat-label">Total Spent</div>
                      <div className="stat-value">{money(stats.totalSpent)}</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-label">Total Bookings</div>
                      <div className="stat-value">{stats.totalBookings}</div>
                    </div>
                    <div className="stat-card">
                      <div className="stat-label">Upcoming</div>
                      <div className="stat-value">{stats.upcomingBookings}</div>
                    </div>
                  </div>

                  <div className="client-pref-section">
                    <div className="client-pref-section-title">Your Info</div>

                    <div className="client-pref-row">
                      <div className="client-pref-label">Name</div>
                      <div className="client-pref-value">{client.full_name || "—"}</div>
                    </div>
                    <div className="client-pref-row">
                      <div className="client-pref-label">Email</div>
                      <div className="client-pref-value">{client.email || "—"}</div>
                    </div>
                    <div className="client-pref-row">
                      <div className="client-pref-label">Phone</div>
                      <div className="client-pref-value">{client.phone || "—"}</div>
                    </div>
                  </div>

                  <div className="client-pref-divider" />
                </>
              )}

              <div className="client-pref-section">
                <div className="client-pref-section-title">Communication</div>
                {preferencesOnly && <p>Choose whether to receive Ready Bartending news and offers by email or text.</p>}
                {preferencesOnly && (!client.has_email || !client.has_phone) && (
                  <p>Contact Ready Bartending to add a missing email address or phone number.</p>
                )}

                <div className="client-pref-toggleRow">
                  <div className="client-pref-toggleText">
                    <div className="client-pref-toggleTitle">Text updates & special offers</div>
                    <div className="client-pref-toggleDesc">
                      Msg & data rates may apply. Reply <b>STOP</b> to opt out anytime.
                    </div>
                  </div>

                  <button
                    type="button"
                    className={`rb-switch ${(client.sms_opt_in && client.sms_campaign_opt_in) ? "on" : "off"}`}
                    onClick={() => updatePreference("sms_opt_in", !(client.sms_opt_in && client.sms_campaign_opt_in))}
                    disabled={saving || (preferencesOnly && !client.has_phone)}
                    aria-label="Text updates and special offers"
                    aria-pressed={Boolean(client.sms_opt_in && client.sms_campaign_opt_in)}
                  >
                    <span className="rb-switch-knob" />
                  </button>
                </div>
                <div className="client-pref-toggleRow">
                  <div className="client-pref-toggleTitle">Email news &amp; special offers</div>
                  <button type="button" className={`rb-switch ${client.email_campaign_opt_in ? "on" : "off"}`}
                    onClick={() => updatePreference("email_campaign_opt_in", !client.email_campaign_opt_in)}
                    disabled={saving || (preferencesOnly && !client.has_email)} aria-label="Email news and special offers"
                    aria-pressed={Boolean(client.email_campaign_opt_in)}>
                    <span className="rb-switch-knob" />
                  </button>
                </div>
              </div>

              {!preferencesOnly && (
                <>
                  <div className="client-pref-divider" />

                  <div className="client-pref-section">
                    <div className="client-pref-section-title">Upcoming Bookings</div>
                    {futureBookings.length === 0 ? (
                      <div className="client-empty">No upcoming bookings yet.</div>
                    ) : (
                      <div className="client-table">
                        <div className="client-table-head">
                          <div>Date</div>
                          <div>Service</div>
                          <div>Status</div>
                        </div>
                        {futureBookings.map((b) => (
                          <div className="client-table-row" key={b.id}>
                            <div>{fmtDate(b.date)} {b.time ? `• ${b.time}` : ""}</div>
                            <div>{b.title}</div>
                            <div className="badge">{b.status || (b.paid ? "paid" : "pending")}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="client-pref-section">
                    <div className="client-pref-section-title">Past Bookings</div>
                    {pastBookings.length === 0 ? (
                      <div className="client-empty">No past bookings yet.</div>
                    ) : (
                      <div className="client-table">
                        <div className="client-table-head">
                          <div>Date</div>
                          <div>Service</div>
                          <div>Paid</div>
                        </div>
                        {pastBookings.map((b) => (
                          <div className="client-table-row" key={b.id}>
                            <div>{fmtDate(b.date)} {b.time ? `• ${b.time}` : ""}</div>
                            <div>{b.title}</div>
                            <div className="badge">{b.paid ? "yes" : "no"}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}

              <div className="client-pref-footer">
                Need help? <a href="mailto:readybartending@gmail.com">readybartending@gmail.com</a>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
