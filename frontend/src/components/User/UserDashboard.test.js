import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import UserDashboard from "./UserDashboard";

test("Staff Handbook opens the registration handbook without collecting documents", () => {
  render(<MemoryRouter><UserDashboard /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", {name:"Staff Handbook"}));
  const handbook=screen.getByRole("dialog",{name:"Staff Handbook & Registration Terms"});
  expect(handbook.textContent).toContain("Handbook Acknowledgment");
  expect(handbook.querySelector('input[type="file"]')).toBeNull();
  expect(handbook.textContent).not.toContain("Required Registration Documents");
  fireEvent.click(screen.getByRole("button",{name:"Close"}));
  expect(screen.queryByRole("dialog")).toBeNull();
});
