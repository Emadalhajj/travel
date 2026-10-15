import assert from "node:assert/strict";
import test from "node:test";

import { buildVoucherViewModel } from "../../services/voucher-pdf-service.js";
import { createVoucherForBooking } from "../../services/voucher-service.js";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

const booking = (overrides = {}) => ({
  _id: "507f1f77bcf86cd799439011",
  bookingNumber: "BK-HISTORICAL-1",
  createdAt: new Date("2030-01-01T00:00:00.000Z"),
  bookingContext: "READY_PACKAGE",
  bookingStatus: "confirmed",
  paymentStatus: "pending",
  customer: { name: "Customer", email: "safe@example.test", phone: "+966500000000" },
  program: { nameAr: "برنامج تاريخي", nameEn: "Historical Package", startDate: "2030-02-01", endDate: "2030-02-10" },
  pilgrims: [
    { travelerId: "T1", firstNameAr: "أحمد", lastNameAr: "محمد", firstNameEn: "Ahmed", lastNameEn: "Mohammed", passportNumber: "SECRET" },
    { travelerId: "T2", firstNameAr: "سارة", lastNameAr: "علي", firstNameEn: "Sara", lastNameEn: "Ali", passportNumber: "SECRET2" },
  ],
  totalPilgrims: 2,
  bookingItems: {
    room: { hotelNameAr: "فندق قديم", hotelNameEn: "Historical Hotel", roomNameAr: "غرفة", roomNameEn: "Room", checkIn: "2030-02-01", checkOut: "2030-02-05", quantity: 1, price: 500 },
    visa: { visaNameAr: "تأشيرة", visaNameEn: "Visa", quantity: 2, price: 200 },
    trip: { tripNameAr: "رحلة", tripNameEn: "Trip", departureAt: "2030-02-02", quantity: 2, price: 300 },
    extraServices: [{ nameAr: "خدمة", nameEn: "Service", quantity: 2, price: 50 }],
  },
  pricing: {
    version: 2,
    lines: [],
    subtotal: 1200,
    adminDiscountAmount: 50,
    couponDiscountAmount: 100,
    taxableAmount: 1050,
    taxAmount: 157.5,
    total: 1207.5,
    currency: "SAR",
  },
  isDeleted: false,
  ...overrides,
});

const issuer = (overrides = {}) => ({
  companyNameAr: "شركة السفر",
  companyNameEn: "Travel Company",
  addressAr: "الرياض",
  addressEn: "Riyadh",
  phone: "+966511111111",
  email: "issuer@example.test",
  website: "https://example.test",
  commercialRegistrationNumber: "CR-123",
  taxNumber: "VAT-456",
  logoDataUrl: PNG,
  stampDataUrl: PNG,
  signatureDataUrl: PNG,
  qrValue: "https://example.test/company",
  showLogo: true,
  showQr: true,
  showStamp: true,
  showSignature: true,
  ...overrides,
});

test("official voucher resolves Arabic and English issuer identity", () => {
  const ar = buildVoucherViewModel({ voucherNumber: "V1", booking: booking(), locale: "ar", issuerIdentity: issuer() });
  const en = buildVoucherViewModel({ voucherNumber: "V1", booking: booking(), locale: "en", issuerIdentity: issuer() });
  assert.equal(ar.issuer.companyName, "شركة السفر");
  assert.equal(ar.issuer.address, "الرياض");
  assert.equal(en.issuer.companyName, "Travel Company");
  assert.equal(en.issuer.address, "Riyadh");
  assert.equal(en.issuer.commercialRegistrationNumber, "CR-123");
  assert.equal(en.issuer.taxNumber, "VAT-456");
  assert.equal(en.issuer.phone, "+966511111111");
});

test("logo, QR, stamp, and signature obey their display flags", () => {
  const visible = buildVoucherViewModel({ voucherNumber: "V1", booking: booking(), issuerIdentity: issuer() });
  assert.ok(Buffer.isBuffer(visible.issuer.logo));
  assert.ok(Buffer.isBuffer(visible.issuer.stamp));
  assert.ok(Buffer.isBuffer(visible.issuer.signature));
  assert.equal(visible.issuer.qrValue, "https://example.test/company");
  const hidden = buildVoucherViewModel({
    voucherNumber: "V1",
    booking: booking(),
    issuerIdentity: issuer({ showLogo: false, showQr: false, showStamp: false, showSignature: false }),
  });
  assert.equal(hidden.issuer.logo, null);
  assert.equal(hidden.issuer.qrValue, "");
  assert.equal(hidden.issuer.stamp, null);
  assert.equal(hidden.issuer.signature, null);
});

