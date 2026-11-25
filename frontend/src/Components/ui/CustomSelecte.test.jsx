import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import "../../i18n";
import i18n from "../../i18n";
import CustomSelect from "./CustomSelecte";

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

test("renders one All option when options also contain an empty value", () => {
  render(
    <CustomSelect
      value=""
      onChange={() => {}}
      ariaLabel="Country"
      placeholder="Select Country"
      options={[
        { value: "", labelAr: "الكل", labelEn: "All" },
        { value: "SA", labelAr: "السعودية", labelEn: "Saudi Arabia" },
      ]}
    />,
  );

  fireEvent.click(screen.getByRole("combobox", { name: "Country" }));
  expect(screen.getByRole("combobox", { name: "Country" }).textContent).toContain("Select Country");
  expect(screen.getAllByRole("option", { name: "All" })).toHaveLength(1);
  expect(screen.getByRole("option", { name: "Saudi Arabia" })).toBeTruthy();
  expect(screen.getByRole("listbox").parentElement).toBe(document.body);
  expect(screen.getByRole("listbox").className).toContain("custom-select-menu");
  expect(screen.getByRole("listbox").className).toContain("select-menu-enter");
  expect(screen.getByRole("option", { name: "Saudi Arabia" }).className).toContain(
    "custom-select-option",
  );
});

test("keeps the filter name in the field when an empty default option is configured", () => {
  render(
    <CustomSelect
      value=""
      onChange={() => {}}
      ariaLabel="Sort"
      placeholder="Sort by price"
      showAllOption={false}
      options={[
        { value: "", labelAr: "الافتراضي", labelEn: "Default" },
        { value: "price_asc", labelAr: "الأقل سعراً", labelEn: "Lowest price" },
      ]}
    />,
  );

  expect(screen.getByRole("combobox", { name: "Sort" }).textContent).toContain("Sort by price");
  fireEvent.click(screen.getByRole("combobox", { name: "Sort" }));
  expect(screen.getByRole("option", { name: "Default" })).toBeTruthy();
});

test("supports keyboard selection with listbox semantics without changing the option value", async () => {
  const onChange = jest.fn();

  render(
    <CustomSelect
      value=""
      onChange={onChange}
      ariaLabel="Country"
      placeholder="Select Country"
      options={[
        { value: "SA", labelAr: "السعودية", labelEn: "Saudi Arabia" },
        { value: "YE", labelAr: "اليمن", labelEn: "Yemen" },
      ]}
    />,
  );

  const trigger = screen.getByRole("combobox", { name: "Country" });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });

  const listbox = await screen.findByRole("listbox");
  expect(trigger.getAttribute("aria-controls")).toBe(listbox.id);
  expect(document.activeElement).toBe(screen.getByRole("option", { name: "All" }));

  fireEvent.keyDown(screen.getByRole("option", { name: "All" }), { key: "ArrowDown" });
  const saudiArabia = screen.getByRole("option", { name: "Saudi Arabia" });
  await waitFor(() => expect(document.activeElement).toBe(saudiArabia));
  fireEvent.keyDown(saudiArabia, { key: "Enter" });

  expect(onChange).toHaveBeenCalledWith("SA");
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("uses design tokens, RTL direction, and prevents disabled filters from opening", async () => {
  await i18n.changeLanguage("ar");

  const { rerender } = render(
    <CustomSelect
      value="SA"
      onChange={() => {}}
      ariaLabel="الدولة"
      placeholder="اختر الدولة"
      options={[{ value: "SA", labelAr: "السعودية", labelEn: "Saudi Arabia" }]}
    />,
  );

  const trigger = screen.getByRole("combobox", { name: "الدولة" });
  expect(trigger.parentElement.getAttribute("dir")).toBe("rtl");
  expect(trigger.classList.contains("!h-input")).toBe(true);
  expect(trigger.classList.contains("!rounded-app")).toBe(true);
  expect(trigger.classList.contains("!border-line")).toBe(true);
  expect(trigger.classList.contains("custom-select-trigger")).toBe(true);

  rerender(
    <CustomSelect
      value="SA"
      onChange={() => {}}
      ariaLabel="الدولة"
      placeholder="اختر الدولة"
      disabled
      options={[{ value: "SA", labelAr: "السعودية", labelEn: "Saudi Arabia" }]}
    />,
  );
  fireEvent.click(screen.getByRole("combobox", { name: "الدولة" }));

  expect(screen.queryByRole("listbox")).toBeNull();
  await i18n.changeLanguage("en");
});
