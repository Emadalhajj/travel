import { expect, test } from "@playwright/test";

const services = [
  ["HOTEL_BOOKING", "ACCOMMODATION"],
  ["FLIGHT_BOOKING", "TRIP"],
  ["ZIYARAT_BOOKING", "ZIYARAT"],
  ["VISA_BOOKING", "VISA"],
  ["EXTRA_SERVICE_BOOKING", "EXTRA_SERVICE"],
];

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

async function setLanguage(page, language) {
  const direction = language === "ar" ? "rtl" : "ltr";
  if (await page.locator("html").getAttribute("dir") !== direction) {
    await page.getByRole("button", { name: language === "ar" ? "التبديل إلى العربية" : "Switch to English" }).click();
  }
  await expect(page.locator("html")).toHaveAttribute("dir", direction);
}

async function fillCommonFields(page, serviceType) {
  await page.locator('[name="version"]').fill("e2e-1");
  await page.locator('[name="nameAr"]').fill(`سياسة اختبار ${serviceType}`);
  await page.locator('[name="nameEn"]').fill(`E2E ${serviceType} policy`);
  await page.locator("#effectiveFrom").click();
  await page.getByRole("dialog").getByRole("button", { name: /Today|اليوم/i }).click();
  await page.locator('[name="timezone"]').fill("Asia/Riyadh");
}

async function savePolicy(page) {
  const saved = page.waitForResponse((response) =>
    response.request().method() === "POST" &&
    response.url().includes("/api/admin/cancellation-policies"),
  );
  await page.getByRole("button", { name: /Save|حفظ/ }).click();
  const response = await saved;
  expect(response.status()).toBe(201);
  return response.json();
}

async function createAccommodationPolicy(page) {
  await page.goto("/admin/settings/cancellation-policies/new");
  await page.locator('[name="sectionCode"]').selectOption("HOTEL_BOOKING");
  await fillCommonFields(page, "ACCOMMODATION");
  await fillStandardRules(page, "ACCOMMODATION");
  await page.locator('[name="isActive"]').uncheck();
  return savePolicy(page);
}

async function fillStandardRules(page, serviceType) {
  await page.getByRole("button", { name: /Add|إضافة/ }).click();
  await page.locator('[name="windows.0.minimumHoursBefore"]').fill("72");
  await page.locator('[name="windows.0.refundType"]').selectOption("PERCENTAGE");
  await page.locator('[name="windows.0.refundValue"]').fill("100");
  await page.getByRole("button", { name: /Add|إضافة/ }).click();
  await page.locator('[name="windows.1.minimumHoursBefore"]').fill("24");
  await page.locator('[name="windows.1.refundType"]').selectOption("PERCENTAGE");
  await page.locator('[name="windows.1.refundValue"]').fill("50");
  await page.locator('[name="noShowType"]').selectOption("PERCENTAGE");
  await page.locator('[name="noShowValue"]').fill("0");
  if (serviceType === "EXTRA_SERVICE") {
    await page.locator('[name="fulfillmentStartedType"]').selectOption("PERCENTAGE");
    await page.locator('[name="fulfillmentStartedValue"]').fill("0");
  }
}

async function moveCalendarTrigger(page, top) {
  await page.locator("#effectiveTo").evaluate((element, targetTop) => {
    const scroller = element.closest("main");
    if (!scroller) throw new Error("Calendar trigger does not have a scroll container");
    scroller.scrollTop = Math.max(0, scroller.scrollTop + element.getBoundingClientRect().top - targetTop);
  }, top);
}

async function expectCalendarInViewport(page, position) {
  const dialog = page.getByRole("dialog", { name: /Choose date|اختيار التاريخ/i });
  await expect(dialog).toBeVisible();
  const [dialogBox, triggerBox] = await Promise.all([
    dialog.boundingBox(),
    page.locator("#effectiveTo").boundingBox(),
  ]);
  expect(dialogBox).not.toBeNull();
  expect(triggerBox).not.toBeNull();
  expect(dialogBox.x).toBeGreaterThanOrEqual(0);
  expect(dialogBox.y).toBeGreaterThanOrEqual(0);
  expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual(1280);
  expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(781);
  if (position === "top") expect(dialogBox.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height);
  else expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(triggerBox.y);
  return dialog;
}

