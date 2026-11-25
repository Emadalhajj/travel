import assert from "node:assert/strict";
import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

import Booking from "../../models/booking/booking-model.js";
import {
  buildVoucherViewModel,
  generateVoucherPdf,
} from "../../services/voucher-pdf-service.js";
import {
  buildBookingConfirmationDocumentGenerationIntent,
  ensureBookingConfirmationDocument,
  ensureBookingConfirmationDocumentBestEffort,
  isBookingConfirmationEligible,
} from "../../services/booking/booking-confirmation-document-service.js";
import {
  buildConfirmationEmailContent,
  deliverBookingConfirmationDocumentEmail,
} from "../../services/operations/booking-service-document-service.js";
import {
  createPaymentRecoveryServiceLayer,
} from "../../services/payment/payment-recovery-service.js";

const confirmationBrandingSnapshot = {
  companyNameAr: "شركة الاختبار",
  companyNameEn: "Test Company",
  addressAr: "الرياض",
  addressEn: "Riyadh",
  phone: "+966500000000",
  whatsapp: "",
  email: "documents@example.test",
  website: "",
  commercialRegistrationNumber: "CR-1",
  taxNumber: "VAT-1",
  logoDataUrl: "",
  stampDataUrl: "",
  signatureDataUrl: "",
  qrValue: "",
  showLogo: true,
  showQr: true,
  showStamp: false,
  showSignature: false,
};

const booking = (overrides = {}) => ({
  _id: "507f1f77bcf86cd799439011",
  bookingNumber: "BK-CONFIRM-1",
  bookingStatus: "confirmed",
  confirmedAt: new Date("2030-01-02T00:00:00.000Z"),
  paymentStatus: "pending",
  customer: { name: "Customer", email: "customer@example.test", phone: "+966500000000" },
  pilgrims: [{ travelerId: "T1", firstNameAr: "أحمد", lastNameAr: "محمد", firstNameEn: "Ahmed", lastNameEn: "Mohammed", passengerCategory: "adult" }],
  totalPilgrims: 1,
  bookingItems: { visa: { visaNameAr: "تأشيرة", visaNameEn: "Visa", quantity: 1, price: 200 } },
  pricing: { version: 2, subtotal: 200, adminDiscountAmount: 10, couponDiscountAmount: 5, taxableAmount: 185, taxAmount: 27.75, total: 212.75, currency: "SAR" },
  cancellationPolicySnapshot: { version: "CP-1" },
  componentCancellationPolicies: [{ labelAr: "التأشيرة", labelEn: "Visa", policy: { version: "CP-VISA-2" } }],
  termsAcceptance: {
    accepted: true,
    legalDocumentVersions: [
      { documentType: "TERMS", version: "TERMS-3" },
      { documentType: "PRIVACY", version: "PRIVACY-2" },
    ],
  },
  confirmationDocumentGenerationIntent: buildBookingConfirmationDocumentGenerationIntent({
    bookingId: "507f1f77bcf86cd799439011",
    now: new Date("2030-01-02T00:00:00.000Z"),
    brandingSnapshot: confirmationBrandingSnapshot,
  }),
  serviceDocuments: [],
  isDeleted: false,
  ...overrides,
});

const generated = (reference) => ({
  storageName: `${reference}.pdf`,
  originalName: "booking-confirmation-BK-CONFIRM-1.pdf",
  mimeType: "application/pdf",
  size: 100,
});

