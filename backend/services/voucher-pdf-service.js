// services/vouchers/voucher-pdf-service.js

/*
=====================================================
Voucher PDF Service
=====================================================

هذا الملف مسؤول فقط عن إنشاء ملف PDF فعليًا.

لا يتعامل مع:
-----------------------------------------------------
- قاعدة البيانات
- إنشاء Voucher document
- التحقق من الحجز
- صلاحيات المستخدم

وظيفته الوحيدة:
-----------------------------------------------------
استقبال بيانات الحجز ورقم الفاوتشر
ثم إنشاء ملف PDF في التخزين الخاص للمستندات الحديثة،
مع إبقاء مسار التخزين القديم للتوافق مع الاستعمالات القديمة فقط.
=====================================================
*/

import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { readPricingSnapshot } from "./pricing/legacy-pricing-adapter.js";
import fs from "fs";
import path from "path";
import {
  dataUrlToImageBuffer,
  findArabicPdfFont,
} from "../utils/pdf/pdf-document-primitives.js";

import {
  ensurePdfFolderExists,
  buildPdfPublicPath,
} from "../utils/pdfStorage.js";

/*
=====================================================
generateVoucherPdf
=====================================================

تنشئ ملف PDF للحجز.

تستقبل:
-----------------------------------------------------
- voucherNumber
- booking

وتعيد:
-----------------------------------------------------
بيانات الملف الخاص، أو الرابط القديم عند طلب legacy mode صراحة.
=====================================================
*/
const firstValue = (...values) => values.find((value) => value !== undefined && value !== null && value !== "") || "-";
const localized = (value, isArabic, arKey = "nameAr", enKey = "nameEn") =>
  firstValue(
    value?.[isArabic ? arKey : enKey],
    value?.[isArabic ? enKey : arKey],
  );
const fullTravelerName = (traveler, isArabic) => {
  const parts = isArabic
    ? [traveler.firstNameAr, traveler.secondNameAr, traveler.thirdNameAr, traveler.lastNameAr]
    : [traveler.firstNameEn, traveler.secondNameEn, traveler.thirdNameEn, traveler.lastNameEn];
  const localizedName = parts.filter(Boolean).join(" ").trim();
  return firstValue(
    localizedName,
    [traveler.firstName, traveler.middleName, traveler.lastName].filter(Boolean).join(" ").trim(),
  );
};
const buildServiceLines = (bookingItems = {}, isArabic) => {
  const lines = [];
  const add = (type, name, item = {}) => {
    if (!name || name === "-") return;
    lines.push({
      type,
      name,
      quantity: Number(item.quantity || 1),
      startDate: item.startDate || item.departureAt || item.checkIn || item.travelDate || null,
      endDate: item.endDate || item.arrivalAt || item.checkOut || item.returnDate || null,
      price: Number(item.price || 0),
    });
  };
  add("accommodation", localized(bookingItems.room, isArabic, "hotelNameAr", "hotelNameEn"), bookingItems.room);
  add("room", localized(bookingItems.room, isArabic, "roomNameAr", "roomNameEn"), bookingItems.room);
  add("trip", localized(bookingItems.trip, isArabic, "tripNameAr", "tripNameEn"), bookingItems.trip);
  add("visa", localized(bookingItems.visa, isArabic, "visaNameAr", "visaNameEn"), bookingItems.visa);
  add("transport", localized(bookingItems.transport, isArabic, "transportNameAr", "transportNameEn"), bookingItems.transport);
  add("vehicleRental", localized(bookingItems.vehicleRental, isArabic), bookingItems.vehicleRental);
  for (const item of bookingItems.extraServices || []) {
    add("extraService", localized(item, isArabic), item);
  }
  return lines;
};

