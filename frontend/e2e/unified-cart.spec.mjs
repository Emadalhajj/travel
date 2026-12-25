import { expect, test } from "@playwright/test";
import mongoose from "../../backend/node_modules/mongoose/index.js";
import { createHash } from "node:crypto";
import DraftBooking from "../../backend/models/draft-bookings/draft-booking-model.js";
import Inventory from "../../backend/models/inventory-model.js";
import { buildAuthoritativeDraftQuote } from "../../backend/services/pricing/draft-pricing-service.js";

test("Duffel test-mode offers can be added replaced and removed through the browser", async ({ page }) => {
  test.skip(process.env.E2E_DUFFEL_TEST !== "true", "Requires explicitly verified Duffel test credentials");
  test.setTimeout(180000);
  page.setDefaultTimeout(30000);
  await page.goto("/authpage");
  await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
  await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
  await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
  await expect(page).not.toHaveURL(/\/authpage/);
  await page.goto("/services/flights");
  const filtersDrawer = page.getByRole("button", { name: /Search and filters|البحث والفلاتر/ });
  if (await filtersDrawer.isVisible()) await filtersDrawer.click();
  await page.locator("#filter-origin").fill("JED");
  await page.locator("#filter-destination").fill("CAI");
  const departure = new Date();
  departure.setUTCDate(departure.getUTCDate() + 70);
  await page.locator("#departureDate").click();
  const calendar = page.getByRole("dialog").last();
  await calendar.locator("select").nth(1).selectOption(String(departure.getUTCFullYear()));
  await calendar.locator("select").first().selectOption(String(departure.getUTCMonth()));
  await calendar.getByRole("button", { name: String(departure.getUTCDate()), exact: true }).first().click();
  await page.getByRole("button", { name: /Search flights|بحث عن الرحلات/ }).click();
  const offers = page.getByRole("button", { name: /Add flight to unified cart|إضافة الرحلة للسلة الموحدة/ });
  await expect.poll(() => offers.count(), { timeout: 60000 }).toBeGreaterThan(1);
  let updated = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
  await offers.first().click();
  let result = await updated;
  expect(result.ok(), await result.text()).toBe(true);
  const original = (await result.json()).data;
  updated = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
  await offers.nth(1).click();
  result = await updated;
  expect(result.ok(), await result.text()).toBe(true);
  const replacement = (await result.json()).data;
  expect(replacement._id).toBe(original._id);
  expect(replacement.trip.external.offerId).not.toBe(original.trip.external.offerId);
  await page.goto("/cart");
  updated = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
  await page.getByRole("button", { name: /Remove flight offer|حذف عرض الطيران/ }).click();
  result = await updated;
  expect(result.ok(), await result.text()).toBe(true);
  expect((await result.json()).data.trip).toBeFalsy();
  await page.goto("/services/flights");
  if (await filtersDrawer.isVisible()) await filtersDrawer.click();
  await page.locator("#filter-origin").fill("JED");
  await page.locator("#filter-destination").fill("CAI");
  await page.locator("#departureDate").click();
  const nextCalendar = page.getByRole("dialog").last();
  await nextCalendar.locator("select").nth(1).selectOption(String(departure.getUTCFullYear()));
  await nextCalendar.locator("select").first().selectOption(String(departure.getUTCMonth()));
  await nextCalendar.getByRole("button", { name: String(departure.getUTCDate()), exact: true }).first().click();
  await page.getByRole("button", { name: /Search flights|بحث عن الرحلات/ }).click();
  await expect.poll(() => offers.count(), { timeout: 60000 }).toBeGreaterThan(0);
  updated = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
  await offers.first().click();
  result = await updated;
  expect(result.ok(), await result.text()).toBe(true);
  const finalDraft = (await result.json()).data;
  await page.goto("/cart");
  await page.getByRole("button", { name: /Continue booking|متابعة الحجز/ }).last().click();
  await expect(page).toHaveURL(new RegExp(`/booking/draft/${finalDraft._id}/details`));
  await page.getByLabel(/Title|اللقب/).selectOption("MR");
  await page.getByLabel(/First name|الاسم الأول/).fill("Test");
  await page.getByLabel(/Last name|اسم العائلة/).fill("Traveler");
  await page.getByLabel(/Traveler email|بريد المسافر/).fill("traveler@example.com");
  await page.locator('input[type="tel"]').first().fill("500000000");
  await page.getByLabel(/Document number|رقم الوثيقة/).fill("A12345678");
  const nationality = page.locator("label").filter({ hasText: /Nationality|الجنسية/ }).last().locator("input");
  await nationality.fill("Saudi");
  await page.getByRole("option", { name: /Saudi Arabia|السعودية/ }).first().click();
  for (const [label, year] of [[/Birth date|تاريخ الميلاد/, 1990], [/Document expiry date|تاريخ انتهاء الوثيقة/, departure.getUTCFullYear() + 5]]) {
    await page.locator("label").filter({ hasText: label }).getByRole("button").click();
    const datePicker = page.getByRole("dialog").last();
    await datePicker.locator("select").nth(1).selectOption(String(year));
    await datePicker.locator("select").first().selectOption("0");
    await datePicker.getByRole("button", { name: "2", exact: true }).first().click();
  }
  await page.getByRole("button", { name: /Save and review|حفظ والانتقال للمراجعة/ }).click();
  await page.getByRole("button", { name: /Save and continue|نعم، حفظ ومتابعة/ }).click();
  await expect(page).toHaveURL(new RegExp(`/draft-booking/${finalDraft._id}`), { timeout: 30000 });
  await expect(page.getByRole("button", { name: /Continue booking|متابعة الحجز/i }).first()).toBeVisible();
  const priceAccept = page.getByRole("button", { name: /Accept the new price|أوافق على السعر الجديد/ });
  if (await priceAccept.isVisible()) await priceAccept.click();
  await page.getByRole("button", { name: /Continue booking|متابعة الحجز/i }).first().click();
  await expect(page).toHaveURL(new RegExp(`/booking/payment/${finalDraft._id}`));
  await page.getByRole("checkbox", { name: /I accept the terms|أوافق على الشروط/ }).check();
  await page.getByRole("button", { name: /Cash Payment|الدفع النقدي/i }).click();
  const initialize = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/public/payments/initialize"));
  await page.getByRole("button", { name: /Continue Payment|متابعة الدفع/i }).click();
  const initialized = await initialize;
  expect(initialized.ok(), await initialized.text()).toBe(true);
  const transactionId = (await initialized.json()).data.paymentTransactionId;
  await expect(page).toHaveURL(/\/result\?transactionId=/);
  await page.goto(`/admin/payments/payment-transactions/${transactionId}`);
  await page.getByRole("button", { name: /Confirm cash receipt|تأكيد استلام النقد/i }).first().click();
  const capture = page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().includes(`/payment-transactions/${transactionId}/capture`));
  await page.getByRole("dialog").getByRole("button", { name: /Save|حفظ/i }).click();
  const captured = await capture;
  expect(captured.ok(), await captured.text()).toBe(true);
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    const booking = await mongoose.connection.collection("bookings").findOne({ sourceDraft: new mongoose.Types.ObjectId(finalDraft._id) });
    expect(booking?.bookingItems?.trip?.external?.provider).toBe("DUFFEL");
  } finally { await mongoose.disconnect(); }
});

test("two actual visa catalog selections remain visible in the shared guest cart", async ({ page }) => {
  test.skip(!process.env.E2E_CART_SECOND_VISA_ID, "Requires the isolated VISA cart fixture");
  test.setTimeout(90000);
  await page.goto("/services/visas");
  for (const name of [/Cart Visa|تأشيرة السلة/, /Alternative Visa|تأشيرة بديلة/]) {
    await page.locator("article").filter({ hasText: name }).first().getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
  }
  await expect(page.getByLabel(/Guest cart|سلة الزائر/)).toHaveCount(0);
  const cartButton = page.getByRole("button", { name: /Cart, 2 items|السلة، 2 عناصر/ });
  await expect(cartButton).toBeVisible();
  await cartButton.click();
  const menu = page.getByLabel(/Cart details|تفاصيل السلة/);
  await expect(menu).toContainText(/Cart Visa|تأشيرة السلة/);
  await expect(menu).toContainText(/Alternative Visa|تأشيرة بديلة/);
  await expect(menu).toContainText(/calculated after sign-in|يُحسب سعر/);
  await page.locator("main").click({ position: { x: 5, y: 5 } });
  await expect(menu).toHaveCount(0);
  await cartButton.click();
  await menu.getByRole("button", { name: /Manage cart|إدارة السلة/ }).click();
  await expect(page).toHaveURL(/\/cart/);
  const guest = page.getByLabel(/Guest cart|سلة الزائر/);
  await expect(guest).toContainText(/Cart Visa|تأشيرة السلة/);
  await expect(guest).toContainText(/Alternative Visa|تأشيرة بديلة/);
  await expect(page.getByLabel(/Cart details|تفاصيل السلة/)).toHaveCount(0);
});

