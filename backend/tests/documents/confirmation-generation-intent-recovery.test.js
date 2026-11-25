import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import mongoose from "mongoose";

import Booking from "../../models/booking/booking-model.js";
import {
  buildBookingConfirmationDocumentGenerationIntent,
  ensureBookingConfirmationDocument,
} from "../../services/booking/booking-confirmation-document-service.js";
import {
  createPaymentRecoveryServiceLayer,
} from "../../services/payment/payment-recovery-service.js";

const databaseUrl = String(process.env.CONFIRMATION_GENERATION_TEST_MONGO_URL || "").trim();
let available = Boolean(databaseUrl);
let unavailableReason = "CONFIRMATION_GENERATION_TEST_MONGO_URL is required for this real Replica Set test";
let sequence = 0;

before(async () => {
  if (!available) return;
  try {
    await mongoose.connect(databaseUrl);
    await mongoose.connection.dropDatabase();
    await Booking.init();
  } catch (error) {
    available = false;
    unavailableReason = error?.message || "Replica Set connection failed";
    await mongoose.disconnect().catch(() => {});
  }
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
});

const createBooking = async ({ intent = true, status = "pending", claimedAt = null } = {}) => {
  sequence += 1;
  const id = new mongoose.Types.ObjectId();
  const now = new Date("2026-11-03T00:00:00.000Z");
  const generationIntent = buildBookingConfirmationDocumentGenerationIntent({
    bookingId: id,
    now,
    brandingSnapshot: {
      companyNameAr: "هوية تاريخية",
      companyNameEn: "Historical Identity",
      addressAr: "الرياض",
      addressEn: "Riyadh",
      phone: "+966500000000",
      whatsapp: "",
      email: "historical@example.test",
      website: "",
      commercialRegistrationNumber: "CR-OLD",
      taxNumber: "VAT-OLD",
      logoDataUrl: "data:image/png;base64,historical-logo",
      stampDataUrl: "",
      signatureDataUrl: "",
      qrValue: "",
      showLogo: true,
      showQr: true,
      showStamp: false,
      showSignature: false,
    },
  });
  generationIntent.status = status;
  generationIntent.claimId = status === "generating" ? "stale-owner" : "";
  generationIntent.claimedAt = claimedAt;
  generationIntent.attempts = status === "generating" ? 1 : 0;
  return Booking.create({
    _id: id,
    sourceDraft: new mongoose.Types.ObjectId(),
    bookingNumber: `BK-GENERATION-${sequence}`,
    user: new mongoose.Types.ObjectId(),
    customer: { name: "Test customer", email: "confirmation@example.test" },
    bookingStatus: "confirmed",
    confirmedAt: now,
    ...(intent ? { confirmationDocumentGenerationIntent: generationIntent } : {}),
  });
};

const createAtomicGenerator = ({ failFirst = false } = {}) => {
  let calls = 0;
  const generateConfirmationDocument = async ({ bookingId, generationClaimId }) => {
    calls += 1;
    if (failFirst && calls === 1) throw new Error("simulated PDF failure");
    const documentId = new mongoose.Types.ObjectId();
    const storageName = `booking-confirmation-${bookingId}-${documentId}.pdf`;
    const updated = await Booking.findOneAndUpdate(
      {
        _id: bookingId,
        serviceDocuments: { $not: { $elemMatch: { documentType: "confirmation" } } },
        "confirmationDocumentGenerationIntent.status": "generating",
        "confirmationDocumentGenerationIntent.claimId": generationClaimId,
      },
      {
        $push: {
          serviceDocuments: {
            _id: documentId,
            documentType: "confirmation",
            titleAr: "تأكيد الحجز",
            titleEn: "Booking confirmation",
            originalName: "confirmation.pdf",
            storageName,
            url: `/api/private-files/service-documents/${bookingId}/${documentId}`,
            mimeType: "application/pdf",
            size: 1,
          },
        },
        $set: {
          "confirmationDocumentGenerationIntent.status": "generated",
          "confirmationDocumentGenerationIntent.claimId": "",
          "confirmationDocumentGenerationIntent.claimedAt": null,
          "confirmationDocumentGenerationIntent.generatedAt": new Date(),
          "confirmationDocumentGenerationIntent.nextAttemptAt": null,
          "confirmationDocumentGenerationIntent.lastError": "",
        },
      },
      { new: true, runValidators: true },
    );
    if (!updated) {
      const error = new Error("generation claim lost");
      error.code = "BOOKING_CONFIRMATION_GENERATION_CLAIM_LOST";
      throw error;
    }
    return {
      document: updated.serviceDocuments.find((document) => document.documentType === "confirmation"),
      reused: false,
    };
  };
  return { generateConfirmationDocument, getCalls: () => calls };
};