export const buildVoucherViewModel = ({
  voucherNumber,
  booking,
  locale = "en",
  issuerIdentity = {},
  generatedAt = new Date(),
}) => {
  const room = booking.bookingItems?.room || {};
  const isArabic = String(locale).toLowerCase().startsWith("ar");
  const pricing = readPricingSnapshot(booking.pricing);
  const travelers = (booking.pilgrims || []).map((traveler) => ({
    travelerId: traveler.travelerId || "",
    name: fullTravelerName(traveler, isArabic),
  }));
  return {
    locale: isArabic ? "ar" : "en",
    direction: isArabic ? "rtl" : "ltr",
    voucherNumber,
    bookingNumber: firstValue(booking.bookingNumber, booking._id),
    bookingDate: booking.createdAt || null,
    generatedAt,
    bookingStatus: firstValue(booking.bookingStatus),
    bookingSource: firstValue(booking.bookingContext, booking.bookingType, booking.serviceType),
    customerName: firstValue(booking.customer?.name),
    customerEmail: firstValue(booking.customer?.email),
    customerPhone: firstValue(booking.customer?.phone),
    programName: localized(booking.program, isArabic),
    programStartDate: booking.program?.startDate || null,
    programEndDate: booking.program?.endDate || null,
    travelers,
    travelerCount: Number(booking.totalPilgrims ?? travelers.length),
    services: buildServiceLines(booking.bookingItems, isArabic),
    hotelName: firstValue(
      isArabic ? room.hotelNameAr : room.hotelNameEn,
      isArabic ? room.hotelNameEn : room.hotelNameAr,
    ),
    roomTypeName: firstValue(
      isArabic ? room.roomNameAr : room.roomNameEn,
      isArabic ? room.roomNameEn : room.roomNameAr,
    ),
    checkIn: room.checkIn || null,
    checkOut: room.checkOut || null,
    nights: Number(room.nights || 0),
    roomsCount: Number(room.quantity || 0),
    adults: Number(room.adults || 0),
    children: Number(room.children || 0),
    mealPlan: firstValue(room.mealPlan),
    paymentStatus: firstValue(booking.paymentStatus),
    subtotal: pricing.subtotal,
    adminDiscountAmount: pricing.adminDiscountAmount,
    couponDiscountAmount: pricing.couponDiscountAmount,
    taxableAmount: pricing.taxableAmount,
    taxAmount: pricing.taxAmount,
    total: pricing.total,
    currency: firstValue(pricing.currency, booking.pricing?.currency, "SAR"),
    issuer: {
      companyName: firstValue(
        isArabic ? issuerIdentity.companyNameAr : issuerIdentity.companyNameEn,
        isArabic ? issuerIdentity.companyNameEn : issuerIdentity.companyNameAr,
      ),
      address: firstValue(
        isArabic ? issuerIdentity.addressAr : issuerIdentity.addressEn,
        isArabic ? issuerIdentity.addressEn : issuerIdentity.addressAr,
      ),
      phone: issuerIdentity.phone || "",
      whatsapp: issuerIdentity.whatsapp || "",
      email: issuerIdentity.email || "",
      website: issuerIdentity.website || "",
      commercialRegistrationNumber: issuerIdentity.commercialRegistrationNumber || "",
      taxNumber: issuerIdentity.taxNumber || "",
      logo: issuerIdentity.showLogo ? dataUrlToImageBuffer(issuerIdentity.logoDataUrl) : null,
      qrValue: issuerIdentity.showQr ? issuerIdentity.qrValue || "" : "",
      stamp: issuerIdentity.showStamp ? dataUrlToImageBuffer(issuerIdentity.stampDataUrl) : null,
      signature: issuerIdentity.showSignature ? dataUrlToImageBuffer(issuerIdentity.signatureDataUrl) : null,
    },
  };
};