async function captureCalendarPosition(page, testInfo, { language, position, fileName }) {
  const main = page.locator("main");
  if (position === "top") await moveCalendarTrigger(page, 120);
  else await main.evaluate((element) => { element.scrollTop = 0; });
  await page.locator("#effectiveTo").click();
  await expectCalendarInViewport(page, position);
  await page.screenshot({ path: testInfo.outputPath(fileName) });
  await page.locator("#effectiveTo").click();

  if (position === "bottom") {
    await page.locator("#effectiveTo").focus();
    await page.keyboard.press("Enter");
    const dialog = await expectCalendarInViewport(page, position);
    const month = dialog.locator("select").first();
    const initialMonth = await month.inputValue();
    await month.focus();
    await page.keyboard.press("ArrowDown");
    await expect(month).not.toHaveValue(initialMonth);
    await dialog.getByRole("button", { name: language === "ar" ? "اليوم" : "Today" }).focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
  }
}

test.describe("Cancellation policy admin acceptance", () => {
  test.beforeEach(async ({ page }) => login(page));

  for (const [sectionCode, serviceType] of services) {
    test(`creates and persists ${serviceType} policy`, async ({ page }) => {
      await page.goto("/admin/settings/cancellation-policies/new");
      await page.locator('[name="sectionCode"]').selectOption(sectionCode);
      await expect(page.locator('[name="serviceType"]')).toHaveValue(serviceType);
      await fillCommonFields(page, serviceType);

      if (serviceType === "VISA") {
        await expect(page.locator('[name^="windows."]')).toHaveCount(0);
        await expect(page.locator('[name="beforeStep"]')).toHaveValue("VISA_ISSUED");
        await page.locator('[name="beforeStepType"]').selectOption("LESS_EXTERNAL_FEES");
        await page.locator('[name="afterStepType"]').selectOption("PERCENTAGE");
        await page.locator('[name="afterStepValue"]').fill("0");
      } else {
        await fillStandardRules(page, serviceType);
      }

      const body = await savePolicy(page);
      expect(body.data.serviceType).toBe(serviceType);
      expect(body.data.code).toMatch(/^CP_/);
      if (serviceType !== "VISA") {
        expect(body.data.windows.map((rule) => rule.minimumHoursBefore)).toEqual([72, 24]);
      }
      await expect(page).toHaveURL(/settings\/cancellation-policies$/);
    });
  }

  test("Visa percentage requires its value before any API save", async ({ page }) => {
    await page.goto("/admin/settings/cancellation-policies/new");
    await page.locator('[name="sectionCode"]').selectOption("VISA_BOOKING");
    await fillCommonFields(page, "VISA");
    await page.locator('[name="beforeStepType"]').selectOption("LESS_EXTERNAL_FEES");
    await page.locator('[name="afterStepType"]').selectOption("PERCENTAGE");
    let saves = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/api/admin/cancellation-policies")) saves += 1;
    });
    await page.getByRole("button", { name: /Save|حفظ/ }).click();
    await expect(page.getByText(/This field is required|هذا الحقل مطلوب/)).toBeVisible();
    expect(saves).toBe(0);
  });

  test("switching from a timed service to Visa removes incompatible windows", async ({ page }) => {
    await page.goto("/admin/settings/cancellation-policies/new");
    await page.locator('[name="sectionCode"]').selectOption("FLIGHT_BOOKING");
    await page.getByRole("button", { name: /Add|إضافة/ }).click();
    await expect(page.locator('[name="windows.0.minimumHoursBefore"]')).toBeVisible();
    await page.locator('[name="sectionCode"]').selectOption("VISA_BOOKING");
    await expect(page.locator('[name="serviceType"]')).toHaveValue("VISA");
    await expect(page.locator('[name^="windows."]')).toHaveCount(0);
  });

  test("captures full LTR and RTL calendar layouts for human review", async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 781 });
    await page.goto("/admin/settings/cancellation-policies/new");
    await page.locator('[name="sectionCode"]').selectOption("HOTEL_BOOKING");
    await fillCommonFields(page, "ACCOMMODATION");
    await fillStandardRules(page, "ACCOMMODATION");
    await captureCalendarPosition(page, testInfo, { language: "en", position: "top", fileName: "cancellation-policy-ltr-top.png" });
    await captureCalendarPosition(page, testInfo, { language: "en", position: "bottom", fileName: "cancellation-policy-ltr-bottom.png" });

    await setLanguage(page, "ar");
    await page.goto("/admin/settings/cancellation-policies/new");
    await page.locator('[name="sectionCode"]').selectOption("HOTEL_BOOKING");
    await fillCommonFields(page, "ACCOMMODATION");
    await fillStandardRules(page, "ACCOMMODATION");
    await captureCalendarPosition(page, testInfo, { language: "ar", position: "top", fileName: "cancellation-policy-rtl-top.png" });
    await captureCalendarPosition(page, testInfo, { language: "ar", position: "bottom", fileName: "cancellation-policy-rtl-bottom.png" });

    await page.locator('[name="sectionCode"]').selectOption("VISA_BOOKING");
    await fillCommonFields(page, "VISA");
    await page.locator('[name="beforeStepType"]').selectOption("LESS_EXTERNAL_FEES");
    await page.locator('[name="afterStepType"]').selectOption("PERCENTAGE");
    await page.getByRole("button", { name: /Save|حفظ/ }).click();
    await expect(page.getByText(/This field is required|هذا الحقل مطلوب/)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("cancellation-policy-visa-validation-rtl.png"), fullPage: true });
  });

  test("a repeated save submits one policy only", async ({ page }) => {
    await page.goto("/admin/settings/cancellation-policies/new");
    await page.locator('[name="sectionCode"]').selectOption("VISA_BOOKING");
    await fillCommonFields(page, "VISA");
    await page.locator('[name="beforeStepType"]').selectOption("LESS_EXTERNAL_FEES");
    await page.locator('[name="afterStepType"]').selectOption("PERCENTAGE");
    await page.locator('[name="afterStepValue"]').fill("0");
    await page.locator('[name="isActive"]').uncheck();

    let saves = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/api/admin/cancellation-policies")) saves += 1;
    });
    const saved = page.waitForResponse((response) =>
      response.request().method() === "POST" && response.url().includes("/api/admin/cancellation-policies"),
    );
    await page.getByRole("button", { name: /Save|حفظ/ }).dblclick();
    expect((await saved).status()).toBe(201);
    await expect(page).toHaveURL(/settings\/cancellation-policies$/);
    expect(saves).toBe(1);
  });

  test("copy and version flows preserve the original while allowing window edits", async ({ page }) => {
    const original = await createAccommodationPolicy(page);

    await page.goto(`/admin/settings/cancellation-policies/${original.data._id}/clone`);
    await page.locator('[name="version"]').fill("e2e-copy");
    await page.locator("#effectiveFrom").click();
    await page.getByRole("dialog").getByRole("button", { name: /Today|اليوم/i }).click();
    await page.locator('[name="isActive"]').uncheck();
    await page.getByRole("button", { name: /Remove|حذف/ }).last().click();
    const copied = await savePolicy(page);
    expect(copied.data.code).not.toBe(original.data.code);
    expect(copied.data.windows).toHaveLength(1);

    await page.goto(`/admin/settings/cancellation-policies/${original.data._id}/edit`);
    await page.locator('[name="version"]').fill("e2e-v2");
    await page.locator("#effectiveFrom").click();
    await page.getByRole("dialog").getByRole("button", { name: /Today|اليوم/i }).click();
    await page.locator('[name="isActive"]').uncheck();
    await page.locator('[name="windows.0.refundValue"]').fill("75");
    const version = await savePolicy(page);
    expect(version.data.code).toBe(original.data.code);
    expect(version.data.windows[0].refundValue).toBe(75);

    await page.goto(`/admin/settings/cancellation-policies/${original.data._id}/clone`);
    await expect(page.locator('[name="windows.0.refundValue"]')).toHaveValue("100");
  });
});