test("guest selects mixed VISA cart through catalog buttons and enters travelers", async ({ page }) => {
  test.skip(!process.env.E2E_CART_VISA_ID, "Requires the isolated VISA cart fixture");
  test.setTimeout(180000);
  page.setDefaultTimeout(15000);
  for (const route of ["hotels", "trips"]) {
    await page.goto(`/services/${route}`);
    for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
      await page.locator(`#${field}`).click();
      const calendar = page.getByRole("dialog").last();
      await calendar.locator("select").nth(1).selectOption("2030");
      await calendar.locator("select").first().selectOption("9");
      await calendar.getByRole("button", { name: day, exact: true }).first().click();
    }
    if (route === "hotels") await page.locator("article").filter({ hasText: /Cart Room|غرفة السلة/ }).getByRole("button", { name: /Select room|اختيار الغرفة/ }).click();
    else await page.locator("article").filter({ hasText: /Cart Trip|رحلة السلة/ }).first().getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
  }
  await page.goto("/services/visas");
  await page.locator("article").filter({ hasText: /Cart Visa|تأشيرة السلة/ }).first().getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
  await page.goto("/services/extras");
  await page.locator("article").filter({ hasText: /Cart service 1|خدمة السلة 1/ }).getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
  const guest = await page.evaluate(() => JSON.parse(sessionStorage.getItem("travel.guest-cart")));
  expect(guest.items.map((item) => item.type)).toEqual(["ROOM_TYPE", "TRIP_DEPARTURE", "VISA", "EXTRA_SERVICE"]);
  if (process.env.E2E_CART_SECOND_DEPARTURE_ID && process.env.E2E_CART_SECOND_ROOM_ID) {
    for (const [index, name, select] of [[0, /Alternate Room|غرفة بديلة/, /Select room|اختيار الغرفة/], [1, /Second Trip|رحلة ثانية/, /Add to selected services|إضافة إلى الخدمات المختارة/]]) {
      await page.goto("/cart");
      await page.getByRole("region", { name: /Selected products|المنتجات المختارة/ }).getByRole("button", { name: /Edit service|تعديل الخدمة/ }).nth(index).click();
      for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
        await page.locator(`#${field}`).click();
        const calendar = page.getByRole("dialog").last();
        await calendar.locator("select").nth(1).selectOption("2030");
        await calendar.locator("select").first().selectOption("9");
        await calendar.getByRole("button", { name: day, exact: true }).first().click();
      }
      await page.locator("article").filter({ hasText: name }).getByRole("button", { name: select }).click();
      await expect(page).toHaveURL(/\/cart/);
    }
    const changedGuest = await page.evaluate(() => JSON.parse(sessionStorage.getItem("travel.guest-cart")));
    expect(changedGuest.items.filter((item) => item.type === "ROOM_TYPE")).toHaveLength(1);
    expect(changedGuest.items.filter((item) => item.type === "TRIP_DEPARTURE")).toHaveLength(1);
    expect(changedGuest.items.find((item) => item.type === "ROOM_TYPE").productId).toBe(process.env.E2E_CART_SECOND_ROOM_ID);
    expect(changedGuest.items.find((item) => item.type === "TRIP_DEPARTURE").productId).toBe(process.env.E2E_CART_SECOND_DEPARTURE_ID);
    await page.reload();
    await expect(page.getByRole("button", { name: /Cart, 4 items|السلة، 4 عناصر/ })).toBeVisible();
  }
  await page.getByRole("button", { name: /Cart, 4 items|السلة، 4 عناصر/ }).click();
  const guestDropdown = page.getByLabel(/Cart details|تفاصيل السلة/);
  await expect(guestDropdown).toContainText(/Room|غرفة/);
  await expect(guestDropdown).toContainText(/Trip|رحلة/);
  await expect(guestDropdown).toContainText(/Visa|تأشيرة/i);
  await expect(guestDropdown).toContainText(/Cart service|خدمة السلة/);
  await guestDropdown.getByRole("button", { name: /Continue booking|متابعة الحجز/ }).click();
  await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
  await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
  const merge = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
  await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
  await expect(page).toHaveURL(/\/cart/);
  const result = await merge;
  expect(result.ok(), await result.text()).toBe(true);
  const draft = (await result.json()).data;
  if (process.env.E2E_CART_SECOND_DEPARTURE_ID) {
    expect(String(draft.hotel.roomTypeId)).toBe(process.env.E2E_CART_SECOND_ROOM_ID);
    expect(String(draft.trip.departureId)).toBe(process.env.E2E_CART_SECOND_DEPARTURE_ID);
    expect(draft.pricing.lines.find((line) => line.sourceType === "ROOM_TYPE").sourceId).toBe(process.env.E2E_CART_SECOND_ROOM_ID);
    expect(draft.pricing.lines.find((line) => line.sourceType === "TRIP_DEPARTURE").sourceId).toBe(process.env.E2E_CART_SECOND_DEPARTURE_ID);
  }
  expect(draft.pricing.lines.map((line) => line.sourceType)).toEqual(["ROOM_TYPE", "TRIP_DEPARTURE", "VISA", "EXTRA_SERVICE"]);
  await expect(page.getByRole("region", { name: /Selected products|المنتجات المختارة/ })).toContainText(/Visa|تأشيرة/i);
  const cartRegion = page.getByRole("region", { name: /Selected products|المنتجات المختارة/ });
  if (process.env.E2E_CART_SECOND_DEPARTURE_ID && process.env.E2E_CART_SECOND_ROOM_ID) {
    for (const [index, name, select, expectedId, sourceType] of [[0, /Cart Room|غرفة السلة/, /Select room|اختيار الغرفة/, process.env.E2E_CART_ROOM_ID, "ROOM_TYPE"], [1, /Cart Trip|رحلة السلة/, /Add to selected services|إضافة إلى الخدمات المختارة/, process.env.E2E_CART_DEPARTURE_ID, "TRIP_DEPARTURE"]]) {
      await cartRegion.locator("article").nth(index).getByRole("button", { name: /Edit service|تعديل الخدمة/ }).click();
      for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
        await page.locator(`#${field}`).click();
        const calendar = page.getByRole("dialog").last();
        await calendar.locator("select").nth(1).selectOption("2030");
        await calendar.locator("select").first().selectOption("9");
        await calendar.getByRole("button", { name: day, exact: true }).first().click();
      }
      const mutation = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
      await page.locator("article").filter({ hasText: name }).getByRole("button", { name: select }).click();
      const response = await mutation;
      expect(response.ok(), await response.text()).toBe(true);
      const updated = (await response.json()).data;
      expect(updated.pricing.lines.find((line) => line.sourceType === sourceType).sourceId).toBe(expectedId);
      await page.goto(`/cart?draftId=${draft._id}`);
      await expect(cartRegion.locator("article")).toHaveCount(4);
      await page.reload();
      await expect(cartRegion.locator("article")).toHaveCount(4);
    }
  }
  for (const [index, component] of [[0, "ROOM_TYPE"], [1, "TRIP_DEPARTURE"]]) {
    const mutation = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
    await cartRegion.locator("article").nth(index).getByRole("button", { name: /Remove service|حذف الخدمة/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: /^(Remove|حذف)$/ }).click();
    const rejected = await mutation;
    expect(rejected.ok()).toBe(false);
    await expect(page.getByRole("alert").first()).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: /Cancel|إلغاء/ }).click();
    await page.reload();
    await expect(cartRegion.locator("article")).toHaveCount(4);
    expect(draft.pricing.lines.some((line) => line.sourceType === component)).toBe(true);
  }
  const visaRow = cartRegion.locator("article").nth(2);
  await visaRow.getByRole("button", { name: /Edit service|تعديل الخدمة/ }).click();
  await expect(page).toHaveURL(/\/services\/visas/);
  await page.locator("article").filter({ hasText: /Alternative Visa|تأشيرة بديلة/ }).getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
  await expect(page.getByRole("alert")).toContainText(/already contains a visa|تحتوي السلة على تأشيرة/);
  await page.goto("/cart");
  const visaRemoval = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
  await cartRegion.locator("article").nth(2).getByRole("button", { name: /Remove service|حذف الخدمة/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^(Remove|حذف)$/ }).click();
  const visaRemovedResponse = await visaRemoval;
  expect(visaRemovedResponse.ok(), await visaRemovedResponse.text()).toBe(true);
  const withoutVisa = (await visaRemovedResponse.json()).data;
  expect(withoutVisa.pricing.lines.some((line) => line.sourceType === "VISA")).toBe(false);
  await page.reload();
  await expect(cartRegion.locator("article")).toHaveCount(3);
  await page.goto("/services/visas");
  const visaAdd = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
  await page.locator("article").filter({ hasText: /Alternative Visa|تأشيرة بديلة/ }).getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
  const visaAddResponse = await visaAdd;
  expect(visaAddResponse.ok(), await visaAddResponse.text()).toBe(true);
  const changedVisa = (await visaAddResponse.json()).data;
  expect(changedVisa.pricing.lines.find((line) => line.sourceType === "VISA").sourceId).toBe(process.env.E2E_CART_SECOND_VISA_ID);
  await expect(page).toHaveURL(/\/cart/);
  const extraRow = page.locator("article").filter({ hasText: /Cart service 1|خدمة السلة 1/ });
  const removed = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
  await extraRow.getByRole("button", { name: /Remove service|حذف الخدمة/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^(Remove|حذف)$/ }).click();
  const removedResponse = await removed;
  expect(removedResponse.ok(), await removedResponse.text()).toBe(true);
  const afterRemoval = (await removedResponse.json()).data;
  expect(afterRemoval.pricing.lines.some((line) => line.sourceType === "EXTRA_SERVICE")).toBe(false);
  await page.reload();
  await expect(cartRegion.locator("article")).toHaveCount(3);
  await expect(page.locator("article").filter({ hasText: /Cart service 1|خدمة السلة 1/ })).toHaveCount(0);
  await page.goto(`/services/extras?draftId=${draft._id}`);
  if (/\/authpage/.test(page.url())) {
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    await expect(page).not.toHaveURL(/\/authpage/);
    await page.goto(`/services/extras?draftId=${draft._id}`);
  }
  await expect(page.getByRole("button", { name: /View and manage cart|عرض وإدارة السلة/ })).toBeVisible();
  await expect(page.getByTestId("booking-pricing-summary")).toContainText(String(afterRemoval.pricing.total));
  const added = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
  await page.locator("article").filter({ hasText: /Cart service 1|خدمة السلة 1/ }).getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
  const addedResponse = await added;
  expect(addedResponse.ok(), await addedResponse.text()).toBe(true);
  const afterAdd = (await addedResponse.json()).data;
  expect(afterAdd.pricing.lines.some((line) => line.sourceType === "EXTRA_SERVICE")).toBe(true);
  expect(afterAdd.__v).toBeGreaterThan(afterRemoval.__v);
  await page.goto("/cart");
  await expect(cartRegion.locator("article")).toHaveCount(4);
  await expect(page.getByRole("button", { name: /Cart, 4 items|السلة، 4 عناصر/ })).toBeVisible();
  await page.getByRole("button", { name: /Cart, 4 items|السلة، 4 عناصر/ }).click();
  const savedDropdown = page.getByLabel(/Cart details|تفاصيل السلة/);
  await expect(savedDropdown).toContainText(/Visa|تأشيرة/i);
  await expect(savedDropdown).toContainText(/Saved total|الإجمالي المحفوظ/);
  await savedDropdown.getByRole("button", { name: /Continue booking|متابعة الحجز/ }).click();
  await expect(page).toHaveURL(new RegExp(`/booking/draft/${draft._id}/details`));
  await page.goBack();
  await expect(page).toHaveURL(/\/cart/);
  await page.getByRole("button", { name: /Continue booking|متابعة الحجز/ }).last().click();
  await expect(page).toHaveURL(new RegExp(`/booking/draft/${draft._id}/details`));
  await page.getByLabel(/Customer name|اسم العميل/).fill("Test Traveler");
  await page.locator('input[type="tel"]').first().fill("500000000");
  await page.getByLabel(/Email|البريد الإلكتروني/).first().fill("traveler@example.com");
  await page.getByLabel(/Full name|الاسم الكامل/).fill("Test Traveler");
  await page.getByLabel(/Passport number|رقم الجواز/).fill("A12345678");
  const nationality = page.locator("label").filter({ hasText: /Nationality|الجنسية/ }).last().locator("input");
  await nationality.fill("Saudi");
  await page.getByRole("option", { name: /Saudi Arabia|السعودية/ }).first().click();
  await page.locator("label").filter({ hasText: /Birth date|تاريخ الميلاد/ }).getByRole("button").click();
  const birthCalendar = page.getByRole("dialog").last();
  await birthCalendar.locator("select").nth(1).selectOption("1990");
  await birthCalendar.locator("select").first().selectOption("0");
  await birthCalendar.getByRole("button", { name: "2", exact: true }).first().click();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=", "base64");
  for (let index = 0; index < 2; index += 1) await page.locator('input[type="file"]').nth(index).setInputFiles({ name: `document-${index}.png`, mimeType: "image/png", buffer: png });
  await page.getByRole("button", { name: /Save and review|حفظ والانتقال للمراجعة/ }).click();
  await page.getByRole("button", { name: /Save and continue|نعم، حفظ ومتابعة/ }).click();
  await expect(page).toHaveURL(new RegExp(`/draft-booking/${draft._id}`), { timeout: 30000 });
  await expect(page.getByRole("button", { name: /Continue booking|متابعة الحجز/i }).first()).toBeVisible();
  const accept = page.getByRole("button", { name: /Accept the new price|أوافق على السعر الجديد/ });
  if (await accept.isVisible()) await accept.click();
  await page.getByRole("button", { name: /Continue booking|متابعة الحجز/i }).first().click();
  await expect(page).toHaveURL(new RegExp(`/booking/payment/${draft._id}`));
  const paymentAccept = page.getByRole("button", { name: /Accept the new price|أوافق على السعر الجديد/ });
  if (await paymentAccept.isVisible()) await paymentAccept.click();
  await page.getByRole("checkbox", { name: /I accept the terms|أوافق على الشروط/ }).check();
  await page.getByRole("button", { name: /Cash Payment|الدفع النقدي/i }).click();
  const initialize = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/public/payments/initialize"));
  await page.getByRole("button", { name: /Continue Payment|متابعة الدفع/i }).click();
  const initialized = await initialize;
  expect(initialized.ok(), await initialized.text()).toBe(true);
  const transactionId = (await initialized.json()).data.paymentTransactionId;
  await expect(page).toHaveURL(/\/result\?transactionId=/);
  await page.goto(`/admin/payments/payment-transactions/${transactionId}`);
  await page.getByRole("button", { name: /Confirm cash receipt|تأكيد استلام النقد/i }).first().click();
  const capture = page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().includes(`/payment-transactions/${transactionId}/capture`));
  await page.getByRole("dialog").getByRole("button", { name: /Save|حفظ/i }).click();
  const captured = await capture;
  expect(captured.ok(), await captured.text()).toBe(true);
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    const bookings = mongoose.connection.collection("bookings");
    const booking = await bookings.findOne({ sourceDraft: new mongoose.Types.ObjectId(draft._id) });
    expect(booking).toBeTruthy();
    expect(String(booking.bookingItems.visa.visaId)).toBe(process.env.E2E_CART_SECOND_VISA_ID);
    expect(String(booking.bookingItems.room.roomTypeId)).toBe(String(afterAdd.hotel.roomTypeId));
    expect(String(booking.bookingItems.trip.departureId)).toBe(String(afterAdd.trip.departureId));
    expect(booking.pricing.total).toBe(afterAdd.pricing.total);
    expect(booking.bookingItems.extraServices).toHaveLength(1);
    expect(await bookings.countDocuments({ sourceDraft: new mongoose.Types.ObjectId(draft._id) })).toBe(1);
  } finally { await mongoose.disconnect(); }
});