test("real Replica Set claims a durable confirmation intent once and excludes historical bookings", async (t) => {
  if (!available) return t.skip(unavailableReason);
  const eligible = await createBooking();
  const historical = await createBooking({ intent: false });
  const generator = createAtomicGenerator();
  const first = createPaymentRecoveryServiceLayer({
    generateConfirmationDocument: generator.generateConfirmationDocument,
  });
  const second = createPaymentRecoveryServiceLayer({
    generateConfirmationDocument: generator.generateConfirmationDocument,
  });

  const [left, right] = await Promise.all([
    first.generatePendingConfirmationDocumentsService({ limit: 10 }),
    second.generatePendingConfirmationDocumentsService({ limit: 10 }),
  ]);
  assert.equal(left.generated + right.generated, 1);
  assert.equal(generator.getCalls(), 1);

  const [storedEligible, storedHistorical] = await Promise.all([
    Booking.findById(eligible._id).select("serviceDocuments +confirmationDocumentGenerationIntent").lean(),
    Booking.findById(historical._id).select("serviceDocuments +confirmationDocumentGenerationIntent").lean(),
  ]);
  assert.equal(storedEligible.serviceDocuments.filter((item) => item.documentType === "confirmation").length, 1);
  assert.equal(storedEligible.confirmationDocumentGenerationIntent.status, "generated");
  assert.equal(storedHistorical.serviceDocuments.length, 0);
  assert.equal(storedHistorical.confirmationDocumentGenerationIntent, undefined);
});

test("real Replica Set retries a failed generation with a bounded intent and fences a stale owner", async (t) => {
  if (!available) return t.skip(unavailableReason);
  const retryable = await createBooking();
  const generator = createAtomicGenerator({ failFirst: true });
  const worker = createPaymentRecoveryServiceLayer({
    generateConfirmationDocument: generator.generateConfirmationDocument,
  });
  const first = await worker.generatePendingConfirmationDocumentsService({
    limit: 10,
    now: new Date("2026-11-03T00:00:00.000Z"),
  });
  assert.equal(first.failed, 1);

  const failedIntent = await Booking.findById(retryable._id)
    .select("+confirmationDocumentGenerationIntent").lean();
  assert.equal(failedIntent.confirmationDocumentGenerationIntent.status, "pending");
  assert.equal(failedIntent.confirmationDocumentGenerationIntent.attempts, 1);

  const second = await worker.generatePendingConfirmationDocumentsService({
    limit: 10,
    now: new Date("2026-11-03T00:06:00.000Z"),
  });
  assert.equal(second.generated, 1);

  const stale = await createBooking({
    status: "generating",
    claimedAt: new Date("2026-11-02T00:00:00.000Z"),
  });
  const staleRecovery = await worker.generatePendingConfirmationDocumentsService({
    limit: 10,
    now: new Date("2026-11-03T00:07:00.000Z"),
  });
  assert.equal(staleRecovery.generated, 1);

  const [storedRetryable, storedStale] = await Promise.all([
    Booking.findById(retryable._id).select("serviceDocuments +confirmationDocumentGenerationIntent").lean(),
    Booking.findById(stale._id).select("serviceDocuments +confirmationDocumentGenerationIntent").lean(),
  ]);
  assert.equal(storedRetryable.confirmationDocumentGenerationIntent.status, "generated");
  assert.equal(storedStale.confirmationDocumentGenerationIntent.status, "generated");
  assert.equal(storedStale.serviceDocuments.filter((item) => item.documentType === "confirmation").length, 1);
});

test("real Replica Set registers a claimed PDF once and fences the late renderer", async (t) => {
  if (!available) return t.skip(unavailableReason);
  const booking = await createBooking({
    status: "generating",
    claimedAt: new Date("2026-11-03T00:00:00.000Z"),
  });
  const renderPdf = async ({ voucherNumber }) => ({
    storageName: `${voucherNumber}.pdf`,
    originalName: "confirmation.pdf",
    mimeType: "application/pdf",
    size: 1,
  });
  const dependencies = {
    generatePdf: renderPdf,
    getDocumentIssuerIdentity: async () => ({}),
    removeGeneratedFile: async () => true,
  };
  const [left, right] = await Promise.all([
    ensureBookingConfirmationDocument({
      bookingId: booking._id,
      generationClaimId: "stale-owner",
      dependencies,
    }),
    ensureBookingConfirmationDocument({
      bookingId: booking._id,
      generationClaimId: "stale-owner",
      dependencies,
    }),
  ]);
  assert.ok(left.document);
  assert.ok(right.document);
  const stored = await Booking.findById(booking._id)
    .select("serviceDocuments +confirmationDocumentGenerationIntent").lean();
  assert.equal(stored.serviceDocuments.filter((item) => item.documentType === "confirmation").length, 1);
  assert.equal(stored.confirmationDocumentGenerationIntent.status, "generated");
});

