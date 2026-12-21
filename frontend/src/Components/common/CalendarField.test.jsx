import { fireEvent, render, screen, within } from "@testing-library/react";
import CalendarField from "./CalendarField";
import { Modal } from "react-bootstrap";
import { useState } from "react";
import ArrayField from "../forms/fieldRenderer/ArrayField";
import { roomTypeFormConfig } from "./ModalForms/hotel/roomTypeFormConfig";

test("renders its portal above the Bootstrap modal layer and selects a date", () => {
  const onChange = jest.fn();
  render(<CalendarField value="2031-06-10" onChange={onChange} isArabic />);

  fireEvent.click(screen.getByRole("button", { name: /10\/06\/2031/ }));
  const calendar = document.querySelector('[role="dialog"]');
  expect(calendar?.getAttribute("aria-label")).toBe("اختيار التاريخ");
  expect(calendar.className).toContain("z-[1080]");
  expect(calendar.className).toContain("overflow-y-auto");
  expect(calendar.querySelectorAll("select")).toHaveLength(2);
  fireEvent.click(within(calendar).getByText("اليوم"));
  expect(onChange).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
});

test("month and year controls keep focus and change the date inside the inventory modal", async () => {
  const onChange = jest.fn();
  render(<Modal show><Modal.Body><CalendarField value="2031-06-10" onChange={onChange} isArabic={false} portalWithinModal /></Modal.Body></Modal>);
  fireEvent.click(screen.getByRole("button", { name: /10\/06\/2031/ }));
  const calendar = await screen.findByRole("dialog", { name: "Choose date" });
  expect(calendar.closest(".modal")).not.toBeNull();
  const [month, year] = within(calendar).getAllByRole("combobox");
  month.focus();
  expect(document.activeElement).toBe(month);
  fireEvent.change(month, { target: { value: "7" } });
  year.focus();
  expect(document.activeElement).toBe(year);
  fireEvent.change(year, { target: { value: "2032" } });
  fireEvent.click(within(calendar).getByText("15"));
  expect(onChange).toHaveBeenCalledWith("2032-08-15");
});

test("room pricing periods use the shared calendar and save the chosen date", async () => {
  const field = roomTypeFormConfig([]).commonFields.find((item) => item.name === "pricing.pricingPeriods");
  function RoomPeriod() {
    const [state, setState] = useState({ pricing: { pricingPeriods: [{ periodType: "custom", startDate: "2031-06-10" }] } });
    return <Modal show><Modal.Body><ArrayField field={field} formState={state} setFormState={setState} isArabic={false} helpers={{ getFieldStatePath: () => field.name, clearFieldError: () => {}, validateField: () => {} }} /></Modal.Body></Modal>;
  }
  render(<RoomPeriod />);
  fireEvent.click(screen.getByRole("button", { name: /تاريخ البداية/ }));
  const calendar = await screen.findByRole("dialog", { name: "Choose date" });
  fireEvent.click(within(calendar).getByText("15"));
  expect(screen.getByRole("button", { name: /تاريخ البداية/ }).textContent).toContain("15/06/2031");
});
