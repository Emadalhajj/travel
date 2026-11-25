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
import { getServiceDocumentStorageDirectory } from "./operations/service-document-storage-service.js";
import { prepareOfficialLetterPdfText } from "./official-letters/official-letter-pdf-service.js";
import { buildLegalNoticeFromCancellationPolicy } from "./legal-document-service.js";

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
const firstValue = (...values) =>
  values.find(
    (value) => value !== undefined && value !== null && value !== "",
  ) || "-";
const localized = (value, isArabic, arKey = "nameAr", enKey = "nameEn") =>
  firstValue(
    value?.[isArabic ? arKey : enKey],
    value?.[isArabic ? enKey : arKey],
  );
const fullTravelerName = (traveler, isArabic) => {
  const parts = isArabic
    ? [
        traveler.firstNameAr,
        traveler.secondNameAr,
        traveler.thirdNameAr,
        traveler.lastNameAr,
      ]
    : [
        traveler.firstNameEn,
        traveler.secondNameEn,
        traveler.thirdNameEn,
        traveler.lastNameEn,
      ];
  const localizedName = parts.filter(Boolean).join(" ").trim();
  return firstValue(
    localizedName,
    [traveler.firstName, traveler.middleName, traveler.lastName]
      .filter(Boolean)
      .join(" ")
      .trim(),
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
      startDate:
        item.startDate ||
        item.departureAt ||
        item.checkIn ||
        item.travelDate ||
        null,
      endDate:
        item.endDate ||
        item.arrivalAt ||
        item.checkOut ||
        item.returnDate ||
        null,
      price: Number(item.price || 0),
    });
  };
  add(
    "accommodation",
    localized(bookingItems.room, isArabic, "hotelNameAr", "hotelNameEn"),
    bookingItems.room,
  );
  add(
    "room",
    localized(bookingItems.room, isArabic, "roomNameAr", "roomNameEn"),
    bookingItems.room,
  );
  add(
    "trip",
    localized(bookingItems.trip, isArabic, "tripNameAr", "tripNameEn"),
    bookingItems.trip,
  );
  add(
    "visa",
    localized(bookingItems.visa, isArabic, "visaNameAr", "visaNameEn"),
    bookingItems.visa,
  );
  add(
    "transport",
    localized(
      bookingItems.transport,
      isArabic,
      "transportNameAr",
      "transportNameEn",
    ),
    bookingItems.transport,
  );
  add(
    "vehicleRental",
    localized(bookingItems.vehicleRental, isArabic),
    bookingItems.vehicleRental,
  );
  for (const item of bookingItems.extraServices || []) {
    add("extraService", localized(item, isArabic), item);
  }
  return lines;
};

const legalDocumentLabel = (documentType, isArabic) => {
  const labels = {
    TERMS: ["الشروط والأحكام", "Terms & Conditions"],
    PRIVACY: ["سياسة الخصوصية", "Privacy Policy"],
    CANCELLATION_NOTICE: ["إشعار الإلغاء", "Cancellation Notice"],
    REFUND_NOTICE: ["إشعار الاسترداد", "Refund Notice"],
  };
  return (
    labels[String(documentType || "").toUpperCase()]?.[isArabic ? 0 : 1] ||
    (isArabic ? "مستند قانوني" : "Legal document")
  );
};

const historicalPolicyRules = (policy, isArabic) => {
  if (!policy?.version) return [];
  // Reuse the legal-document formatter so the confirmation reflects the
  // immutable policy snapshot with the same wording used by legal notices.
  const notice = buildLegalNoticeFromCancellationPolicy({
    documentType: "REFUND_NOTICE",
    policy,
  });
  const content = isArabic ? notice.contentAr : notice.contentEn;
  return String(content || "")
    .split(/\n+/)
    .map((line) => line.replace(/^\s*-\s*/, "").trim())
    .filter(Boolean);
};

const buildConfirmationPolicySummary = (booking, isArabic) => {
  const componentPolicies = Array.isArray(booking.componentCancellationPolicies)
    ? booking.componentCancellationPolicies
    : [];
  const primary = booking.cancellationPolicySnapshot;
  // A single-component booking stores the same snapshot both as the primary
  // policy and as a component policy.  Prefer the component label in that
  // case so the issued document does not repeat an identical legal rule.
  const cancellationPolicies = componentPolicies.length
    ? componentPolicies
      .filter((item) => item?.policy?.version)
      .map((item) => ({
        label: localized(item, isArabic, "labelAr", "labelEn"),
        version: item.policy.version,
        rules: historicalPolicyRules(item.policy, isArabic),
      }))
    : (primary?.version
      ? [
          {
            label: isArabic
              ? "سياسة الإلغاء للحجز"
              : "Booking cancellation policy",
            version: primary.version,
            rules: historicalPolicyRules(primary, isArabic),
          },
        ]
      : []);
  const legalDocuments = (booking.termsAcceptance?.legalDocumentVersions || [])
    .filter((item) => item?.version)
    .map((item) => ({
      label: legalDocumentLabel(item.documentType, isArabic),
      version: item.version,
    }));
  return { cancellationPolicies, legalDocuments };
};

const finiteNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const displayDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
};

const joinDetails = (...values) => values.filter(Boolean).join(" • ");

const displayServiceName = (item, isArabic, names) =>
  firstValue(
    ...names.flatMap(([arKey, enKey]) => [
      item?.[isArabic ? arKey : enKey],
      item?.[isArabic ? enKey : arKey],
    ]),
  );

const buildConfirmationServiceLines = (
  bookingItems = {},
  isArabic,
  travelerCount = 0,
) => {
  const lines = [];
  const add = ({ type, name, item, details = "", beneficiaries = "" }) => {
    if (!item || !name || name === "-") return;
    lines.push({
      type,
      name,
      details,
      startDate:
        item.startDate ||
        item.departureAt ||
        item.checkIn ||
        item.travelDate ||
        null,
      endDate:
        item.endDate ||
        item.arrivalAt ||
        item.checkOut ||
        item.returnDate ||
        null,
      quantity: finiteNumber(item.quantity),
      beneficiaries,
      unitPrice: finiteNumber(item.unitPrice),
      total: finiteNumber(item.price),
    });
  };

  const room = bookingItems.room;
  if (room) {
    const hotelName = displayServiceName(room, isArabic, [
      ["hotelNameAr", "hotelNameEn"],
    ]);
    const roomName = displayServiceName(room, isArabic, [
      ["roomNameAr", "roomNameEn"],
    ]);
    add({
      type: "accommodation",
      name: firstValue(hotelName, roomName),
      item: room,
      details: joinDetails(
        roomName && hotelName !== roomName ? roomName : "",
        humanizeStatus(room.mealPlan, isArabic, MEAL_PLAN_LABELS),
        room.nights ? `${room.nights} ${isArabic ? "ليالٍ" : "nights"}` : "",
      ),
      beneficiaries: [room.adults, room.children].some(
        (value) => finiteNumber(value) !== null,
      )
        ? joinDetails(
            finiteNumber(room.adults) !== null
              ? `${room.adults} ${isArabic ? "بالغ" : "adults"}`
              : "",
            finiteNumber(room.children) !== null
              ? `${room.children} ${isArabic ? "طفل" : "children"}`
              : "",
          )
        : "",
    });
  }

  const trip = bookingItems.trip;
  if (trip) {
    const route = joinDetails(
      [trip.fromCity, trip.toCity].filter(Boolean).join(" → "),
      trip.external?.route || "",
      trip.external?.serviceNumber || "",
    );
    add({
      type: trip.external ? "flight" : "trip",
      name: displayServiceName(trip, isArabic, [["tripNameAr", "tripNameEn"]]),
      item: trip,
      details: route,
      beneficiaries: travelerCount ? String(travelerCount) : "",
    });
  }

  const transport = bookingItems.transport;
  if (transport) {
    add({
      type: "transport",
      name: displayServiceName(transport, isArabic, [
        ["transportNameAr", "transportNameEn"],
      ]),
      item: transport,
      details: transport.vehicleType || "",
      beneficiaries: travelerCount ? String(travelerCount) : "",
    });
  }

  const rental = bookingItems.vehicleRental;
  if (rental) {
    add({
      type: "vehicleRental",
      name: displayServiceName(rental, isArabic, [["nameAr", "nameEn"]]),
      item: rental,
      details: rental.rentalType || "",
      beneficiaries:
        finiteNumber(rental.passengerCapacityPerUnit) !== null
          ? String(rental.passengerCapacityPerUnit)
          : "",
    });
  }

  const visa = bookingItems.visa;
  if (visa) {
    add({
      type: "visa",
      name: displayServiceName(visa, isArabic, [["visaNameAr", "visaNameEn"]]),
      item: visa,
      beneficiaries: travelerCount ? String(travelerCount) : "",
    });
  }

  for (const item of bookingItems.extraServices || []) {
    add({
      type: "extraService",
      name: displayServiceName(item, isArabic, [["nameAr", "nameEn"]]),
      item,
      beneficiaries: travelerCount ? String(travelerCount) : "",
    });
  }
  return lines;
};

const humanizeStatus = (value, isArabic, labels = {}) => {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();
  const localizedValue = labels[normalized];
  if (localizedValue) return localizedValue[isArabic ? 0 : 1];
  return firstValue(value);
};

const BOOKING_STATUS_LABELS = Object.freeze({
  confirmed: ["مؤكد", "Confirmed"],
  pending: ["قيد الانتظار", "Pending"],
  cancelled: ["ملغى", "Cancelled"],
  completed: ["مكتمل", "Completed"],
});

const PAYMENT_STATUS_LABELS = Object.freeze({
  paid: ["مدفوع", "Paid"],
  pending: ["قيد الانتظار", "Pending"],
  partial: ["مدفوع جزئيًا", "Partially paid"],
  refunded: ["مسترد", "Refunded"],
  failed: ["فشل الدفع", "Payment failed"],
});

