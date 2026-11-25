/*
getAllBookings يعرض كل الحجوزات مع البحث والفلترة والترتيب والصفحات.

getMyBookings يعرض حجوزات المستخدم الحالي فقط.

getBookingById يعرض حجز واحد مع populate لكل العلاقات.

cancelBooking يلغي الحجز بطريقة آمنة.

changeBookingStatus يغير حالة الحجز حسب القواعد الموجودة في booking-status.js.

*/

// controllers/booking/booking-controller.js

import asyncHandler from "express-async-handler";

import Booking from "../../models/booking/booking-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";

import {
  buildBookingFilter,
  allowedBookingSortFields,
} from "../../utils/Builders/buildBookingFilter.js";
import { buildNotDeletedFilter } from "../../utils/buildNotDeletedFilter.js";
import { buildPagination } from "../../utils/Builders/buildPagination.js";
import { isArabicRequest } from "../../utils/getRequestLanguage.js";
import AppError from "../../utils/AppError.js";
import { deleteLocalUpload } from "../../utils/deleteLocalUpload.js";
import { submitCustomerFulfillmentActionService } from "../../services/operations/booking-fulfillment-service.js";

import { transitionBookingStatusService } from "../../services/booking/booking-lifecycle-service.js";
import { BOOKING_STATUS } from "../../constants/booking/booking-status.js";
import { requestBookingCancellationService } from "../../services/booking/cancellation-approval-service.js";
import { getPublicBookingCreditDebtService } from "../../services/payment/paymentTransaction-service.js";

export const submitFulfillmentAction = asyncHandler(async (req, res) => {
  try {
    const fulfillment = await submitCustomerFulfillmentActionService({
      bookingId: req.params.id,
      userId: req.user?._id,
      note: req.body?.note,
      files: req.files || [],
      req,
    });
    res.status(200).json({ success: true, data: { fulfillment } });
  } catch (error) {
    await Promise.all(
      (req.files || []).map((file) =>
        deleteLocalUpload({
          filePath: String(file.path || "").replace(/\\/g, "/"),
          allowedFolder: "private-uploads/booking-actions",
        }),
      ),
    );
    throw error;
  }
});

import { sendBookingConfirmedNotification } from "../../services/notifications/booking-notification-service.js";
import { softDeleteBooking } from "../../services/booking/bookingService.js";

/*
=====================================================
Helpers
=====================================================
*/

const buildBookingSort = (query = {}) => {
  if (!query.sort) {
    return { createdAt: -1 };
  }

  const [field, order] = query.sort.split("_");

  if (!allowedBookingSortFields.includes(field)) {
    return { createdAt: -1 };
  }

  return {
    [field]: order === "asc" ? 1 : -1,
  };
};

export const BOOKING_LIST_PROJECTION = {
  _id: 1,
  bookingNumber: 1,
  bookingStatus: 1,
  paymentStatus: 1,
  "customer.name": 1,
  "program.nameAr": 1,
  "program.nameEn": 1,
  "pricing.total": 1,
  "pricing.totalPrice": 1,
  "pricing.currency": 1,
  paidAmount: 1,
  remainingAmount: 1,
  totalPilgrims: 1,
  bookingContext: 1,
  serviceType: 1,
  fulfillment: 1,
  "bookingItems.trip.external.bookingReference": 1,
  "bookingItems.trip.external.route": 1,
  "bookingItems.trip.external.slices.origin": 1,
  "bookingItems.trip.external.slices.destination": 1,
  createdAt: 1,
};

export const bookingDetailsPopulate = [
  { path: "user", select: "firstName lastName username email role" },
  { path: "hotel", select: "nameAr nameEn stars hotelType location images" },
  {
    path: "roomType",
    select: "nameAr nameEn capacity pricing totalRooms images",
  },
  {
    path: "visa",
    select: "name description duration validity price visaType country",
  },
  {
    path: "trip",
    select: "nameAr nameEn tripType fromCity toCity startDate pricing capacity",
  },
  { path: "transport", select: "nameAr nameEn vehicleType capacity images" },
  { path: "createdBy", select: "firstName lastName username email" },
  { path: "updatedBy", select: "firstName lastName username email" },
];

