import { expect, test } from "@playwright/test";
import mongoose from "../../backend/node_modules/mongoose/index.js";

const login = async (page) => {
  await page.goto("/authpage");
  await page.locator("#login-email").fill(process.env.E2E_ADMIN_EMAIL);
  await page.locator("#login-password").fill(process.env.E2E_ADMIN_PASSWORD);
  const responsePromise = page.waitForResponse((response) => response.url().includes("/api/login") && response.request().method() === "POST");
  await page.getByRole("button", { name: /^(Login|تسجيل الدخول)$/i }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  return { Authorization: `Bearer ${(await response.json()).token}` };
};

const resourceCounts = async (draftId) => ({
  payments: await mongoose.connection.collection("paymenttransactions").countDocuments({ draftBooking: new mongoose.Types.ObjectId(draftId) }),
  holds: await mongoose.connection.collection("inventoryholds").countDocuments({ draftBooking: new mongoose.Types.ObjectId(draftId), status: "held" }),
  bookings: await mongoose.connection.collection("bookings").countDocuments({ sourceDraft: new mongoose.Types.ObjectId(draftId) }),
});

test("legacy draft is repriced with consent and matches draft, review and payment summaries", async ({ page }) => {
  test.setTimeout(90000);
  const draftId = process.env.E2E_LEGACY_DRAFT_ID;
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    await login(page);
    await page.goto(`/booking/draft/${draftId}/details`);
    await expect.poll(async () => (await mongoose.connection.collection("draftbookings").findOne({ _id: new mongoose.Types.ObjectId(draftId) }))?.pricing?.version).toBe(2);
    await expect(page.getByTestId("booking-pricing-summary")).toContainText("207.00");
    await expect(page.getByTestId("booking-pricing-summary")).toContainText("20.00");
    await expect(page.getByTestId("booking-pricing-summary")).toContainText("27.00");
    await expect(page.getByTestId("booking-pricing-summary")).toContainText("15%");
    const draftSummary = await page.getByTestId("booking-pricing-summary").textContent();
    const saved = await mongoose.connection.collection("draftbookings").findOne({ _id: new mongoose.Types.ObjectId(draftId) });
    expect(saved.priceChangeConsent.previousPricing.total).toBe(125);
    expect(saved.priceChangeConsent.acceptedAt).toBeFalsy();
    await page.goto(`/draft-booking/${draftId}`);
    await expect(page.getByRole("button", { name: /أوافق على السعر الجديد|accept the new price/i })).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId("booking-pricing-summary")).toHaveText(draftSummary);
    await page.goto(`/booking/payment/${draftId}`);
    await expect(page.getByRole("button", { name: /أوافق على السعر الجديد|accept the new price/i })).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId("booking-pricing-summary")).toHaveText(draftSummary);
    expect(await resourceCounts(draftId)).toEqual({ payments: 0, holds: 0, bookings: 0 });
  } finally { await mongoose.disconnect(); }
});