const PAYMENT_METHOD_LABELS = Object.freeze({
  card: ["بطاقة إلكترونية", "Card"],
  bank_transfer: ["تحويل بنكي", "Bank transfer"],
  cash: ["نقدي", "Cash"],
  manual: ["دفع يدوي", "Manual payment"],
});

const PASSENGER_CATEGORY_LABELS = Object.freeze({
  adult: ["بالغ", "Adult"],
  child: ["طفل", "Child"],
  infant: ["رضيع", "Infant"],
  infant_without_seat: ["رضيع دون مقعد", "Infant without seat"],
});

const MEAL_PLAN_LABELS = Object.freeze({
  room_only: ["إقامة فقط", "Room only"],
  breakfast: ["إفطار", "Breakfast"],
  half_board: ["نصف إقامة", "Half board"],
  full_board: ["إقامة كاملة", "Full board"],
  all_inclusive: ["شامل كليًا", "All inclusive"],
});

export const buildVoucherViewModel = ({
  voucherNumber,
  booking,
  locale = "en",
  issuerIdentity = {},
  generatedAt = new Date(),
  documentKind = "voucher",
}) => {
  const room = booking.bookingItems?.room || {};
  const isArabic = String(locale).toLowerCase().startsWith("ar");
  const pricing = readPricingSnapshot(booking.pricing);
  const isConfirmation = documentKind === "confirmation";
  const travelers = (booking.pilgrims || []).map((traveler) => ({
    travelerId: traveler.travelerId || "",
    name: fullTravelerName(traveler, isArabic),
    nationality: traveler.nationality || "",
    category: isConfirmation
      ? humanizeStatus(
          traveler.passengerCategory,
          isArabic,
          PASSENGER_CATEGORY_LABELS,
        )
      : traveler.passengerCategory || "",
  }));
  return {
    locale: isArabic ? "ar" : "en",
    direction: isArabic ? "rtl" : "ltr",
    documentKind: isConfirmation ? "confirmation" : "voucher",
    documentTitle: isConfirmation
      ? isArabic
        ? "تأكيد الحجز"
        : "Booking Confirmation"
      : isArabic
        ? "تأكيد الحجز / القسيمة"
        : "Booking Confirmation / Voucher",
    voucherNumber,
    bookingNumber: firstValue(booking.bookingNumber, booking._id),
    bookingDate: booking.createdAt || null,
    confirmedAt: booking.confirmedAt || null,
    generatedAt,
    bookingStatus: isConfirmation
      ? humanizeStatus(booking.bookingStatus, isArabic, BOOKING_STATUS_LABELS)
      : firstValue(booking.bookingStatus),
    bookingSource: firstValue(
      booking.bookingContext,
      booking.bookingType,
      booking.serviceType,
    ),
    customerName: firstValue(booking.customer?.name),
    customerEmail: firstValue(booking.customer?.email),
    customerPhone: firstValue(booking.customer?.phone),
    programName: localized(booking.program, isArabic),
    programStartDate: booking.program?.startDate || null,
    programEndDate: booking.program?.endDate || null,
    travelers,
    travelerCount: Number(booking.totalPilgrims ?? travelers.length),
    services: buildServiceLines(booking.bookingItems, isArabic),
    confirmationServices: isConfirmation
      ? buildConfirmationServiceLines(
          booking.bookingItems,
          isArabic,
          travelers.length,
        )
      : [],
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
    paymentStatus: isConfirmation
      ? humanizeStatus(booking.paymentStatus, isArabic, PAYMENT_STATUS_LABELS)
      : firstValue(booking.paymentStatus),
    paymentMethod: isConfirmation
      ? humanizeStatus(booking.paymentMethod, isArabic, PAYMENT_METHOD_LABELS)
      : firstValue(booking.paymentMethod),
    paidAmount: finiteNumber(booking.paidAmount),
    remainingAmount: finiteNumber(booking.remainingAmount),
    notes: typeof booking.notes === "string" ? booking.notes.trim() : "",
    subtotal: pricing.subtotal,
    adminDiscountAmount: pricing.adminDiscountAmount,
    couponDiscountAmount: pricing.couponDiscountAmount,
    taxableAmount: pricing.taxableAmount,
    taxAmount: pricing.taxAmount,
    total: pricing.total,
    currency: firstValue(pricing.currency, booking.pricing?.currency, "SAR"),
    confirmationPolicySummary: isConfirmation
      ? buildConfirmationPolicySummary(booking, isArabic)
      : { cancellationPolicies: [], legalDocuments: [] },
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
      commercialRegistrationNumber:
        issuerIdentity.commercialRegistrationNumber || "",
      taxNumber: issuerIdentity.taxNumber || "",
      logo: issuerIdentity.showLogo
        ? dataUrlToImageBuffer(issuerIdentity.logoDataUrl)
        : null,
      // A confirmation QR must never expose booking data through a public URL.
      // It points to the already protected customer booking route instead.  The
      // company QR remains available to the operational voucher template.
      qrValue: isConfirmation
        ? booking?._id
          ? `${String(process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/$/, "")}/booking/${booking._id}`
          : issuerIdentity.qrValue || ""
        : issuerIdentity.showQr
          ? issuerIdentity.qrValue || ""
          : "",
      stamp: issuerIdentity.showStamp
        ? dataUrlToImageBuffer(issuerIdentity.stampDataUrl)
        : null,
      signature: issuerIdentity.showSignature
        ? dataUrlToImageBuffer(issuerIdentity.signatureDataUrl)
        : null,
    },
  };
};

