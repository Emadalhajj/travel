import { formatDateTime, formatTime, getRiyadhDate, isValidCalendarDate, nextCalendarDate } from "./dateUtils";

test("formats a timestamp with date and seconds-level local time", () => {
  const date = new Date(2030, 0, 2, 3, 4, 5);

  expect(formatDateTime(date, { isArabic: false })).toContain("03:04:05");
  expect(formatTime(date, { isArabic: false })).toBe("03:04:05");
  expect(formatDateTime(null, { fallback: "missing" })).toBe("missing");
});
test("accommodation calendar uses the Riyadh day and validates dates", () => {
  expect(getRiyadhDate(new Date("2030-01-01T21:30:00Z"))).toBe("2030-01-02");
  expect(nextCalendarDate("2030-01-31")).toBe("2030-02-01");
  expect(isValidCalendarDate("2030-02-30")).toBe(false);
  expect(nextCalendarDate("2030-02-30")).toBeUndefined();
});
