import assert from "node:assert/strict";
import http from "node:http";
import test, { after, before } from "node:test";
import mongoose from "mongoose";

import User from "../../models/user-model.js";
import Inventory from "../../models/inventory-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import { INVENTORY_TYPES } from "../../constants/inventory/inventory-types.js";
import { INVENTORY_RESERVATION_MODES } from "../../constants/inventory/inventory-reservation-modes.js";
import { INVENTORY_HOLD_STATUSES } from "../../constants/inventory/inventory-hold-statuses.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { createInventoryHoldService } from "../../services/booking/inventory-hold-service.js";

const dbUrl = String(process.env.DOC01E_DDE_HTTP_DB_URL || "").trim();
const dbName = String(process.env.DOC01E_DDE_HTTP_DB_NAME || "").trim();
const apiUrl = String(process.env.DOC01E_DDE_HTTP_API_URL || "").replace(/\/$/, "");
const adminEmail = String(process.env.DOC01E_DDE_HTTP_ADMIN_EMAIL || "").trim();

let available = Boolean(dbUrl && dbName && apiUrl && adminEmail);
let unavailableReason = "DOC01E_DDE_HTTP_* local integration variables are required";
let providerMock;
let sequence = 0;

const startProviderMock = async () => {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method !== "GET" || !url.pathname.startsWith("/v1/checkouts/")) {
      res.writeHead(404).end();
      return;
    }
    const checkoutId = url.pathname.split("/")[3];
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      id: `provider-${checkoutId}`,
      merchantTransactionId: checkoutId,
      paymentType: "CP",
      amount: "100.00",
      currency: "SAR",
      result: { code: "000.000.000", description: "captured" },
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
};

const policySnapshot = (itemId) => ({
  policyCode: "DOC01E_HTTP", version: "v1", serviceType: "EXTRA_SERVICE",
  anchor: "SERVICE_START", anchorAt: new Date("2030-01-01T00:00:00.000Z"),
  timezone: "Asia/Riyadh", windows: [{ minimumHoursBefore: 0, refundType: "PERCENTAGE", refundValue: 100 }],
  noShow: { refundType: "PERCENTAGE", refundValue: 100 },
  fulfillmentStarted: { refundType: "PERCENTAGE", refundValue: 100 },
  deductions: { irreversibleSupplierCostsAllowed: false }, capturedAt: new Date(),
  policyId: String(itemId), resolutionSource: "ADMIN_POLICY",
});

before(async () => {
  if (!available) return;
  try {
    await mongoose.connect(dbUrl, { dbName });
    providerMock = await startProviderMock();
    const admin = await User.findOne({ email: adminEmail }).lean();
    if (!admin) throw new Error("Local E2E admin fixture is missing");
    await Promise.all([Booking.init(), PaymentTransaction.init(), InventoryHold.init()]);
  } catch (error) {
    available = false;
    unavailableReason = error?.message || "Local HTTP fixture failed to start";
  }
});

after(async () => {
  await providerMock?.stop();
  await mongoose.disconnect().catch(() => {});
});

