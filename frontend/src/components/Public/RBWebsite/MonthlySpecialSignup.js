import React, { useEffect, useRef, useState } from "react";
import { API_BASE_URL } from "../../../apiConfig";
import "./MonthlySpecialSignup.css";

const visitKey = "ready:monthly-special-closed-this-visit";
const hideKey = "ready:monthly-special-hide";
const signupKey = "ready:marketing-email-signed-up";
const landingPages = new Set([
  "/rb/home", "/rb/event-staffing-packages", "/rb/crafts-cocktails",
  "/rb/mix-n-sip", "/rb/rentals-products", "/rb/baby-showers",
  "/rb/weddings", "/rb/common-cocktails", "/rb/signature-cocktails",
]);

export function showMonthlySpecial(pathname) {
  return landingPages.has(pathname.replace(/\/$/, ""));
}

function remembered(key, visitOnly = false) {
  try { return (visitOnly ? sessionStorage : localStorage).getItem(key) === "yes"; }
  catch { return false; }
}

function remember(key, visitOnly = false) {
  try { (visitOnly ? sessionStorage : localStorage).setItem(key, "yes"); } catch {}
}

function popupHidden() {
  return remembered(signupKey) || remembered(hideKey) || remembered(visitKey, true);
}

function MarketingSignupForm({ onDone }) {
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [emailPermission, setEmailPermission] = useState(false);
  const [smsPermission, setSmsPermission] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [emailSaved, setEmailSaved] = useState(false);
  const [smsSaved, setSmsSaved] = useState(false);
  const pendingEmail = emailPermission && !emailSaved;
  const pendingSms = smsPermission && !smsSaved;
  const anySaved = emailSaved || smsSaved;
  const complete = anySaved && !pendingEmail && !pendingSms;
  const source = onDone ? "popup" : "page";

  async function request(endpoint, body) {
    const response = await fetch(`${API_BASE_URL}/api/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || "Could not save your signup.");
  }

  async function subscribe(event) {
    event.preventDefault();
    if ((!pendingEmail && !pendingSms) || busy) return;
    const website = event.currentTarget.elements.website.value;
    setBusy(true);
    setMessage("");
    const requests = [];
    if (pendingEmail) requests.push(request("email-marketing-signup", {
      email: email.trim(), emailMarketingOptIn: true, source, website,
    }).then(() => setEmailSaved(true)).catch(error => { throw new Error("Email: " + error.message); }));
    if (pendingSms) requests.push(request("sms-marketing-signup", {
      phone: phone.trim(), smsMarketingOptIn: true, source, website,
    }).then(() => setSmsSaved(true)).catch(error => { throw new Error("Text: " + error.message); }));
    const results = await Promise.allSettled(requests);
    if (results.some(result => result.status === "fulfilled")) remember(visitKey, true);
    setMessage(results.filter(result => result.status === "rejected").map(result => result.reason.message).join(" "));
    setBusy(false);
  }

  return (
    <>
      {anySaved && <div role="status">
        {emailSaved && <p>Check your inbox if you’re new to the list. Confirm your email signup within 24 hours.</p>}
        {smsSaved && <p>Check your texts if you’re new to the list. Confirm your text signup within 24 hours.</p>}
        <p>Already subscribed? You’re all set.</p>
      </div>}
      {complete ? (onDone && <button type="button" className="monthly-special-submit" onClick={onDone}>Done</button>) : (
        <form onSubmit={subscribe}>
          <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{position:"absolute",left:"-10000px"}} />
          {!emailSaved && <>
            <label className="monthly-special-consent">
              <input type="checkbox" checked={emailPermission} disabled={busy} onChange={(event) => setEmailPermission(event.target.checked)} />
              <span>Email me Ready Bartending news and special offers. I can unsubscribe anytime.</span>
            </label>
            {emailPermission && <label className="monthly-special-email">Email address
              <input type="email" autoComplete="email" maxLength={254} required value={email} disabled={busy}
                onChange={(event) => setEmail(event.target.value)} />
            </label>}
          </>}
          {!smsSaved && <>
            <label className="monthly-special-consent">
              <input type="checkbox" checked={smsPermission} disabled={busy} onChange={(event) => setSmsPermission(event.target.checked)} />
              <span>I agree to receive recurring automated marketing texts from Ready Bartending at the number provided. Consent is not required to purchase. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help.</span>
            </label>
            {smsPermission && <label className="monthly-special-email">Mobile number (US)
              <input type="tel" autoComplete="tel" maxLength={40} required value={phone} disabled={busy}
                onChange={(event) => setPhone(event.target.value)} />
            </label>}
            <p className="monthly-special-terms"><a href="/rb/privacy-policy#marketing-texts" target="_blank" rel="noopener noreferrer">Privacy policy and text terms</a></p>
          </>}
          <button type="submit" className="monthly-special-submit" disabled={busy || (!pendingEmail && !pendingSms)}>
            {busy ? "Saving…" : "Join the Ready List"}
          </button>
          {message && <p role="alert">{message}</p>}
        </form>
      )}
    </>
  );
}

export function MarketingSignupPage() {
  return (
    <section className="monthly-special monthly-special-signup" aria-labelledby="marketing-signup-title">
      <div className="monthly-special-details">
        <h1 id="marketing-signup-title">Join the Ready List</h1>
        <p>Choose email, text, or both for monthly specials, event news, and seasonal offers.</p>
        <MarketingSignupForm />
      </div>
    </section>
  );
}

export default function MonthlySpecialSignup() {
  const dialog = useRef(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (popupHidden()) return undefined;
    const timer = window.setTimeout(() => {
      if (!popupHidden()) setVisible(true);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (visible && !dialog.current.open) dialog.current.showModal();
  }, [visible]);

  function dismiss() {
    remember(visitKey, true);
    dialog.current?.close();
    setVisible(false);
  }

  if (!visible) return null;
  return (
    <dialog ref={dialog} className="monthly-special" aria-labelledby="monthly-special-title"
      onCancel={(event) => { event.preventDefault(); dismiss(); }}
      onClick={(event) => { if (event.target === event.currentTarget) dismiss(); }}>
      <div className="monthly-special-panel">
        <button type="button" className="monthly-special-close" aria-label="Close signup" onClick={dismiss}>×</button>
        <div className="monthly-special-brand">
          <img src="/RB_Logo_menu.png" alt="Ready Bartending" />
          <span>THE READY LIST</span>
        </div>
        <div className="monthly-special-details">
          <h2 id="monthly-special-title">Stay in the mix.</h2>
          <p>Be the first to hear about special offers, upcoming events, new experiences, and what’s happening at Ready Bartending.</p>
          <MarketingSignupForm onDone={dismiss} />
          <button type="button" className="monthly-special-hide" onClick={() => {
            remember(hideKey);
            dismiss();
          }}>Don’t show me again</button>
        </div>
      </div>
    </dialog>
  );
}