test("authenticated catalog buttons save hotel trip and extras to the same cart", async ({ page }) => {
  test.setTimeout(120000);
  await page.goto("/authpage");
  await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
  await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
  await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
  await expect(page).not.toHaveURL(/\/authpage/);
  await page.goto("/services/extras");
  const extraResponse = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
  await page.locator("article").filter({ hasText: /Cart service 1|خدمة السلة 1/ }).getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
  const extra = await extraResponse;
  expect(extra.ok(), await extra.text()).toBe(true);
  const draftId = (await extra.json()).data._id;
  for (const route of ["hotels", "trips"]) {
    await page.goto(`/services/${route}`);
    for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
      await page.locator(`#${field}`).click();
      const calendar = page.getByRole("dialog").last();
      await calendar.locator("select").nth(1).selectOption("2030");
      await calendar.locator("select").first().selectOption("9");
      await calendar.getByRole("button", { name: day, exact: true }).first().click();
    }
    const update = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
    if (route === "hotels") await page.locator("article").filter({ hasText: /Cart Room|غرفة السلة/ }).getByRole("button", { name: /Select room|اختيار الغرفة/ }).click();
    else await page.locator("article").filter({ hasText: /Cart Trip|رحلة السلة/ }).first().getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
    const response = await update;
    expect(response.ok(), await response.text()).toBe(true);
    expect((await response.json()).data._id).toBe(draftId);
  }
  await page.goto(`/cart?draftId=${draftId}`);
  const products = page.getByRole("region", { name: /Selected products|المنتجات المختارة/ });
  await expect(products.locator("article")).toHaveCount(3);
  if (process.env.E2E_CART_SECOND_DEPARTURE_ID) {
  await products.locator("article").nth(0).getByRole("button", { name: /Edit service|تعديل الخدمة/ }).click();
  await expect(page).toHaveURL(/\/services\/hotels/);
  for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
    await page.locator(`#${field}`).click();
    const calendar = page.getByRole("dialog").last();
    await calendar.locator("select").nth(1).selectOption("2030");
    await calendar.locator("select").first().selectOption("9");
    await calendar.getByRole("button", { name: day, exact: true }).first().click();
  }
  const roomChange = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
  await page.locator("article").filter({ hasText: /Alternate Room|غرفة بديلة/ }).getByRole("button", { name: /Select room|اختيار الغرفة/ }).click();
  const roomResponse = await roomChange;
  expect(roomResponse.ok(), await roomResponse.text()).toBe(true);
  const changedRoom = (await roomResponse.json()).data;
  expect(String(changedRoom.hotel.roomTypeId)).toBe(process.env.E2E_CART_SECOND_ROOM_ID);
  expect(changedRoom.pricing.lines.find((line) => line.sourceType === "ROOM_TYPE").sourceId).toBe(process.env.E2E_CART_SECOND_ROOM_ID);
  await page.goto(`/cart?draftId=${draftId}`);
  await expect(products.locator("article")).toHaveCount(3);
  await page.reload();
  await expect(products.locator("article")).toHaveCount(3);
  await products.locator("article").nth(1).getByRole("button", { name: /Edit service|تعديل الخدمة/ }).click();
  await expect(page).toHaveURL(/\/services\/trips/);
  for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
    await page.locator(`#${field}`).click();
    const calendar = page.getByRole("dialog").last();
    await calendar.locator("select").nth(1).selectOption("2030");
    await calendar.locator("select").first().selectOption("9");
    await calendar.getByRole("button", { name: day, exact: true }).first().click();
  }
  const replacement = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
  await page.locator("article").filter({ hasText: /Second Trip|رحلة ثانية/ }).getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
  const replacementResponse = await replacement;
  expect(replacementResponse.ok(), await replacementResponse.text()).toBe(true);
  const replacedDraft = (await replacementResponse.json()).data;
  expect(String(replacedDraft.trip.departureId)).not.toBe(process.env.E2E_CART_DEPARTURE_ID);
  expect(replacedDraft.pricing.lines.find((line) => line.sourceType === "TRIP_DEPARTURE").sourceId).toBe(String(replacedDraft.trip.departureId));
  await page.goto(`/cart?draftId=${draftId}`);
  await expect(products.locator("article")).toHaveCount(3);
  await page.reload();
  await expect(products.locator("article")).toHaveCount(3);
  }
  for (const [index, type] of [[1, "TRIP_DEPARTURE"], [0, "ROOM_TYPE"]]) {
    const update = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
    await products.locator("article").nth(index).getByRole("button", { name: /Remove service|حذف الخدمة/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: /^(Remove|حذف)$/ }).click();
    const response = await update;
    expect(response.ok(), await response.text()).toBe(true);
    const saved = (await response.json()).data;
    expect(saved.pricing.lines.some((line) => line.sourceType === type)).toBe(false);
    if (type === "TRIP_DEPARTURE") expect(saved.trip).toBeFalsy();
    else expect(saved.hotel?.roomTypeId).toBeFalsy();
    await page.reload();
    await expect(products.locator("article")).toHaveCount(type === "TRIP_DEPARTURE" ? 2 : 1);
  }
});

test("visa guest mixed cart reaches booking", async ({ page, request }) => {
  test.skip(!process.env.E2E_CART_VISA_ID, "Requires the isolated VISA cart fixture");
  test.setTimeout(120000);
  await page.goto("/services/extras");
  const guest = { items: [
    { type: "ROOM_TYPE", productId: process.env.E2E_CART_ROOM_ID, hotel: { checkIn: "2030-10-02", checkOut: "2030-10-04", roomsCount: 1, adults: 1 } },
    { type: "TRIP_DEPARTURE", productId: process.env.E2E_CART_DEPARTURE_ID, tripId: process.env.E2E_CART_TRIP_ID },
    { type: "VISA", productId: process.env.E2E_CART_VISA_ID },
    { type: "EXTRA_SERVICE", productId: process.env.E2E_CART_SERVICE_IDS.split(",")[0] },
  ], criteria: { travelersCount: 1, startDate: "", endDate: "" } };
  await page.evaluate((value) => sessionStorage.setItem("travel.guest-cart", JSON.stringify(value)), guest);
  await page.reload();
  await page.getByRole("button", { name: /Sign in to continue|تسجيل الدخول للمتابعة/ }).click();
  await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
  await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
  const login = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
  await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
  const headers = { Authorization: `Bearer ${(await (await login).json()).token}` };
  await expect(page).toHaveURL(/\/services\/extras/);
  const merge = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
  await page.getByRole("button", { name: /Merge guest cart|دمج سلة الزائر/ }).click();
  const result = await merge;
  expect(result.ok(), await result.text()).toBe(true);
  const draft = (await result.json()).data;
  expect(draft.pricing.lines.map((line) => line.sourceType)).toEqual(["ROOM_TYPE", "TRIP_DEPARTURE", "VISA", "EXTRA_SERVICE"]);
  expect(await page.evaluate(() => sessionStorage.getItem("travel.guest-cart"))).toBeNull();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=", "base64");
  const docs = [];
  for (const documentType of ["PASSPORT", "PERSONAL_PHOTO"]) {
    const upload = await request.post(`${process.env.E2E_API_URL}/draft-bookings/${draft._id}/documents`, { headers, multipart: { documentType, document: { name: "test.png", mimeType: "image/png", buffer: png } } });
    expect(upload.ok(), await upload.text()).toBe(true);
    docs.push((await upload.json()).data.url);
  }
  const details = await request.patch(`${process.env.E2E_API_URL}/draft-bookings/${draft._id}`, { headers, data: { expectedVersion: draft.__v, customer: { name: "Test Traveler", phone: "0500000000" }, travelers: [{ travelerId: "adult-1", fullName: "Test Traveler", passengerCategory: "adult", passportImage: docs[0], personalPhoto: docs[1] }], currentStep: "review" } });
  expect(details.ok(), await details.text()).toBe(true);
  const reviewed = (await details.json()).data;
  const consent = await request.post(`${process.env.E2E_API_URL}/draft-bookings/${draft._id}/price-change-acceptance`, { headers, data: { accepted: true, pricingFingerprint: reviewed.priceChangeConsent.pricingFingerprint } });
  expect(consent.ok(), await consent.text()).toBe(true);
  const read = await request.get(`${process.env.E2E_API_URL}/draft-bookings/${draft._id}`, { headers });
  const contract = (await read.json()).data.policyContract;
  const terms = await request.post(`${process.env.E2E_API_URL}/draft-bookings/${draft._id}/terms-acceptance`, { headers, data: { accepted: true, locale: "en", termsVersion: contract.legalDocuments.terms.version, privacyVersion: contract.legalDocuments.privacy.version, cancellationPolicyVersions: contract.acceptanceVersions.cancellationPolicies || [] } });
  expect(terms.ok(), await terms.text()).toBe(true);
  const payment = await request.post(`${process.env.E2E_API_URL}/public/payments/initialize`, { headers, data: { draftId: draft._id, configurationId: process.env.E2E_CART_HOTEL_CONFIGURATION_ID, sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CASH" } });
  expect(payment.ok(), await payment.text()).toBe(true);
  const capture = await request.patch(`${process.env.E2E_API_URL}/payment-transactions/${(await payment.json()).data.paymentTransactionId}/capture`, { headers, data: {} });
  expect(capture.ok(), await capture.text()).toBe(true);
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    const bookings = mongoose.connection.collection("bookings");
    const booking = await bookings.findOne({ sourceDraft: new mongoose.Types.ObjectId(draft._id) });
    expect(booking).toBeTruthy();
    expect(String(booking.bookingItems.visa.visaId)).toBe(process.env.E2E_CART_VISA_ID);
    expect(booking.bookingItems.extraServices).toHaveLength(1);
    expect(await bookings.countDocuments({ sourceDraft: new mongoose.Types.ObjectId(draft._id) })).toBe(1);
  } finally { await mongoose.disconnect(); }
});

test.describe("guest cart recovery", () => {
test.describe.configure({ timeout: 120000 });
test("guest unmerged cart stays isolated when switching accounts", async ({ page, request }) => {
  test.setTimeout(120000); page.setDefaultTimeout(15000);
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    const users = mongoose.connection.collection("User");
    const original = await users.findOne({ email: process.env.E2E_ADMIN_EMAIL });
    const { _id, ...copy } = original;
    const secondEmail = `guest-isolation-${Date.now()}@example.com`;
    await users.insertOne({ ...copy, email: secondEmail, username: secondEmail });
    for (const route of ["hotels", "trips"]) {
      await page.goto(`/services/${route}`);
      for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
        await page.locator(`#${field}`).click();
        const calendar = page.getByRole("dialog").last();
        await calendar.locator("select").nth(1).selectOption("2030");
        await calendar.locator("select").first().selectOption("9");
        await calendar.getByRole("button", { name: day, exact: true }).first().click();
      }
      if (route === "hotels") await page.getByRole("button", { name: /Select room|اختيار الغرفة/ }).first().click();
      else await page.locator("article").filter({ hasText: /Cart Trip|رحلة السلة/ }).first().getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
    }
    await page.goto("/services/extras");
    await page.locator("article").filter({ hasText: /Cart service 1|خدمة السلة 1/ }).getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
    await page.reload();
    const guest = await page.evaluate(() => JSON.parse(sessionStorage.getItem("travel.guest-cart")));
    expect(guest.items.map((item) => item.type)).toEqual(["ROOM_TYPE", "TRIP_DEPARTURE", "EXTRA_SERVICE"]);
    await page.getByRole("button", { name: /Sign in to continue|تسجيل الدخول للمتابعة/ }).click();
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    await expect(page).toHaveURL(/\/services\/extras/);
    await expect(page.getByRole("button", { name: /Merge guest cart|دمج سلة الزائر/ })).toBeVisible();
    const logout = page.waitForResponse((response) => response.url().includes("/auth/logout"));
    await page.getByRole("button", { name: /logout|log out|تسجيل الخروج/i }).click();
    await logout;
    await page.goto("/authpage");
    await page.locator("#login-email").fill(secondEmail);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    const secondLogin = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    const token = (await (await secondLogin).json()).token;
    await expect(page).not.toHaveURL(/\/authpage/);
    await page.goto("/services/extras");
    await expect(page.getByRole("button", { name: /Merge guest cart|دمج سلة الزائر/ })).toHaveCount(0);
    await expect(page.getByText(/Hotel:|فندق:/)).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("button", { name: /Merge guest cart|دمج سلة الزائر/ })).toHaveCount(0);
    expect(await page.evaluate((owner) => JSON.parse(sessionStorage.getItem(`travel.guest-cart.${owner}`)), String(_id))).toEqual(guest);
    const created = await request.post(`${process.env.E2E_API_URL}/draft-bookings`, { headers: { Authorization: `Bearer ${token}` }, data: {} });
    expect(created.ok(), await created.text()).toBe(true);
    const secondDraft = (await created.json()).data;
    expect(secondDraft.hotel?.roomTypeId).toBeFalsy();
    expect(secondDraft.trip?.departureId).toBeFalsy();
    expect(secondDraft.data?.selectedProducts || []).toHaveLength(0);
    const secondLogout = page.waitForResponse((response) => response.url().includes("/auth/logout"));
    await page.getByRole("button", { name: /logout|log out|تسجيل الخروج/i }).click();
    await secondLogout;
    await page.goto("/authpage");
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    await expect(page).not.toHaveURL(/\/authpage/);
    await page.goto("/services/extras");
    await expect(page.getByRole("button", { name: /Merge guest cart|دمج سلة الزائر/ })).toBeVisible();
    await page.evaluate(({ owner, guest, serviceId }) => {
      sessionStorage.setItem(`travel.guest-cart.${owner}.pending.1`, JSON.stringify(guest));
      sessionStorage.setItem(`travel.guest-cart.${owner}`, JSON.stringify({ items: [{ type: "EXTRA_SERVICE", productId: serviceId, nameEn: "Saved extra" }], criteria: guest.criteria }));
    }, { owner: String(_id), guest, serviceId: process.env.E2E_CART_SERVICE_IDS.split(",")[1] });
    await page.reload();
    await page.getByRole("button", { name: /Open saved cart 1|فتح السلة المحفوظة 1/ }).click();
    await expect(page.getByText(/Hotel:|فندق:/)).toBeVisible();
    expect(await page.evaluate((owner) => JSON.parse(sessionStorage.getItem(`travel.guest-cart.${owner}.pending.2`)).items[0].nameEn, String(_id))).toBe("Saved extra");
    const merge = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
    await page.getByRole("button", { name: /Merge guest cart|دمج سلة الزائر/ }).click();
    const mergedResponse = await merge;
    expect(mergedResponse.ok(), await mergedResponse.text()).toBe(true);
    const merged = (await mergedResponse.json()).data;
    expect(String(merged.hotel.roomTypeId)).toBe(process.env.E2E_CART_ROOM_ID);
    expect(String(merged.trip.departureId)).toBe(process.env.E2E_CART_DEPARTURE_ID);
    expect(merged.pricing.lines.map((line) => line.sourceType)).toEqual(["ROOM_TYPE", "TRIP_DEPARTURE", "EXTRA_SERVICE"]);
    expect(String(merged._id)).not.toBe(String(secondDraft._id));
    await page.getByRole("button", { name: /Continue to review|متابعة إلى المراجعة/ }).click();
    await expect(page).toHaveURL(new RegExp(`/booking/draft/${merged._id}/details`));
  } finally { await mongoose.disconnect(); }
});
});