export const serializeBookingListItem = (booking = {}) => ({
  _id: booking._id,
  bookingNumber: booking.bookingNumber || "",
  bookingStatus: booking.bookingStatus || "",
  paymentStatus: booking.paymentStatus || "",
  customer: { name: booking.customer?.name || "" },
  program: {
    nameAr: booking.program?.nameAr || "",
    nameEn: booking.program?.nameEn || "",
  },
  pricing: {
    total: booking.pricing?.total ?? booking.pricing?.totalPrice ?? 0,
    totalPrice: booking.pricing?.totalPrice ?? booking.pricing?.total ?? 0,
    currency: booking.pricing?.currency || "SAR",
  },
  paidAmount: Number(booking.paidAmount) || 0,
  remainingAmount: Number(booking.remainingAmount) || 0,
  pilgrimsCount: Number(booking.totalPilgrims) || 0,
  totalPilgrims: Number(booking.totalPilgrims) || 0,
  bookingContext: booking.bookingContext || "CUSTOM_PACKAGE",
  serviceType: booking.serviceType || "",
  fulfillment: booking.fulfillment || null,
  flight:
    booking.serviceType === "FLIGHT"
      ? {
          bookingReference:
            booking.bookingItems?.trip?.external?.bookingReference || "",
          route: booking.bookingItems?.trip?.external?.route || {
            origin:
              booking.bookingItems?.trip?.external?.slices?.[0]?.origin || "",
            destination:
              booking.bookingItems?.trip?.external?.slices?.at(-1)
                ?.destination || "",
          },
          slices: booking.bookingItems?.trip?.external?.slices || [],
        }
      : null,
  createdAt: booking.createdAt,
});

/*
=====================================================
GET ALL BOOKINGS
=====================================================
*/

export const getAllBookings = asyncHandler(async (req, res) => {
  const filter = buildNotDeletedFilter(buildBookingFilter(req.query));

  const sortOption = buildBookingSort(req.query);
  const { page, skip, limit } = buildPagination(req.query);

  const [bookings, total] = await Promise.all([
    Booking.find(filter)
      .sort(sortOption)
      .skip(skip)
      .limit(limit)
      .populate(bookingDetailsPopulate),

    Booking.countDocuments(filter),
  ]);

  res.status(200).json({
    success: true,
    total,
    page,
    limit,
    data: bookings,
  });
});

/*
=====================================================
GET MY BOOKINGS
=====================================================
*/

export const getMyBookings = asyncHandler(async (req, res) => {
  const filter = buildNotDeletedFilter({
    ...buildBookingFilter(req.query),
    user: req.user._id,
  });

  const sortOption = buildBookingSort(req.query);
  const { page, skip, limit } = buildPagination(req.query);

  const [bookings, total] = await Promise.all([
    Booking.find(filter)
      .select(BOOKING_LIST_PROJECTION)
      .sort(sortOption)
      .skip(skip)
      .limit(limit)
      .lean(),

    Booking.countDocuments(filter),
  ]);

  res.status(200).json({
    success: true,
    total,
    page,
    limit,
    data: bookings.map(serializeBookingListItem),
  });
});

/*
=====================================================
GET BOOKING BY ID
=====================================================
*/