test("customer declines the changed price by editing selections", async ({ page, request }) => {
  test.setTimeout(90000);
  const draftId = process.env.E2E_REJECT_DRAFT_ID;
  const roomId = process.env.E2E_REJECT_ROOM_ID;
  const api = process.env.E2E_API_URL;
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    const headers = await login(page);
    const update = await request.put(`${api}/room-types/${roomId}`, { headers, data: { pricing: { basePrice: 150 } } });
    expect(update.status(), await update.text()).toBe(200);
    await page.goto(`/draft-booking/${draftId}`);
    await expect(page.getByRole("button", { name: /تعديل الاختيارات|edit selections/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /متابعة الحجز|continue booking/i })).toBeDisabled();
    await page.getByRole("button", { name: /تعديل الاختيارات|edit selections/i }).click();
    await expect(page).toHaveURL(new RegExp(`/services/hotels\\?draftId=${draftId}`));
    let draft = await mongoose.connection.collection("draftbookings").findOne({ _id: new mongoose.Types.ObjectId(draftId) });
    expect(draft.priceChangeConsent.acceptedAt).toBeFalsy();
    expect(draft.status).toBe("draft");
    await page.goto(`/booking/payment/${draftId}`);
    await expect(page.getByRole("button", { name: /أوافق على السعر الجديد|accept the new price/i })).toBeVisible();
    const read = await request.get(`${api}/draft-bookings/${draftId}`, { headers });
    const contract = (await read.json()).data.policyContract;
    const terms = await request.post(`${api}/draft-bookings/${draftId}/terms-acceptance`, { headers, data: { accepted: true, locale: "en", termsVersion: contract.legalDocuments.terms.version, privacyVersion: contract.legalDocuments.privacy.version, cancellationPolicyVersions: contract.acceptanceVersions.cancellationPolicies || [] } });
    expect(terms.status(), await terms.text()).toBe(200);
    const payment = await request.post(`${api}/public/payments/initialize`, { headers, data: { draftId, configurationId: process.env.E2E_PAYMENT_CONFIGURATION_ID, sectionCode: "HOTEL_BOOKING", paymentMethodCode: "CASH" } });
    expect(payment.status()).toBe(409);
    expect((await payment.json()).code).toBe("PRICE_CHANGED");
    const edit = await request.patch(`${api}/draft-bookings/${draftId}`, { headers, data: { currentStep: "review" } });
    expect(edit.status(), await edit.text()).toBe(200);
    draft = await mongoose.connection.collection("draftbookings").findOne({ _id: new mongoose.Types.ObjectId(draftId) });
    expect(draft.priceChangeConsent.acceptedAt).toBeFalsy();
    expect(draft.status).toBe("draft");
    expect(await resourceCounts(draftId)).toEqual({ payments: 0, holds: 0, bookings: 0 });
  } finally { await mongoose.disconnect(); }
});

test("unavailable room blocks resume and leaves draft and inventory unchanged", async ({ page }) => {
  test.setTimeout(90000);
  const draftId = process.env.E2E_UNAVAILABLE_DRAFT_ID;
  const roomId = new mongoose.Types.ObjectId(process.env.E2E_UNAVAILABLE_ROOM_ID);
  const objectId = new mongoose.Types.ObjectId(draftId);
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    await login(page);
    await mongoose.connection.collection("inventories").updateMany({ inventoryType: "roomType", itemId: roomId }, { $set: { blocked: 6, available: 0 } });
    const before = await mongoose.connection.collection("draftbookings").findOne({ _id: objectId });
    const inventoryBefore = await mongoose.connection.collection("inventories").find({ inventoryType: "roomType", itemId: roomId }).sort({ date: 1 }).toArray();
    expect(inventoryBefore).toHaveLength(2);
    const responsePromise = page.waitForResponse((response) => response.url().includes(`/draft-bookings/${draftId}/resume`) && response.request().method() === "POST");
    await page.goto(`/draft-booking/${draftId}`);
    const response = await responsePromise;
    expect(response.status()).toBe(409);
    expect((await response.json()).code).toBe("ACCOMMODATION_NOT_AVAILABLE");
    await expect(page.getByRole("alert").filter({ hasText: /غير متاح|unavailable/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /متابعة الحجز|continue booking/i })).toBeDisabled();
    const paymentResume = page.waitForResponse((item) => item.url().includes(`/draft-bookings/${draftId}/resume`) && item.request().method() === "POST");
    await page.goto(`/booking/payment/${draftId}`);
    expect((await paymentResume).status()).toBe(409);
    await expect(page.getByRole("alert").filter({ hasText: /تعذر التحقق من السعر والتوافر|unable to verify price and availability/i })).toBeVisible();
    await page.getByRole("checkbox").first().check();
    await page.getByRole("button", { name: /الدفع النقدي|cash payment/i }).click();
    await expect(page.getByRole("button", { name: /متابعة الدفع|continue payment/i })).toBeDisabled();
    expect(await resourceCounts(draftId)).toEqual({ payments: 0, holds: 0, bookings: 0 });
    const after = await mongoose.connection.collection("draftbookings").findOne({ _id: objectId });
    expect(after.status).toBe("draft");
    expect(after.__v).toBe(before.__v);
    expect(after.pricing.total).toBe(before.pricing.total);
    expect(after.priceChangeConsent?.acceptedAt).toBeFalsy();
    const inventoryAfter = await mongoose.connection.collection("inventories").find({ inventoryType: "roomType", itemId: roomId }).sort({ date: 1 }).toArray();
    expect(inventoryAfter.map(({ total, reserved, blocked, available }) => ({ total, reserved, blocked, available }))).toEqual(inventoryBefore.map(({ total, reserved, blocked, available }) => ({ total, reserved, blocked, available })));
  } finally { await mongoose.disconnect(); }
});