test("guest existing draft: merge preserves and deduplicates extras", async ({ page, request }) => {
  test.setTimeout(120000); page.setDefaultTimeout(15000);
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    const services = process.env.E2E_CART_SERVICE_IDS.split(",");
    await page.goto("/services/extras");
    for (const number of [1, 2]) await page.locator("article").filter({ hasText: new RegExp(`Cart service ${number}|خدمة السلة ${number}`) }).getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
    await page.getByRole("button", { name: /Sign in to continue|تسجيل الدخول للمتابعة/ }).click();
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    const login = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    const headers = { Authorization: `Bearer ${(await (await login).json()).token}` };
    await expect(page).toHaveURL(/\/services\/extras/);
    const original = await DraftBooking.findById(process.env.E2E_CART_HOTEL_DRAFT_ID).lean();
    const initial = await request.put(`${process.env.E2E_API_URL}/draft-bookings/${original._id}/cart`, { headers, data: { expectedVersion: original.__v, items: [{ type: "EXTRA_SERVICE", productId: services[0] }], travelersCount: 1 } });
    expect(initial.ok(), await initial.text()).toBe(true);
    await page.evaluate(({ userId, draftId }) => sessionStorage.setItem(`travel.extra-cart.${userId}`, draftId), { userId: String(original.user), draftId: String(original._id) });
    await page.goto("/services/extras");
    await expect(page.getByTestId("booking-pricing-summary")).toBeVisible();
    const result = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
    await page.getByRole("button", { name: /Merge guest cart|دمج سلة الزائر/ }).click();
    const response = await result; expect(response.ok(), await response.text()).toBe(true);
    const merged = (await response.json()).data;
    expect(String(merged._id)).toBe(String(original._id));
    expect(String(merged.hotel.roomTypeId)).toBe(process.env.E2E_CART_ROOM_ID);
    expect(merged.pricing.lines.filter((line) => line.sourceType === "EXTRA_SERVICE").map((line) => String(line.sourceId)).sort()).toEqual([...services].sort());
    expect(merged.__v).toBeGreaterThan(original.__v);
    expect(await page.evaluate(() => sessionStorage.getItem("travel.guest-cart"))).toBeNull();
  } finally { await mongoose.disconnect(); }
});

for (const type of ["ROOM_TYPE", "TRIP_DEPARTURE"]) test(`guest existing draft: ${type} conflict preserves both carts`, async ({ page, request }) => {
  test.setTimeout(120000); page.setDefaultTimeout(15000);
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    await page.goto("/authpage");
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    const login = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    const headers = { Authorization: `Bearer ${(await (await login).json()).token}` };
    let saved = await DraftBooking.findById(process.env.E2E_CART_HOTEL_DRAFT_ID).lean();
    if (type === "TRIP_DEPARTURE") {
      const response = await request.put(`${process.env.E2E_API_URL}/draft-bookings/${saved._id}/cart`, { headers, data: { expectedVersion: saved.__v, travelersCount: 1, items: [{ type: "TRIP_DEPARTURE", productId: process.env.E2E_CART_DEPARTURE_ID, tripId: process.env.E2E_CART_TRIP_ID }] } });
      expect(response.ok(), await response.text()).toBe(true);
      saved = await DraftBooking.findById(saved._id).lean();
    }
    const guest = { items: [type === "ROOM_TYPE" ? { type, productId: process.env.E2E_CART_ROOM_ID, hotel: { roomTypeId: process.env.E2E_CART_ROOM_ID, checkIn: "2030-10-02", checkOut: "2030-10-04", roomsCount: 1, adults: 1, children: 0 } } : { type, productId: process.env.E2E_CART_DEPARTURE_ID, tripId: process.env.E2E_CART_TRIP_ID }], criteria: { travelersCount: 1, startDate: "", endDate: "" } };
    await page.goto("/services/extras");
    await page.evaluate(({ userId, draftId, guest }) => { sessionStorage.setItem(`travel.extra-cart.${userId}`, draftId); sessionStorage.setItem(`travel.guest-cart.${userId}`, JSON.stringify(guest)); }, { userId: String(saved.user), draftId: String(saved._id), guest });
    await page.reload();
    await expect(page.getByTestId("booking-pricing-summary")).toBeVisible();
    saved = await DraftBooking.findById(saved._id).lean();
    await page.getByRole("button", { name: /Merge guest cart|دمج سلة الزائر/ }).click();
    await expect(page.getByRole("alert").filter({ hasText: /conflicts with the draft|تتعارض اختيارات الفندق/ })).toBeVisible();
    const after = await DraftBooking.findById(saved._id).lean();
    expect(after.__v).toBe(saved.__v);
    expect(JSON.stringify(after.hotel)).toBe(JSON.stringify(saved.hotel));
    expect(JSON.stringify(after.trip)).toBe(JSON.stringify(saved.trip));
    expect(await page.evaluate((userId) => JSON.parse(sessionStorage.getItem(`travel.guest-cart.${userId}`)), String(saved.user))).toEqual(guest);
  } finally { await mongoose.disconnect(); }
});

test("guest account isolation: switch users without restoring another user's draft", async ({ page, request }) => {
  test.setTimeout(120000); page.setDefaultTimeout(15000);
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    const users = mongoose.connection.collection("User");
    const first = await users.findOne({ email: process.env.E2E_ADMIN_EMAIL });
    const secondEmail = `cart-isolation-${Date.now()}@example.com`;
    const { _id, ...copy } = first;
    await users.insertOne({ ...copy, email: secondEmail, username: secondEmail });
    await page.goto("/authpage");
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    const firstLogin = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    expect((await firstLogin).ok()).toBe(true);
    await expect(page).not.toHaveURL(/\/authpage/);
    await page.goto("/services/extras");
    await page.evaluate(({ userId, draftId }) => sessionStorage.setItem(`travel.extra-cart.${userId}`, draftId), { userId: String(_id), draftId: process.env.E2E_CART_HOTEL_DRAFT_ID });
    await page.goto(`/services/extras?draftId=${process.env.E2E_CART_HOTEL_DRAFT_ID}`);
    await expect(page.getByTestId("booking-pricing-summary")).toBeVisible();
    const logout = page.waitForResponse((response) => response.url().includes("/auth/logout"));
    await page.getByRole("button", { name: /logout|log out|تسجيل الخروج/i }).click();
    await logout;
    await page.goto("/authpage");
    await page.locator("#login-email").fill(secondEmail);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    const login = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    const response = await login; expect(response.ok(), await response.text()).toBe(true);
    const token = (await response.json()).token;
    const otherDraft = await request.get(`${process.env.E2E_API_URL}/draft-bookings/${process.env.E2E_CART_HOTEL_DRAFT_ID}`, { headers: { Authorization: `Bearer ${token}` } });
    expect([403, 404]).toContain(otherDraft.status());
    await page.goto("/services/extras");
    await expect(page).not.toHaveURL(new RegExp(process.env.E2E_CART_HOTEL_DRAFT_ID));
    await expect(page.getByTestId("booking-pricing-summary")).toHaveCount(0);
  } finally { await mongoose.disconnect(); }
});

