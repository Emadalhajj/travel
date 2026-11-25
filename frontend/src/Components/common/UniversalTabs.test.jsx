import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { useState } from "react";

import UniversalTabs from "./UniversalTabs";

const items = [
  { value: "overview", label: "Overview" },
  { value: "debts", label: "Debts" },
  { value: "collections", label: "Collections" },
];

function TabHarness({ dir = "ltr", variant = "underline" }) {
  const [value, setValue] = useState("overview");
  return (
    <>
      <UniversalTabs
        items={items}
        value={value}
        onChange={setValue}
        variant={variant}
        dir={dir}
        ariaLabel="Financial center tabs"
        id="financial-tabs"
      />
      <div
        role="tabpanel"
        aria-labelledby={`financial-tabs-tab-${items.findIndex((item) => item.value === value)}`}
      >
        {value}
      </div>
    </>
  );
}

function CurrentLocation() {
  const location = useLocation();
  return (
    <output data-testid="location">
      {location.pathname}
      {location.search}
    </output>
  );
}

test("switches internal tabs on click and keeps tab panel labeling", () => {
  render(<TabHarness />);

  const overview = screen.getByRole("tab", { name: "Overview" });
  const debts = screen.getByRole("tab", { name: "Debts" });
  expect(overview).toHaveAttribute("aria-selected", "true");
  expect(debts).toHaveAttribute("aria-selected", "false");

  fireEvent.click(debts);
  expect(debts).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tabpanel")).toHaveTextContent("debts");
  expect(screen.getByRole("tabpanel")).toHaveAttribute(
    "aria-labelledby",
    debts.id,
  );
});

test("moves and activates tabs with horizontal keyboard navigation in LTR", () => {
  render(<TabHarness />);
  const overview = screen.getByRole("tab", { name: "Overview" });

  overview.focus();
  fireEvent.keyDown(overview, { key: "ArrowRight" });

  expect(screen.getByRole("tab", { name: "Debts" })).toHaveFocus();
  expect(screen.getByRole("tab", { name: "Debts" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("reverses horizontal keyboard navigation in RTL and supports the pills variant", () => {
  render(<TabHarness dir="rtl" variant="pills" />);
  const overview = screen.getByRole("tab", { name: "Overview" });

  expect(screen.getByRole("tablist").parentElement).toHaveAttribute(
    "dir",
    "rtl",
  );
  expect(overview.className).toContain("rounded-full");
  overview.focus();
  fireEvent.keyDown(overview, { key: "ArrowRight" });

  const collections = screen.getByRole("tab", { name: "Collections" });
  expect(collections).toHaveFocus();
  expect(collections).toHaveAttribute("aria-selected", "true");
});

test("URL items navigate and expose the active route", () => {
  render(
    <MemoryRouter initialEntries={["/admin/payments?tab=overview"]}>
      <UniversalTabs
        ariaLabel="Financial center tabs"
        value="overview"
        variant="underline"
        items={[
          {
            value: "overview",
            label: "Overview",
            to: "/admin/payments?tab=overview",
          },
          { value: "debts", label: "Debts", to: "/admin/payments?tab=debts" },
        ]}
      />
      <Routes>
        <Route path="/admin/payments" element={<CurrentLocation />} />
      </Routes>
    </MemoryRouter>,
  );

  fireEvent.click(screen.getByRole("link", { name: "Debts" }));
  expect(screen.getByTestId("location")).toHaveTextContent(
    "/admin/payments?tab=debts",
  );
  expect(screen.getByRole("link", { name: "Debts" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("horizontal tablist stays within its parent and scrolls without wrapping items", () => {
  render(<TabHarness />);
  const list = screen.getByRole("tablist");

  expect(list.className).toContain("overflow-x-auto");
  expect(list.className).toContain("w-full");
  expect(list.className).toContain("min-w-0");
});
