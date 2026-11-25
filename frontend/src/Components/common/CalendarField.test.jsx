import { fireEvent, render, screen, within } from "@testing-library/react";
import CalendarField from "./CalendarField";

test("renders its portal above the Bootstrap modal layer and selects a date", () => {
  const onChange = jest.fn();
  render(<CalendarField value="2031-06-10" onChange={onChange} isArabic />);

  fireEvent.click(screen.getByRole("button", { name: /٢٠٣١/ }));
  const calendar = document.querySelector('[role="dialog"]');
  expect(calendar?.getAttribute("aria-label")).toBe("اختيار التاريخ");
  expect(calendar.className).toContain("z-[1080]");
  expect(calendar.className).toContain("overflow-visible");
  expect(calendar.querySelectorAll("select")).toHaveLength(2);
  fireEvent.click(within(calendar).getByText("اليوم"));
  expect(onChange).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
});