test("real Replica Set renders a deferred confirmation from its historical Branding snapshot", async (t) => {
  if (!available) return t.skip(unavailableReason);
  const booking = await createBooking({
    status: "generating",
    claimedAt: new Date("2026-11-03T00:00:00.000Z"),
  });
  let renderedIssuer = null;
  const result = await ensureBookingConfirmationDocument({
    bookingId: booking._id,
    generationClaimId: "stale-owner",
    dependencies: {
      generatePdf: async ({ issuerIdentity, voucherNumber }) => {
        renderedIssuer = issuerIdentity;
        return {
          storageName: `${voucherNumber}.pdf`,
          originalName: "confirmation.pdf",
          mimeType: "application/pdf",
          size: 1,
        };
      },
      // A changed current identity must never be read by the deferred worker.
      getDocumentIssuerIdentity: async () => {
        throw new Error("current Branding must not be resolved");
      },
      removeGeneratedFile: async () => true,
    },
  });
  assert.ok(result.document);
  assert.equal(renderedIssuer.companyNameEn, "Historical Identity");
  assert.equal(renderedIssuer.commercialRegistrationNumber, "CR-OLD");
  assert.equal(renderedIssuer.logoDataUrl, "data:image/png;base64,historical-logo");
  const stored = await Booking.findById(booking._id)
    .select("serviceDocuments +confirmationDocumentGenerationIntent").lean();
  assert.equal(stored.confirmationDocumentGenerationIntent.status, "generated");
  assert.equal(stored.serviceDocuments.filter((item) => item.documentType === "confirmation").length, 1);
});

test("real Replica Set blocks a legacy generation intent without a Branding snapshot", async (t) => {
  if (!available) return t.skip(unavailableReason);
  const booking = await createBooking({
    status: "generating",
    claimedAt: new Date("2026-11-03T00:00:00.000Z"),
  });
  await Booking.updateOne(
    { _id: booking._id },
    { $unset: { "confirmationDocumentGenerationIntent.brandingSnapshot": 1 } },
  );
  await assert.rejects(
    () => ensureBookingConfirmationDocument({
      bookingId: booking._id,
      generationClaimId: "stale-owner",
      dependencies: {
        generatePdf: async () => {
          throw new Error("PDF must not render without historical Branding");
        },
        getDocumentIssuerIdentity: async () => {
          throw new Error("current Branding must not be resolved");
        },
      },
    }),
    (error) => error?.code === "BOOKING_CONFIRMATION_BRANDING_SNAPSHOT_MISSING",
  );
  const stored = await Booking.findById(booking._id)
    .select("serviceDocuments +confirmationDocumentGenerationIntent").lean();
  assert.equal(stored.serviceDocuments.filter((item) => item.documentType === "confirmation").length, 0);
});

test("real Replica Set marks a legacy intent without Branding as failed without retrying it", async (t) => {
  if (!available) return t.skip(unavailableReason);
  const booking = await createBooking();
  await Booking.updateOne(
    { _id: booking._id },
    { $unset: { "confirmationDocumentGenerationIntent.brandingSnapshot": 1 } },
  );
  let renders = 0;
  const worker = createPaymentRecoveryServiceLayer({
    generateConfirmationDocument: async () => {
      renders += 1;
      const error = new Error("historical Branding snapshot is unavailable");
      error.code = "BOOKING_CONFIRMATION_BRANDING_SNAPSHOT_MISSING";
      throw error;
    },
  });
  const result = await worker.generatePendingConfirmationDocumentsService({
    limit: 10,
    now: new Date("2026-11-03T00:00:00.000Z"),
  });
  assert.equal(result.failed, 1);
  assert.equal(renders, 1);
  const stored = await Booking.findById(booking._id)
    .select("serviceDocuments +confirmationDocumentGenerationIntent").lean();
  assert.equal(stored.confirmationDocumentGenerationIntent.status, "failed");
  assert.equal(stored.confirmationDocumentGenerationIntent.nextAttemptAt, null);
  assert.equal(stored.serviceDocuments.filter((item) => item.documentType === "confirmation").length, 0);
});