test("voucher content comes only from Booking historical snapshots", () => {
  const view = buildVoucherViewModel({ voucherNumber: "V1", booking: booking(), locale: "en", issuerIdentity: issuer() });
  assert.equal(view.bookingNumber, "BK-HISTORICAL-1");
  assert.equal(view.programName, "Historical Package");
  assert.deepEqual(view.travelers.map(({ name }) => name), ["Ahmed Mohammed", "Sara Ali"]);
  assert.equal(view.travelerCount, 2);
  assert.deepEqual(view.services.map(({ name }) => name), ["Historical Hotel", "Room", "Trip", "Visa", "Service"]);
  assert.equal(view.services.some((item) => item.name === "renamed live product"), false);
  assert.equal(JSON.stringify(view).includes("SECRET"), false);
});

test("pricing preserves historical discounts, tax, total, and currency", () => {
  const view = buildVoucherViewModel({ voucherNumber: "V1", booking: booking(), issuerIdentity: issuer() });
  assert.deepEqual({
    subtotal: view.subtotal,
    admin: view.adminDiscountAmount,
    coupon: view.couponDiscountAmount,
    taxable: view.taxableAmount,
    tax: view.taxAmount,
    total: view.total,
    currency: view.currency,
  }, { subtotal: 1200, admin: 50, coupon: 100, taxable: 1050, tax: 157.5, total: 1207.5, currency: "SAR" });
});

for (const status of ["paid", "pending", "bank_transfer_pending", "pending_approval", "failed", "cancelled"]) {
  test(`payment status ${status} is rendered without inference`, () => {
    const view = buildVoucherViewModel({ voucherNumber: "V1", booking: booking({ paymentStatus: status }), issuerIdentity: issuer() });
    assert.equal(view.paymentStatus, status);
  });
}

test("an existing finalized Voucher is returned without resolving current branding or regenerating", async () => {
  const stored = { _id: "voucher-1", voucherNumber: "V-OLD", pdfUrl: "/api/private-files/service-documents/stored.pdf" };
  let issuerCalls = 0;
  let renderCalls = 0;
  const result = await createVoucherForBooking({
    bookingId: booking()._id,
    privateDocument: true,
    dependencies: {
      BookingModel: { findOne: async () => booking() },
      VoucherModel: { findOne: async () => stored },
      getDocumentIssuerIdentity: async () => { issuerCalls += 1; return issuer(); },
      generateVoucherPdf: async () => { renderCalls += 1; },
    },
  });
  assert.equal(result, stored);
  assert.equal(issuerCalls, 0);
  assert.equal(renderCalls, 0);
});

test("current branding is resolved once for each newly issued Voucher", async () => {
  let receivedIssuer;
  const created = [];
  const result = await createVoucherForBooking({
    bookingId: booking()._id,
    userId: "user-1",
    dependencies: {
      BookingModel: { findOne: async () => booking() },
      VoucherModel: {
        findOne: async () => null,
        create: async (value) => { created.push(value); return value; },
      },
      getDocumentIssuerIdentity: async () => issuer({ companyNameEn: "New Issuer" }),
      generateVoucherPdf: async (value) => { receivedIssuer = value.issuerIdentity; return "/uploads/vouchers/new.pdf"; },
    },
  });
  assert.equal(receivedIssuer.companyNameEn, "New Issuer");
  assert.equal(result.pdfUrl, "/uploads/vouchers/new.pdf");
  assert.equal(created.length, 1);
});

test("issuer resolver remains internal and branding route remains admin protected", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../../routes/document-branding-route.js", import.meta.url), "utf8");
  assert.match(source, /protect/);
  assert.match(source, /authorize\(USER_ROLES\.ADMIN, USER_ROLES\.SUPER_ADMIN\)/);
  assert.doesNotMatch(source, /public/);
});
