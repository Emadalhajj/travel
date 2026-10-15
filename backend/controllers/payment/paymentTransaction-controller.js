// controllers/payment/paymentTransaction-controller.js

/*
=====================================================
Payment Transaction Controller
=====================================================

هذا الملف مسؤول عن API عمليات الدفع.

المسؤوليات:
-----------------------------------------------------
1- التحقق من ملكية الحجز.
2- عرض projection آمنة لدفعات الحجز.
=====================================================
*/

import asyncHandler from "express-async-handler";

import Booking from "../../models/booking/booking-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";

import AppError from "../../utils/AppError.js";

const ADMIN_ROLES = new Set(["admin", "superAdmin"]);

export const buildCustomerPaymentItem = (transaction = {}) => ({
  id: transaction._id,
  status: transaction.status,
  amount: transaction.amount,
  currency: transaction.currency,
  paymentMethodCode: transaction.methodCode,
  paymentMethodNameAr: transaction.methodNameAr || "",
  paymentMethodNameEn: transaction.methodNameEn || "",
  paymentReference: transaction.paymentReference || "",
  transferReference: transaction.transferReference || "",
  transferDate: transaction.transferDate || null,
  proofAttachments: Array.isArray(transaction.proofAttachments)
    ? transaction.proofAttachments.map(({ name, url, mimeType, size }) => ({
        name: name || "",
        url: url || "",
        mimeType: mimeType || "",
        size: Number(size) || 0,
      }))
    : [],
  createdAt: transaction.createdAt,
  updatedAt: transaction.updatedAt,
});

/*
=====================================================
GET BOOKING PAYMENTS
=====================================================
*/

export const getBookingPayments = asyncHandler(async (req, res) => {
  const booking = await Booking.findOne({
    _id: req.params.bookingId,
    isDeleted: false,
    ...(ADMIN_ROLES.has(req.user.role) ? {} : { user: req.user._id }),
  });

  if (!booking) {
    throw new AppError(
      "BOOKING_NOT_FOUND",
      404,
      "booking",
    );
  }

  const payments = await PaymentTransaction.find({
    booking: booking._id,
    isDeleted: false,
  })
    .select([
      "status",
      "amount",
      "currency",
      "methodCode",
      "methodNameAr",
      "methodNameEn",
      "paymentReference",
      "transferReference",
      "transferDate",
      "proofAttachments",
      "createdAt",
      "updatedAt",
    ].join(" "))
    .sort({ createdAt: -1 })
    .lean();

  res.status(200).json({
    success: true,
    count: payments.length,
    data: payments.map(buildCustomerPaymentItem),
  });
});
