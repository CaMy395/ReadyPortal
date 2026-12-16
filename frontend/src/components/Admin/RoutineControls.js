import React, { useEffect, useState } from "react";
import { API_BASE_URL } from "../../apiConfig";
import { isPendingQuote } from "../../utils/quotePayments";

const url = API_BASE_URL + "/api/admin/ready-routines";
export default function RoutineControls({today,token,quotes,refresh,onChange}) {
  const [rows,setRows] = useState(null);
  const [kind,setKind] = useState("daily");
  const [label,setLabel] = useState("");
  const [date,setDate] = useState("");
  const [step,setStep] = useState(0);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch(url,{headers:{Authorization:"Bearer "+token},signal:controller.signal,cache:"no-store"})
      .then(r => r.ok ? r.json() : null)
      .then(list => { if (!controller.signal.aborted) setRows(Array.isArray(list) ? list : null); })
      .catch(() => { if (!controller.signal.aborted) setRows(null); });
    return () => controller.abort();
  },[token,refresh]);

  async function save(id) {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(id ? url+"/"+id : url,{
        method:id ? "DELETE" : "POST",
        headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
        body:id ? undefined : JSON.stringify({kind,label,step,start:date || today}),
      });
      const result = await response.json();
      if (!response.ok || !Array.isArray(result)) throw new Error(result.error || "Check My Tasks and try again.");
      setRows(result);
      setMessage(id ? "Routine stopped. Existing tasks kept." : "Saved for Lyn. Review due work in My Tasks.");
      if (!id) { setLabel(""); setDate(""); setStep(0); }
      window.dispatchEvent(new Event("ready-tasks"));
      onChange();
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  return <details className="ready-routines">
    <summary>Routines, new hires & follow-ups</summary>
    {!rows ? <p>Routines unavailable. Refresh to retry.</p> : <>
      <form onSubmit={event => { event.preventDefault(); save(); }}>
        <label>Work for Lyn<select value={kind} onChange={event => {setKind(event.target.value); setLabel(""); setMessage("");}}>
          <option value="daily">Daily task</option><option value="weekly">Weekly task</option>
          <option value="hire">New hire checklist</option><option value="followup">Pending quote follow-up</option>
        </select></label>
        {kind === "followup" ? <label>Quote<select required value={label} onChange={event => setLabel(event.target.value)}>
          <option value="">Choose a pending quote</option>
          {quotes?.filter(isPendingQuote).map(q => <option key={q.id} value={("Follow up on quote #" + q.id + " · " + (q.client_name || "")).slice(0,140)}>{q.client_name} · #{q.quote_number || q.id}</option>)}
        </select></label> : <label>{kind === "hire" ? "New hire’s name" : "Task"}
          <input required maxLength={140} value={label} onChange={event => setLabel(event.target.value)} /></label>}
        {kind === "hire" && <label>First unfinished step<select value={step} onChange={event => setStep(Number(event.target.value))}>
          <option value="0">Verify certification</option><option value="1">Ready bar test</option><option value="2">Shadow shift</option>
        </select></label>}
        <label>First due date<input required type="date" min={today} value={date || today} onChange={event => setDate(event.target.value)} /></label>
        {kind === "hire" && <small>Remaining steps are added without deadlines. Confirm the test result before shadowing.</small>}
        <button disabled={busy} type="submit">{kind === "hire" ? "Add checklist" : kind === "followup" ? "Add reminder" : "Start routine"}</button>
      </form>
      {rows.map(row => <p key={row.id}>{row.label} · {row.cadence === 7 ? "Weekly" : "Daily"} · Next check {row.next_due} <button type="button" disabled={busy} onClick={() => save(row.id)}>Stop routine</button></p>)}
    </>}
    <p role="status">{message}</p>
  </details>;
}
