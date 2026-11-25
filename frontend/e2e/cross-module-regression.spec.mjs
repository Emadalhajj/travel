import { expect, test } from "@playwright/test";

async function setLanguage(page, language) {
  const direction = language === "ar" ? "rtl" : "ltr";
  const activeToggleName = language === "ar" ? "Switch to English" : "التبديل إلى العربية";
  const alternateToggleName = language === "ar" ? "التبديل إلى العربية" : "Switch to English";
  const activeToggle = page.getByRole("button", { name: activeToggleName });

  if (!(await activeToggle.count())) {
    await page.getByRole("button", { name: alternateToggleName }).click();
  }

  await expect(activeToggle).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("dir", direction);
}

async function expectCalendar(page, trigger) {
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: /Choose date|اختيار التاريخ/i });
  await expect(dialog).toBeVisible();
  await dialog.locator(".grid.grid-cols-7 button:not([disabled])").first().click();
  await expect(dialog).toBeHidden();
}

async function login(page) {
  await page.goto("/authpage");
  await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
  await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
  const completed = page.waitForResponse((response) =>
    response.request().method() === "POST" &&
    response.url().includes("/api/login") &&
    response.status() === 200,
  );
  await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
  await completed;
  await expect(page).not.toHaveURL(/authpage/);
  await expect(page.locator('[aria-label="Profile"], [aria-label="الملف الشخصي"]')).toBeVisible();
}

test("CalendarField smoke works in Admin Operations and Public Flights in LTR/RTL", async ({ page }) => {
  await login(page);
  await page.goto("/admin/operations");
  await expectCalendar(page, page.locator("#operations-date-from"));
  await setLanguage(page, "ar");
  await expectCalendar(page, page.locator("#operations-date-to"));
  await page.goto("/services/flights");
  await setLanguage(page, "en");
  await expectCalendar(page, page.getByRole("button", { name: "Departure date" }));
  await setLanguage(page, "ar");
  await expectCalendar(page, page.getByRole("button", { name: "تاريخ المغادرة" }));
});