test("saved room price requires explicit consent through review and payment", async ({ page, request }) => {
  test.setTimeout(90000);
  const api = process.env.E2E_API_URL;
  const draftId = process.env.E2E_DRAFT_ID;
  const roomId = process.env.E2E_ROOM_ID;
  await mongoose.connect(process.env.DB_URL, { dbName: process.env.E2E_TEST_DB_NAME });
  try {
    const headers = await login(page);
    const changePrice = async (basePrice) => {
      const response = await request.put(`${api}/room-types/${roomId}`, { headers, data: { pricing: { basePrice } } });
      expect(response.status(), await response.text()).toBe(200);
    };
    await changePrice(150);
    await page.goto("/my-draft-bookings");
    const resume = page.waitForResponse((response) => response.url().includes(`/draft-bookings/${draftId}/resume`) && response.request().method() === "POST");
    await page.locator("div.rounded-2xl").filter({ hasText: "E2E Customer" }).getByRole("button", { name: /عرض المسودة|view draft/i }).first().click();
    expect((await resume).status()).toBe(200);
    await expect(page.getByRole("alert").filter({ hasText: /200/ })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: /300/ })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: /ROOM_TYPE/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /متابعة الحجز|continue booking/i })).toBeDisabled();
    expect(await resourceCounts(draftId)).toEqual({ payments: 0, holds: 0, bookings: 0 });
    await page.reload();
    await expect(page.getByRole("button", { name: /أوافق على السعر الجديد|accept the new price/i })).toBeVisible();
    await page.goto(`/booking/payment/${draftId}`);
    await expect(page.getByRole("button", { name: /أوافق على السعر الجديد|accept the new price/i })).toBeVisible();
    expect(await resourceCounts(draftId)).toEqual({ payments: 0, holds: 0, bookings: 0 });
    await page.getByRole("button", { name: /أوافق على السعر الجديد|accept the new price/i }).click();
    await expect.poll(async () => (await mongoose.connection.collection("draftbookings").findOne({ _id: new mongoose.Types.ObjectId(draftId) }))?.priceChangeConsent?.acceptedAt).toBeTruthy();
    await changePrice(200);
    await page.reload();
    await expect(page.getByRole("button", { name: /أوافق على السعر الجديد|accept the new price/i })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: /400/ })).toBeVisible();
    expect(await resourceCounts(draftId)).toEqual({ payments: 0, holds: 0, bookings: 0 });
    await page.getByRole("button", { name: /أوافق على السعر الجديد|accept the new price/i }).click();
    await expect.poll(async () => (await mongoose.connection.collection("draftbookings").findOne({ _id: new mongoose.Types.ObjectId(draftId) }))?.priceChangeConsent?.total).toBe(400);
    await page.getByRole("checkbox").first().check();
    await page.getByRole("button", { name: /الدفع النقدي|cash payment/i }).click();
    await page.getByRole("button", { name: /متابعة الدفع|continue payment/i }).click();
    await expect.poll(async () => mongoose.connection.collection("paymenttransactions").findOne({ draftBooking: new mongoose.Types.ObjectId(draftId) })).toMatchObject({ amount: 400 });
  } finally {
    await mongoose.disconnect();
  }
});
