import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import MonthlySpecialSignup, { MarketingSignupPage, showMonthlySpecial } from "./MonthlySpecialSignup";

const realFetch = global.fetch;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  jest.useFakeTimers();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

afterEach(() => {
  global.fetch = realFetch;
  jest.useRealTimers();
  delete HTMLDialogElement.prototype.showModal;
  delete HTMLDialogElement.prototype.close;
});

test("Marketing pages are eligible year-round and inquiry and payment pages stay clear", () => {
  const december = new Date("2026-12-03T15:00:00Z");
  expect(showMonthlySpecial("/rb/home", december)).toBe(true);
  expect(showMonthlySpecial("/rb/home", new Date("2027-01-01T04:59:00Z"))).toBe(true);
  expect(showMonthlySpecial("/rb/home", new Date("2027-01-01T05:00:00Z"))).toBe(true);
  expect(showMonthlySpecial("/rb/home/", new Date("2027-06-15T12:00:00Z"))).toBe(true);
  for (const path of ["/rb/client-scheduling", "/rb/payment", "/rb/rental-inquiry", "/intake-form", "/admin/clients"]) {
    expect(showMonthlySpecial(path, december)).toBe(false);
  }
});

test("opens after four seconds and ordinary closing only lasts for the visit", () => {
  const opened = render(<MonthlySpecialSignup />);
  act(() => jest.advanceTimersByTime(3999));
  expect(screen.queryByText("Stay in the mix.")).toBeNull();
  act(() => jest.advanceTimersByTime(1));
  fireEvent.click(screen.getByRole("button", { name: "Close signup" }));
  opened.unmount();

  const sameVisit = render(<MonthlySpecialSignup />);
  act(() => jest.advanceTimersByTime(10000));
  expect(screen.queryByText("Stay in the mix.")).toBeNull();
  sameVisit.unmount();

  sessionStorage.clear();
  render(<MonthlySpecialSignup />);
  act(() => jest.advanceTimersByTime(4000));
  expect(screen.queryByText("Stay in the mix.")).not.toBeNull();
});

test("the explicit hide button persists across visits without signing up", () => {
  const opened = render(<MonthlySpecialSignup />);
  act(() => jest.advanceTimersByTime(4000));
  fireEvent.click(screen.getByRole("button", { name: "Don’t show me again" }));
  opened.unmount();

  sessionStorage.clear();
  render(<MonthlySpecialSignup />);
  act(() => jest.advanceTimersByTime(10000));
  expect(screen.queryByText("Stay in the mix.")).toBeNull();
  expect(localStorage.getItem("ready:marketing-email-signed-up")).toBeNull();
});

test("requires explicit email consent and remembers a completed signup", async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  const opened = render(<MonthlySpecialSignup />);
  act(() => jest.advanceTimersByTime(4000));
  const submit = screen.getByRole("button", { name: "Join the Ready List" });
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", {name: /Email me/}));
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "client@example.com" } });
  fireEvent.click(submit);
  await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Check your inbox/));
  expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/api/email-marketing-signup"), expect.objectContaining({
    method: "POST", body: JSON.stringify({ email: "client@example.com", emailMarketingOptIn: true, source: "popup", website: "" }),
  }));
  opened.unmount();
  render(<MonthlySpecialSignup />);
  act(() => jest.advanceTimersByTime(10000));
  expect(screen.queryByText("Stay in the mix.")).toBeNull();
});

test("the shareable page shows the same consent form immediately after a popup dismissal", () => {
  localStorage.setItem("ready:monthly-special-hide", "yes");
  render(<MarketingSignupPage />);
  expect(screen.getByRole("heading", { name: "Join the Ready List" })).toBeTruthy();
  expect(screen.getByRole("checkbox", {name: /Email me/}).checked).toBe(false);
  expect(screen.getByRole("checkbox", {name: /marketing texts/}).checked).toBe(false);
  expect(screen.queryByLabelText("Email address")).toBeNull();
  expect(screen.queryByLabelText("Mobile number (US)")).toBeNull();
});

test("text-only signup does not require or transmit an email address", async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  render(<MarketingSignupPage />);
  fireEvent.click(screen.getByRole("checkbox", {name: /marketing texts/}));
  fireEvent.change(screen.getByLabelText("Mobile number (US)"), {target: {value: "(305) 555-0100"}});
  fireEvent.click(screen.getByRole("button", {name: "Join the Ready List"}));
  await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Check your texts/));
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/api/sms-marketing-signup"), expect.objectContaining({
    method: "POST", body: JSON.stringify({ phone: "(305) 555-0100", smsMarketingOptIn: true, source: "page", website: "" }),
  }));
});

test("both channels are independent and SMS failure does not resend a successful email signup", async () => {
  global.fetch = jest.fn((url) => Promise.resolve(url.includes("/sms-marketing-signup") && global.fetch.mock.calls.length < 3
    ? {ok:false,json:async()=>({error:"SMS unavailable"})}
    : {ok:true,json:async()=>({ok:true})}));
  render(<MarketingSignupPage />);
  fireEvent.click(screen.getByRole("checkbox", {name:/Email me/}));
  fireEvent.change(screen.getByLabelText("Email address"), {target:{value:"client@example.com"}});
  fireEvent.click(screen.getByRole("checkbox", {name:/marketing texts/}));
  fireEvent.change(screen.getByLabelText("Mobile number (US)"), {target:{value:"3055550100"}});
  fireEvent.click(screen.getByRole("button", {name:"Join the Ready List"}));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/SMS unavailable/));
  expect(screen.getByRole("status").textContent).toMatch(/Check your inbox/);
  expect(screen.queryByLabelText("Email address")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"Join the Ready List"}));
  await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Check your texts/));
  expect(global.fetch.mock.calls.filter(([url])=>url.includes("/email-marketing-signup"))).toHaveLength(1);
  expect(global.fetch.mock.calls.filter(([url])=>url.includes("/sms-marketing-signup"))).toHaveLength(2);
});