const renderConfirmationPdf = ({ doc, view, arabicFont, qrImage = null }) => {
  const isArabic = view.locale === "ar";
  const align = isArabic ? "right" : "left";
  const label = (ar, en) => (isArabic ? ar : en);
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 38;
  const contentWidth = pageWidth - margin * 2;
  // Keep footer text inside PDFKit's default printable area (50pt page
  // margin).  Drawing it lower makes PDFKit paginate the footer itself.
  const footerTop = pageHeight - 82;
  const normalFont = arabicFont || "Helvetica";
  const text = (value, fallback = "—") =>
    prepareOfficialLetterPdfText(String(value ?? "").trim() || fallback, isArabic);
  const optionalText = (value) =>
    prepareOfficialLetterPdfText(String(value ?? "").trim(), isArabic);
  const money = (value) => `${Number(value || 0).toFixed(2)} ${view.currency}`;
  const date = (value) => displayDate(value) || "—";
  const ensureFont = (size = 10) =>
    doc.font(normalFont).fontSize(size).fillColor("#1f2937");
  const navy = "#18324f";
  const teal = "#1199a8";
  const muted = "#66788a";
  const border = "#d9e4ea";
  const surface = "#f4f8fa";

  const drawHeader = () => {
    const headerY = 24;
    doc
      .save()
      .rect(0, 0, pageWidth, 8)
      .fill(teal)
      .restore();
    doc
      .save()
      .moveTo(margin, headerY + 84)
      .lineTo(pageWidth - margin, headerY + 84)
      .lineWidth(2)
      .strokeColor(teal)
      .stroke()
      .restore();
    // Reserve the identity position even before a logo is configured.  A
    // configured Document Branding logo always replaces this neutral mark.
    const logoGap = 88;
    const blockWidth = (contentWidth - logoGap) / 2;
    if (view.issuer.logo) {
      doc.image(
        view.issuer.logo,
        pageWidth / 2 - 36,
        headerY + 6,
        {
          fit: [72, 58],
          align: "center",
          valign: "center",
        },
      );
    } else {
      const markX = pageWidth / 2 - 28;
      doc.save()
        .circle(pageWidth / 2, headerY + 35, 28)
        .fill("#e7f4f5")
        .strokeColor(teal)
        .lineWidth(1)
        .stroke()
        .restore();
      const initial = String(view.issuer.companyName || "")
        .trim()
        .slice(0, 1)
        .toUpperCase();
      ensureFont(18).fillColor(teal).text(optionalText(initial || "•"), markX, headerY + 26, {
        width: 56,
        align: "center",
        lineBreak: false,
      });
    }
    const documentX = margin;
    const issuerX = pageWidth - margin - blockWidth;
    ensureFont(15).fillColor(navy).text(
      text(view.documentTitle),
      documentX,
      headerY + 10,
      {
        width: blockWidth,
        align,
      },
    );
    ensureFont(9).fillColor(teal).text(
      text(label("مستند تأكيد رسمي", "Official booking document")),
      documentX,
      headerY + 32,
      { width: blockWidth, align },
    );
    ensureFont(12).fillColor(navy).text(
      optionalText(view.issuer.companyName),
      issuerX,
      headerY + 8,
      { width: blockWidth, align: "right" },
    );
    ensureFont(7.5)
      .fillColor(muted)
      .text(
        optionalText(joinDetails(
          view.issuer.address,
          view.issuer.phone,
          view.issuer.email,
          view.issuer.commercialRegistrationNumber
            ? `${label("السجل", "CR")} ${view.issuer.commercialRegistrationNumber}`
            : "",
          view.issuer.taxNumber
            ? `${label("الضريبة", "VAT")} ${view.issuer.taxNumber}`
            : "",
        )),
        issuerX,
        headerY + 27,
        { width: blockWidth, align: "right", lineGap: 1 },
      );
    doc.y = headerY + 98;
  };

  let pageNumber = 1;
  const drawFooter = () => {
    const contentY = doc.y;
    doc.save()
      .moveTo(margin, footerTop - 7)
      .lineTo(pageWidth - margin, footerTop - 7)
      .lineWidth(1.5)
      .strokeColor(teal)
      .stroke()
      .restore();
    ensureFont(8)
      .fillColor(muted)
      .text(
        text(joinDetails(
          view.issuer.commercialRegistrationNumber
            ? `${label("السجل التجاري", "CR")}: ${view.issuer.commercialRegistrationNumber}`
            : "",
          view.issuer.taxNumber
            ? `${label("الرقم الضريبي", "Tax")}: ${view.issuer.taxNumber}`
            : "",
        )),
        margin,
        footerTop + 2,
        { width: contentWidth - 120, align, lineBreak: false },
      );
    ensureFont(8)
      .fillColor(muted)
      .text(
        text(`${label("صفحة", "Page")} ${pageNumber}`),
        margin,
        footerTop + 2,
        { width: contentWidth, align: isArabic ? "left" : "right", lineBreak: false },
      );
    // Footer coordinates are absolute; it must never advance the flowing
    // document cursor or create an otherwise empty page.
    doc.y = contentY;
  };
  const addPage = () => {
    drawFooter();
    pageNumber += 1;
    doc.addPage();
    drawHeader();
  };
  const ensureSpace = (height) => {
    if (doc.y + height > footerTop) addPage();
  };
  const section = (ar, en) => {
    ensureSpace(38);
    const y = doc.y;
    const markerX = isArabic ? pageWidth - margin - 4 : margin;
    doc.save().roundedRect(markerX, y + 1, 4, 19, 2).fill(teal).restore();
    ensureFont(11).fillColor(navy).text(text(label(ar, en)), margin + 11, y + 3, {
        width: contentWidth - 22,
        align,
      });
    doc.y = y + 27;
  };

  const detailsCard = (columns) => {
    const normalizedColumns = (isArabic ? [...columns].reverse() : columns)
      .map((items) => items.filter((item) => item?.value !== "" && item?.value !== null && item?.value !== undefined));
    const rows = Math.max(...normalizedColumns.map((items) => items.length), 1);
    const rowHeight = 25;
    const height = rows * rowHeight + 16;
    ensureSpace(height + 4);
    const y = doc.y;
    const columnWidth = contentWidth / normalizedColumns.length;
    doc.save().roundedRect(margin, y, contentWidth, height, 8)
      .fill("#ffffff").strokeColor(border).lineWidth(1.2).stroke().restore();
    normalizedColumns.forEach((items, columnIndex) => {
      const x = margin + columnIndex * columnWidth;
      if (columnIndex > 0) {
        doc.save().moveTo(x, y + 12).lineTo(x, y + height - 12)
          .strokeColor(border).lineWidth(1).stroke().restore();
      }
      items.forEach((item, rowIndex) => {
        const rowY = y + 10 + rowIndex * rowHeight;
        const labelWidth = columnWidth * 0.43;
        const valueX = isArabic ? x + 10 : x + labelWidth + 4;
        const labelX = isArabic ? x + columnWidth - labelWidth - 8 : x + 10;
        ensureFont(7.5).fillColor(muted).text(text(item.label), labelX, rowY, {
          width: labelWidth,
          align,
          lineBreak: false,
        });
        ensureFont(9.5).fillColor(navy).text(text(item.value), valueX, rowY, {
          width: columnWidth - labelWidth - 18,
          align,
          lineBreak: false,
        });
      });
    });
    doc.y = y + height + 8;
  };

  const table = ({ columns, rows }) => {
    if (!rows.length) return;
    const effectiveColumns = isArabic ? [...columns].reverse() : columns;
    const drawTableHeader = () => {
      ensureSpace(26);
      const y = doc.y;
      let x = margin;
      effectiveColumns.forEach((column) => {
        doc.save().rect(x, y, column.width, 24).fill(navy).restore();
        ensureFont(8)
          .fillColor("#ffffff")
          .text(text(column.label), x + 5, y + 7, {
            width: column.width - 10,
            align,
          });
        x += column.width;
      });
      doc.y = y + 24;
    };
    drawTableHeader();
    rows.forEach((row, rowIndex) => {
      const values = isArabic ? [...row].reverse() : row;
      const height = Math.max(
        28,
        ...values.map((value, index) => {
          ensureFont(8.5);
          return (
            doc.heightOfString(text(value), {
              width: effectiveColumns[index].width - 10,
              align,
              lineGap: 1,
            }) + 12
          );
        }),
      );
      if (doc.y + height > footerTop) {
        addPage();
        drawTableHeader();
      }
      const y = doc.y;
      let x = margin;
      values.forEach((value, index) => {
        const column = effectiveColumns[index];
        doc
          .save()
          .rect(x, y, column.width, height)
          .fill(rowIndex % 2 ? surface : "#ffffff")
          .strokeColor(border)
          .stroke()
          .restore();
        ensureFont(8.5).text(text(value), x + 5, y + 6, {
          width: column.width - 10,
          align,
          lineGap: 1,
        });
        x += column.width;
      });
      doc.y = y + height;
    });
    doc.moveDown(0.8);
  };

  const financeCard = ({ title, items }) => {
    const visibleItems = items.filter((item) => item?.value !== "" && item?.value !== null && item?.value !== undefined);
    const rowHeight = 20;
    const height = Math.max(76, 31 + visibleItems.length * rowHeight + 10);
    return { title, items: visibleItems, height };
  };
  const drawFinanceCards = (cards) => {
    const ordered = isArabic ? [...cards].reverse() : cards;
    const cardWidth = (contentWidth - 12) / 2;
    const height = Math.max(...ordered.map((card) => card.height));
    ensureSpace(height + 4);
    const y = doc.y;
    ordered.forEach((card, index) => {
      const x = margin + index * (cardWidth + 12);
      doc.save().roundedRect(x, y, cardWidth, height, 8)
        .fill(surface).strokeColor(border).lineWidth(1).stroke().restore();
      ensureFont(10).fillColor(navy).text(text(card.title), x + 10, y + 10, {
        width: cardWidth - 20, align,
      });
      card.items.forEach((item, itemIndex) => {
        const rowY = y + 31 + itemIndex * 20;
        ensureFont(7.5).fillColor(muted).text(text(item.label), x + 10, rowY, {
          width: cardWidth * 0.48 - 12, align,
        });
        ensureFont(9).fillColor(item.emphasis ? teal : navy).text(text(item.value), x + 10, rowY, {
          width: cardWidth - 20, align: isArabic ? "left" : "right",
        });
      });
    });
    doc.y = y + height + 8;
  };

  const legalCard = ({ title, lines }) => {
    if (!lines.length) return;
    const content = lines.map((line) => `• ${line}`).join("\n");
    ensureFont(8.5);
    const height = Math.max(62, doc.heightOfString(text(content), {
      width: contentWidth - 28, align, lineGap: 3,
    }) + 38);
    ensureSpace(height + 4);
    const y = doc.y;
    doc.save().roundedRect(margin, y, contentWidth, height, 8)
      .fill(surface).strokeColor(border).stroke().restore();
    ensureFont(9.5).fillColor(navy).text(text(title), margin + 12, y + 10, {
      width: contentWidth - 24, align,
    });
    ensureFont(8.5).fillColor(muted).text(text(content), margin + 12, y + 27, {
      width: contentWidth - 24, align, lineGap: 3,
    });
    doc.y = y + height + 8;
  };

  drawHeader();
  detailsCard([
    [
      { label: label("رقم الحجز", "Booking number"), value: view.bookingNumber },
      { label: label("تاريخ التأكيد", "Confirmation date"), value: date(view.confirmedAt) },
      { label: label("الحالة", "Status"), value: view.bookingStatus },
    ],
    [
      { label: label("العميل", "Customer"), value: view.customerName },
      { label: label("الهاتف", "Phone"), value: view.customerPhone },
      { label: label("البريد", "Email"), value: view.customerEmail },
    ],
  ]);

  section("بيانات المستفيدين", "Beneficiaries / Travelers");
  if (view.travelers.length) {
    table({
      columns: [
        { label: label("#", "#"), width: 32 },
        { label: label("الاسم", "Name"), width: 258 },
        { label: label("الجنسية", "Nationality"), width: 110 },
        { label: label("الفئة", "Category"), width: 111 },
      ],
      rows: view.travelers.map((traveler, index) => [
        String(index + 1),
        traveler.name,
        traveler.nationality,
        traveler.category,
      ]),
    });
  } else {
    legalCard({
      title: label("بيانات المستفيدين", "Beneficiary information"),
      lines: [
        label(
          "لم تُسجَّل بيانات مستفيدين مع هذا الحجز؛ تظهر بيانات العميل أعلاه فقط.",
          "No beneficiary records were captured for this booking; only the customer details above are available.",
        ),
      ],
    });
  }

  if (view.confirmationServices.length) {
    section("تفاصيل الخدمات", "Booked Services");
    table({
      columns: [
        { label: label("الخدمة والتفاصيل", "Service & details"), width: 172 },
        { label: label("التواريخ", "Dates"), width: 95 },
        { label: label("الكمية", "Qty"), width: 45 },
        { label: label("المستفيدون", "Beneficiaries"), width: 74 },
        { label: label("سعر الوحدة", "Unit price"), width: 62 },
        { label: label("الإجمالي", "Total"), width: 63 },
      ],
      rows: view.confirmationServices.map((service) => [
        joinDetails(service.name, service.details),
        joinDetails(
          displayDate(service.startDate),
          displayDate(service.endDate),
        ),
        service.quantity,
        service.beneficiaries,
        service.unitPrice === null ? "" : money(service.unitPrice),
        service.total === null ? "" : money(service.total),
      ]),
    });
  }

  section("الملخص المالي وطريقة الدفع", "Payment & Financial Summary");
  drawFinanceCards([
    financeCard({
      title: label("الإجماليات", "Totals"),
      items: [
        { label: label("قبل الضريبة", "Before tax"), value: money(view.subtotal) },
        ...(Number(view.adminDiscountAmount) ? [{ label: label("خصم إداري", "Administrative discount"), value: money(view.adminDiscountAmount) }] : []),
        ...(Number(view.couponDiscountAmount) ? [{ label: label("خصم كوبون", "Coupon discount"), value: money(view.couponDiscountAmount) }] : []),
        { label: label("ضريبة القيمة المضافة", "VAT"), value: money(view.taxAmount) },
        { label: label("الإجمالي", "Total"), value: money(view.total), emphasis: true },
      ],
    }),
    financeCard({
      title: label("تفاصيل الدفع", "Payment Details"),
      items: [
        { label: label("طريقة الدفع", "Method"), value: view.paymentMethod },
        { label: label("الحالة", "Status"), value: view.paymentStatus, emphasis: true },
        ...(view.paidAmount === null ? [] : [{ label: label("المدفوع", "Paid"), value: money(view.paidAmount) }]),
        ...(view.remainingAmount === null ? [] : [{ label: label("المتبقي", "Remaining"), value: money(view.remainingAmount) }]),
      ],
    }),
  ]);

  const { cancellationPolicies, legalDocuments } =
    view.confirmationPolicySummary;
  const policyLines = cancellationPolicies.flatMap((policy) => [
    `${policy.label} — ${label("الإصدار", "Version")} ${policy.version}`,
    ...(policy.rules || []),
  ]);
  const legalLines = legalDocuments.map(
    (document) => `${document.label}: ${label("الإصدار", "Version")} ${document.version}`,
  );
  if (policyLines.length || legalLines.length) {
    section("السياسات والملاحظات", "Policies & Remarks");
    if (policyLines.length) {
      legalCard({
        title: label(
          "قواعد الإلغاء والاسترداد المحفوظة وقت الحجز",
          "Cancellation & refund rules saved with this booking",
        ),
        lines: policyLines,
      });
    }
    if (legalLines.length) {
      legalCard({
        title: label(
          "المستندات القانونية المقبولة",
          "Accepted legal document versions",
        ),
        lines: legalLines,
      });
    }
  }

  if (view.notes) {
    if (!policyLines.length && !legalLines.length) section("ملاحظات", "Notes");
    legalCard({ title: label("ملاحظات الحجز", "Booking notes"), lines: [view.notes] });
  }

  if (qrImage) {
    ensureSpace(82);
    const y = doc.y;
    doc.save().roundedRect(margin, y, contentWidth, 74, 8)
      .fill(surface).strokeColor(border).stroke().restore();
    const qrX = isArabic ? margin + 10 : pageWidth - margin - 64;
    doc.image(qrImage, qrX, y + 8, { fit: [56, 56] });
    const qrTextX = isArabic ? margin + 78 : margin + 10;
    ensureFont(8.5).fillColor(navy).text(
      text(label("رمز الوصول إلى الحجز", "Booking access QR")),
      qrTextX,
      y + 20,
      { width: contentWidth - 145, align },
    );
    ensureFont(7.5).fillColor(muted).text(
      text(label("امسح الرمز لفتح تفاصيل الحجز بأمان بعد تسجيل الدخول.", "Scan to open your booking securely after signing in.")),
      qrTextX,
      y + 37,
      { width: contentWidth - 145, align, lineGap: 1 },
    );
    doc.y = y + 82;
  }

  drawFooter();
};

