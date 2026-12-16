import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import RoutineControls from "./RoutineControls";

test("starts onboarding at the chosen checkpoint only after submitting", async () => {
  const original = global.fetch;
  const onChange = jest.fn();
  global.fetch = jest.fn().mockResolvedValue({ok:true,json:async()=>[]});
  try {
    render(<RoutineControls today="2026-12-16" token="test" onChange={onChange} />);
    fireEvent.click(screen.getByText(/Routines, new hires/));
    fireEvent.change(await screen.findByLabelText(/Work for Lyn/),{target:{value:"hire"}});
    fireEvent.change(screen.getByLabelText(/hire’s name/),{target:{value:"Example"}});
    fireEvent.change(screen.getByLabelText(/First unfinished/),{target:{value:"1"}});
    expect(global.fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("Add checklist"));
    await waitFor(()=>expect(onChange).toHaveBeenCalledTimes(1));
    expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual({label:"Example",step:1,kind:"hire",start:"2026-12-16"});
  } finally { global.fetch=original; }
});
