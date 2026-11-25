import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

import PublicFiltersDrawer from "./PublicFiltersDrawer";

test("opens and closes the responsive filters drawer", () => {
  render(
    <MemoryRouter>
      <PublicFiltersDrawer title="Search and filters">
        <input aria-label="Service search" />
      </PublicFiltersDrawer>
    </MemoryRouter>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Search and filters" }));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Service search" })).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