export const generateVoucherPdf = async ({
  voucherNumber,
  booking,
  locale = "en",
  privateDocument = false,
  issuerIdentity = {},
  documentKind = "voucher",
  originalName = "",
}) => {
  const folderName = privateDocument ? "service-documents" : "vouchers";
  const folderPath = privateDocument
    ? getServiceDocumentStorageDirectory()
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
  const view = buildVoucherViewModel({
    voucherNumber,
    booking,
    locale,
    issuerIdentity,
    documentKind,
  });
  if (view.documentKind === "confirmation") {
    const arabicFont = view.locale === "ar" ? findArabicPdfFont() : null;
    const qrImage = view.issuer.qrValue
      ? await QRCode.toBuffer(view.issuer.qrValue, {
          type: "png",
          errorCorrectionLevel: "M",
          margin: 1,
          width: 120,
        })
      : null;
    renderConfirmationPdf({ doc, view, arabicFont, qrImage });
    doc.end();
    await new Promise((resolve, reject) => {
      stream.on("finish", resolve);
      stream.on("error", reject);
    });
    return {
      storageName: fileName,
      originalName: originalName || `${voucherNumber}.pdf`,
      mimeType: "application/pdf",
      size: fs.statSync(filePath).size,
    };
  }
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
  const label = (ar, en) => (isArabic ? ar : en);
  const date = (value) =>
    value ? new Date(value).toISOString().slice(0, 10) : "-";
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
    doc.image(view.issuer.logo, isArabic ? 445 : 50, 38, {
      fit: [100, 55],
      align: "center",
      valign: "center",
    });
  }
  doc
    .fontSize(13)
    .text(view.issuer.companyName === "-" ? "" : view.issuer.companyName, {
      align: "center",
    });
  doc.fontSize(22).text(view.documentTitle, { align: "center" });

  doc.moveDown();

  /*
  =====================================================
  Voucher Info
  =====================================================
  */

  if (view.documentKind === "voucher") {
    doc
      .fontSize(14)
      .text(
        `${label("رقم القسيمة", "Voucher Number")}: ${view.voucherNumber}`,
        { align },
      );
  }
  doc.text(`${label("رقم الحجز", "Booking Number")}: ${view.bookingNumber}`, {
    align,
  });
  line("تاريخ الحجز", "Booking Date", date(view.bookingDate));
  if (view.documentKind === "confirmation") {
    line("تاريخ التأكيد", "Confirmation Date", date(view.confirmedAt));
  }
  line("تاريخ الإصدار", "Issued At", date(view.generatedAt));
  line("مصدر الحجز", "Booking Source", view.bookingSource);
  line("حالة الحجز", "Booking Status", view.bookingStatus);
  doc.text(`${label("حالة الدفع", "Payment Status")}: ${view.paymentStatus}`, {
    align,
  });

  doc.moveDown();

  /*
  =====================================================
  Customer Info
  =====================================================
  */

  doc
    .fontSize(16)
    .text(label("بيانات العميل", "Customer Information"), { align });

  doc.moveDown(0.5);

  doc
    .fontSize(12)
    .text(`${label("الاسم", "Name")}: ${view.customerName}`, { align });
  doc.text(`${label("البريد الإلكتروني", "Email")}: ${view.customerEmail}`, {
    align,
  });
  doc.text(`${label("الهاتف", "Phone")}: ${view.customerPhone}`, { align });

  doc.moveDown();
  doc.fontSize(16).text(label("المسافرون", "Travelers"), { align });
  line("العدد", "Count", view.travelerCount);
  for (const traveler of view.travelers)
    doc.fontSize(11).text(`• ${traveler.name}`, { align });

  doc.moveDown();

  /*
  =====================================================
  Booking Summary
  =====================================================
  */

  doc
    .fontSize(16)
    .text(label("تفاصيل البرنامج والخدمات", "Program & Services"), { align });

  doc.moveDown(0.5);

  line("البرنامج", "Program", view.programName);
  if (view.programName !== "-")
    line(
      "فترة البرنامج",
      "Program Dates",
      `${date(view.programStartDate)} — ${date(view.programEndDate)}`,
    );
  for (const service of view.services) {
    const dates =
      service.startDate || service.endDate
        ? ` | ${date(service.startDate)} — ${date(service.endDate)}`
        : "";
    doc
      .fontSize(11)
      .text(`• ${service.name} × ${service.quantity}${dates}`, { align });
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

  if (view.documentKind === "confirmation") {
    const { cancellationPolicies, legalDocuments } =
      view.confirmationPolicySummary;
    if (cancellationPolicies.length) {
      doc.moveDown();
      doc
        .fontSize(16)
        .text(label("ملخص سياسة الإلغاء", "Cancellation Policy Summary"), {
          align,
        });
      doc.fontSize(12);
      cancellationPolicies.forEach((policy) => {
        doc.text(
          `• ${policy.label}: ${label("الإصدار", "Version")} ${policy.version}`,
          { align },
        );
      });
    }
    if (legalDocuments.length) {
      doc.moveDown();
      doc
        .fontSize(16)
        .text(
          label("المستندات القانونية المعتمدة", "Accepted Legal Documents"),
          { align },
        );
      doc.fontSize(12);
      legalDocuments.forEach((document) => {
        doc.text(
          `• ${document.label}: ${label("الإصدار", "Version")} ${document.version}`,
          { align },
        );
      });
    }
  }

  doc.moveDown();

  /*
  =====================================================
  Footer
  =====================================================
  */

  doc.fontSize(10);
  line(
    "السجل التجاري",
    "Commercial Registration",
    view.issuer.commercialRegistrationNumber,
  );
  line("الرقم الضريبي", "VAT / Tax Number", view.issuer.taxNumber);
  line(
    "العنوان",
    "Address",
    view.issuer.address === "-" ? "" : view.issuer.address,
  );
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
    doc.image(view.issuer.signature, isArabic ? 300 : 50, approvalY, {
      fit: [120, 55],
    });
  }
  if (view.issuer.stamp) {
    doc.image(view.issuer.stamp, isArabic ? 445 : 390, approvalY, {
      fit: [100, 70],
    });
  }
  doc.y = approvalY + 75;
  doc
    .fontSize(11)
    .text(label("شكرًا لحجزكم معنا.", "Thank you for booking with us."), {
      align: "center",
    });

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
    originalName: originalName || `${voucherNumber}.pdf`,
    mimeType: "application/pdf",
    size: fs.statSync(filePath).size,
  };
};
