import React, { useEffect, useRef, useState } from "react";
import axios from "axios";
import { API_BASE_URL } from "../../apiConfig";

const endpoint = `${API_BASE_URL}/api/admin/email-campaign-drafts`;
const makeBlank = () => ({ content: {}, status: "draft" });
const fields = [
  ["internalName", "Internal name", 160], ["subject", "Subject", 200], ["preheader", "Preview text", 250],
  ["heading", "Headline", 200], ["message", "Message", 12000, "textarea"],
  ["imageUrl", "Header image URL", 1000, "url"], ["imageAlt", "Header image description", 200],
  ["ctaLabel", "Button label", 80], ["ctaUrl", "Button URL", 1000, "url"],
  ["mailingAddress", "Business mailing address", 400, "textarea"],
  ["requestedSendAt", "Requested send time (Eastern, reference only)", undefined, "datetime-local"],
];

export default function CampaignDrafts() {
  const [list, setList] = useState([]);
  const [draft, setDraft] = useState(null);
  const [preview, setPreview] = useState(null);
  const [mobile, setMobile] = useState(false);
  const [approved, setApproved] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [count, setCount] = useState(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [connection, setConnection] = useState(null);
  const lock = useRef(false);

  useEffect(() => {
    let active = true;
    axios.get(endpoint).then(({ data }) => {
      if (active) setList(data.drafts);
    }).catch(() => {
      if (active) setFeedback({ error: true, text: "Could not load saved drafts." });
    });
    return () => { active = false; };
  }, []);

  const dirty = Boolean(draft?.id && list.find((entry) => entry.id === draft.id)?.content !== draft.content);

  function open(next) {
    setDraft(next);
    setPreview(null);
    setApproved(false);
    setCount(null);
    setTestEmail("");
    setFeedback(null);
  }

  function updateSaved(next) {
    setDraft(next);
    setList((previous) => [next, ...previous.filter(({ id }) => id !== next.id)]);
  }

  async function run(action) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setFeedback(null);
    try { await action(); }
    catch (error) {
      setFeedback({ error: true, text: error.response?.data?.error || "Action could not be confirmed. Reload the draft before trying again." });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function save(event) {
    event.preventDefault();
    run(async () => {
      const { data } = draft.id
        ? await axios.put(`${endpoint}/${draft.id}`, { ...draft.content, revision: draft.revision })
        : await axios.post(endpoint, draft.content);
      updateSaved(data.draft);
      setPreview(null);
      setApproved(false);
      setCount(null);
      setFeedback({ text: "Draft saved. No emails were sent." });
    });
  }

  function showPreview() {
    setApproved(false);
    setCount(null);
    run(async () => {
      const { data } = await axios.get(`${endpoint}/${draft.id}/preview`);
      setPreview(data);
    });
  }

  function send(action) {
    if (!approved || !preview || preview.revision !== draft.revision || preview.outstanding.length) return;
    run(async () => {
      const { data } = await axios.post(`${endpoint}/${draft.id}/${action}`, {
        approvedRevision: preview.revision,
        ...(action === "test" && { email: testEmail }),
      });
      if (action === "send") {
        setApproved(false);
        updateSaved({ ...draft, delivery: data, status: data.sent ? "sent" : "failed" });
      }
      setFeedback({
        error: data.failed > 0,
        text: action === "test"
          ? (data.duplicate ? "Brevo already accepted this test. No second email was sent." : "Brevo accepted the test. Check the recipient inbox.")
          : `${data.sent} accepted by Brevo · ${data.failed} failed`,
      });
    });
  }

  return (
    <section className="campaign-panel" aria-labelledby="campaign-drafts">
      <div className="campaign-section-header">
        <h2 id="campaign-drafts">Branded email drafts</h2>
        <button type="button" disabled={busy} onClick={() => open(makeBlank())}>New draft</button>
      </div>
      <p className="campaign-hint">Sender Ready Bartending. Drafts stay inactive until you approve the saved preview and send manually.</p>
      <div className="campaign-options">
        <button type="button" disabled={busy} onClick={() => run(async () => {
          setConnection(null);
          const { data } = await axios.get(`${endpoint}/connection`);
          setConnection(data);
        })}>Check Brevo connection</button>
      </div>
      {connection && (
        <p role="status" className={connection.ok ? "campaign-success" : "campaign-error"}>
          {connection.message}{connection.sender && ` Configured sender: ${connection.sender}`}
        </p>
      )}
      {list.map((entry) => (
        <div className="campaign-row" key={entry.id}>
          <div><strong>{entry.content.internalName}</strong><div className="campaign-hint">{entry.content.subject}</div></div>
          <span className="campaign-state">{entry.status}</span>
          <button type="button" disabled={busy} onClick={() => open(entry)}>Open</button>
        </div>
      ))}
      {draft && (
        <>
          <form onSubmit={save}>
            <fieldset disabled={busy || draft.status !== "draft"}>
              <legend>{draft.id ? draft.content.internalName : "New branded email"}</legend>
              {fields.map(([key, label, maxLength, type]) => {
                const input = {
                  value: draft.content[key] || "", maxLength,
                  onChange: (event) => {
                    setDraft({ ...draft, content: { ...draft.content, [key]: event.target.value } });
                    setPreview(null);
                    setApproved(false);
                  },
                };
                return (
                  <label key={key}>{label}
                    {type === "textarea" ? <textarea {...input} rows={key === "message" ? 10 : 2} /> :
                      <input {...input} type={type || "text"} readOnly={key === "internalName" && Boolean(draft.id)}
                        required={key === "internalName" || key === "subject"} />}
                  </label>
                );
              })}
              <p className="campaign-hint">Use the date as a reference. Saving a draft never schedules it.</p>
              <div className="campaign-options">
                <button type="submit" className="campaign-primary">Save draft</button>
                {draft.id && <button type="button" disabled={dirty} onClick={showPreview}>Preview saved version</button>}
              </div>
            </fieldset>
          </form>
          {draft.delivery && <p className="campaign-hint">{draft.delivery.sent} accepted by Brevo · {draft.delivery.failed} failed</p>}
          {preview && (
            <div className="campaign-review">
              <strong>{preview.subject}</strong>
              <p>{preview.preheader}</p>
              <div className="campaign-options">
                <button type="button" aria-pressed={!mobile} onClick={() => setMobile(false)}>Desktop</button>
                <button type="button" aria-pressed={mobile} onClick={() => setMobile(true)}>Mobile</button>
              </div>
              <iframe sandbox="" referrerPolicy="no-referrer" title="Saved email preview" srcDoc={preview.html}
                style={{ display: "block", width: "100%", maxWidth: mobile ? 390 : 640, height: 680, margin: "12px auto", border: "1px solid #aeb8cb" }} />
              {preview.outstanding.length > 0 && <p role="status">Required before sending: {preview.outstanding.join(", ")}.</p>}
              <button type="button" disabled={busy} onClick={() => run(async () => {
                setCount(null);
                const { data } = await axios.get(`${endpoint}/audience`);
                setCount(data.count);
              })}>Check eligible recipients</button>
              {count !== null && <p role="status">{count} eligible recipients after opt-in and Brevo suppression checks.</p>}
              <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input style={{ width: "auto", margin: 0 }} type="checkbox" checked={approved}
                  disabled={busy || preview.outstanding.length > 0 || preview.revision !== draft.revision}
                  onChange={(event) => setApproved(event.target.checked)} />
                I approve this saved preview
              </label>
              <form onSubmit={(event) => { event.preventDefault(); send("test"); }}>
                <label>Send a test to one email address
                  <input type="email" value={testEmail} required onChange={(event) => setTestEmail(event.target.value)} />
                </label>
                <div className="campaign-options">
                  <button type="submit" disabled={busy || !approved || !testEmail}>Send one test email</button>
                  <button type="button" className="campaign-primary" disabled={busy || !approved || !(count > 0)}
                    onClick={() => {
                      if (window.confirm(`Send "${draft.content.subject}" to all eligible marketing recipients now?`)) send("send");
                    }}>Send campaign now</button>
                </div>
              </form>
            </div>
          )}
        </>
      )}
      {busy && <p role="status">Working…</p>}
      {feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "campaign-error" : "campaign-success"}>{feedback.text}</p>}
    </section>
  );
}