test("guest triple cart: hotel trip extras refresh login merge review", async ({ page }) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(20000);
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    const writes = [];
    page.on("request", (entry) => { if (entry.url().includes("/draft-bookings") && ["POST", "PUT", "PATCH"].includes(entry.method())) writes.push(entry.url()); });
    for (const route of ["hotels", "trips"]) {
      console.log(`guest cart: selecting ${route}`);
      await page.goto(`/services/${route}`);
      for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
        await page.locator(`#${field}`).click();
        const calendar = page.getByRole("dialog").last();
        await calendar.locator("select").nth(1).selectOption("2030");
        await calendar.locator("select").first().selectOption("9");
        await calendar.getByRole("button", { name: day, exact: true }).first().click();
      }
      if (route === "hotels") await page.getByRole("button", { name: /Select room|اختيار الغرفة/ }).first().click();
      else await page.locator("article").filter({ hasText: /Cart Trip|رحلة السلة/ }).first().getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
      const cartButton = page.getByRole("button", { name: route === "hotels" ? /Cart, 1 items|السلة، 1/ : /Cart, 2 items|السلة، 2/ });
      await expect(cartButton).toBeVisible();
      await cartButton.click();
      await expect(page.getByLabel(/Cart details|تفاصيل السلة/)).toContainText(route === "hotels" ? /Room|غرفة/ : /Trip|رحلة/);
      await cartButton.click();
    }
    await page.goto("/services/extras");
    await page.locator("article").filter({ hasText: /Cart service 1|خدمة السلة 1/ }).getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
    await expect(page.getByRole("button", { name: /Cart, 3 items|السلة، 3/ })).toBeVisible();
    await page.getByRole("button", { name: /Cart, 3 items|السلة، 3/ }).click();
    await expect(page.getByLabel(/Cart details|تفاصيل السلة/)).toContainText(/Cart service 1|خدمة السلة 1/);
    await page.getByRole("button", { name: /Cart, 3 items|السلة، 3/ }).click();
    await page.reload();
    const guest = await page.evaluate(() => JSON.parse(sessionStorage.getItem("travel.guest-cart")));
    expect(guest.items.map((item) => item.type)).toEqual(["ROOM_TYPE", "TRIP_DEPARTURE", "EXTRA_SERVICE"]);
    expect(writes).toHaveLength(0);
    console.log("guest cart: login");
    await page.goto("/cart");
    await expect(page.getByRole("region", { name: /Selected products|المنتجات المختارة/ })).toContainText(/Cart service 1|خدمة السلة 1/);
    await page.getByRole("button", { name: /Sign in to continue|تسجيل الدخول للمتابعة/ }).click();
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    const mutation = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().endsWith("/cart"));
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    await expect(page).toHaveURL(/\/cart/);
    console.log("guest cart: automatic merge");
    const response = await mutation;
    expect(response.ok(), await response.text()).toBe(true);
    const saved = (await response.json()).data;
    expect(String(saved.hotel.roomTypeId)).toBe(process.env.E2E_CART_ROOM_ID);
    expect(String(saved.trip.departureId)).toBe(process.env.E2E_CART_DEPARTURE_ID);
    expect(saved.pricing.lines.map((line) => line.sourceType)).toEqual(["ROOM_TYPE", "TRIP_DEPARTURE", "EXTRA_SERVICE"]);
    expect(saved.__v).toBeGreaterThan(0);
    await expect(page.getByRole("button", { name: /Cart, 3 items|السلة، 3/ })).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("travel.guest-cart"))).toBeNull();
    await page.getByRole("button", { name: /Continue booking|متابعة الحجز/ }).click();
    await expect(page).toHaveURL(new RegExp(`/booking/draft/${saved._id}/details`));
    const stored = await mongoose.connection.collection("draftbookings").findOne({ _id: new mongoose.Types.ObjectId(saved._id) });
    expect(stored.pricing.total).toBe(saved.pricing.total);
  } finally { await mongoose.disconnect(); }
});

test("saved trip browser restoration: recover existing payment", async ({ page, request }) => {
  test.setTimeout(120000);
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    await page.goto("/authpage");
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    const login = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    const headers = { Authorization: `Bearer ${(await (await login).json()).token}` };
    const original = await DraftBooking.findById(process.env.E2E_CART_HOTEL_DRAFT_ID).lean();
    delete original._id;
    original.hotel.checkIn = new Date("2030-11-02");
    original.hotel.checkOut = new Date("2030-11-04");
    for (const day of [2, 3]) await Inventory.create({ inventoryType: "roomType", itemId: original.hotel.roomTypeId, date: new Date(2030, 10, day), total: 6, available: 6, isActive: true });
    const recoveryDraft = await DraftBooking.create(original);
    recoveryDraft.pricing = await buildAuthoritativeDraftQuote({ draft: recoveryDraft });
    await recoveryDraft.save();
    const draftId = String(recoveryDraft._id);
    const statusUrl = `${process.env.E2E_API_URL}/public/payments/draft/${draftId}/status`;
    expect((await request.get(statusUrl)).status()).toBe(401);
    const read = await request.get(`${process.env.E2E_API_URL}/draft-bookings/${draftId}`, { headers });
    const contract = (await read.json()).data.policyContract;
    const terms = await request.post(`${process.env.E2E_API_URL}/draft-bookings/${draftId}/terms-acceptance`, { headers, data: { accepted: true, locale: "en", termsVersion: contract.legalDocuments.terms.version, privacyVersion: contract.legalDocuments.privacy.version, cancellationPolicyVersions: contract.acceptanceVersions.cancellationPolicies || [] } });
    expect(terms.status(), await terms.text()).toBe(200);
    const payment = await request.post(`${process.env.E2E_API_URL}/public/payments/initialize`, { headers, data: { draftId, configurationId: process.env.E2E_CART_HOTEL_CONFIGURATION_ID, sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CASH" } });
    expect(payment.ok(), await payment.text()).toBe(true);
    const transactionId = (await payment.json()).data.paymentTransactionId;
    const current = await request.get(statusUrl, { headers });
    expect(current.status()).toBe(200);
    const status = (await current.json()).data;
    expect(status.transactionId).toBe(transactionId);
    expect(status.status).toBe("PENDING_APPROVAL");
    await page.goto(`/booking/payment/${draftId}`);
    await expect(page).toHaveURL(new RegExp(`/booking/payment/${draftId}/result\\?transactionId=${transactionId}`));
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`transactionId=${transactionId}`));
    await expect(page.getByRole("status")).toContainText("PENDING_APPROVAL");
    await expect(page.getByRole("alert")).toContainText(/awaiting approval|بانتظار الاعتماد/);
    const saved = await mongoose.connection.collection("draftbookings").findOne({ _id: new mongoose.Types.ObjectId(draftId) });
    const edit = await request.put(`${process.env.E2E_API_URL}/draft-bookings/${draftId}/cart`, { headers, data: { expectedVersion: saved.__v, travelersCount: 1, items: [] } });
    expect(edit.status()).toBe(409);
    expect((await edit.json()).code).toBe("DRAFT_PAYMENT_IN_PROGRESS");
    expect(await mongoose.connection.collection("paymenttransactions").countDocuments({ draftBooking: new mongoose.Types.ObjectId(draftId) })).toBe(1);
  } finally { await mongoose.disconnect(); }
});

test("extra-service cart survives refresh, consent and pending payment", async ({ page, request }) => {
  test.setTimeout(120000);
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    await page.goto("/authpage");
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    const login = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    const loginResponse = await login;
    expect(loginResponse.status()).toBe(200);
    const headers = { Authorization: `Bearer ${(await loginResponse.json()).token}` };
    const initialDraftCount = await mongoose.connection.collection("draftbookings").countDocuments();
    await page.goto("/services/extras");
    const first = page.locator("article").filter({ hasText: /Cart service 1|خدمة السلة 1/ });
    const second = page.locator("article").filter({ hasText: /Cart service 2|خدمة السلة 2/ });
    await expect(first).toBeVisible();
    await first.getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
    await expect(page).toHaveURL(/draftId=/);
    await expect(first.getByRole("button", { name: /Remove service|إزالة الخدمة/ })).toBeVisible();
    const draftId = new URL(page.url()).searchParams.get("draftId");
    await second.getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
    const drafts = mongoose.connection.collection("draftbookings");
    const payments = mongoose.connection.collection("paymenttransactions");
    const holds = mongoose.connection.collection("inventoryholds");
    const bookings = mongoose.connection.collection("bookings");
    const objectId = new mongoose.Types.ObjectId(draftId);
    await expect.poll(async () => (await drafts.findOne({ _id: objectId }))?.pricing?.lines?.length).toBe(2);
    expect(await holds.countDocuments({ draftBooking: objectId })).toBe(0);
    expect(await payments.countDocuments({ draftBooking: objectId })).toBe(0);
    let saved = await drafts.findOne({ _id: objectId });
    expect(saved.pricing.subtotal).toBe(300);
    expect(saved.pricing.taxAmount).toBe(45);
    expect(saved.pricing.total).toBe(345);
    const summary = page.getByTestId("booking-pricing-summary");
    await expect(summary).toContainText("345");
    await expect(summary).toContainText("45");
    await page.locator("#filter-travelersCount").fill("2");
    for (const [field, day] of [["startDate", "10"], ["endDate", "12"]]) {
      await page.locator(`#${field}`).click();
      const calendar = page.getByRole("dialog").last();
      await calendar.locator("select").nth(1).selectOption("2030");
      await calendar.locator("select").first().selectOption("9");
      await calendar.getByRole("button", { name: day, exact: true }).first().click();
    }
    await page.getByRole("button", { name: /Save quantity and dates|حفظ العدد والتواريخ/ }).click();
    await expect.poll(async () => (await drafts.findOne({ _id: objectId }))?.pricing?.total).toBe(690);
    saved = await drafts.findOne({ _id: objectId });
    expect(saved.data.searchCriteria.startDate).toBe("2030-10-10");
    expect(saved.data.searchCriteria.endDate).toBe("2030-10-12");
    await page.reload();
    await expect(summary).toContainText("690");
    const storageBefore = await page.evaluate(() => Object.fromEntries(Object.entries(sessionStorage).filter(([key]) => key.startsWith("travel.extra-cart."))));
    expect(Object.values(storageBefore), `cart storage before navigation: ${JSON.stringify(storageBefore)}`).toContain(draftId);
    const authRestored = page.waitForResponse((response) => response.url().includes("/users/me") && response.request().method() === "GET");
    await page.goto("/services");
    expect((await authRestored).status()).toBe(200);
    expect(await page.evaluate((key) => sessionStorage.getItem(key), Object.keys(storageBefore)[0])).toBe(draftId);
    await page.goto("/services/extras");
    await expect(page).toHaveURL(new RegExp(`draftId=${draftId}`));
    await expect(summary).toContainText("690");
    await first.getByRole("button", { name: /Remove service|إزالة الخدمة/ }).click();
    await expect.poll(async () => (await drafts.findOne({ _id: objectId }))?.pricing?.lines?.length).toBe(1);
    await first.getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
    await expect.poll(async () => (await drafts.findOne({ _id: objectId }))?.pricing?.lines?.length).toBe(2);
    expect(await holds.countDocuments({ draftBooking: objectId })).toBe(0);
    await page.getByRole("button", { name: /Accept the new price|أوافق على السعر الجديد/ }).click();
    await expect.poll(async () => Boolean((await drafts.findOne({ _id: objectId }))?.priceChangeConsent?.acceptedAt)).toBe(true);
    const stale = await request.patch(`${process.env.E2E_API_URL}/draft-bookings/${draftId}`, { headers, data: { customer: { name: "Concurrent change" } } });
    expect(stale.status(), await stale.text()).toBe(200);
    await page.getByRole("button", { name: /Save quantity and dates|حفظ العدد والتواريخ/ }).click();
    await expect(page.getByRole("alert").filter({ hasText: /changed elsewhere|تغيرت السلة/ })).toBeVisible();
    await mongoose.connection.collection("extraservices").updateOne({ _id: new mongoose.Types.ObjectId(process.env.E2E_CART_SERVICE_IDS.split(",")[0]) }, { $set: { "pricing.basePrice": 150 } });
    await page.reload();
    const consent = page.getByRole("button", { name: /Accept the new price|أوافق على السعر الجديد/ });
    await expect(consent).toBeVisible();
    await expect.poll(async () => (await drafts.findOne({ _id: objectId }))?.pricing?.total).toBe(805);
    saved = await drafts.findOne({ _id: objectId });
    expect(saved.priceChangeConsent.acceptedAt).toBeFalsy();
    expect(saved.priceChangeConsent.previousPricing.total).toBe(690);
    await consent.click();
    await expect.poll(async () => Boolean((await drafts.findOne({ _id: objectId }))?.priceChangeConsent?.acceptedAt)).toBe(true);
    await page.getByRole("button", { name: /Continue to review|متابعة إلى المراجعة/ }).click();
    await expect(page).toHaveURL(new RegExp(`/booking/draft/${draftId}/details`));
    await page.goto(`/services/extras?draftId=${draftId}`);
    await expect(summary).toContainText("805");
    const read = await request.get(`${process.env.E2E_API_URL}/draft-bookings/${draftId}`, { headers });
    const contract = (await read.json()).data.policyContract;
    const terms = await request.post(`${process.env.E2E_API_URL}/draft-bookings/${draftId}/terms-acceptance`, { headers, data: { accepted: true, locale: "en", termsVersion: contract.legalDocuments.terms.version, privacyVersion: contract.legalDocuments.privacy.version, cancellationPolicyVersions: contract.acceptanceVersions.cancellationPolicies || [] } });
    expect(terms.status(), await terms.text()).toBe(200);
    const payment = await request.post(`${process.env.E2E_API_URL}/public/payments/initialize`, { headers, data: { draftId, configurationId: process.env.E2E_CART_PAYMENT_CONFIGURATION_ID, sectionCode: "EXTRA_SERVICE_BOOKING", paymentMethodCode: "CASH" } });
    expect(payment.ok(), await payment.text()).toBe(true);
    await page.reload();
    await expect(page.getByRole("alert").filter({ hasText: /payment is in progress|طلب دفع قيد المعالجة/ })).toBeVisible();
    const latest = await drafts.findOne({ _id: objectId });
    const attempt = await request.put(`${process.env.E2E_API_URL}/draft-bookings/${draftId}/cart`, { headers, data: { expectedVersion: latest.__v, travelersCount: 2, startDate: "2030-10-10", endDate: "2030-10-12", items: [] } });
    expect(attempt.status()).toBe(409);
    expect((await attempt.json()).code).toBe("DRAFT_PAYMENT_IN_PROGRESS");
    const retry = await request.post(`${process.env.E2E_API_URL}/public/payments/initialize`, { headers, data: { draftId, configurationId: process.env.E2E_CART_PAYMENT_CONFIGURATION_ID, sectionCode: "EXTRA_SERVICE_BOOKING", paymentMethodCode: "CASH" } });
    expect([200, 201, 409]).toContain(retry.status());
    expect(await payments.countDocuments({ draftBooking: objectId })).toBe(1);
    expect(await bookings.countDocuments({ sourceDraft: objectId })).toBe(0);
    expect(await holds.countDocuments({ draftBooking: objectId, status: "held" })).toBe(0);
    expect(await drafts.countDocuments()).toBe(initialDraftCount + 1);
  } finally { await mongoose.disconnect(); }
});

