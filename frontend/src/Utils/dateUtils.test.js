import { formatDateTime, formatTime } from "./dateUtils";

test("formats a timestamp with date and seconds-level local time", () => {
  const date = new Date(2030, 0, 2, 3, 4, 5);

  expect(formatDateTime(date, { isArabic: false })).toContain("03:04:05");
  expect(formatTime(date, { isArabic: false })).toBe("03:04:05");
  expect(formatDateTime(null, { fallback: "missing" })).toBe("missing");
});
