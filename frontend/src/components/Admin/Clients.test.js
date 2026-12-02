import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import Clients from "./Clients";

test("creates a preferences-only link for the selected client and shows it when clipboard access fails", async () => {
  const previousFetch = global.fetch;
  const previousClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const clipboard = { writeText: jest.fn().mockRejectedValue(new Error("blocked")) };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });

  const client = { id: 42, full_name: "Taylor Client", email: "taylor@example.com", email_campaign_opt_in: true };
  const link = "https://portal.example/client/communication-preferences#token=example";
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    json: async () => url.endsWith("/api/clients") ? [client]
      : url.endsWith("/api/client-history/42") ? { client, gigs: [], quotes: [], payments: [], appointments: [] }
        : { link },
  }));
  try {
    render(<Clients />);
    fireEvent.click(await screen.findByRole("button", { name: "Taylor Client" }));
    fireEvent.click(await screen.findByRole("button", { name: "Copy preferences link" }));
    await screen.findByText("Select and copy the link below.");
    expect(screen.getByLabelText("Private preferences link (expires in 90 days)").value).toBe(link);
    expect(clipboard.writeText).toHaveBeenCalledWith(link);
    expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/admin/client-preferences-link"), expect.objectContaining({
      method: "POST", body: JSON.stringify({ client_id: 42, preferences_only: true }),
    }));
  } finally {
    global.fetch = previousFetch;
    if (previousClipboard) Object.defineProperty(navigator, "clipboard", previousClipboard);
    else delete navigator.clipboard;
  }
});
