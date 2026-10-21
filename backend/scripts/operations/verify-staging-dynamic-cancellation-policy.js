import mongoose from "mongoose";
import { pathToFileURL } from "node:url";
import User from "../../models/user-model.js";
import UmrahProgram from "../../models/umrah-programs/umrah-program-model.js";
import Booking from "../../models/booking/booking-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import CancellationPolicy from "../../models/cancellation-policy-model.js";
import { getDatabaseConfig } from "./database-safety.js";
import { assertNoActiveLivePaymentProviders, assertStagingIdentity } from "./dmr-staging-safety-gate.js";
import { assertWriterScopedToStaging } from "./repair-fresh-staging-availability.js";
import { createDraftBooking, acceptDraftTermsService } from "../../services/draft-bookings/draft-booking-service.js";
import { buildBookingPolicyFieldsFromDraft, buildPublicPolicyContract } from "../../services/policies/cancellation-policy-service.js";
import { resolveEffectiveCancellationPolicy } from "../../services/cancellation-policy-admin-service.js";
import { PAYMENT_SECTION_CODES } from "../../constants/payments/payment-section-codes.js";

const text = (env, key) => String(env[key] || "").trim();
export const assertDynamicPolicyDraftGate = ({ env = process.env, args = process.argv.slice(2) } = {}) => {
  const identity = assertStagingIdentity({ env });
  if (identity.dbName !== "travel_staging") throw new Error("Dynamic policy Draft verification targets travel_staging only");
  if (text(env, "DATA_OPERATION_MODE") !== "execute") throw new Error("DATA_OPERATION_MODE must equal execute");
  if (text(env, "DATA_OPERATION_CONFIRM") !== identity.dbName) throw new Error("DATA_OPERATION_CONFIRM must exactly match DB_NAME");
  if (args.length !== 1 || args[0] !== "--execute-draft") throw new Error("Only --execute-draft is accepted");
  return identity;
};

export const runStagingDynamicPolicyVerification = async ({ env = process.env, args = process.argv.slice(2), mongooseInstance = mongoose } = {}) => {
  const identity = assertDynamicPolicyDraftGate({ env, args });
  const { uri, dbName } = getDatabaseConfig(env);
  await mongooseInstance.connect(uri, { dbName, autoIndex: false, autoCreate: false });
  try {
    const db = mongooseInstance.connection.db;
    await assertWriterScopedToStaging(db, dbName);
    await assertNoActiveLivePaymentProviders(db);
    const [customer, program] = await Promise.all([
      User.findOne({ role: { $in: ["customer", "user"] }, isActive: true, isDeleted: { $ne: true } }).select("_id").lean(),
      UmrahProgram.findOne({ isActive: true, isDeleted: { $ne: true }, startDate: { $gt: new Date() } }).lean(),
    ]);
    if (!customer || !program) throw new Error("Fresh active Customer and future UmrahProgram are required");
    const before = { bookings: await Booking.countDocuments(), payments: await PaymentTransaction.countDocuments() };
    const resolutions = {};
    for (const serviceType of ["ACCOMMODATION", "TRIP", "ZIYARAT", "VISA", "EXTRA_SERVICE"]) {
      const resolved = await resolveEffectiveCancellationPolicy({ sectionCode: PAYMENT_SECTION_CODES.PROGRAM_BOOKING, serviceType });
      if (!resolved || !resolved.version) throw new Error(`Dynamic policy resolution failed for ${serviceType}`);
      resolutions[serviceType] = `${resolved.code}@${resolved.version}`;
    }
    const activePolicies = await CancellationPolicy.find({ sectionCode: PAYMENT_SECTION_CODES.PROGRAM_BOOKING, isActive: true, isDeleted: { $ne: true }, effectiveFrom: { $lte: new Date() }, $or: [{ effectiveTo: null }, { effectiveTo: { $gt: new Date() } }] }).select("serviceType countryCode supplierId productId").lean();
    const scopeCounts = activePolicies.reduce((result, item) => ({ ...result, [item.serviceType]: (result[item.serviceType] || 0) + 1 }), {});
    if (Object.values(scopeCounts).some((count) => count !== 1)) throw new Error("Active default policy ambiguity detected");
    const draft = await createDraftBooking({ userId: customer._id, data: {
      program: { programId: program._id, nameAr: program.nameAr || program.name?.ar || "", nameEn: program.nameEn || program.name?.en || "", startDate: program.startDate, endDate: program.endDate },
      currentStep: "customer_info", data: { packageType: "READY_PACKAGE", selectedPackage: program, selectedProducts: [] },
    } });
    const contract = await buildPublicPolicyContract(draft);
    const pricingBefore = JSON.stringify(draft.pricing?.toObject?.() || draft.pricing || {});
    await acceptDraftTermsService({ draftId: draft._id, userId: customer._id, accepted: true, locale: "ar",
      termsVersion: contract.legalDocuments.terms?.version || "", privacyVersion: contract.legalDocuments.privacy?.version || "",
      cancellationPolicyVersions: contract.acceptanceVersions.cancellationPolicies });
    const saved = await DraftBooking.findById(draft._id).lean();
    const snapshots = saved.componentCancellationPolicies || [];
    if (!snapshots.length || snapshots.some(({ policy }) => policy?.resolutionSource !== "ADMIN_POLICY" || !policy?.policyCode || !policy?.version)) {
      throw new Error("Fresh Draft did not persist dynamic cancellation snapshots");
    }
    if (JSON.stringify(saved.pricing || {}) !== pricingBefore) throw new Error("Terms acceptance changed authoritative pricing");
    const bookingCopy = buildBookingPolicyFieldsFromDraft(saved);
    const snapshotBefore = JSON.stringify(saved.componentCancellationPolicies);
    const hypotheticalNewVersion = structuredClone(saved.componentCancellationPolicies);
    hypotheticalNewVersion[0].policy.version = "HYPOTHETICAL-NEWER-VERSION";
    if (JSON.stringify(saved.componentCancellationPolicies) !== snapshotBefore || JSON.stringify(bookingCopy.componentCancellationPolicies) !== snapshotBefore) {
      throw new Error("Historical snapshot copy is not immutable");
    }
    const after = { bookings: await Booking.countDocuments(), payments: await PaymentTransaction.countDocuments() };
    if (before.bookings !== after.bookings || before.payments !== after.payments) throw new Error("Booking or PaymentTransaction changed during Draft-only verification");
    return { database: identity.dbName, liveProviders: 0, resolutions, activeExactScopeCounts: scopeCounts,
      draftId: String(saved._id), dynamicSnapshots: snapshots.length, legacyFallbackSnapshots: snapshots.filter(({ policy }) => policy?.resolutionSource === "LEGACY_REGISTRY").length,
      legalVersions: saved.termsAcceptance?.legalDocumentVersions?.length || 0, termsAccepted: saved.termsAcceptance?.accepted === true,
      pricingUnchanged: true, bookingCopyPreservesSnapshot: true, bookingsUnchanged: true, paymentsUnchanged: true };
  } finally { await mongooseInstance.disconnect(); }
};

const direct = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (direct) runStagingDynamicPolicyVerification().then((result) => console.log(JSON.stringify(result, null, 2))).catch((error) => { console.error(JSON.stringify({ status: "REFUSED", reason: error.message })); process.exitCode = 1; });