test("confirmation view uses historical booking data and localized policy/version summaries", () => {
  const ar = buildVoucherViewModel({ voucherNumber: "internal", booking: booking(), locale: "ar", documentKind: "confirmation" });
  const en = buildVoucherViewModel({ voucherNumber: "internal", booking: booking(), locale: "en", documentKind: "confirmation" });
  assert.equal(ar.documentTitle, "تأكيد الحجز");
  assert.equal(en.documentTitle, "Booking Confirmation");
  assert.equal(en.confirmedAt.toISOString(), "2030-01-02T00:00:00.000Z");
  assert.deepEqual(en.confirmationPolicySummary.legalDocuments, [
    { label: "Terms & Conditions", version: "TERMS-3" },
    { label: "Privacy Policy", version: "PRIVACY-2" },
  ]);
  assert.equal(en.confirmationPolicySummary.cancellationPolicies[0].label, "Visa");
  assert.equal(JSON.stringify(en).includes("policyCode"), false);
  assert.equal(ar.notes, "");
  assert.equal(ar.travelers[0].category, "بالغ");
  assert.equal(en.travelers[0].category, "Adult");
  assert.match(en.issuer.qrValue, /\/booking\/507f1f77bcf86cd799439011$/);
  assert.equal(en.issuer.qrValue.includes("BK-CONFIRM-1"), false);
});

test("confirmation view keeps detailed cancellation rules from the immutable snapshot", () => {
  const view = buildVoucherViewModel({
    voucherNumber: "internal",
    locale: "en",
    documentKind: "confirmation",
    booking: booking({
      componentCancellationPolicies: [],
      cancellationPolicySnapshot: {
        version: "CP-DETAIL-1",
        serviceType: "VISA",
        beforeFulfillmentStep: {
          step: "VISA_ISSUED",
          refundType: "PERCENTAGE",
          refundValue: 80,
        },
        atOrAfterFulfillmentStep: {
          step: "VISA_ISSUED",
          refundType: "PERCENTAGE",
          refundValue: 0,
          deductVerifiedExternalFees: true,
        },
      },
    }),
  });
  const [policy] = view.confirmationPolicySummary.cancellationPolicies;
  assert.equal(policy.version, "CP-DETAIL-1");
  assert.match(policy.rules.join("\n"), /Before visa issuance: 80% refund/);
  assert.match(policy.rules.join("\n"), /At or after visa issuance: 0% refund after verified external fees are deducted/);
});

test("confirmation has an explicit empty-beneficiary state rather than silently omitting the section", async () => {
  const reference = `confirmation-empty-beneficiaries-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const filePath = path.resolve("private-uploads", "service-documents", `${reference}.pdf`);
  try {
    await generateVoucherPdf({
      voucherNumber: reference,
      booking: booking({ pilgrims: [], totalPilgrims: 0 }),
      locale: "en",
      privateDocument: true,
      documentKind: "confirmation",
    });
    const bytes = await readFile(filePath);
    assert.ok(bytes.length > 0);
  } finally {
    await unlink(filePath).catch(() => undefined);
  }
});

test("confirmation view renders every stored service once and excludes traveler document numbers", () => {
  const view = buildVoucherViewModel({
    voucherNumber: "internal",
    locale: "en",
    documentKind: "confirmation",
    booking: booking({
      pilgrims: [{
        travelerId: "T1", firstNameAr: "أحمد", lastNameAr: "محمد",
        firstNameEn: "Ahmed", lastNameEn: "Mohammed", passportNumber: "A12345678",
      }],
      bookingItems: {
        room: {
          hotelNameAr: "فندق مكة", hotelNameEn: "Makkah Hotel",
          roomNameAr: "غرفة مزدوجة", roomNameEn: "Double room",
          checkIn: "2030-01-10", checkOut: "2030-01-13", nights: 3,
          quantity: 2, adults: 2, unitPrice: 500, price: 1000,
        },
        trip: {
          tripNameAr: "رحلة جدة", tripNameEn: "Jeddah Flight", fromCity: "RUH", toCity: "JED",
          departureAt: "2030-01-10", arrivalAt: "2030-01-10", quantity: 1, unitPrice: 300, price: 300,
          external: { serviceNumber: "XY 123" },
        },
        transport: { transportNameAr: "نقل", transportNameEn: "Transfer", quantity: 1, unitPrice: 120, price: 120 },
        vehicleRental: { nameAr: "سيارة", nameEn: "Vehicle rental", quantity: 1, unitPrice: 150, price: 150 },
        visa: { visaNameAr: "تأشيرة", visaNameEn: "Visa", quantity: 1, unitPrice: 200, price: 200 },
        extraServices: [{ nameAr: "تأمين", nameEn: "Insurance", quantity: 1, unitPrice: 40, price: 40 }],
      },
    }),
  });
  assert.deepEqual(view.confirmationServices.map((item) => item.type), [
    "accommodation", "flight", "transport", "vehicleRental", "visa", "extraService",
  ]);
  assert.equal(view.confirmationServices.filter((item) => item.type === "accommodation").length, 1);
  assert.equal(JSON.stringify(view).includes("A12345678"), false);
  assert.equal(view.paymentMethod, "-");
});

test("confirmed booking PDF renders in Arabic and English using the existing private renderer", async () => {
  const generatedFiles = [];
  try {
    for (const locale of ["ar", "en"]) {
      const reference = `confirmation-test-${locale}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const result = await generateVoucherPdf({
        voucherNumber: reference,
        booking: booking(),
        locale,
        privateDocument: true,
        documentKind: "confirmation",
        originalName: "booking-confirmation.pdf",
      });
      generatedFiles.push(path.resolve("private-uploads", "service-documents", result.storageName));
      assert.equal(result.mimeType, "application/pdf");
      assert.equal(result.originalName, "booking-confirmation.pdf");
      assert.ok(result.size > 0);
      const bytes = await readFile(generatedFiles.at(-1));
      const pageCount = (bytes.toString("latin1").match(/\/Type\s*\/Page\b/g) || []).length;
      assert.ok(pageCount >= 1 && pageCount <= 2, "a simple confirmation must not create blank trailing pages");
    }
  } finally {
    await Promise.all(generatedFiles.map((file) => unlink(file).catch(() => undefined)));
  }
});

