import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";

import User from "../../models/user-model.js";
import Inventory from "../../models/inventory-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import CancellationPolicy from "../../models/cancellation-policy-model.js";
import { INVENTORY_TYPES } from "../../constants/inventory/inventory-types.js";
import { INVENTORY_RESERVATION_MODES } from "../../constants/inventory/inventory-reservation-modes.js";
import { INVENTORY_HOLD_STATUSES } from "../../constants/inventory/inventory-hold-statuses.js";
import { PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { createInventoryHoldService, commitInventoryHoldService } from "../../services/booking/inventory-hold-service.js";
import { completeProviderPaymentService } from "../../services/payment/complete-provider-payment-service.js";
import { recoverPaidPendingBookingsService } from "../../services/payment/payment-recovery-service.js";
import { processProviderWebhookEvent } from "../../services/payment/provider-webhook-idempotency-service.js";
import { finalizePendingRefundService } from "../../services/payment/payment-transaction-admin-service.js";
import { calculateCancellationEntitlement } from "../../services/booking/cancellation-entitlement-service.js";
import { updateBookingFulfillmentService } from "../../services/operations/booking-fulfillment-service.js";
import { FULFILLMENT_STATUS } from "../../constants/booking/booking-fulfillment.js";

const dbUrl = process.env.CROSS_MODULE_DB_URL;
const dbName = process.env.CROSS_MODULE_DB_NAME;
const apiUrl = process.env.CROSS_MODULE_API_URL;
const adminEmail = process.env.CROSS_MODULE_ADMIN_EMAIL;

const requireIsolatedEnvironment = () => {
  assert.match(String(dbName || ""), /^travel_e2e_\d+$/);
  assert.equal(new URL(dbUrl).hostname, "127.0.0.1");
  assert.ok(apiUrl?.startsWith("http://127.0.0.1:"));
};

const startProviderMock = async () => {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    let payload;
    if (req.method === "GET" && url.pathname.startsWith("/v1/checkouts/")) {
      const checkoutId = url.pathname.split("/")[3];
      payload = { id: `provider-${checkoutId}`, merchantTransactionId: checkoutId.replace("checkout-", "payment-"), paymentType: "CP", amount: "100.00", currency: "SAR", result: { code: "000.000.000", description: "captured" } };
    } else if (req.method === "POST" && url.pathname.startsWith("/v1/payments/")) {
      const body = await new Promise((resolve) => { let data = ""; req.on("data", (part) => { data += part; }); req.on("end", () => resolve(new URLSearchParams(data))); });
      const paymentType = body.get("paymentType");
      payload = { id: `operation-${paymentType}`, paymentType, amount: body.get("amount") || "100.00", currency: body.get("currency") || "SAR", result: { code: paymentType === "RF" ? "000.200.000" : "000.000.000", description: paymentType === "RF" ? "pending" : "captured" } };
    } else {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(payload));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { baseUrl: `http://127.0.0.1:${port}`, stop: () => new Promise((resolve) => server.close(resolve)) };
};

const policySnapshot = (itemId, version = "v1") => ({
  policyCode: "CROSS_EXTRA", version, serviceType: "EXTRA_SERVICE", anchor: "SERVICE_START", anchorAt: new Date("2030-01-01T00:00:00.000Z"), timezone: "Asia/Riyadh",
  windows: [{ minimumHoursBefore: 0, refundType: "PERCENTAGE", refundValue: 100 }],
  noShow: { refundType: "PERCENTAGE", refundValue: 100 }, fulfillmentStarted: { refundType: "PERCENTAGE", refundValue: 100 },
  deductions: { irreversibleSupplierCostsAllowed: false }, capturedAt: new Date(), policyId: String(itemId), resolutionSource: "ADMIN_POLICY",
});

const createDraft = async ({ user, itemId, valid = true }) => DraftBooking.create({
  bookingContext: valid ? "SERVICE" : "CUSTOM_PACKAGE", serviceType: valid ? "EXTRA_SERVICE" : "TRIP", user: user._id,
  customer: { name: "Cross module", email: "cross@example.test", phone: "0500000000", nationality: "SA" }, travelers: [],
  pricing: { version: 2, subtotal: 100, taxableAmount: 100, total: 100, currency: "SAR" },
  componentPricingSnapshots: [{ sourceType: "EXTRA_SERVICE", sourceId: String(itemId), serviceType: "EXTRA_SERVICE", grossAllocated: 100, adminDiscountAllocated: 0, couponDiscountAllocated: 0, netAllocated: 100, taxAllocated: 0, finalAllocated: 100, currency: "SAR" }],
  componentCancellationPolicies: [{ sourceType: "EXTRA_SERVICE", sourceId: String(itemId), serviceType: "EXTRA_SERVICE", policy: policySnapshot(itemId) }],
  cancellationPolicySnapshot: policySnapshot(itemId), data: {}, status: "draft",
});

const createPayment = async ({ draft, user, provider }) => PaymentTransaction.create({
  draftBooking: draft._id, user: user._id, methodCode: "MADA", amount: 100, currency: "SAR", status: "processing",
  paymentProvider: provider._id, providerCode: "HYPERPAY", providerEnvironment: "TEST", paymentReference: `payment-${draft._id}`,
  checkoutId: `checkout-${draft._id}`, idempotencyKey: `cross:${draft._id}`,
});

const createHold = async ({ draft, payment, itemId }) => createInventoryHoldService({
  idempotencyKey: `hold:${draft._id}`, draftBooking: draft._id, paymentTransaction: payment._id,
  inventoryReservations: [{ inventoryType: INVENTORY_TYPES.EXTRA_SERVICE, reservationMode: INVENTORY_RESERVATION_MODES.SINGLE, itemId, date: new Date("2030-01-01T00:00:00.000Z"), quantity: 1, defaultTotal: 1 }],
});

test("cross-module regression persists concurrency, recovery, snapshots, and one-time release", { timeout: 120_000 }, async () => {
  requireIsolatedEnvironment();
  const providerMock = await startProviderMock();
  await mongoose.connect(dbUrl, { dbName });
  try {
    assert.equal(mongoose.connection.name, dbName);
    const admin = await User.findOne({ email: adminEmail });
    assert.ok(admin, "isolated E2E admin must exist");
    await PaymentMethod.create({ code: "MADA", nameAr: "مدى", nameEn: "Mada", type: "online", requiresPaymentProvider: true });
    const provider = await PaymentProvider.create({ code: "HYPERPAY", nameAr: "اختبار", nameEn: "Test", environment: "TEST", baseUrl: providerMock.baseUrl, credentials: { entityId: "entity-test", accessToken: "token-test" }, supportedPaymentMethods: ["MADA"] });
    const itemId = new mongoose.Types.ObjectId();
    await Inventory.create({ inventoryType: INVENTORY_TYPES.EXTRA_SERVICE, itemId, date: new Date("2030-01-01T00:00:00.000Z"), total: 1, reserved: 0, blocked: 0, available: 1 });

    const oversellDrafts = await Promise.all([createDraft({ user: admin, itemId }), createDraft({ user: admin, itemId })]);
    const oversellPayments = await Promise.all(oversellDrafts.map((draft) => createPayment({ draft, user: admin, provider })));
    const oversell = await Promise.allSettled(oversellDrafts.map((draft, index) => createHold({ draft, payment: oversellPayments[index], itemId })));
    assert.equal(oversell.filter(({ status }) => status === "fulfilled").length, 1);
    assert.equal(oversell.filter(({ status }) => status === "rejected").length, 1);
    assert.equal((await Inventory.find({ itemId }).lean()).reduce((sum, row) => sum + row.reserved, 0), 1);

    const concurrentItemId = new mongoose.Types.ObjectId();
    await Inventory.create({ inventoryType: INVENTORY_TYPES.EXTRA_SERVICE, itemId: concurrentItemId, date: new Date("2030-01-01T00:00:00.000Z"), total: 1, reserved: 0, blocked: 0, available: 1 });
    const concurrentDraft = await createDraft({ user: admin, itemId: concurrentItemId });
    const concurrentPayment = await createPayment({ draft: concurrentDraft, user: admin, provider });
    const concurrentHold = await createHold({ draft: concurrentDraft, payment: concurrentPayment, itemId: concurrentItemId });
    const concurrentCaptures = await Promise.allSettled([
      completeProviderPaymentService({ transactionId: concurrentPayment._id }),
      completeProviderPaymentService({ transactionId: concurrentPayment._id }),
    ]);
    assert.equal(concurrentCaptures.filter(({ status }) => status === "rejected").length, 0);
    const concurrentStored = await PaymentTransaction.findById(concurrentPayment._id).select("+financialEvents");
    assert.equal(concurrentStored.status, PAYMENT_TRANSACTION_STATUSES.SUCCESS);
    assert.ok(concurrentStored.booking);
    assert.equal(await Booking.countDocuments({ sourceDraft: concurrentDraft._id }), 1);
    assert.equal((await InventoryHold.findById(concurrentHold._id)).status, INVENTORY_HOLD_STATUSES.COMMITTED);
    assert.equal(concurrentStored.financialEvents.filter((event) => event.type === "CAPTURE").length, 1);

    const workItemId = new mongoose.Types.ObjectId();
    await Inventory.create({ inventoryType: INVENTORY_TYPES.EXTRA_SERVICE, itemId: workItemId, date: new Date("2030-01-01T00:00:00.000Z"), total: 2, reserved: 0, blocked: 0, available: 2 });
    const draft = await createDraft({ user: admin, itemId: workItemId });
    const payment = await createPayment({ draft, user: admin, provider });
    const hold = await createHold({ draft, payment, itemId: workItemId });
    try {
      await completeProviderPaymentService({ transactionId: payment._id });
    } catch (error) {
      const current = await PaymentTransaction.findById(payment._id).select("status +financialEvents");
      throw new Error(`Sequential capture fixture failed: ${error.code || error.message}; status=${current?.status}; details=${JSON.stringify(error.details || {})}`);
    }
    const converted = await PaymentTransaction.findById(payment._id).select("+financialEvents +providerWebhookEvents");
    assert.equal(converted.status, PAYMENT_TRANSACTION_STATUSES.SUCCESS);
    assert.ok(converted.booking);
    assert.equal(await Booking.countDocuments({ sourceDraft: draft._id }), 1);
    assert.equal((await InventoryHold.findById(hold._id)).status, INVENTORY_HOLD_STATUSES.COMMITTED);
    assert.equal(converted.financialEvents.filter((event) => event.type === "CAPTURE").length, 1);

    const webhookResults = await Promise.all(["a", "b"].map(() => processProviderWebhookEvent({ transactionId: payment._id, eventId: "capture-duplicate", eventType: "payment.captured", handle: () => completeProviderPaymentService({ transactionId: payment._id }) })));
    assert.equal(webhookResults.filter((result) => result.duplicate).length, 1);
    assert.equal(await Booking.countDocuments({ sourceDraft: draft._id }), 1);

    const recoveryItemId = new mongoose.Types.ObjectId();
    await Inventory.create({ inventoryType: INVENTORY_TYPES.EXTRA_SERVICE, itemId: recoveryItemId, date: new Date("2030-01-01T00:00:00.000Z"), total: 1, reserved: 0, blocked: 0, available: 1 });
    const failedDraft = await createDraft({ user: admin, itemId: recoveryItemId, valid: false });
    const failedPayment = await createPayment({ draft: failedDraft, user: admin, provider });
    const failedHold = await createHold({ draft: failedDraft, payment: failedPayment, itemId: recoveryItemId });
    await assert.rejects(() => completeProviderPaymentService({ transactionId: failedPayment._id }));
    assert.equal((await PaymentTransaction.findById(failedPayment._id)).status, PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING);
    assert.equal((await InventoryHold.findById(failedHold._id)).status, INVENTORY_HOLD_STATUSES.HELD);
    await DraftBooking.updateOne({ _id: failedDraft._id }, { $set: { bookingContext: "SERVICE", serviceType: "EXTRA_SERVICE" } });
    const recovery = await recoverPaidPendingBookingsService({ limit: 10 });
    assert.equal(recovery.recovered, 1);
    const recoveredPayment = await PaymentTransaction.findById(failedPayment._id);
    assert.equal(recoveredPayment.status, PAYMENT_TRANSACTION_STATUSES.SUCCESS);
    assert.equal((await InventoryHold.findById(failedHold._id)).status, INVENTORY_HOLD_STATUSES.COMMITTED);
    await updateBookingFulfillmentService({ bookingId: recoveredPayment.booking, nextStep: "IN_PROGRESS", status: FULFILLMENT_STATUS.IN_PROGRESS, userId: admin._id });
    await updateBookingFulfillmentService({ bookingId: recoveredPayment.booking, nextStep: "SERVICE_READY", status: FULFILLMENT_STATUS.READY, userId: admin._id });
    await updateBookingFulfillmentService({ bookingId: recoveredPayment.booking, nextStep: "DELIVERED", status: FULFILLMENT_STATUS.IN_PROGRESS, userId: admin._id });
    const fulfilledRecoveryBooking = await Booking.findById(recoveredPayment.booking).lean();
    assert.equal(fulfilledRecoveryBooking.fulfillment.status, FULFILLMENT_STATUS.COMPLETED);
    assert.equal(fulfilledRecoveryBooking.fulfillment.currentStep, "DELIVERED");

    const booking = await Booking.findById(converted.booking).lean();
    const entitlement = calculateCancellationEntitlement({ booking, paymentTransactions: [converted.toObject()], requestedAt: new Date("2029-01-01T00:00:00.000Z") });
    assert.deepEqual(entitlement.policyVersions, ["CROSS_EXTRA@v1"]);
    const originalPaymentProviderReference = converted.providerReference;
    await CancellationPolicy.create({ code: "CROSS_EXTRA", nameAr: "إصدار جديد", nameEn: "New version", version: "v2", sectionCode: "EXTRA_SERVICE_BOOKING", serviceType: "EXTRA_SERVICE", effectiveFrom: new Date(), anchor: "SERVICE_START", timezone: "Asia/Riyadh", windows: [{ minimumHoursBefore: 0, refundType: "PERCENTAGE", refundValue: 0 }], noShow: { refundType: "PERCENTAGE", refundValue: 0 }, fulfillmentStarted: { refundType: "PERCENTAGE", refundValue: 0 } });
    const token = jwt.sign({ userId: admin._id.toString() }, process.env.JWT_SECRET, { expiresIn: "5m" });
    const request = (path, body = {}, method = "POST") => fetch(`${apiUrl}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal((await request(`/bookings/${booking._id}/cancel`, { reason: "cross module" }, "PATCH")).status, 202);
    const approval = await request(`/operations/bookings/${booking._id}/cancellation-review/approve`, { approvedRefundAmount: 100, reviewNote: "approved" });
    assert.equal(approval.status, 200, await approval.text());
    assert.equal((await request(`/operations/bookings/${booking._id}/cancellation-settlement`)).status, 200);
    const pendingRefund = await PaymentTransaction.findById(payment._id).select("+financialEvents +financialOperation");
    assert.equal(pendingRefund.status, PAYMENT_TRANSACTION_STATUSES.REFUND_PENDING);
    assert.equal(pendingRefund.financialOperation.status, "PROVIDER_PENDING");
    assert.equal(pendingRefund.financialOperation.providerOperationReference, "operation-RF");
    assert.equal(pendingRefund.providerReference, originalPaymentProviderReference);
    assert.equal(pendingRefund.financialEvents.filter((event) => event.type === "REFUND").length, 0);
    const refunds = await Promise.all(["x", "y"].map(() => processProviderWebhookEvent({ transactionId: payment._id, eventId: "refund-duplicate", eventType: "refund.updated", handle: () => finalizePendingRefundService({ transactionId: payment._id, succeeded: true, providerResult: { amount: 100, currency: "SAR", operationReference: "refund-1" } }) })));
    assert.equal(refunds.filter((result) => result.duplicate).length, 1);
    assert.equal((await request(`/operations/bookings/${booking._id}/cancellation-settlement`)).status, 200);
    const settledBooking = await Booking.findById(booking._id).lean();
    const settledPayment = await PaymentTransaction.findById(payment._id).select("+financialEvents +financialOperation");
    assert.equal(settledBooking.bookingStatus, "cancelled");
    assert.equal((await InventoryHold.findById(hold._id)).status, INVENTORY_HOLD_STATUSES.RELEASED);
    assert.equal(settledPayment.financialEvents.filter((event) => event.type === "REFUND").length, 1);
    assert.equal(settledPayment.providerReference, originalPaymentProviderReference);
    assert.equal(settledPayment.financialOperation.providerOperationReference, "refund-1");
    assert.equal((await Inventory.find({ itemId: workItemId }).lean()).reduce((sum, row) => sum + row.reserved, 0), 0, "the cancelled booking hold is released once");
    assert.equal((await Inventory.find({ itemId: recoveryItemId }).lean()).reduce((sum, row) => sum + row.reserved, 0), 1, "the recovered booking hold remains committed");
  } finally {
    if (mongoose.connection.readyState) await mongoose.disconnect();
    await providerMock.stop();
  }
});
