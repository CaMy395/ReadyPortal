import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import axios from "axios";
import ClientPage from "./ClientPage";

jest.mock("axios", () => ({ get: jest.fn(), post: jest.fn(), patch: jest.fn() }));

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