test("a multi-beneficiary, multi-service confirmation repeats content across pages", async () => {
  const reference = `confirmation-test-multipage-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const filePath = path.resolve("private-uploads", "service-documents", `${reference}.pdf`);
  try {
    const travelers = Array.from({ length: 48 }, (_, index) => ({
      travelerId: `T${index + 1}`,
      firstNameAr: `مسافر${index + 1}`,
      lastNameAr: "اختبار",
      firstNameEn: `Traveler ${index + 1}`,
      lastNameEn: "Example",
      nationality: "SA",
      passengerCategory: "adult",
      passportNumber: `P-${index + 1}`,
    }));
    const extras = Array.from({ length: 18 }, (_, index) => ({
      nameAr: `خدمة ${index + 1}`,
      nameEn: `Extra service ${index + 1}`,
      quantity: 1,
      unitPrice: 10,
      price: 10,
    }));
    const result = await generateVoucherPdf({
      voucherNumber: reference,
      booking: booking({
        pilgrims: travelers,
        totalPilgrims: travelers.length,
        notes: "Long booking sample used to verify table pagination.",
        bookingItems: {
          room: { hotelNameEn: "Makkah Hotel", roomNameEn: "Double room", quantity: 2, unitPrice: 500, price: 1000 },
          extraServices: extras,
        },
      }),
      locale: "en",
      privateDocument: true,
      documentKind: "confirmation",
    });
    assert.ok(result.size > 0);
    const bytes = await readFile(filePath);
    assert.ok((bytes.toString("latin1").match(/\/Type\s*\/Page\b/g) || []).length > 1);
  } finally {
    await unlink(filePath).catch(() => undefined);
  }
});

test("confirmation generation rejects bookings that are not confirmed with a valid confirmation date", async () => {
  assert.equal(isBookingConfirmationEligible(booking({ bookingStatus: "pending" })), false);
  assert.equal(isBookingConfirmationEligible(booking({ confirmedAt: null })), false);
  await assert.rejects(
    () => ensureBookingConfirmationDocument({
      bookingId: "booking-1",
      dependencies: { findBooking: async () => booking({ bookingStatus: "pending" }) },
    }),
    (error) => error.code === "BOOKING_CONFIRMATION_NOT_AVAILABLE" && error.statusCode === 409,
  );
});

test("post-confirmation generation is awaited, retries safely, and defers email delivery", async () => {
  const errors = [];
  let attempts = 0;
  const dependencies = {
    ensureDocument: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("renderer unavailable");
      return { document: { _id: "confirmation-1", documentType: "confirmation" }, reused: false };
    },
    logger: { error: (...args) => errors.push(args) },
  };

  const failed = await ensureBookingConfirmationDocumentBestEffort({
    booking: booking(),
    source: "test",
    dependencies,
  });
  const retried = await ensureBookingConfirmationDocumentBestEffort({
    booking: booking(),
    source: "test_retry",
    dependencies,
  });

  assert.equal(failed.failed, true);
  assert.equal(retried.document.documentType, "confirmation");
  assert.equal(attempts, 2);
  assert.equal(retried.delivery.deferred, true);
  assert.equal(errors.length, 1);
});

test("confirmation delivery content is localized and links to the authenticated booking page", () => {
  const ar = buildConfirmationEmailContent({
    booking: booking(),
    locale: "ar",
    frontendUrl: "https://travel.example.test/",
  });
  const en = buildConfirmationEmailContent({
    booking: booking(),
    locale: "en",
    frontendUrl: "https://travel.example.test",
  });
  assert.match(ar.subject, /تأكيد الحجز/);
  assert.match(en.subject, /Booking confirmation/);
  assert.match(ar.text, /https:\/\/travel\.example\.test\/booking\//);
  assert.match(en.text, /My Bookings/);
});

test("automatic confirmation email claims once and never automatically retries failed or ambiguous results", async () => {
  const state = booking({
    serviceDocuments: [{
      _id: "confirmation-document-1",
      documentType: "confirmation",
      originalName: "confirmation.pdf",
      storageName: "confirmation.pdf",
      url: "/api/private-files/service-documents/booking/document",
      delivery: { email: { status: "not_requested", attempts: 0, claimId: "", claimedAt: null } },
    }],
  });
  const clone = () => structuredClone(state);
  const setEmail = (key, value) => {
    state.serviceDocuments[0].delivery.email[key.replace("serviceDocuments.$.delivery.email.", "")] = value;
  };
  const query = () => ({
    select() { return this; },
    lean: async () => clone(),
    then(resolve, reject) { return Promise.resolve(clone()).then(resolve, reject); },
  });
  const BookingModel = {
    findOneAndUpdate: async (_filter, update) => {
      const email = state.serviceDocuments[0].delivery.email;
      if (update.$inc) {
        if (email.status !== "not_requested") return null;
        Object.entries(update.$set).forEach(([key, value]) => setEmail(key, value));
        email.attempts += update.$inc["serviceDocuments.$.delivery.email.attempts"];
        return clone();
      }
      if (email.status !== "sending") return null;
      Object.entries(update.$set).forEach(([key, value]) => setEmail(key, value));
      return clone();
    },
    findOne: () => query(),
  };
  let deliveries = 0;
  let releaseFirstDelivery;
  const firstDelivery = new Promise((resolve) => { releaseFirstDelivery = resolve; });
  const deliverDocuments = async () => {
    deliveries += 1;
    if (deliveries === 1) await firstDelivery;
    return { email: { status: "sent", sentAt: new Date(), error: "" } };
  };
  const first = deliverBookingConfirmationDocumentEmail({
    bookingId: state._id,
    documentId: state.serviceDocuments[0]._id,
    dependencies: { BookingModel, deliverDocuments },
  });
  await new Promise((resolve) => setImmediate(resolve));
  const duplicate = await deliverBookingConfirmationDocumentEmail({
    bookingId: state._id,
    documentId: state.serviceDocuments[0]._id,
    dependencies: { BookingModel, deliverDocuments },
  });
  releaseFirstDelivery();
  const sent = await first;
  assert.equal(deliveries, 1);
  assert.equal(duplicate.reason, "DELIVERY_OUTCOME_UNCERTAIN");
  assert.equal(sent.status, "sent");
  assert.equal(state.serviceDocuments[0].delivery.email.status, "sent");

  state.serviceDocuments[0].delivery.email.status = "failed";
  const failed = await deliverBookingConfirmationDocumentEmail({
    bookingId: state._id,
    documentId: state.serviceDocuments[0]._id,
    dependencies: {
      BookingModel,
      deliverDocuments: async () => ({ email: { status: "failed", error: "SMTP unavailable" } }),
    },
  });
  assert.equal(failed.skipped, true);
  assert.equal(state.serviceDocuments[0].delivery.email.attempts, 1);

  state.serviceDocuments[0].delivery.email.status = "not_requested";
  const ambiguous = await deliverBookingConfirmationDocumentEmail({
    bookingId: state._id,
    documentId: state.serviceDocuments[0]._id,
    dependencies: {
      BookingModel,
      deliverDocuments: async () => ({ email: { status: "sending", error: "SMTP timeout" } }),
    },
  });
  assert.equal(ambiguous.status, "sending");
  assert.equal(state.serviceDocuments[0].delivery.email.status, "sending");
  assert.ok(state.serviceDocuments[0].delivery.email.claimId);
});

test("post-confirmation generation skips all non-confirmed bookings", async () => {
  let attempts = 0;
  const result = await ensureBookingConfirmationDocumentBestEffort({
    booking: booking({ bookingStatus: "pending", confirmedAt: null }),
    dependencies: { ensureDocument: async () => { attempts += 1; } },
  });
  assert.deepEqual(result, { skipped: true, reason: "BOOKING_NOT_CONFIRMED" });
  assert.equal(attempts, 0);
});

test("paid Draft conversion persists a generation intent and does not render PDF inline", async () => {
  const source = await readFile(
    new URL("../../services/draft-bookings/draft-booking-service.js", import.meta.url),
    "utf8",
  );
  const confirmationIntent = source.indexOf("confirmationDocumentGenerationIntent:");
  const persistedDraft = source.indexOf("await draft.save({ session });");
  const transaction = source.indexOf("await ownedSession.withTransaction");
  const postCommitCall = source.lastIndexOf("return runDraftBookingPostCommitSideEffects");
  const notification = source.indexOf("await sendInitialBookingNotification({");
  const voucher = source.indexOf("await createVoucherForBooking({");
  assert.ok(confirmationIntent >= 0);
  assert.ok(persistedDraft >= 0);
  assert.ok(transaction >= 0);
  assert.ok(postCommitCall > transaction);
  assert.ok(notification > persistedDraft);
  assert.ok(voucher > persistedDraft);
  assert.ok(notification < postCommitCall);
  assert.ok(voucher < postCommitCall);
  assert.equal(source.includes("ensureBookingConfirmationDocumentBestEffort"), false);
});

test("confirmation is registered once as a private service document without changing Voucher behavior", async () => {
  let receivedPdf;
  let receivedDocument;
  const result = await ensureBookingConfirmationDocument({
    bookingId: "booking-1",
    userId: "admin-1",
    locale: "en",
    dependencies: {
      findBooking: async () => booking(),
      getDocumentIssuerIdentity: async () => ({ companyNameEn: "Travel" }),
      generatePdf: async (payload) => {
        receivedPdf = payload;
        return generated(payload.voucherNumber);
      },
      registerServiceDocument: async (payload) => {
        receivedDocument = payload;
        return { _id: "document-1", documentType: "confirmation", storageName: payload.storageName };
      },
    },
  });
  assert.equal(result.reused, false);
  assert.equal(receivedPdf.documentKind, "confirmation");
  assert.equal(receivedPdf.privateDocument, true);
  assert.equal(receivedDocument.documentType, "confirmation");
  assert.match(receivedDocument.originalName, /^booking-confirmation-BK-CONFIRM-1\.pdf$/);
});

test("confirmation defaults to the immutable legal-consent locale", async () => {
  let receivedPdf;
  await ensureBookingConfirmationDocument({
    bookingId: "booking-1",
    dependencies: {
      findBooking: async () => booking({ termsAcceptance: { locale: "en" } }),
      getDocumentIssuerIdentity: async () => ({}),
      generatePdf: async (payload) => {
        receivedPdf = payload;
        return generated(payload.voucherNumber);
      },
      registerServiceDocument: async (payload) => ({
        _id: "document-1", documentType: "confirmation", storageName: payload.storageName,
      }),
    },
  });
  assert.equal(receivedPdf.locale, "en");
});

test("deferred confirmation renders the persisted Branding snapshot, including its historical logo", async () => {
  const historicalLogo = "data:image/png;base64,historical-logo";
  let renderedIssuer;
  const result = await ensureBookingConfirmationDocument({
    bookingId: "booking-1",
    dependencies: {
      findBooking: async () => booking({
        confirmationDocumentGenerationIntent: {
          brandingSnapshot: {
            ...confirmationBrandingSnapshot,
            companyNameEn: "Historical Company",
            logoDataUrl: historicalLogo,
          },
        },
      }),
      generatePdf: async ({ issuerIdentity, voucherNumber }) => {
        renderedIssuer = issuerIdentity;
        return generated(voucherNumber);
      },
      // A later Branding edit must never be consulted by the deferred worker.
      getDocumentIssuerIdentity: async () => {
        throw new Error("current Branding must not be read");
      },
      registerServiceDocument: async (payload) => ({
        _id: "document-snapshot",
        documentType: "confirmation",
        storageName: payload.storageName,
      }),
      removeGeneratedFile: async () => true,
    },
  });
  assert.equal(result.reused, false);
  assert.equal(renderedIssuer.companyNameEn, "Historical Company");
  assert.equal(renderedIssuer.logoDataUrl, historicalLogo);
});

test("an existing confirmation is reused before PDF rendering", async () => {
  let rendered = 0;
  const existing = { _id: "document-1", documentType: "confirmation", storageName: "stored.pdf" };
  const result = await ensureBookingConfirmationDocument({
    bookingId: "booking-1",
    dependencies: {
      findBooking: async () => booking({ serviceDocuments: [existing] }),
      generatePdf: async () => { rendered += 1; },
    },
  });
  assert.equal(result.document, existing);
  assert.equal(result.reused, true);
  assert.equal(rendered, 0);
});

test("concurrent attempts leave one registered confirmation and clean the losing artifact", async () => {
  let stored = null;
  const removed = [];
  const dependencies = {
    findBooking: async () => booking(),
    getDocumentIssuerIdentity: async () => ({}),
    generatePdf: async (payload) => generated(payload.voucherNumber),
    registerServiceDocument: async (payload) => {
      if (!stored) stored = { _id: "document-1", documentType: "confirmation", storageName: payload.storageName };
      return stored;
    },
    removeGeneratedFile: async ({ storageName }) => { removed.push(storageName); },
  };
  const [first, second] = await Promise.all([
    ensureBookingConfirmationDocument({ bookingId: "booking-1", dependencies }),
    ensureBookingConfirmationDocument({ bookingId: "booking-1", dependencies }),
  ]);
  assert.equal(first.document._id, "document-1");
  assert.equal(second.document._id, "document-1");
  assert.equal([first.reused, second.reused].filter(Boolean).length, 1);
  assert.equal(removed.length, 1);
  assert.notEqual(removed[0], stored.storageName);
});

test("concurrent confirmation registration persists one service document with MongoDB", { timeout: 60_000 }, async () => {
  const mongo = await MongoMemoryServer.create({
    instance: { ip: "127.0.0.1", port: 0, launchTimeout: 55_000 },
  });
  const removed = [];
  try {
    await mongoose.connect(mongo.getUri(), { dbName: "booking_confirmation_document" });
    const storedBooking = await Booking.create({
      ...booking({ _id: undefined, bookingNumber: "BK-CONCURRENT-1" }),
      user: new mongoose.Types.ObjectId(),
      pilgrims: [],
      cancellationPolicySnapshot: null,
      componentCancellationPolicies: [],
      termsAcceptance: { accepted: false },
    });
    const dependencies = {
      getDocumentIssuerIdentity: async () => ({}),
      generatePdf: async (payload) => generated(payload.voucherNumber),
      removeGeneratedFile: async ({ storageName }) => { removed.push(storageName); },
    };
    const [first, second] = await Promise.all([
      ensureBookingConfirmationDocument({ bookingId: storedBooking._id, dependencies }),
      ensureBookingConfirmationDocument({ bookingId: storedBooking._id, dependencies }),
    ]);
    const persisted = await Booking.findById(storedBooking._id).lean();
    const confirmations = persisted.serviceDocuments.filter((item) => item.documentType === "confirmation");
    assert.equal(confirmations.length, 1);
    assert.equal(first.document.documentType, "confirmation");
    assert.equal(second.document.documentType, "confirmation");
    assert.equal([first.reused, second.reused].filter(Boolean).length, 1);
    assert.equal(removed.length, 1);
    assert.notEqual(removed[0], confirmations[0].storageName);

    let sentCalls = 0;
    const successfulDelivery = async () => {
      sentCalls += 1;
      return { email: { status: "sent", sentAt: new Date(), error: "" } };
    };
    const [deliveryA, deliveryB] = await Promise.all([
      deliverBookingConfirmationDocumentEmail({
        bookingId: storedBooking._id,
        documentId: confirmations[0]._id,
        dependencies: { deliverDocuments: successfulDelivery },
      }),
      deliverBookingConfirmationDocumentEmail({
        bookingId: storedBooking._id,
        documentId: confirmations[0]._id,
        dependencies: { deliverDocuments: successfulDelivery },
      }),
    ]);
    assert.equal(sentCalls, 1);
    assert.equal([deliveryA, deliveryB].filter((item) => item.status === "sent").length, 1);
    const delivered = await Booking.findById(storedBooking._id).lean();
    assert.equal(delivered.serviceDocuments[0].delivery.email.status, "sent");
    assert.equal(delivered.serviceDocuments[0].delivery.email.attempts, 1);

    const retryBooking = await Booking.create({
      ...booking({ _id: undefined, bookingNumber: "BK-CONCURRENT-RETRY", serviceDocuments: [{
        _id: new mongoose.Types.ObjectId(), documentType: "confirmation", originalName: "confirmation.pdf",
        storageName: "confirmation.pdf", url: "/api/private-files/service-documents/a/b",
      }] }),
      user: new mongoose.Types.ObjectId(),
      pilgrims: [],
      cancellationPolicySnapshot: null,
      componentCancellationPolicies: [],
      termsAcceptance: { accepted: false },
    });
    const retryDocumentId = retryBooking.serviceDocuments[0]._id;
    const failed = await deliverBookingConfirmationDocumentEmail({
      bookingId: retryBooking._id,
      documentId: retryDocumentId,
      dependencies: {
        deliverDocuments: async () => ({ email: { status: "failed", sentAt: null, error: "SMTP unavailable" } }),
      },
    });
    assert.equal(failed.status, "failed");
    const retried = await deliverBookingConfirmationDocumentEmail({
      bookingId: retryBooking._id,
      documentId: retryDocumentId,
      dependencies: { deliverDocuments: successfulDelivery },
    });
    assert.equal(retried.skipped, true);
    const retryPersisted = await Booking.findById(retryBooking._id).lean();
    assert.equal(retryPersisted.serviceDocuments[0].delivery.email.status, "failed");
    assert.equal(retryPersisted.serviceDocuments[0].delivery.email.attempts, 1);
  } finally {
    await mongoose.disconnect();
    await mongo.stop();
  }
});

test("MongoDB confirmation recovery uses keyset pages and registers missing documents once", { timeout: 60_000 }, async () => {
  const mongo = await MongoMemoryServer.create({
    instance: { ip: "127.0.0.1", port: 0, launchTimeout: 55_000 },
  });
  try {
    await mongoose.connect(mongo.getUri(), { dbName: "booking_confirmation_recovery" });
    const user = new mongoose.Types.ObjectId();
    const [first, second, third] = await Booking.create([
      ...[1, 2, 3].map((number) => ({
        ...booking({ _id: undefined, bookingNumber: `BK-RECOVERY-${number}` }),
        user,
        pilgrims: [],
        cancellationPolicySnapshot: null,
        componentCancellationPolicies: [],
        termsAcceptance: { accepted: false },
      })),
    ]);
    await Booking.create({
      ...booking({ _id: undefined, bookingNumber: "BK-RECOVERY-PENDING", bookingStatus: "pending" }),
      user,
      pilgrims: [],
      cancellationPolicySnapshot: null,
      componentCancellationPolicies: [],
      termsAcceptance: { accepted: false },
    });
    let generated = 0;
    const service = createPaymentRecoveryServiceLayer({
      ensureConfirmationDocument: async ({ booking: target }) => {
        generated += 1;
        const documentId = new mongoose.Types.ObjectId();
        await Booking.updateOne(
          { _id: target._id, "serviceDocuments.documentType": { $ne: "confirmation" } },
          {
            $push: {
              serviceDocuments: {
                _id: documentId,
                documentType: "confirmation",
                originalName: "confirmation.pdf",
                storageName: `${target._id}.pdf`,
                url: `/api/private-files/service-documents/${target._id}/${documentId}`,
              },
            },
          },
        );
        return { document: { _id: documentId }, reused: false, delivery: { skipped: true } };
      },
    });

    const dryRun = await service.recoverMissingConfirmationDocumentsService({
      dryRun: true,
      limit: 2,
    });
    assert.equal(dryRun.processed, 2);
    assert.ok(dryRun.nextCursor);
    assert.equal(generated, 0);

    const recoveredFirstPage = await service.recoverMissingConfirmationDocumentsService({
      limit: 2,
    });
    const recoveredSecondPage = await service.recoverMissingConfirmationDocumentsService({
      cursor: recoveredFirstPage.nextCursor,
      limit: 2,
    });
    assert.equal(recoveredFirstPage.recovered, 2);
    assert.equal(recoveredSecondPage.recovered, 1);
    assert.equal(generated, 3);
    const persisted = await Booking.find({ _id: { $in: [first._id, second._id, third._id] } }).lean();
    assert.equal(persisted.every((item) => item.serviceDocuments.filter(
      (document) => document.documentType === "confirmation",
    ).length === 1), true);
    assert.equal(await Booking.countDocuments({ bookingNumber: "BK-RECOVERY-PENDING", "serviceDocuments.documentType": "confirmation" }), 0);
  } finally {
    await mongoose.disconnect();
    await mongo.stop();
  }
});

test("render or registration failures clean the generated private artifact", async () => {
  const removed = [];
  await assert.rejects(
    () => ensureBookingConfirmationDocument({
      bookingId: "booking-1",
      dependencies: {
        findBooking: async () => booking(),
        getDocumentIssuerIdentity: async () => ({}),
        generatePdf: async (payload) => generated(payload.voucherNumber),
        registerServiceDocument: async () => { throw new Error("database unavailable"); },
        removeGeneratedFile: async ({ storageName }) => { removed.push(storageName); },
      },
    }),
    /database unavailable/,
  );
  assert.equal(removed.length, 1);
  assert.match(removed[0], /^booking-confirmation-/);

  const renderFailureCleanup = [];
  await assert.rejects(
    () => ensureBookingConfirmationDocument({
      bookingId: "booking-1",
      dependencies: {
        findBooking: async () => booking(),
        getDocumentIssuerIdentity: async () => ({}),
        generatePdf: async () => { throw new Error("renderer unavailable"); },
        removeGeneratedFile: async ({ storageName }) => { renderFailureCleanup.push(storageName); },
      },
    }),
    /renderer unavailable/,
  );
  assert.equal(renderFailureCleanup.length, 1);
  assert.match(renderFailureCleanup[0], /^booking-confirmation-/);
});