test("extra services to hotel preserve the same draft through review", async ({ page }) => {
  test.setTimeout(120000);
  const refreshRequests = new WeakMap();
  const tokenLabels = new Map();
  let requestNumber = 0;
  page.on("request", async (request) => {
    if (!new URL(request.url()).pathname.endsWith("/auth/refresh")) return;
    const id = ++requestNumber;
    const time = Date.now();
    refreshRequests.set(request, id);
    const cookie = (await request.allHeaders().catch(() => ({}))).cookie || "";
    const token = cookie.match(/(?:^|;\s*)refresh_token=([^;]+)/)?.[1];
    let label = "absent";
    if (token) {
      const hash = createHash("sha256").update(token).digest("hex");
      if (!tokenLabels.has(hash)) tokenLabels.set(hash, `token-${tokenLabels.size + 1}`);
      label = tokenLabels.get(hash);
    }
    console.log(`auth request id=${id} time=${time} tokenLabel=${label}`);
  });
  page.on("response", async (response) => {
    const path = new URL(response.url()).pathname;
    if (path.includes("/auth/refresh") || path.endsWith("/users/me")) {
      let code = "";
      if (response.status() === 401) try { code = (await response.json()).code || ""; } catch (_) {}
      console.log(`auth response id=${refreshRequests.get(response.request()) || "-"} time=${Date.now()} ${path} status=${response.status()} code=${code}`);
    }
  });
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    await page.goto("/authpage");
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    const login = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    expect((await login).status()).toBe(200);
    await page.goto("/services/extras");
    for (const name of [/Cart service 1|خدمة السلة 1/, /Cart service 2|خدمة السلة 2/]) {
      const item = page.locator("article").filter({ hasText: name });
      await item.getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
      await expect(item.getByRole("button", { name: /Remove service|إزالة الخدمة/ })).toBeVisible();
    }
    const draftId = new URL(page.url()).searchParams.get("draftId");
    expect(draftId).toBeTruthy();
    await page.goto(`/services/hotels?draftId=${draftId}`);
    for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
      await page.locator(`#${field}`).click();
      const calendar = page.getByRole("dialog").last();
      await calendar.locator("select").nth(1).selectOption("2030");
      await calendar.locator("select").first().selectOption("9");
      await calendar.getByRole("button", { name: day, exact: true }).first().click();
    }
    await page.getByRole("button", { name: /Select room|اختيار الغرفة/ }).first().click();
    await page.getByRole("button", { name: /Continue booking|متابعة الحجز/ }).click();
    await expect(page).toHaveURL(new RegExp(`/booking/draft/${draftId}/details`));
    const stored = await mongoose.connection.collection("draftbookings").findOne({ _id: new mongoose.Types.ObjectId(draftId) });
    expect(String(stored.hotel.roomTypeId)).toBe(process.env.E2E_CART_ROOM_ID);
    expect(stored.pricing.lines.map((line) => line.sourceType)).toEqual(["ROOM_TYPE", "EXTRA_SERVICE", "EXTRA_SERVICE"]);
    await page.goto(`/services/extras?draftId=${draftId}`);
    await expect(page.getByTestId("booking-pricing-summary")).toContainText(String(stored.pricing.total));
    let resumeAuth;
    const authGate = new Promise((resolve) => { resumeAuth = resolve; });
    let authStarted;
    const authBlocked = new Promise((resolve) => { authStarted = resolve; });
    let intercepted = false;
    await page.route("**/auth/refresh", async (route) => {
      if (!intercepted) { intercepted = true; authStarted(); await authGate; }
      await route.continue().catch(() => {});
    });
    const navigation = page.goto(`/services/extras?draftId=${draftId}`).catch(() => null);
    await authBlocked;
    const reload = page.reload();
    resumeAuth();
    await Promise.all([navigation, reload]);
    await page.unroute("**/auth/refresh");
    await expect.poll(async () => new URL(page.url()).pathname === "/authpage" || await page.getByTestId("booking-pricing-summary").count() > 0).toBe(true);
    if (new URL(page.url()).pathname === "/authpage") {
      await expect(page.getByRole("alert").filter({ hasText: /session has expired|انتهت جلستك/i })).toBeVisible();
      await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
      await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
      const relogin = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
      await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
      expect((await relogin).status()).toBe(200);
    }
    await expect(page).toHaveURL(new RegExp(`draftId=${draftId}`));
    await expect(page.getByTestId("booking-pricing-summary")).toContainText(String(stored.pricing.total));
    expect(await mongoose.connection.collection("paymenttransactions").countDocuments({ draftBooking: new mongoose.Types.ObjectId(draftId) })).toBe(0);
    expect(await mongoose.connection.collection("bookings").countDocuments({ sourceDraft: new mongoose.Types.ObjectId(draftId) })).toBe(0);
    await expect(page.getByRole("alert").filter({ hasText: /\b401\b|not authorized|غير مصرح/i })).toHaveCount(0);
  } finally {
    const sessions = await mongoose.connection.collection("refreshsessions").find({}).project({ _id: 0, tokenHash: 1, revokedAt: 1, revokeReason: 1, createdAt: 1 }).toArray();
    console.log(`auth refresh session audit ${JSON.stringify(sessions.map((entry) => ({ tokenLabel: tokenLabels.get(entry.tokenHash) || "unobserved", createdAt: entry.createdAt, revokedAt: entry.revokedAt, reason: entry.revokeReason || "" })))}`);
    await mongoose.disconnect();
  }
});

test("hotel draft adds extra services and initializes payment without duplication", async ({ page, request }) => {
  test.setTimeout(120000);
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    await page.goto("/authpage");
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    const login = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    const headers = { Authorization: `Bearer ${(await (await login).json()).token}` };
    const draftId = process.env.E2E_CART_HOTEL_DRAFT_ID;
    const id = new mongoose.Types.ObjectId(draftId);
    const drafts = mongoose.connection.collection("draftbookings");
    const holds = mongoose.connection.collection("inventoryholds");
    const payments = mongoose.connection.collection("paymenttransactions");
    const roomInventory = await mongoose.connection.collection("inventories").find({ itemId: new mongoose.Types.ObjectId(process.env.E2E_CART_ROOM_ID), date: { $gte: new Date(2030, 9, 2), $lt: new Date(2030, 9, 4) } }).sort({ date: 1 }).toArray();
    expect(roomInventory.map((record) => ({ date: record.date.toISOString(), available: record.available })), "room inventory must match server-local midnight").toEqual([2, 3].map((day) => ({ date: new Date(2030, 9, day).toISOString(), available: 6 })));
    await mongoose.connection.collection("extraservices").updateOne({ _id: new mongoose.Types.ObjectId(process.env.E2E_CART_SERVICE_IDS.split(",")[0]) }, { $set: { "pricing.basePrice": 100 } });
    const resume = page.waitForResponse((response) => response.url().includes(`/draft-bookings/${draftId}`) && response.request().method() === "GET" && response.status() === 200);
    await page.goto(`/services/extras?draftId=${draftId}`);
    await resume;
    await expect(page.getByTestId("booking-pricing-summary")).toContainText("230");
    for (const name of [/Cart service 1|خدمة السلة 1/, /Cart service 2|خدمة السلة 2/]) {
      const item = page.locator("article").filter({ hasText: name });
      await item.getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
      await expect(item.getByRole("button", { name: /Remove service|إزالة الخدمة/ })).toBeVisible();
    }
    await expect.poll(async () => (await drafts.findOne({ _id: id }))?.pricing?.lines?.length).toBe(3);
    let saved = await drafts.findOne({ _id: id });
    expect(String(saved.hotel.roomTypeId)).toBe(process.env.E2E_CART_ROOM_ID);
    expect(saved.pricing.subtotal).toBe(500);
    expect(saved.pricing.taxAmount).toBe(75);
    expect(saved.pricing.total).toBe(575);
    expect(saved.priceChangeConsent.acceptedAt).toBeFalsy();
    expect(await holds.countDocuments({ draftBooking: id })).toBe(0);
    await page.reload();
    await expect(page.getByTestId("booking-pricing-summary")).toContainText("575");
    await page.getByRole("button", { name: /Accept the new price|أوافق على السعر الجديد/ }).click();
    await expect.poll(async () => (await drafts.findOne({ _id: id }))?.priceChangeConsent?.acceptedAt).toBeTruthy();
    const read = await request.get(`${process.env.E2E_API_URL}/draft-bookings/${draftId}`, { headers });
    const contract = (await read.json()).data.policyContract;
    const terms = await request.post(`${process.env.E2E_API_URL}/draft-bookings/${draftId}/terms-acceptance`, { headers, data: { accepted: true, locale: "en", termsVersion: contract.legalDocuments.terms.version, privacyVersion: contract.legalDocuments.privacy.version, cancellationPolicyVersions: contract.acceptanceVersions.cancellationPolicies || [] } });
    expect(terms.status(), await terms.text()).toBe(200);
    const paymentData = { draftId, configurationId: process.env.E2E_CART_HOTEL_CONFIGURATION_ID, sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CASH" };
    const payment = await request.post(`${process.env.E2E_API_URL}/public/payments/initialize`, { headers, data: paymentData });
    expect(payment.ok(), await payment.text()).toBe(true);
    const retry = await request.post(`${process.env.E2E_API_URL}/public/payments/initialize`, { headers, data: paymentData });
    expect([200, 201, 409]).toContain(retry.status());
    expect(await payments.countDocuments({ draftBooking: id })).toBe(1);
    expect((await payments.findOne({ draftBooking: id })).amount).toBe(575);
    saved = await drafts.findOne({ _id: id });
    const edit = await request.put(`${process.env.E2E_API_URL}/draft-bookings/${draftId}/cart`, { headers, data: { expectedVersion: saved.__v, travelersCount: 1, items: [] } });
    expect(edit.status()).toBe(409);
    expect((await edit.json()).code).toBe("DRAFT_PAYMENT_IN_PROGRESS");
    expect((await drafts.findOne({ _id: id })).pricing.lines).toHaveLength(3);
    expect(await holds.countDocuments({ draftBooking: id, status: "held" })).toBeLessThanOrEqual(1);
  } finally { await mongoose.disconnect(); }
});

