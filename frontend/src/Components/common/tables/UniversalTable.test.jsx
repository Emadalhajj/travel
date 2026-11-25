import { render, screen } from "@testing-library/react";

import UniversalTable from "./UniversalTable";

test("renders the existing column contract with localized and nested accessors", () => {
  const { container } = render(
    <UniversalTable
      lang="ar"
      columns={[
        { header: "الاسم", accessor: ["nameAr", "nameEn"], align: "start" },
        { header: "المدينة", accessor: "location.city" },
        { header: "إجراء", render: (row) => `عرض ${row.nameAr}` },
        { header: "مخفي", accessor: "hidden", hidden: true },
      ]}
      data={[{ _id: "visa-1", nameAr: "تأشيرة", nameEn: "Visa", location: { city: "جدة" } }]}
    />,
  );

  const region = screen.getByRole("region", { name: "جدول البيانات" });
  expect(region.getAttribute("dir")).toBe("rtl");
  expect(region.getAttribute("tabindex")).toBe("0");
  expect(region.className).toContain("rounded-app");
  expect(region.className).toContain("bg-surface");
  expect(screen.getByRole("table").querySelector("caption").textContent).toBe("جدول البيانات");
  expect(screen.getByText("تأشيرة")).toBeTruthy();
  expect(screen.getByText("جدة")).toBeTruthy();
  expect(screen.getByText("عرض تأشيرة")).toBeTruthy();
  expect(screen.queryByText("مخفي")).toBeNull();
  expect(container.querySelector("tbody tr").className).toContain("focus-within:bg-primary-soft/35");
});

test("keeps the empty-message contract while exposing an announced empty state", () => {
  render(
    <UniversalTable
      lang="en"
      columns={[{ header: "Name", accessor: "name" }]}
      data={[]}
      emptyMessage="No visas found"
    />,
  );

  const status = screen.getByRole("status");
  expect(status.textContent).toBe("No visas found");
  expect(status.getAttribute("aria-live")).toBe("polite");
  expect(screen.getByRole("region", { name: "Data table" }).getAttribute("dir")).toBe("ltr");
});

test("preserves missing values and custom row keys", () => {
  const { container } = render(
    <UniversalTable
      columns={[{ header: "Name", accessor: "name" }]}
      data={[{ code: "first", name: "" }, { code: "second", name: null }]}
      getRowKey={(row) => row.code}
    />,
  );

  expect(screen.getAllByText("—")).toHaveLength(2);
  expect(container.querySelectorAll("tbody tr")).toHaveLength(2);
});