export const generateVoucherPdf = async ({
  voucherNumber,
  booking,
  locale = "en",
  privateDocument = false,
  issuerIdentity = {},
}) => {
  const folderName = privateDocument ? "service-documents" : "vouchers";
  const folderPath = privateDocument
    ? path.resolve("private-uploads", folderName)
    : ensurePdfFolderExists(folderName);
  fs.mkdirSync(folderPath, { recursive: true });

  const fileName = `${voucherNumber}.pdf`;

  const filePath = path.join(folderPath, fileName);

  const doc = new PDFDocument({
    margin: 50,
    size: "A4",
  });

  const stream = fs.createWriteStream(filePath);

  doc.pipe(stream);
  const view = buildVoucherViewModel({ voucherNumber, booking, locale, issuerIdentity });
  const qrImage = view.issuer.qrValue
    ? await QRCode.toBuffer(view.issuer.qrValue, {
        type: "png",
        errorCorrectionLevel: "M",
        margin: 1,
        width: 120,
      })
    : null;
  const isArabic = view.locale === "ar";
  const arabicFont = isArabic ? findArabicPdfFont() : null;
  if (arabicFont) doc.font(arabicFont);
  const align = isArabic ? "right" : "left";
  const label = (ar, en) => isArabic ? ar : en;
  const date = (value) => value ? new Date(value).toISOString().slice(0, 10) : "-";
  const money = (value) => `${Number(value || 0).toFixed(2)} ${view.currency}`;
  const line = (ar, en, value) => {
    if (value === "" || value === null || value === undefined) return;
    doc.text(`${label(ar, en)}: ${value}`, { align });
  };

  /*
  =====================================================
  Header
  =====================================================
  */

  if (view.issuer.logo) {
    doc.image(view.issuer.logo, isArabic ? 445 : 50, 38, { fit: [100, 55], align: "center", valign: "center" });
  }
  doc.fontSize(13).text(view.issuer.companyName === "-" ? "" : view.issuer.companyName, { align: "center" });
  doc.fontSize(22).text(label("تأكيد الحجز / القسيمة", "Booking Confirmation / Voucher"), { align: "center" });

  doc.moveDown();

  /*
  =====================================================
  Voucher Info
  =====================================================
  */

  doc.fontSize(14).text(`${label("رقم القسيمة", "Voucher Number")}: ${view.voucherNumber}`, { align });
  doc.text(`${label("رقم الحجز", "Booking Number")}: ${view.bookingNumber}`, { align });
  line("تاريخ الحجز", "Booking Date", date(view.bookingDate));
  line("تاريخ الإصدار", "Issued At", date(view.generatedAt));
  line("مصدر الحجز", "Booking Source", view.bookingSource);
  line("حالة الحجز", "Booking Status", view.bookingStatus);
  doc.text(`${label("حالة الدفع", "Payment Status")}: ${view.paymentStatus}`, { align });

  doc.moveDown();

  /*
  =====================================================
  Customer Info
  =====================================================
  */

  doc.fontSize(16).text(label("بيانات العميل", "Customer Information"), { align });

  doc.moveDown(0.5);

  doc.fontSize(12).text(`${label("الاسم", "Name")}: ${view.customerName}`, { align });
  doc.text(`${label("البريد الإلكتروني", "Email")}: ${view.customerEmail}`, { align });
  doc.text(`${label("الهاتف", "Phone")}: ${view.customerPhone}`, { align });

  doc.moveDown();
  doc.fontSize(16).text(label("المسافرون", "Travelers"), { align });
  line("العدد", "Count", view.travelerCount);
  for (const traveler of view.travelers) doc.fontSize(11).text(`• ${traveler.name}`, { align });

  doc.moveDown();

  /*
  =====================================================
  Booking Summary
  =====================================================
  */

  doc.fontSize(16).text(label("تفاصيل البرنامج والخدمات", "Program & Services"), { align });

  doc.moveDown(0.5);

  line("البرنامج", "Program", view.programName);
  if (view.programName !== "-") line("فترة البرنامج", "Program Dates", `${date(view.programStartDate)} — ${date(view.programEndDate)}`);
  for (const service of view.services) {
    const dates = service.startDate || service.endDate
      ? ` | ${date(service.startDate)} — ${date(service.endDate)}`
      : "";
    doc.fontSize(11).text(`• ${service.name} × ${service.quantity}${dates}`, { align });
  }

  doc.moveDown();
  doc.fontSize(16).text(label("ملخص السعر", "Pricing Summary"), { align });
  doc.fontSize(12);
  line("المجموع الفرعي", "Subtotal", money(view.subtotal));
  line("خصم الإدارة", "Admin Discount", money(view.adminDiscountAmount));
  line("خصم القسيمة", "Coupon Discount", money(view.couponDiscountAmount));
  line("المبلغ الخاضع للضريبة", "Taxable Amount", money(view.taxableAmount));
  line("الضريبة", "Tax", money(view.taxAmount));
  line("الإجمالي النهائي", "Final Total", money(view.total));

  doc.moveDown();

  /*
  =====================================================
  Footer
  =====================================================
  */

  doc.fontSize(10);
  line("السجل التجاري", "Commercial Registration", view.issuer.commercialRegistrationNumber);
  line("الرقم الضريبي", "VAT / Tax Number", view.issuer.taxNumber);
  line("العنوان", "Address", view.issuer.address === "-" ? "" : view.issuer.address);
  line("الهاتف", "Phone", view.issuer.phone);
  line("البريد الإلكتروني", "Email", view.issuer.email);
  line("الموقع", "Website", view.issuer.website);
  // This is the configured company QR. It is deliberately not labelled as a
  // booking-verification mechanism.
  if (qrImage) {
    doc.image(qrImage, isArabic ? 445 : 50, doc.y + 4, { fit: [70, 70] });
    doc.moveDown(5);
  }

  const approvalY = Math.min(doc.y + 12, 690);
  if (view.issuer.signature) {
    doc.image(view.issuer.signature, isArabic ? 300 : 50, approvalY, { fit: [120, 55] });
  }
  if (view.issuer.stamp) {
    doc.image(view.issuer.stamp, isArabic ? 445 : 390, approvalY, { fit: [100, 70] });
  }
  doc.y = approvalY + 75;
  doc.fontSize(11).text(label("شكرًا لحجزكم معنا.", "Thank you for booking with us."), { align: "center" });

  doc.end();

  /*
  ننتظر حتى ينتهي حفظ الملف فعليًا.
  */
  await new Promise((resolve, reject) => {
    stream.on("finish", resolve);
    stream.on("error", reject);
  });

  if (!privateDocument) return buildPdfPublicPath(folderName, fileName);
  return {
    storageName: fileName,
    originalName: `${voucherNumber}.pdf`,
    mimeType: "application/pdf",
    size: fs.statSync(filePath).size,
  };
};
