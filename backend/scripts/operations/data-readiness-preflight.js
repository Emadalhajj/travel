import mongoose from "mongoose";
import "dotenv/config";

import UmrahProgram from "../../models/umrah-programs/umrah-program-model.js";
import Booking from "../../models/booking/booking-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Coupon from "../../models/pricing/coupon-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import Inventory from "../../models/inventory-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import { PAYMENT_TRANSACTION_STATUSES, LEGACY_PAYMENT_TRANSACTION_STATUSES } from "../../constants/payments/payment-transaction-statuses.js";
import { connectDmrStagingReadOnly } from "./dmr-staging-safety-gate.js";
import {
  classifyBookingReadiness,
  classifyCouponReadiness,
  classifyInventoryHoldReadiness,
  classifyInventoryReadiness,
  classifyUmrahProgram,
} from "./data-readiness-classifiers.js";
import { runUnifiedDataPreflight } from "./unified-data-preflight-lib.js";

const batchSize = Math.min(Math.max(Number(process.env.DATA_PREFLIGHT_BATCH_SIZE || 200), 1), 1000);
const page = (Model, projection, extra = {}) => async ({ afterId, limit }) => Model.find({
  ...extra,
  ...(afterId ? { _id: { $gt: afterId } } : {}),
}).select(projection).sort({ _id: 1 }).limit(limit).lean();

const bookingBatch = async ({ afterId, limit }) => {
  const bookings = await page(Booking,
    "_id sourceDraft bookingStatus bookingContext fulfillment cancellationPolicySnapshot componentCancellationPolicies componentPricingSnapshots componentFulfillmentStates cancellationCostEvidence termsAcceptance",
  )({ afterId, limit });
  const draftIds = bookings.map(({ sourceDraft }) => sourceDraft).filter(Boolean);
  const drafts = await DraftBooking.find({ _id: { $in: draftIds } })
    .select("_id cancellationPolicySnapshot componentCancellationPolicies componentPricingSnapshots termsAcceptance")
    .lean();
  const byId = new Map(drafts.map((draft) => [String(draft._id), draft]));
  return bookings.map((record) => ({ record, context: { sourceDraft: byId.get(String(record.sourceDraft)) || null } }));
};

const couponBatch = async ({ afterId, limit }) => {
  const coupons = await Coupon.find(afterId ? { _id: { $gt: afterId } } : {})
    .select("_id usageCount +usageRecords").sort({ _id: 1 }).limit(limit).lean();
  const paymentIds = coupons.flatMap(({ usageRecords = [] }) => usageRecords.map(({ paymentTransaction }) => paymentTransaction)).filter(Boolean);
  const terminalRows = await PaymentTransaction.find({
    _id: { $in: paymentIds },
    status: { $in: [
      PAYMENT_TRANSACTION_STATUSES.SUCCESS,
      PAYMENT_TRANSACTION_STATUSES.CAPTURED,
      PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING,
      PAYMENT_TRANSACTION_STATUSES.FAILED,
      PAYMENT_TRANSACTION_STATUSES.REJECTED,
      PAYMENT_TRANSACTION_STATUSES.CANCELED,
      PAYMENT_TRANSACTION_STATUSES.EXPIRED,
      PAYMENT_TRANSACTION_STATUSES.REFUNDED,
      PAYMENT_TRANSACTION_STATUSES.PARTIALLY_REFUNDED,
      LEGACY_PAYMENT_TRANSACTION_STATUSES.PAID,
    ] },
  }).select("_id").lean();
  const terminalPaymentIds = terminalRows.map(({ _id }) => _id);
  return coupons.map((record) => ({ record, context: { terminalPaymentIds } }));
};

const reservationMatches = (reservation, inventory) => {
  if (String(reservation.itemId) !== String(inventory.itemId)) return false;
  const date = new Date(inventory.date).getTime();
  if (reservation.date) return new Date(reservation.date).getTime() === date;
  return date >= new Date(reservation.startDate).getTime() && date < new Date(reservation.endDate).getTime();
};

const inventoryBatch = async ({ afterId, limit }) => {
  const inventories = await page(Inventory, "_id inventoryType itemId date total reserved blocked available")({ afterId, limit });
  const itemIds = inventories.map(({ itemId }) => itemId);
  const holds = await InventoryHold.find({
    status: { $in: ["held", "committed"] },
    inventoryReservations: { $elemMatch: { itemId: { $in: itemIds }, releasedAt: null } },
  }).select("inventoryReservations").lean();
  return inventories.map((record) => ({
    record,
    context: {
      expectedReserved: holds.flatMap(({ inventoryReservations = [] }) => inventoryReservations)
        .filter((reservation) => !reservation.releasedAt && reservationMatches(reservation, record))
        .reduce((sum, reservation) => sum + Number(reservation.quantity || 0), 0),
    },
  }));
};

const holdBatch = async ({ afterId, limit }) => {
  const holds = await page(InventoryHold,
    "_id draftBooking paymentTransaction status isActive committedAt releasedAt inventoryReservations",
  )({ afterId, limit });
  const draftIds = holds.map(({ draftBooking }) => draftBooking).filter(Boolean);
  const paymentIds = holds.map(({ paymentTransaction }) => paymentTransaction).filter(Boolean);
  const [drafts, payments] = await Promise.all([
    DraftBooking.find({ _id: { $in: draftIds } }).select("_id").lean(),
    PaymentTransaction.find({ _id: { $in: paymentIds } }).select("_id").lean(),
  ]);
  const owners = new Set([...drafts, ...payments].map(({ _id }) => String(_id)));
  return holds.map((record) => ({
    record,
    context: { ownerExists: Boolean(record.draftBooking || record.paymentTransaction) &&
      [record.draftBooking, record.paymentTransaction].filter(Boolean).some((id) => owners.has(String(id))) },
  }));
};

const run = async () => {
  const { dbName } = await connectDmrStagingReadOnly();
  const report = await runUnifiedDataPreflight({ batchSize, sources: [
    { name: "umrahPrograms", readBatch: page(UmrahProgram, "_id items status isActive"), classify: ({ record }) => classifyUmrahProgram(record) },
    { name: "bookings", readBatch: bookingBatch, classify: ({ record, context }) => classifyBookingReadiness({ booking: record, sourceDraft: context.sourceDraft }) },
    { name: "coupons", readBatch: couponBatch, classify: ({ record, context }) => classifyCouponReadiness({ coupon: record, terminalPaymentIds: context.terminalPaymentIds }) },
    { name: "inventory", readBatch: inventoryBatch, classify: ({ record, context }) => classifyInventoryReadiness({ inventory: record, expectedReserved: context.expectedReserved }) },
    { name: "inventoryHolds", readBatch: holdBatch, classify: ({ record, context }) => classifyInventoryHoldReadiness({ hold: record, ownerExists: context.ownerExists }) },
  ] });
  console.log(JSON.stringify({ database: dbName, ...report }, null, 2));
};

try { await run(); } finally { await mongoose.disconnect(); }