for (const [extrasFirst, triple, hotelFirst] of [[false, false, false], [true, false, false], [false, true, false], [true, true, false], [false, true, true]]) test(`${triple ? "triple cart browser" : "manual trip cart"}: ${hotelFirst ? "hotel first" : extrasFirst ? "extras first" : "trip first"}`, async ({ page, request }) => {
  test.setTimeout(120000);
  const draftWrites = [];
  page.on("request", (entry) => {
    if (entry.url().includes("/draft-bookings/") && ["POST", "PUT"].includes(entry.method())) draftWrites.push(`${entry.method()} ${new URL(entry.url()).pathname}`);
  });
  if (process.env.E2E_TRACE_DRAFT_VERSIONS === "1") {
    page.on("request", (entry) => {
      if (entry.url().includes("/draft-bookings") && ["POST", "PUT", "PATCH"].includes(entry.method())) {
        let version;
        try { version = entry.postDataJSON()?.expectedVersion; } catch (_) {}
        console.log(`draft request ${entry.method()} ${new URL(entry.url()).pathname} expectedVersion=${version ?? "-"}`);
      }
    });
    page.on("response", async (response) => {
      if (!response.url().includes("/draft-bookings")) return;
      try {
        const data = await response.json();
        console.log(`draft response ${response.request().method()} ${new URL(response.url()).pathname} status=${response.status()} id=${data?.data?._id ?? "-"} version=${data?.data?.__v ?? "-"} code=${data?.code ?? "-"}`);
      } catch (_) {}
    });
  }
  console.log(`trip e2e ${extrasFirst ? "extras-first" : "trip-first"}: connect`);
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    await page.goto("/authpage");
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    const login = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    const headers = { Authorization: `Bearer ${(await (await login).json()).token}` };
    console.log("trip e2e: logged in");
    let draftId;
    if (hotelFirst) {
      await page.goto("/services/hotels");
      for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
        await page.locator(`#${field}`).click();
        const calendar = page.getByRole("dialog").last();
        await calendar.locator("select").nth(1).selectOption("2030");
        await calendar.locator("select").first().selectOption("9");
        await calendar.getByRole("button", { name: day, exact: true }).first().click();
      }
      await page.getByRole("button", { name: /Select room|اختيار الغرفة/ }).first().click();
      await page.getByRole("button", { name: /Continue booking|متابعة الحجز/ }).click();
      await expect(page).toHaveURL(/\/booking\/draft\/[^/]+\/details/);
      draftId = page.url().match(/\/booking\/draft\/([^/]+)\/details/)[1];
    }
    if (extrasFirst) {
      await page.goto("/services/extras");
      await expect(page.getByRole("link", { name: /Sign in or create an account/i })).toHaveCount(0);
      const extra = page.locator("article").filter({ hasText: /Cart service 1|خدمة السلة 1/ });
      await extra.getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
      await expect(page).toHaveURL(/draftId=/);
      await expect(extra.getByRole("button", { name: /Remove service|إزالة الخدمة/ })).toBeVisible();
      draftId = new URL(page.url()).searchParams.get("draftId");
    }
    console.log("trip e2e: open trips");
    await page.goto(`/services/trips${draftId ? `?draftId=${draftId}` : ""}`);
    for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
      await page.locator(`#${field}`).click();
      const calendar = page.getByRole("dialog").last();
      await calendar.locator("select").nth(1).selectOption("2030");
      await calendar.locator("select").first().selectOption("9");
      await calendar.getByRole("button", { name: day, exact: true }).first().click();
    }
    const trip = page.locator("article").filter({ hasText: /Cart Trip|رحلة السلة/ }).first();
    console.log("trip e2e: select departure");
    await trip.getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
    await page.getByRole("button", { name: /Continue booking|متابعة الحجز/ }).click();
    await expect(page).toHaveURL(/\/booking\/draft\/[^/]+\/details/);
    if (!extrasFirst && !hotelFirst) {
      const firstCart = draftWrites.findIndex((entry) => entry.startsWith("PUT ") && entry.endsWith("/cart"));
      const firstResume = draftWrites.findIndex((entry) => entry.startsWith("POST ") && entry.endsWith("/resume"));
      expect(firstCart).toBeGreaterThanOrEqual(0);
      expect(firstResume === -1 || firstResume > firstCart).toBe(true);
    }
    const resultingId = page.url().match(/\/booking\/draft\/([^/]+)\/details/)[1];
    if (draftId) expect(resultingId).toBe(draftId);
    draftId = resultingId;
    if (triple && !hotelFirst) {
      console.log("triple e2e: adding hotel to saved trip and extra");
      await page.goto(`/services/hotels?draftId=${draftId}`);
      for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
        await page.locator(`#${field}`).click();
        const calendar = page.getByRole("dialog").last();
        await calendar.locator("select").nth(1).selectOption("2030");
        await calendar.locator("select").first().selectOption("9");
        await calendar.getByRole("button", { name: day, exact: true }).first().click();
      }
      await page.getByRole("button", { name: /Select room|اختيار الغرفة/ }).first().click();
      await page.getByRole("button", { name: /Continue booking|متابعة الحجز/ }).click();
      await expect(page).toHaveURL(new RegExp(`/booking/draft/${draftId}/details`));
    }
    console.log("trip e2e: open extras");
    await page.goto(`/services/extras?draftId=${draftId}`);
    await expect(page.getByTestId("booking-pricing-summary")).toBeVisible();
    const extra = page.locator("article").filter({ hasText: /Cart service 1|خدمة السلة 1/ });
    if (!extrasFirst) {
      await extra.getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
      await expect(extra.getByRole("button", { name: /Remove service|إزالة الخدمة/ })).toBeVisible();
    }
    if (triple) {
      const secondExtra = page.locator("article").filter({ hasText: /Cart service 2|خدمة السلة 2/ });
      await secondExtra.getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
      await expect(secondExtra.getByRole("button", { name: /Remove service|إزالة الخدمة/ })).toBeVisible();
    }
    const authRestored = page.waitForResponse((response) => response.url().includes("/users/me") && response.request().method() === "GET" && [200, 304].includes(response.status()));
    await page.reload();
    await authRestored;
    console.log("trip e2e: verify and accept");
    const drafts = mongoose.connection.collection("draftbookings");
    const id = new mongoose.Types.ObjectId(draftId);
    await expect.poll(async () => (await drafts.findOne({ _id: id }))?.pricing?.lines?.length).toBe(triple ? 4 : 2);
    let saved = await drafts.findOne({ _id: id });
    expect(String(saved.trip.departureId)).toBe(process.env.E2E_CART_DEPARTURE_ID);
    if (triple) {
      expect(String(saved.hotel.roomTypeId)).toBe(process.env.E2E_CART_ROOM_ID);
      expect(saved.pricing.lines.map((line) => line.sourceType)).toEqual(["ROOM_TYPE", "TRIP_DEPARTURE", "EXTRA_SERVICE", "EXTRA_SERVICE"]);
      expect(await mongoose.connection.collection("inventoryholds").countDocuments({ draftBooking: id })).toBe(0);
    }
    await expect(page.getByTestId("booking-pricing-summary")).toContainText(String(saved.pricing.total));
    await page.getByRole("button", { name: /Accept the new price|أوافق على السعر الجديد/ }).click();
    await expect.poll(async () => (await drafts.findOne({ _id: id }))?.priceChangeConsent?.acceptedAt).toBeTruthy();
    const read = await request.get(`${process.env.E2E_API_URL}/draft-bookings/${draftId}`, { headers });
    const contract = (await read.json()).data.policyContract;
    const terms = await request.post(`${process.env.E2E_API_URL}/draft-bookings/${draftId}/terms-acceptance`, { headers, data: { accepted: true, locale: "en", termsVersion: contract.legalDocuments.terms.version, privacyVersion: contract.legalDocuments.privacy.version, cancellationPolicyVersions: contract.acceptanceVersions.cancellationPolicies || [] } });
    expect(terms.status(), await terms.text()).toBe(200);
    const paymentData = { draftId, configurationId: triple ? process.env.E2E_CART_HOTEL_CONFIGURATION_ID : process.env.E2E_CART_TRIP_CONFIGURATION_ID, sectionCode: triple ? "HOTEL_BOOKING" : "FLIGHT_BOOKING", paymentMethodCode: "CASH" };
    const payment = await request.post(`${process.env.E2E_API_URL}/public/payments/initialize`, { headers, data: paymentData });
    console.log(`trip e2e: payment ${payment.status()}`);
    expect(payment.ok(), await payment.text()).toBe(true);
    const retry = await request.post(`${process.env.E2E_API_URL}/public/payments/initialize`, { headers, data: paymentData });
    expect([200, 201, 409]).toContain(retry.status());
    saved = await drafts.findOne({ _id: id });
    expect(await mongoose.connection.collection("paymenttransactions").countDocuments({ draftBooking: id })).toBe(1);
    expect(await mongoose.connection.collection("inventoryholds").countDocuments({ draftBooking: id, status: "held" })).toBe(1);
  } finally { await mongoose.disconnect(); }
});

test("trip creation survives reload while its first cart mutation is pending", async ({ page }) => {
  test.setTimeout(120000);
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let blocked;
  const mutationBlocked = new Promise((resolve) => { blocked = resolve; });
  try {
    await page.goto("/authpage");
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    const login = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    expect((await login).status()).toBe(200);
    await page.goto("/services/trips");
    for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
      await page.locator(`#${field}`).click();
      const calendar = page.getByRole("dialog").last();
      await calendar.locator("select").nth(1).selectOption("2030");
      await calendar.locator("select").first().selectOption("9");
      await calendar.getByRole("button", { name: day, exact: true }).first().click();
    }
    await page.locator("article").filter({ hasText: /Cart Trip|رحلة السلة/ }).first().getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
    await page.route("**/draft-bookings/*/cart", async (route) => { blocked(); await gate; await route.continue().catch(() => {}); });
    const created = page.waitForResponse((response) => response.url().endsWith("/draft-bookings") && response.request().method() === "POST" && response.status() === 201);
    await page.getByRole("button", { name: /Continue booking|متابعة الحجز/ }).click();
    const draftId = (await (await created).json()).data._id;
    await mutationBlocked;
    await page.reload();
    release();
    await expect.poll(() => page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith("travel.extra-cart.") && !key.endsWith(".pending")).map(([, value]) => value))).toContain(draftId);
    expect(await mongoose.connection.collection("draftbookings").countDocuments({ _id: new mongoose.Types.ObjectId(draftId) })).toBe(1);
  } finally { release(); await mongoose.disconnect(); }
});

