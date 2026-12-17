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

export function showMonthlySpecial(pathname, now = new Date()) {
  const month = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", month: "numeric", year: "numeric",
  }).format(now);
  return month === "12/2026" && landingPages.has(pathname.replace(/\/$/, ""));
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
  const [permission, setPermission] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [subscribed, setSubscribed] = useState(false);

  async function subscribe(event) {
    event.preventDefault();
    if (!permission || busy || subscribed) return;
    const website = event.currentTarget.elements.website.value;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`${API_BASE_URL}/api/email-marketing-signup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), emailMarketingOptIn: true, source: onDone ? "popup" : "page", website }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || "Could not save your signup.");
      remember(visitKey, true);
      setSubscribed(true);
    } catch (error) {
      setMessage(error.message || "Could not save your signup. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    subscribed ? (
      <>
        <p role="status">Check your inbox if you’re new to the list. Confirm your signup within 24 hours. Already subscribed? You’re all set.</p>
        {onDone && <button type="button" className="monthly-special-submit" onClick={onDone}>Done</button>}
      </>
    ) : (
      <form onSubmit={subscribe}>
        <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{position:"absolute",left:"-10000px"}} />
        <label className="monthly-special-email">Email address
          <input type="email" autoComplete="email" maxLength={254} required value={email}
            onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label className="monthly-special-consent">
          <input type="checkbox" checked={permission} required onChange={(event) => setPermission(event.target.checked)} />
          <span>Email me Ready Bartending news and special offers. I can unsubscribe anytime.</span>
        </label>
        <button type="submit" className="monthly-special-submit" disabled={busy || !permission}>
          {busy ? "Saving…" : "Sign up for emails"}
        </button>
        {message && <p role="alert">{message}</p>}
      </form>
    )
  );
}

export function MarketingSignupPage() {
  return (
    <section className="monthly-special monthly-special-signup" aria-labelledby="marketing-signup-title">
      <div className="monthly-special-details">
        <h1 id="marketing-signup-title">Get Ready Bartending emails</h1>
        <p>Sign up for monthly specials, event news, and seasonal offers.</p>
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
        <button type="button" className="monthly-special-close" aria-label="Close monthly special" onClick={dismiss}>×</button>
        <img className="monthly-special-flyer" src="/avrc-2026-grand-reveal-flyer.jpg" alt="" />
        <div className="monthly-special-details">
          <h2 id="monthly-special-title">A Very Ready Christmas</h2>
          <p>Open a new Advent door each morning at 10 a.m. Eastern through December 31 for festive cocktails, surprises, and special offers.</p>
          <a className="monthly-special-reel" href="https://www.instagram.com/reel/DgaPFtiRhCt/" onClick={dismiss}>Watch the Grand Reveal</a>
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