test("actual HTTP payment callback confirms one booking and returns before deferred PDF/email work", { timeout: 30_000 }, async (t) => {
  if (!available) return t.skip(unavailableReason);
  sequence += 1;
  const admin = await User.findOne({ email: adminEmail });
  const itemId = new mongoose.Types.ObjectId();
  await PaymentMethod.updateOne(
    { code: "MADA" },
    { $setOnInsert: { code: "MADA", nameAr: "مدى", nameEn: "Mada", type: "online", requiresPaymentProvider: true } },
    { upsert: true },
  );
  const provider = await PaymentProvider.findOneAndUpdate(
    { code: "HYPERPAY" },
    {
      $set: {
        nameAr: "اختبار", nameEn: "Test", environment: "TEST",
        baseUrl: providerMock.baseUrl,
        credentials: { entityId: "entity-test", accessToken: "token-test" },
        supportedPaymentMethods: ["MADA"],
      },
      $setOnInsert: { code: "HYPERPAY" },
    },
    { new: true, upsert: true, runValidators: true },
  );
  await Inventory.create({
    inventoryType: INVENTORY_TYPES.EXTRA_SERVICE, itemId, date: new Date("2030-01-01T00:00:00.000Z"),
    total: 1, reserved: 0, blocked: 0, available: 1,
  });
  const snapshot = policySnapshot(itemId);
  const draft = await DraftBooking.create({
    bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE", user: admin._id,
    customer: { name: "HTTP E2E", email: "doc01e-dde@example.test", phone: "0500000000", nationality: "SA" },
    travelers: [], pricing: { version: 2, subtotal: 100, taxableAmount: 100, total: 100, currency: "SAR" },
    componentPricingSnapshots: [{ sourceType: "EXTRA_SERVICE", sourceId: String(itemId), serviceType: "EXTRA_SERVICE", grossAllocated: 100, adminDiscountAllocated: 0, couponDiscountAllocated: 0, netAllocated: 100, taxAllocated: 0, finalAllocated: 100, currency: "SAR" }],
    componentCancellationPolicies: [{ sourceType: "EXTRA_SERVICE", sourceId: String(itemId), serviceType: "EXTRA_SERVICE", policy: snapshot }],
    cancellationPolicySnapshot: snapshot, data: {}, status: "draft",
  });
  const payment = await PaymentTransaction.create({
    draftBooking: draft._id, user: admin._id, methodCode: "MADA", amount: 100, currency: "SAR",
    status: "processing", paymentProvider: provider._id, providerCode: "HYPERPAY", providerEnvironment: "TEST",
    paymentReference: `checkout-${draft._id}`, checkoutId: `checkout-${draft._id}`,
    idempotencyKey: `doc01e-dde-http:${draft._id}`,
  });
  await createInventoryHoldService({
    idempotencyKey: `hold:${draft._id}`, draftBooking: draft._id, paymentTransaction: payment._id,
    inventoryReservations: [{ inventoryType: INVENTORY_TYPES.EXTRA_SERVICE, reservationMode: INVENTORY_RESERVATION_MODES.SINGLE, itemId, date: new Date("2030-01-01T00:00:00.000Z"), quantity: 1, defaultTotal: 1 }],
  });

  const startedAt = performance.now();
  const response = await fetch(`${apiUrl}/payment/callback?transactionId=${payment._id}`);
  const elapsedMs = performance.now() - startedAt;
  const responseText = await response.text();
  assert.equal(response.status, 200, responseText);
  const body = JSON.parse(responseText);
  assert.equal(body.success, true);
  assert.equal(body.data.verificationStatus, "SUCCESS");
  assert.ok(elapsedMs < 5_000, `callback unexpectedly took ${elapsedMs.toFixed(1)}ms`);
  t.diagnostic(`callback response: ${elapsedMs.toFixed(1)}ms; SMTP and PDF workers were not run inline`);

  const storedPayment = await PaymentTransaction.findById(payment._id).select("+notificationDeliveryIntent").lean();
  const storedBooking = await Booking.findById(storedPayment.booking)
    .select("bookingStatus confirmedAt serviceDocuments +confirmationDocumentGenerationIntent +notificationDeliveryIntent")
    .lean();
  assert.equal(storedPayment.status, PAYMENT_TRANSACTION_STATUSES.SUCCESS);
  assert.equal(storedBooking.bookingStatus, "confirmed");
  assert.ok(storedBooking.confirmedAt instanceof Date);
  assert.equal(storedBooking.serviceDocuments.filter((document) => document.documentType === "confirmation").length, 0);
  assert.equal(storedBooking.confirmationDocumentGenerationIntent.status, "pending");
  assert.equal(storedBooking.notificationDeliveryIntent.event, "booking_confirmed");
  assert.equal(storedPayment.notificationDeliveryIntent.event, "payment_received");

  const duplicate = await fetch(`${apiUrl}/payment/callback?transactionId=${payment._id}`);
  assert.equal(duplicate.status, 200, await duplicate.text());
  assert.equal(await Booking.countDocuments({ sourceDraft: draft._id }), 1);
  assert.equal((await InventoryHold.findOne({ paymentTransaction: payment._id }).lean()).status, INVENTORY_HOLD_STATUSES.COMMITTED);
});
