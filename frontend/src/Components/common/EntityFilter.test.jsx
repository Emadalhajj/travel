import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useState } from "react";

import i18n from "../../i18n";
import EntityFilter, { resolveFilterPlaceholder } from "./EntityFilter";

test("infers an in-field name for select filters without a page placeholder", async () => {
  await i18n.changeLanguage("en");
  expect(
    resolveFilterPlaceholder({ key: "currency", field: {}, lang: "en" }),
  ).toBe("Currency");
  expect(
    resolveFilterPlaceholder({ key: "isActive", field: {}, lang: "ar" }),
  ).toBe("الحالة");

  render(
    <MemoryRouter>
      <EntityFilter
        filters={{ currency: "" }}
        setFilters={() => {}}
        config={{ currency: { type: "select", options: [] } }}
      />
    </MemoryRouter>,
  );

  expect(
    screen.getByRole("combobox", { name: "Currency" }).textContent,
  ).toContain("Currency");
  expect(
    screen.getByRole("combobox", { name: "Currency" }).className,
  ).toContain("entity-filter-control");
});

test("uses the same visual class for search and regular text filters", async () => {
  await i18n.changeLanguage("en");
  render(
    <MemoryRouter>
      <EntityFilter
        filters={{ search: "", origin: "" }}
        setFilters={() => {}}
        config={{
          search: { type: "text", placeholder: "Search by name" },
          origin: { type: "text", placeholder: "Origin" },
        }}
      />
    </MemoryRouter>,
  );

  expect(screen.getByPlaceholderText("Search by name").className).toContain(
    "entity-filter-control",
  );
  expect(screen.getByPlaceholderText("Origin").className).toContain(
    "entity-filter-control",
  );
});

test("uses the shared filter control styling for date fields", async () => {
  await i18n.changeLanguage("ar");
  render(
    <MemoryRouter>
      <EntityFilter
        filters={{ fromDate: "" }}
        setFilters={() => {}}
        config={{ fromDate: { type: "date" } }}
      />
    </MemoryRouter>,
  );

  expect(
    screen.getByRole("search", { name: "فلاتر البحث" }).getAttribute("dir"),
  ).toBe("rtl");
  expect(
    screen.getByRole("button", { name: "اختر التاريخ" }).className,
  ).toContain("entity-filter-control");
});

test("shows each configured range label in its date control", async () => {
  await i18n.changeLanguage("ar");
  render(
    <MemoryRouter>
      <EntityFilter
        filters={{ dateFrom: "", dateTo: "" }}
        setFilters={() => {}}
        config={{
          dateFrom: { type: "date", placeholder: "من تاريخ" },
          dateTo: { type: "date", placeholder: "إلى تاريخ" },
        }}
      />
    </MemoryRouter>,
  );

  expect(screen.getByRole("button", { name: "من تاريخ" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "إلى تاريخ" })).toBeTruthy();
});

test("keeps controlled search, select, reset, and apply contracts", async () => {
  await i18n.changeLanguage("en");
  const onSearch = jest.fn();

  function FilterHarness() {
    const [filters, setFilters] = useState({
      search: "visa",
      status: "ACTIVE",
      page: 4,
    });

    return (
      <>
        <EntityFilter
          filters={filters}
          setFilters={setFilters}
          initialFilters={{ search: "", status: "", page: 1 }}
          onSearch={onSearch}
          showSearchButton
          config={{
            search: { type: "text", placeholder: "Search visas" },
            status: {
              type: "select",
              options: [
                { value: "ACTIVE", labelEn: "Active", labelAr: "نشط" },
                { value: "INACTIVE", labelEn: "Inactive", labelAr: "غير نشط" },
              ],
            },
          }}
        />
        <output data-testid="filters">{JSON.stringify(filters)}</output>
      </>
    );
  }

  render(
    <MemoryRouter>
      <FilterHarness />
    </MemoryRouter>,
  );

  const filterRow = screen.getByRole("search", {
    name: "Search filters",
  }).firstElementChild;
  expect(filterRow.className).toContain("flex-wrap");
  expect(filterRow.className).toContain("md:flex-nowrap");
  expect(filterRow.lastElementChild.className).toContain("shrink-0");

  fireEvent.change(screen.getByPlaceholderText("Search visas"), {
    target: { value: "business" },
  });
  expect(screen.getByTestId("filters").textContent).toContain(
    '"search":"business"',
  );

  fireEvent.click(screen.getByRole("combobox", { name: "Status" }));
  fireEvent.click(screen.getByRole("option", { name: "Inactive" }));
  expect(screen.getByTestId("filters").textContent).toContain(
    '"status":"INACTIVE"',
  );

  fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
  expect(onSearch).toHaveBeenLastCalledWith({
    search: "business",
    status: "INACTIVE",
    page: 4,
  });

  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  expect(screen.getByTestId("filters").textContent).toBe(
    '{"search":"","status":"","page":1}',
  );
});

test("supports multiple checkbox selections and expands options after four", async () => {
  await i18n.changeLanguage("en");

  function FilterHarness() {
    const [filters, setFilters] = useState({ stars: [], hotelType: [] });

    return (
      <>
        <EntityFilter
          filters={filters}
          setFilters={setFilters}
          layout="vertical"
          config={{
            stars: {
              type: "checkboxes",
              label: "Accommodation rating",
              options: ["1", "2", "3", "4", "5"].map((value) => ({
                value,
                label: `${value} stars`,
              })),
            },
            hotelType: {
              type: "checkboxes",
              label: "Accommodation type",
              options: [
                { value: "hotel", label: "Hotel" },
                { value: "villa", label: "Villa" },
              ],
            },
          }}
        />
        <output data-testid="filters">{JSON.stringify(filters)}</output>
      </>
    );
  }

  render(
    <MemoryRouter>
      <FilterHarness />
    </MemoryRouter>,
  );

  expect(screen.queryByLabelText("5 stars")).toBeNull();
  fireEvent.click(screen.getByLabelText("3 stars"));
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  fireEvent.click(screen.getByLabelText("5 stars"));
  fireEvent.click(screen.getByLabelText("Villa"));

  expect(screen.getByTestId("filters").textContent).toBe(
    '{"stars":["3","5"],"hotelType":["villa"]}',
  );

  fireEvent.click(screen.getByRole("button", { name: "Show less" }));
  expect(screen.queryByLabelText("5 stars")).toBeNull();
});
