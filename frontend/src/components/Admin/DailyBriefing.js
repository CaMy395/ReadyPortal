import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { API_BASE_URL } from "../../apiConfig";
import { normalizeQuotePayment, balanceOf } from "../../utils/quotePayments";
import RoutineControls from "./RoutineControls";
import "./DailyBriefing.css";

const sources = {
  express: "/api/admin/express-requests", tasks: "/tasks", gigs: "/gigs", appointments: "/appointments",
  quotes: "/api/quotes", payments: "/api/client-appointment-balances",
};
const day = value => String(value || "").slice(0, 10);
const when = row => [day(row.date), String(row.time || "").slice(0, 5)].filter(Boolean).join(" ");
const byTime = (a,b) => when(a).localeCompare(when(b));
const dashboard = "/admin/quotes-dashboard";
const balance = row => (row.client_name || row.title || "#" + row.id) + " · $" + balanceOf(row).toFixed(2);

export function sections(data, today) {
  const end = new Date(today + "T00:00:00Z");
  end.setUTCDate(end.getUTCDate() + 7);
  const week = row => day(row.date) >= today && day(row.date) < day(end.toISOString());
  const tasks = data.tasks?.filter(t => !t.completed).sort((a,b) =>
    (day(a.due_date) || "9999").localeCompare(day(b.due_date) || "9999"));
  const quotes = data.quotes?.map(normalizeQuotePayment);
  const gap = g => Number(g.staff_needed) - (g.claimed_by || []).filter(Boolean).length;
  return [
    ["Overdue tasks", "/admin/mytasks", tasks?.filter(t => t.due_date && day(t.due_date) < today).map(t => day(t.due_date) + " · " + t.text)],
    ["Staffing gaps · next 7 days", "/admin/upcoming-gigs", data.gigs?.filter(g => week(g) && gap(g) > 0).sort(byTime)
      .map(g => when(g) + " · " + (g.client || g.event_type) + " · " + gap(g) + " needed")],
    ["Appointments today", "/admin/scheduling-page", data.appointments?.filter(a => day(a.date) === today).sort(byTime).map(a => when(a) + " · " + a.title)],
    ["Other open tasks", "/admin/mytasks", tasks?.filter(t => !t.due_date || day(t.due_date) >= today)
      .map(t => (day(t.due_date) || "No deadline") + " · " + t.text)],
    ["Pending quotes", dashboard, quotes?.filter(q => q.pending_approval).map(q => (q.client_name || q.quote_number) + " · " + (day(q.event_date) || "Date unknown"))],
    ["Quote balances to review", dashboard, quotes?.filter(q => !q.pending_approval && balanceOf(q) > 0).map(balance)],
    ["Appointment balances to review", dashboard, data.payments?.map(a => ({...a, source:"appointment", track_balance:true})).filter(a => balanceOf(a) > 0).map(balance)],
  ];
}

export default function DailyBriefing({token, onNavigate}) {
  const [data, setData] = useState(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    Promise.all(Object.entries(sources).map(async ([key,path]) => {
      try {
        const response = await fetch(API_BASE_URL + path, {
          headers: {Authorization: "Bearer " + token}, signal: controller.signal, cache: "no-store",
        });
        if (!response.ok) return [key,null];
        const rows = await response.json();
        return [key,Array.isArray(rows) ? rows : null];
      } catch { return [key,null]; }
    })).then(entries => {
      if (!controller.signal.aborted) setData(Object.fromEntries(entries));
    });
    return () => controller.abort();
  }, [refresh,token]);
  const hour = Number(new Intl.DateTimeFormat("en-US", {hour:"2-digit", hourCycle:"h23", timeZone:"America/New_York"}).format(new Date()));
  const today = new Intl.DateTimeFormat("sv-SE", {timeZone:"America/New_York"}).format(new Date());
  const groups = data && sections(data,today);
  if (groups) groups.unshift(["Pending express requests","/admin/intake-forms",data.express?.filter(r=>r.status==="Pending").map(r=>r.business+" · "+r.details.date+" · "+r.details.event)]);
  const evening = hour >= 17;
  const due = data?.tasks?.filter(t => !t.completed && t.due_date && day(t.due_date) <= today);
  return <div className="ready-brief">
    <header><strong>{evening ? "Evening wrap-up" : hour < 12 ? "Morning briefing" : "Daily briefing"}</strong><button type="button" onClick={() => setRefresh(n => n+1)}>Refresh</button></header>
    <small>{today} · Eastern time · Free</small>
    {due && <p>{due.length} open tasks due today or earlier. {evening
      ? "Review unfinished work and plan tomorrow."
      : "Start with overdue work and staffing gaps."}</p>}
    <RoutineControls today={today} token={token} quotes={data?.quotes} refresh={refresh} onChange={() => setRefresh(n => n+1)} />
    {!data ? <p role="status">Checking portal records…</p> :
      groups.map(([label,path,items]) =>
        <details key={label} open={!!items?.length && label === "Overdue tasks"}>
          <summary>{label} <b>{items ? items.length : "Unavailable"}</b></summary>
          {items?.map((item,i) => <p key={i}>{item}</p>)}
          <Link to={path} onClick={onNavigate}>Review in portal →</Link>
        </details>)}
    {evening && data?.appointments && <details><summary>Tomorrow’s appointments</summary>
      {data.appointments.filter(a => day(a.date) === new Date(Date.parse(today)+86400000).toISOString().slice(0,10)).sort(byTime)
        .map(a => <p key={a.id}>{when(a)} · {a.title}</p>)}
      <Link to="/admin/scheduling-page" onClick={onNavigate}>Review schedule →</Link>
    </details>}
    <small>Balances may include future payments. Check the record before following up. No messages are sent.</small>
  </div>;
}
