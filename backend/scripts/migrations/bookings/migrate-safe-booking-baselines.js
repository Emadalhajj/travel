import mongoose from "mongoose";
import "dotenv/config";

import Booking from "../../../models/booking/booking-model.js";
import DraftBooking from "../../../models/draft-bookings/draft-booking-model.js";
import { connectDB } from "../../../DB/mongoose.js";
import { getDatabaseConfig } from "../../operations/database-safety.js";
import { classifyBookingReadiness } from "../../operations/data-readiness-classifiers.js";
import { runSafeClassifiedMigration } from "../safe-classified-migration-runner.js";
import { buildInitialComponentFulfillmentStates } from "../../../services/booking/component-cancellation-foundation-service.js";

const argument = (name) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3) || "";
const ids = argument("ids").split(",").map((value) => value.trim()).filter(Boolean);
ids.forEach((id) => { if (!mongoose.isValidObjectId(id)) throw new Error(`Invalid booking id: ${id}`); });
const parseDate = (name) => {
  const value = argument(name);
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`--${name} must be a valid date`);
  return date;
};
const scope = { ids, dateFrom: parseDate("date-from"), dateTo: parseDate("date-to") };
if (scope.dateFrom && scope.dateTo && scope.dateFrom >= scope.dateTo) throw new Error("date-from must precede date-to");
const execute = process.argv.includes("--execute");

const scopeFilter = ({ afterId = null } = {}) => {
  const filter = afterId ? { _id: { $gt: afterId } } : {};
  if (scope.ids.length) filter._id = { ...(filter._id || {}), $in: scope.ids };
  if (scope.dateFrom || scope.dateTo) {
    filter.createdAt = {};
    if (scope.dateFrom) filter.createdAt.$gte = scope.dateFrom;
    if (scope.dateTo) filter.createdAt.$lt = scope.dateTo;
  }
  return filter;
};

const readBatch = async ({ afterId, limit }) => {
  const bookings = await Booking.find(scopeFilter({ afterId }))
    .select("_id __v createdAt sourceDraft bookingStatus bookingContext fulfillment cancellationPolicySnapshot componentCancellationPolicies componentPricingSnapshots componentFulfillmentStates cancellationCostEvidence termsAcceptance")
    .sort({ _id: 1 }).limit(limit).lean();
  const drafts = await DraftBooking.find({ _id: { $in: bookings.map(({ sourceDraft }) => sourceDraft).filter(Boolean) } })
    .select("_id cancellationPolicySnapshot componentCancellationPolicies componentPricingSnapshots termsAcceptance")
    .lean();
  const byId = new Map(drafts.map((draft) => [String(draft._id), draft]));
  return bookings.map((record) => ({ record, context: { sourceDraft: byId.get(String(record.sourceDraft)) || null } }));
};

const buildPatch = ({ record, classification, context }) => {
  const patch = { ...(classification.safePatch || {}) };
  if (patch.__buildInitialComponentFulfillmentStates) {
    delete patch.__buildInitialComponentFulfillmentStates;
    patch.componentFulfillmentStates = buildInitialComponentFulfillmentStates({
      bookingContext: record.bookingContext,
      componentPricingSnapshots: patch.componentPricingSnapshots || context.sourceDraft.componentPricingSnapshots,
      componentCancellationPolicies: patch.componentCancellationPolicies || context.sourceDraft.componentCancellationPolicies,
      now: record.createdAt || new Date(),
    });
  }
  return patch;
};

const run = async () => {
  getDatabaseConfig();
  await connectDB();
  const report = await runSafeClassifiedMigration({
    operation: "safe booking baseline migration",
    execute,
    scope,
    readBatch,
    readOne: ({ id }) => Booking.findById(id).lean(),
    classify: ({ record, context }) => classifyBookingReadiness({ booking: record, sourceDraft: context.sourceDraft }),
    buildPatch,
    applyUpdate: ({ id, patch, before }) => Booking.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(id), __v: before.__v },
      { $set: patch, $inc: { __v: 1 } },
    ),
    verifyAfter: ({ after, patch }) => Object.entries(patch).every(([key, value]) =>
      JSON.stringify(after[key]) === JSON.stringify(value)),
  });
  console.log(JSON.stringify(report, null, 2));
};

try { await run(); } finally { await mongoose.disconnect(); }