export const getBookingById = asyncHandler(async (req, res) => {
  const isArabic = isArabicRequest(req);

  const booking = await Booking.findOne(
    buildNotDeletedFilter({
      _id: req.params.id,
      user: req.user._id,
    }),
  )
    .select("+confirmationDocumentGenerationIntent")
    .populate(bookingDetailsPopulate);

  if (!booking) {
    throw new AppError("BOOKING_NOT_FOUND", 404, "booking");
  }

  const bookingData = booking.toObject();
  const hasConfirmationDocument = (bookingData.serviceDocuments || []).some(
    (document) => document.documentType === "confirmation",
  );
  bookingData.confirmationDocumentStatus = hasConfirmationDocument
    ? "available"
    : bookingData.confirmationDocumentGenerationIntent?.status || "";
  delete bookingData.confirmationDocumentGenerationIntent;

  bookingData.serviceDocuments = (bookingData.serviceDocuments || []).map(
    (document) => ({
      id: document._id,
      documentType: document.documentType,
      titleAr: document.titleAr || "",
      titleEn: document.titleEn || "",
      note: document.note || "",
      originalName: document.originalName,
      url: document.url,
      mimeType: document.mimeType,
      size: document.size,
      uploadedAt: document.uploadedAt,
    }),
  );

  const needsDraftSnapshot =
    !bookingData.customer?.name ||
    !bookingData.program?.nameAr ||
    !bookingData.data?.selectedProducts;

  if (needsDraftSnapshot) {
    const draft = await DraftBooking.findOne({
      finalBooking: booking._id,
      isDeleted: { $ne: true },
    }).lean();

    if (draft) {
      bookingData.customer = bookingData.customer?.name
        ? bookingData.customer
        : draft.customer || {};

      bookingData.program = bookingData.program?.nameAr
        ? bookingData.program
        : draft.program || {};

      bookingData.data = {
        ...(draft.data || {}),
        ...(bookingData.data || {}),
      };
    }
  }

  bookingData.creditDebt = await getPublicBookingCreditDebtService({
    bookingId: booking._id,
    userId: req.user._id,
  });

  res.status(200).json({
    success: true,
    data: bookingData,
  });
});

/*
=====================================================
DELETE BOOKING
=====================================================
*/
export const deleteBooking = asyncHandler(async (req, res, next) => {
  const isArabic = isArabicRequest(req);

  const booking = await softDeleteBooking({
    bookingId: req.params.id,
    userId: req.user?._id,
    req,
  });

  res.status(200).json({
    success: true,
    message: isArabic ? "تم حذف الحجز بنجاح" : "Booking deleted successfully",
    data: booking,
  });
});

/*
=====================================================
CANCEL BOOKING
=====================================================
*/

export const cancelBooking = asyncHandler(async (req, res) => {
  const isArabic = isArabicRequest(req);
  const ownedBooking = await Booking.findOne(
    buildNotDeletedFilter({
      _id: req.params.id,
      user: req.user._id,
    }),
  ).select("_id");
  if (!ownedBooking) throw new AppError("BOOKING_NOT_FOUND", 404, "booking");
  const result = await requestBookingCancellationService({
    bookingId: ownedBooking._id,
    reason: req.body?.reason,
    userId: req.user?._id,
    req,
  });

  res.status(202).json({
    success: true,
    message: isArabic
      ? "تم إرسال طلب الإلغاء للمراجعة"
      : "Cancellation request submitted for review",
    data: { cancellationDecision: result },
  });
});

/*
=====================================================
CHANGE BOOKING STATUS
=====================================================
*/

export const changeBookingStatus = asyncHandler(async (req, res) => {
  const isArabic = isArabicRequest(req);
  const { bookingStatus } = req.body;

  const booking = await transitionBookingStatusService({
    bookingId: req.params.id,
    nextStatus: bookingStatus,
    userId: req.user?._id,
    req,
  });

  res.status(200).json({
    success: true,
    message: isArabic ? "تم تغيير حالة الحجز" : "Booking status updated",
    data: booking,
  });
});

/*
=====================================================
CONFIRM BOOKING
=====================================================
*/

export const confirmBooking = asyncHandler(async (req, res) => {
  const isArabic = isArabicRequest(req);

  const booking = await transitionBookingStatusService({
    bookingId: req.params.id,
    nextStatus: BOOKING_STATUS.CONFIRMED,
    userId: req.user?._id,
    req,
  });

  await sendBookingConfirmedNotification({
    booking,
    req,
  });
  res.status(200).json({
    success: true,
    message: isArabic
      ? "تم تأكيد الحجز بنجاح"
      : "Booking confirmed successfully",
    data: booking,
  });
});

/*
=====================================================
COMPLETE BOOKING
=====================================================
*/

export const completeBooking = asyncHandler(async (req, res) => {
  const isArabic = isArabicRequest(req);

  const booking = await transitionBookingStatusService({
    bookingId: req.params.id,
    nextStatus: BOOKING_STATUS.COMPLETED,
    userId: req.user?._id,
    req,
  });

  res.status(200).json({
    success: true,
    message: isArabic
      ? "تم إكمال الحجز بنجاح"
      : "Booking completed successfully",
    data: booking,
  });
});
