import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import axios from "axios";
import ClientPage from "./ClientPage";

jest.mock("axios", () => ({ get: jest.fn(), post: jest.fn(), patch: jest.fn() }));

test('any client can request a private link using their booking email', async () => {
  window.history.replaceState({}, '', '/my-bookings');
  axios.post.mockResolvedValueOnce({ data: { success: true } });
  render(<ClientPage />);
  const email = await screen.findByLabelText('Booking email');
  fireEvent.change(email, { target: { value: 'guest@example.invalid' } });
  fireEvent.click(screen.getByRole('button', { name: 'Email me a private link' }));
  expect(await screen.findByText(/If this email matches a booking/)).toBeTruthy();
  expect(axios.post).toHaveBeenCalledWith(expect.stringContaining('/api/client-bookings/request-link'), { email: 'guest@example.invalid' });
});

test('reads the private link from the fragment and loads upcoming bookings', async () => {
  const token = 'a'.repeat(64);
  window.history.replaceState({}, '', `/my-bookings#token=${token}`);
  axios.get.mockResolvedValueOnce({ data: { client: { full_name: 'Booked Client' },
    futureBookings: [{ id: 1, title: 'Mix n Sip', date: '2026-12-18', status: 'confirmed' }] } });
  render(<ClientPage />);
  expect(await screen.findByText('Mix n Sip')).toBeTruthy();
  expect(axios.get).toHaveBeenCalledWith(expect.stringContaining('/client/profile'), { headers: { Authorization: `Bearer ${token}` } });
});

test("a preferences-only link opens marketing controls without showing booking details", async () => {
  window.history.replaceState({}, "", "/client/communication-preferences#token=example");
  axios.post.mockResolvedValue({ data: { client: {
    has_email: true, has_phone: false, email_campaign_opt_in: false,
  } } });
  axios.patch.mockResolvedValue({ data: { email_campaign_opt_in: true } });
  render(<ClientPage preferencesOnly />);
  const email = await screen.findByRole("button", { name: "Email news and special offers" });
  expect(axios.post).toHaveBeenCalledWith(expect.stringContaining("/api/client-communication-preferences"), { token: "example" });
  expect(email.getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByRole("button", { name: "Text updates and special offers" }).disabled).toBe(true);
  expect(screen.queryByText("Upcoming Bookings")).toBeNull();
  expect(screen.queryByText("Total Spent")).toBeNull();

  fireEvent.click(email);
  await screen.findByText("✅ Communication preference updated.");
  expect(email.getAttribute("aria-pressed")).toBe("true");
  expect(axios.patch).toHaveBeenCalledWith(expect.stringContaining("/client/preferences"), {
    token: "example", email_campaign_opt_in: true,
  });
});