test("saved trip browser restoration after reload", async ({ page, request }) => {
  test.setTimeout(90000);
  console.log("restore trip: connecting to isolated replica set");
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    await page.goto("/authpage");
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    const login = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    const headers = { Authorization: `Bearer ${(await (await login).json()).token}` };
    const created = await request.post(`${process.env.E2E_API_URL}/draft-bookings`, { headers, data: {} });
    expect(created.ok(), await created.text()).toBe(true);
    const draft = (await created.json()).data;
    const draftId = draft._id;
    const services = process.env.E2E_CART_SERVICE_IDS.split(",");
    const cart = await request.put(`${process.env.E2E_API_URL}/draft-bookings/${draftId}/cart`, { headers, data: { expectedVersion: draft.__v, travelersCount: 1, items: [{ type: "TRIP_DEPARTURE", productId: process.env.E2E_CART_DEPARTURE_ID, tripId: process.env.E2E_CART_TRIP_ID }, { type: "EXTRA_SERVICE", productId: services[0] }] } });
    expect(cart.ok(), await cart.text()).toBe(true);
    const before = (await cart.json()).data;
    const writes = [];
    const unauthorized = [];
    page.on("request", (entry) => { if (entry.url().includes(`/draft-bookings/${draftId}`) && ["PUT", "PATCH"].includes(entry.method())) writes.push(entry.url()); });
    page.on("response", (entry) => { if (entry.url().includes(`/draft-bookings/${draftId}`) && entry.status() === 401) unauthorized.push(entry.url()); });
    console.log("restore trip: navigating and reloading");
    await page.goto(`/services/trips?draftId=${draftId}`);
    await expect(page.getByRole("button", { name: /Add extra services|إضافة خدمات إضافية/ })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: /Add extra services|إضافة خدمات إضافية/ })).toBeVisible();
    await expect(page.getByText(/one manual trip only/i)).toBeVisible();
    await expect(page.getByText(/No services selected yet/i)).toHaveCount(0);
    await expect(page.locator("article").filter({ hasText: /Second Trip|رحلة ثانية/ })).toHaveCount(0);
    await page.getByRole("button", { name: "التبديل إلى العربية" }).click();
    await expect(page.getByText(/رحلة يدوية واحدة فقط/)).toBeVisible();
    await expect(page.locator("article").filter({ hasText: /Second Trip|رحلة ثانية/ })).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(unauthorized).toEqual([]);
    const beforeAddition = await mongoose.connection.collection("draftbookings").findOne({ _id: new mongoose.Types.ObjectId(draftId) });
    expect(beforeAddition.pricing.total).toBe(before.pricing.total);
    expect(beforeAddition.pricing.lines).toHaveLength(2);
    console.log("restore trip: adding second extra service");
    await page.getByRole("button", { name: "إضافة خدمات إضافية" }).click();
    await expect(page).toHaveURL(new RegExp(`draftId=${draftId}`));
    await expect(page.getByTestId("booking-pricing-summary")).toBeVisible();
    const extra = page.locator("article").filter({ hasText: /Cart service 2|خدمة السلة 2/ });
    await extra.getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ }).click();
    await expect.poll(async () => (await mongoose.connection.collection("draftbookings").findOne({ _id: new mongoose.Types.ObjectId(draftId) }))?.pricing?.lines?.length).toBe(3);
    const saved = await mongoose.connection.collection("draftbookings").findOne({ _id: new mongoose.Types.ObjectId(draftId) });
    expect(String(saved.trip.departureId)).toBe(process.env.E2E_CART_DEPARTURE_ID);
    expect(saved.pricing.lines.map((line) => String(line.sourceId))).toEqual([process.env.E2E_CART_DEPARTURE_ID, ...services]);
    expect(saved.pricing.total).toBe(495);
    expect(writes).toHaveLength(1);
    expect(unauthorized).toEqual([]);
    console.log("restore trip: verified both languages, pricing and one cart update");
  } finally { await mongoose.disconnect(); }
});

test("external flight, hotel and extras merge and initialize one checkout", async ({ page, request }) => {
  const flightConfigurationId =
    process.env.E2E_CART_FLIGHT_CONFIGURATION_ID ||
    process.env.E2E_CART_TRIP_CONFIGURATION_ID;
  test.skip(
    !process.env.E2E_CART_FLIGHT_ORIGIN ||
      !process.env.E2E_CART_FLIGHT_DESTINATION ||
      !process.env.E2E_CART_FLIGHT_DEPARTURE_DATE ||
      !flightConfigurationId,
    "Set the E2E_CART_FLIGHT_* search values and an E2E FLIGHT_BOOKING payment configuration.",
  );
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
  await mongoose.connect(process.env.DB_URL, {
    dbName: process.env.E2E_TEST_DB_NAME,
  });
  try {
    await page.goto("/services/hotels");
    for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
      await page.locator(`#${field}`).click();
      const calendar = page.getByRole("dialog").last();
      await calendar.locator("select").nth(1).selectOption("2030");
      await calendar.locator("select").first().selectOption("9");
      await calendar.getByRole("button", { name: day, exact: true }).first().click();
    }
    await page.getByRole("button", { name: /Select room|اختيار الغرفة/ }).first().click();

    await page.goto("/services/flights");
    await page.locator("#filter-origin").fill(process.env.E2E_CART_FLIGHT_ORIGIN);
    await page.locator("#filter-destination").fill(process.env.E2E_CART_FLIGHT_DESTINATION);
    const [flightYear, flightMonth, flightDay] = process.env.E2E_CART_FLIGHT_DEPARTURE_DATE
      .split("-")
      .map(Number);
    await page.locator("#departureDate").click();
    const flightCalendar = page.getByRole("dialog", { name: /Choose date|اختيار التاريخ/i });
    await flightCalendar.locator("select").nth(0).selectOption(String(flightMonth - 1));
    await flightCalendar.locator("select").nth(1).selectOption(String(flightYear));
    const flightDateIndex =
      new Date(flightYear, flightMonth - 1, 1).getDay() + flightDay - 1;
    await flightCalendar.locator(".grid.grid-cols-7 button").nth(flightDateIndex).click();
    await page.getByRole("button", { name: /Search flights|بحث عن الرحلات/ }).click();
    await page.getByRole("button", { name: /Add flight to unified cart|إضافة الرحلة إلى السلة/ }).first().click();
    await expect(page.getByRole("heading", { name: /Guest cart|سلة الزائر/ })).toBeVisible();

    await page.goto("/services/extras");
    for (const [field, day] of [["startDate", "2"], ["endDate", "4"]]) {
      await page.locator(`#${field}`).click();
      const calendar = page.getByRole("dialog").last();
      await calendar.locator("select").nth(1).selectOption("2030");
      await calendar.locator("select").first().selectOption("9");
      await calendar.getByRole("button", { name: day, exact: true }).first().click();
    }
    await page.locator("article").filter({ hasText: /Cart service 1|خدمة السلة 1/ })
      .getByRole("button", { name: /Add to selected services|إضافة إلى الخدمات المختارة/ })
      .click();
    const guest = await page.evaluate(() =>
      JSON.parse(sessionStorage.getItem("travel.guest-cart")),
    );
    expect(guest.items.map((item) => item.type)).toEqual([
      "ROOM_TYPE",
      "FLIGHT_OFFER",
      "EXTRA_SERVICE",
    ]);

    await page.getByRole("button", { name: /Sign in to continue|تسجيل الدخول للمتابعة/ }).click();
    await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
    await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
    const login = page.waitForResponse(
      (response) =>
        response.url().includes("/api/login") &&
        response.request().method() === "POST",
    );
    await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
    const headers = {
      Authorization: `Bearer ${(await (await login).json()).token}`,
    };
    await expect(page).toHaveURL(/\/services\/extras/);

    const merge = page.waitForResponse(
      (response) =>
        response.request().method() === "PUT" &&
        response.url().endsWith("/cart"),
    );
    await page.getByRole("button", { name: /Merge guest cart|دمج سلة الزائر/ }).click();
    const response = await merge;
    expect(response.ok(), await response.text()).toBe(true);
    const saved = (await response.json()).data;
    expect(saved.serviceType).toBe("FLIGHT");
    expect(saved.trip.source).toBe("API");
    expect(saved.trip.external.offerId).toBe(guest.items[1].offerId);
    expect(String(saved.hotel.roomTypeId)).toBe(process.env.E2E_CART_ROOM_ID);
    expect(saved.pricing.lines.map((line) => line.sourceType)).toEqual([
      "EXTERNAL_FLIGHT",
      "ROOM_TYPE",
      "EXTRA_SERVICE",
    ]);
    expect(saved.priceChangeConsent?.acceptedAt || null).toBeNull();
    expect(await page.evaluate(() => sessionStorage.getItem("travel.guest-cart"))).toBeNull();
    await page.getByRole("button", { name: /Continue to review|متابعة إلى المراجعة/ }).click();
    await expect(page).toHaveURL(new RegExp(`/booking/draft/${saved._id}/details`));

    const travelers = saved.travelers.map((traveler) => ({
      ...traveler,
      fullName: "Test Traveler",
      firstName: "Test",
      lastName: "Traveler",
      birthDate: "1990-01-02",
      gender: "male",
      email: "flight-cart@example.test",
      phoneNumber: "+966500000001",
    }));
    const details = await request.patch(
      `${process.env.E2E_API_URL}/draft-bookings/${saved._id}`,
      {
        headers,
        data: {
          expectedVersion: saved.__v,
          customer: {
            name: "Test Traveler",
            email: "flight-cart@example.test",
            phone: "0500000000",
          },
          travelers,
        },
      },
    );
    expect(details.ok(), await details.text()).toBe(true);
    const updated = (await details.json()).data;
    if (updated.priceChangeConsent?.pricingFingerprint) {
      const consent = await request.post(
        `${process.env.E2E_API_URL}/draft-bookings/${saved._id}/price-change-acceptance`,
        {
          headers,
          data: {
            accepted: true,
            pricingFingerprint: updated.priceChangeConsent.pricingFingerprint,
          },
        },
      );
      expect(consent.ok(), await consent.text()).toBe(true);
    }
    const read = await request.get(
      `${process.env.E2E_API_URL}/draft-bookings/${saved._id}`,
      { headers },
    );
    expect(read.ok(), await read.text()).toBe(true);
    const contract = (await read.json()).data.policyContract;
    const terms = await request.post(
      `${process.env.E2E_API_URL}/draft-bookings/${saved._id}/terms-acceptance`,
      {
        headers,
        data: {
          accepted: true,
          locale: "en",
          termsVersion: contract.legalDocuments.terms.version,
          privacyVersion: contract.legalDocuments.privacy.version,
          cancellationPolicyVersions:
            contract.acceptanceVersions.cancellationPolicies || [],
        },
      },
    );
    expect(terms.ok(), await terms.text()).toBe(true);
    const payment = await request.post(
      `${process.env.E2E_API_URL}/public/payments/initialize`,
      {
        headers,
        data: {
          draftId: saved._id,
          configurationId: flightConfigurationId,
          sectionCode: "FLIGHT_BOOKING",
          paymentMethodCode: "CASH",
        },
      },
    );
    expect(payment.ok(), await payment.text()).toBe(true);
    expect((await payment.json()).data.status).toBe("PENDING_APPROVAL");
    expect(
      await mongoose.connection.collection("inventoryholds").countDocuments({
        draftBooking: new mongoose.Types.ObjectId(saved._id),
        status: "held",
      }),
    ).toBe(1);
  } finally {
    await mongoose.disconnect();
  }
});
