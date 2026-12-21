/*
يستخدم ObjectId refs مثل بقية الموديلات.
يحفظ snapshot للأسعار والأسماء وقت الحجز.
يدعم تعدد المعتمرين داخل نفس الحجز.
يدعم المرفقات المطلوبة للتأشيرات.
يدعم draft booking.
يدعم الدفع الجزئي والكامل.
يدعم Counter لتوليد bookingNumber لاحقاً داخل الـ controller.
لا يكرر بيانات الفنادق أو الغرف أو التأشيرات الموجودة لديك بالفعل.
متوافق مع buildSearchQuery, buildPagination, populate, و Joi validation التي تستخدمها حالياً.
 */
import mongoose from "mongoose";
import { pricingQuoteSchema } from "../shared/pricing-quote-schema.js";
import { salesAttributionSchema } from "../shared/sales-attribution-schema.js";
import { componentPricingSnapshotSchema } from "../shared/component-pricing-snapshot-schema.js";
import {
  componentFulfillmentStateSchema,
  cancellationCostEvidenceSchema,
} from "../shared/component-cancellation-foundation-schemas.js";
import {
  cancellationPolicySnapshotSchema,
  componentCancellationPolicySnapshotSchema,
  termsAcceptanceSchema,
} from "../shared/cancellation-policy-schemas.js";
import { cancellationDecisionSchema } from "../shared/cancellation-decision-schema.js";

import {
  BOOKING_STATUS_LIST,
  BOOKING_STATUS,
} from "../../constants/booking/booking-status.js";
import {
  PAYMENT_STATUS_LIST,
  PAYMENT_STATUS,
} from "../../constants/booking/payment-status.js";
import {
  BOOKING_TYPES_LIST,
  BOOKING_TYPES,
} from "../../constants/booking/booking-types.js";
import {
  BOOKING_STEPS_LIST,
  BOOKING_STEPS,
} from "../../constants/booking/booking-steps.js";
import {
  FULFILLMENT_STATUS,
  FULFILLMENT_STATUS_VALUES,
} from "../../constants/booking/booking-fulfillment.js";

const pilgrimSchema = new mongoose.Schema(
  {
    travelerId: { type: String, required: true, trim: true },
    title: { type: String, trim: true, default: "" },
    firstName: { type: String, trim: true, default: "" },
    middleName: { type: String, trim: true, default: "" },
    lastName: { type: String, trim: true, default: "" },
    documentType: { type: String, trim: true, default: "PASSPORT" },
    documentNumber: { type: String, trim: true, default: "" },
    documentIssuingCountry: { type: String, trim: true, default: "" },
    passengerCategory: { type: String, trim: true, default: "adult" },
    responsibleAdultTravelerId: { type: String, trim: true, default: "" },
    passportNumber: {
      type: String,
      required: true,
      trim: true,
    },

    firstNameAr: {
      type: String,
      required: true,
      trim: true,
    },

    secondNameAr: {
      type: String,
      trim: true,
      default: "",
    },

    thirdNameAr: {
      type: String,
      trim: true,
      default: "",
    },

    lastNameAr: {
      type: String,
      required: true,
      trim: true,
    },

    firstNameEn: {
      type: String,
      required: true,
      trim: true,
    },

    secondNameEn: {
      type: String,
      trim: true,
      default: "",
    },

    thirdNameEn: {
      type: String,
      trim: true,
      default: "",
    },

    lastNameEn: {
      type: String,
      required: true,
      trim: true,
    },

    nationality: {
      type: String,
      required: true,
    },

    gender: {
      type: String,
      enum: ["male", "female"],
      required: true,
    },

    birthDate: {
      type: Date,
      required: true,
    },

    passportImage: {
      type: String,
      trim: true,
      default: "",
    },

    personalPhoto: { type: String, trim: true, default: "" },
    vaccinationCertificate: { type: String, trim: true, default: "" },
    visaAttachment: { type: String, trim: true, default: "" },

    hostId: { type: String, trim: true, default: "" },

    mobile: {
      type: String,
      trim: true,
      default: "",
    },

    whatsapp: {
      type: String,
      trim: true,
      default: "",
    },

    isMainPilgrim: {
      type: Boolean,
      default: false,
    },
  },
  { _id: false },
);

const bookingHostSchema = new mongoose.Schema(
  {
    hostId: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    nationalId: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    birthDate: { type: Date, required: true },
    nationalAddress: { type: String, required: true, trim: true },
    idImage: { type: String, trim: true, default: "" },
    nationalAddressImage: { type: String, trim: true, default: "" },
  },
  { _id: false },
);

// Durable intent only; the actual in-app/email Notification remains in the
// Notification collection. Keeping this private marker on the confirmed
// Booking closes the crash window between confirmation and notification
// creation without exposing recipient snapshots through booking APIs.
const notificationDeliveryIntentSchema = new mongoose.Schema(
  {
    event: { type: String, enum: ["booking_confirmed"], required: true },
    eventId: { type: String, required: true, trim: true },
    deduplicationBase: { type: String, required: true, trim: true },
    recipientEmail: { type: String, default: "", trim: true, lowercase: true },
    status: { type: String, enum: ["pending", "recording", "recorded"], default: "pending" },
    claimId: { type: String, default: "", trim: true },
    claimedAt: { type: Date, default: null },
    recordedAt: { type: Date, default: null },
    createdAt: { type: Date, required: true },
  },
  { _id: false },
);

// This marker is written with a newly-confirmed Booking. It deliberately has
// no schema default so historical confirmed bookings remain excluded from the
// automatic PDF worker and continue through the explicit admin recovery flow.
const confirmationDocumentGenerationIntentSchema = new mongoose.Schema(
  {
    event: { type: String, enum: ["booking_confirmation_document"], required: true },
    eventId: { type: String, required: true, trim: true },
    status: { type: String, enum: ["pending", "generating", "generated", "failed"], default: "pending" },
    claimId: { type: String, default: "", trim: true },
    claimedAt: { type: Date, default: null },
    generatedAt: { type: Date, default: null },
    nextAttemptAt: { type: Date, default: null },
    attempts: { type: Number, min: 0, default: 0 },
    lastError: { type: String, trim: true, maxlength: 500, default: "" },
    // An immutable renderer DTO captured in the same Booking write that
    // confirms the booking. No default preserves the safe handling of older
    // intents that were created before branding snapshots existed.
    brandingSnapshot: { type: mongoose.Schema.Types.Mixed, default: undefined },
    createdAt: { type: Date, required: true },
  },
  { _id: false },
);

const attachmentSchema = new mongoose.Schema(
  {
    fileName: String,

    originalName: String,

    url: String,

    documentType: {
      type: String,
      enum: [
        "passport",
        "personal_photo",
        "mahram_certificate",
        "vaccination",
        "medical_report",
        "other",
      ],
      default: "other",
    },

    uploadedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false },
);

const bookingCustomerSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
      default: "",
    },

    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
    },

    phone: {
      type: String,
      trim: true,
      default: "",
    },

    nationality: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { _id: false },
);

const bookingProgramSchema = new mongoose.Schema(
  {
    programId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "UmrahProgram",
      default: null,
    },

    nameAr: {
      type: String,
      default: "",
    },

    nameEn: {
      type: String,
      default: "",
    },

    startDate: {
      type: Date,
      default: null,
    },

    endDate: {
      type: Date,
      default: null,
    },
  },
  { _id: false },
);

const bookingExtraServiceSchema = new mongoose.Schema(
  {
    extraServiceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ExtraService",
      required: true,
    },
    nameAr: { type: String, default: "" },
    nameEn: { type: String, default: "" },
    quantity: { type: Number, min: 1, required: true },
    chargeType: {
      type: String,
      enum: ["PER_TRAVELER"],
      default: "PER_TRAVELER",
    },
    unitPrice: { type: Number, min: 0, required: true },
    price: { type: Number, min: 0, required: true },
  },
  { _id: false },
);

const bookingItemSchema = new mongoose.Schema(
  {
    room: {
      roomTypeId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "RoomType",
      },

      roomNameAr: String,
      roomNameEn: String,

      hotelId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Hotel",
      },

      hotelNameAr: String,
      hotelNameEn: String,

      checkIn: Date,
      checkOut: Date,
      nights: { type: Number, default: 0, min: 0 },
      adults: { type: Number, default: 1, min: 1 },
      children: { type: Number, default: 0, min: 0 },
      mealPlan: { type: String, default: "" },

      quantity: {
        type: Number,
        default: 1,
        min: 0,
      },

      chargeType: {
        type: String,
        enum: ["PER_TRAVELER", "PER_UNIT", "PER_BOOKING"],
        default: "PER_UNIT",
      },

      unitPrice: {
        type: Number,
        default: 0,
        min: 0,
      },

      price: {
        type: Number,
        default: 0,
        min: 0,
      },
    },
    whatsapp: {
      type: String,
      trim: true,
      default: "",
    },

    visa: {
      visaId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Visa",
      },

      visaNameAr: String,
      visaNameEn: String,

      executionStatus: {
        type: String,
        enum: FULFILLMENT_STATUS_VALUES,
        default: undefined,
      },

      quantity: {
        type: Number,
        default: 1,
        min: 0,
      },

      chargeType: {
        type: String,
        enum: ["PER_TRAVELER", "PER_UNIT", "PER_BOOKING"],
        default: "PER_TRAVELER",
      },

      unitPrice: {
        type: Number,
        default: 0,
        min: 0,
      },

      price: {
        type: Number,
        default: 0,
        min: 0,
      },
    },

    trip: {
      tripId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Trip",
        default: null,
      },

      departureId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "TripDeparture",
        default: null,
      },

      tripNameAr: { type: String, default: "" },
      tripNameEn: { type: String, default: "" },
      tripType: { type: String, default: "" },
      scope: { type: String, default: "" },
      subtype: { type: String, default: "" },
      source: { type: String, default: "" },
      fromCity: { type: String, default: "" },
      toCity: { type: String, default: "" },

      departureAt: { type: Date, default: null },
      arrivalAt: { type: Date, default: null },

      // Legacy compatibility. Remove after old Booking migration.
      travelDate: { type: Date, default: null },
      returnDate: { type: Date, default: null },

      quantity: {
        type: Number,
        default: 1,
        min: 0,
      },

      chargeType: {
        type: String,
        enum: ["PER_TRAVELER", "PER_UNIT", "PER_BOOKING"],
        default: "PER_TRAVELER",
      },

      unitPrice: {
        type: Number,
        default: 0,
        min: 0,
      },

      price: {
        type: Number,
        default: 0,
        min: 0,
      },

      external: {
        type: mongoose.Schema.Types.Mixed,
        default: null,
      },
    },

    transport: {
      transportId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Transport",
      },

      transportNameAr: String,
      transportNameEn: String,

      vehicleType: String,

      startDate: {
        type: Date,
        default: null,
      },

      endDate: {
        type: Date,
        default: null,
      },

      quantity: {
        type: Number,
        default: 1,
        min: 0,
      },

      chargeType: {
        type: String,
        enum: ["PER_TRAVELER", "PER_UNIT", "PER_BOOKING"],
        default: "PER_BOOKING",
      },

      unitPrice: {
        type: Number,
        default: 0,
        min: 0,
      },

      price: {
        type: Number,
        default: 0,
        min: 0,
      },
    },

    vehicleRental: {
      itemId: { type: mongoose.Schema.Types.ObjectId, ref: "VehicleRental" },
      vehicleRentalId: { type: mongoose.Schema.Types.ObjectId, ref: "VehicleRental" },
      transportId: { type: mongoose.Schema.Types.ObjectId, ref: "Transport" },
      nameAr: { type: String, default: "" },
      nameEn: { type: String, default: "" },
      rentalType: {
        type: String,
        enum: ["hourly", "daily", "monthly", "yearly", "trip"],
      },
      startDate: { type: Date, default: null },
      endDate: { type: Date, default: null },
      quantity: { type: Number, min: 1, default: 1 },
      passengerCapacityPerUnit: { type: Number, min: 1 },
      chargeType: { type: String, enum: ["PER_UNIT"], default: "PER_UNIT" },
      unitPrice: { type: Number, min: 0, default: 0 },
      price: { type: Number, min: 0, default: 0 },
    },
    extraServices: {
      type: [bookingExtraServiceSchema],
      default: undefined,
    },
  },
  { _id: false },
);

const serviceDocumentSchema = new mongoose.Schema({
  documentType: {
    type: String,
    enum: ["ticket", "visa", "voucher", "confirmation", "other"],
    default: "other",
  },
  titleAr: { type: String, trim: true, default: "" },
  titleEn: { type: String, trim: true, default: "" },
  note: { type: String, trim: true, default: "" },
  originalName: { type: String, trim: true, required: true },
  storageName: { type: String, trim: true, required: true },
  url: { type: String, trim: true, required: true },
  mimeType: { type: String, trim: true, default: "" },
  size: { type: Number, default: 0 },
  uploadedAt: { type: Date, default: Date.now },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  delivery: {
    email: {
      status: { type: String, enum: ["not_requested", "sending", "sent", "failed"], default: "not_requested" },
      sentAt: { type: Date, default: null },
      error: { type: String, default: "" },
      claimedAt: { type: Date, default: null },
      claimId: { type: String, default: "" },
      attempts: { type: Number, min: 0, default: 0 },
      deliveryType: { type: String, enum: ["", "automatic", "manual"], default: "" },
    },
    whatsapp: {
      status: { type: String, enum: ["not_requested", "sent", "failed"], default: "not_requested" },
      sentAt: { type: Date, default: null },
      error: { type: String, default: "" },
    },
  },
  repair: {
    status: {
      type: String,
      enum: ["", "repairing", "repaired", "failed"],
      default: "",
    },
    claimId: { type: String, default: "" },
    claimedAt: { type: Date, default: null },
    lastReissuedAt: { type: Date, default: null },
    lastReissuedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reason: { type: String, trim: true, maxlength: 500, default: "" },
    previousStorageName: { type: String, trim: true, default: "" },
    usedCurrentBranding: { type: Boolean, default: false },
    error: { type: String, trim: true, maxlength: 500, default: "" },
  },
}, { timestamps: false });

const bookingSchema = new mongoose.Schema(
  {
    sourceDraft: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "DraftBooking",
      default: null,
    },
    bookingNumber: {
      type: String,
      unique: true,
    },

    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // Immutable copy of DraftBooking.salesAttribution; legacy bookings remain absent.
    salesAttribution: { type: salesAttributionSchema, default: undefined },

    customer: {
      type: bookingCustomerSchema,
      default: () => ({}),
    },

    program: {
      type: bookingProgramSchema,
      default: () => ({}),
    },

    pilgrims: [pilgrimSchema],

    hosts: { type: [bookingHostSchema], default: [] },

    totalPilgrims: {
      type: Number,
      default: 1,
    },
    /*
=====================================================
Soft Delete Fields
=====================================================

هذه الحقول تستخدم للحذف الناعم بدل الحذف النهائي.
=====================================================
*/

    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },

    deletedAt: {
      type: Date,
      default: null,
    },

    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    /*
     * references
     * --------------------
     */

    hotel: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hotel",
    },

    roomType: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "RoomType",
    },

    visa: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Visa",
    },

    trip: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Trip",
    },

    tripDeparture: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TripDeparture",
    },

    transport: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Transport",
    },

    /*
     * snapshot
     * --------------------
     */

    bookingItems: bookingItemSchema,

    /*
     * pricing
     * --------------------
     */

    pricing: { type: pricingQuoteSchema, default: () => ({}), immutable: true },
    paymentCurrencyQuote: { type: mongoose.Schema.Types.Mixed, default: null, immutable: true },
    componentPricingSnapshots: {
      type: [componentPricingSnapshotSchema],
      default: [],
      immutable: true,
    },
    componentFulfillmentStates: {
      type: [componentFulfillmentStateSchema],
      default: [],
    },
    cancellationCostEvidence: {
      type: [cancellationCostEvidenceSchema],
      default: [],
    },
    cancellationDecision: {
      type: cancellationDecisionSchema,
      default: null,
    },

    cancellationPolicySnapshot: {
      type: cancellationPolicySnapshotSchema,
      default: null,
      immutable: true,
    },
    componentCancellationPolicies: {
      type: [componentCancellationPolicySnapshotSchema],
      default: [],
      immutable: true,
    },
    termsAcceptance: {
      type: termsAcceptanceSchema,
      default: () => ({ accepted: false }),
      immutable: true,
    },

    /*
     * payment
     * --------------------
     */

    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUS_LIST,
      default: PAYMENT_STATUS.PENDING,
    },

    paymentMethod: {
      type: String,
      default: "",
    },

    paidAmount: {
      type: Number,
      default: 0,
    },

    remainingAmount: {
      type: Number,
      default: 0,
    },

    /*
     * booking status
     * --------------------
     */

    bookingType: {
      type: String,
      enum: BOOKING_TYPES_LIST,
      default: BOOKING_TYPES.UMRAH_PACKAGE,
    },

    bookingContext: {
      type: String,
      enum: ["READY_PACKAGE", "CUSTOM_PACKAGE", "SERVICE"],
      default: "CUSTOM_PACKAGE",
      index: true,
    },

    serviceType: {
      type: String,
      enum: [
        "",
        "FLIGHT",
        "TRIP",
        "HOTEL",
        "ACCOMMODATION",
        "TRANSPORT",
        "VISA",
        "ZIYARAT",
        "EXTRA_SERVICE",
      ],
      default: "",
    },

    currentStep: {
      type: String,
      enum: BOOKING_STEPS_LIST,
      default: BOOKING_STEPS.PILGRIMS,
    },

    bookingStatus: {
      type: String,
      enum: BOOKING_STATUS_LIST,
      default: BOOKING_STATUS.DRAFT,
    },
    fulfillment: {
      serviceType: { type: String, trim: true, uppercase: true, default: "PACKAGE" },
      status: {
        type: String,
        enum: FULFILLMENT_STATUS_VALUES,
        default: FULFILLMENT_STATUS.PENDING,
      },
      currentStep: { type: String, trim: true, uppercase: true, default: "" },
      startedAt: { type: Date, default: null },
      completedAt: { type: Date, default: null },
      lastUpdatedAt: { type: Date, default: null },
      actionRequiredReason: { type: String, trim: true, default: "" },
      customerAction: {
        status: {
          type: String,
          enum: ["", "requested", "submitted"],
          default: "",
        },
        requestedAt: { type: Date, default: null },
        submittedAt: { type: Date, default: null },
        note: { type: String, trim: true, default: "" },
        documents: [{
          name: { type: String, trim: true, default: "" },
          url: { type: String, trim: true, default: "" },
          mimeType: { type: String, trim: true, default: "" },
          size: { type: Number, default: 0 },
          uploadedAt: { type: Date, default: Date.now },
        }],
      },
    },
    notes: {
      type: String,
      trim: true,
      default: "",
    },

    attachments: [attachmentSchema],

    // مخرجات الخدمة النهائية التي ترفعها الإدارة للعميل، وليست مستندات العميل الداخلة.
    serviceDocuments: { type: [serviceDocumentSchema], default: [] },

    data: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({}),
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },

    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },

    cancelledAt: Date,

    confirmedAt: Date,

    notificationDeliveryIntent: {
      type: notificationDeliveryIntentSchema,
      default: undefined,
      select: false,
    },

    confirmationDocumentGenerationIntent: {
      type: confirmationDocumentGenerationIntentSchema,
      default: undefined,
      select: false,
    },
  },
  {
    timestamps: true,
  },
);

/*
|--------------------------------------------------------------------------
| Virtuals
|--------------------------------------------------------------------------
*/

bookingSchema.virtual("isPaid").get(function () {
  return this.paymentStatus === "paid";
});

bookingSchema.index({ sourceDraft: 1 }, { unique: true, sparse: true });
const touchesPricing = (update) => {
  if (Array.isArray(update)) return update.some((stage) =>
    stage.$replaceRoot || stage.$replaceWith || touchesPricing(stage));
  if (!update || typeof update !== "object") return false;
  return Object.entries(update).some(([key, value]) => {
    if (key === "pricing" || key.startsWith("pricing.")) return true;
    if (key === "$unset" && (typeof value === "string" || Array.isArray(value))) {
      return [value].flat().some((path) => path === "pricing" || String(path).startsWith("pricing."));
    }
    if (key === "$rename" && value && typeof value === "object" &&
        Object.values(value).some((path) => path === "pricing" || String(path).startsWith("pricing."))) return true;
    return key.startsWith("$") && touchesPricing(value);
  });
};
bookingSchema.pre(["updateOne", "updateMany", "findOneAndUpdate"], function () {
  if (touchesPricing(this.getUpdate())) throw new Error("Booking pricing snapshot is immutable");
});
bookingSchema.pre("bulkWrite", function (next, operations) {
  if (operations.some((operation) => operation.replaceOne ||
    touchesPricing(operation.updateOne?.update) || touchesPricing(operation.updateMany?.update))) {
    return next(new Error("Booking pricing snapshot is immutable"));
  }
  return next();
});
// Replacement writes bypass Mongoose's immutable-path protection.
bookingSchema.pre(["replaceOne", "findOneAndReplace"], function () {
  throw new Error("Booking replacement is not allowed; update operational fields instead");
});
bookingSchema.index({ "salesAttribution.channel": 1, "salesAttribution.salesAgent.userId": 1, createdAt: -1 });

bookingSchema.virtual("isConfirmed").get(function () {
  return this.bookingStatus === "confirmed";
});

/*
|--------------------------------------------------------------------------
| Pre Save
|--------------------------------------------------------------------------
*/

bookingSchema.pre("save", function (next) {
  if (!this.isNew && this.isModified("pricing")) return next(new Error("Booking pricing snapshot is immutable"));
  this.totalPilgrims = this.pilgrims?.length || 0;

  this.remainingAmount = this.paymentCurrencyQuote
    ? Math.max(0, Number(this.paymentCurrencyQuote.totalMinorUnits) / 100 - (this.paidAmount || 0))
    : (this.pricing?.totalPrice || 0) - (this.paidAmount || 0);

  next();
});

/*
|--------------------------------------------------------------------------
| Indexes
|--------------------------------------------------------------------------
*/

bookingSchema.index({
  user: 1,
});

bookingSchema.index({
  bookingStatus: 1,
});

bookingSchema.index({
  bookingStatus: 1,
  isDeleted: 1,
  "notificationDeliveryIntent.status": 1,
  _id: 1,
});

bookingSchema.index({
  bookingStatus: 1,
  isDeleted: 1,
  "confirmationDocumentGenerationIntent.status": 1,
  "confirmationDocumentGenerationIntent.nextAttemptAt": 1,
  _id: 1,
});

// Bounded confirmation-document recovery scans confirmed bookings by keyset.
bookingSchema.index({
  bookingStatus: 1,
  isDeleted: 1,
  _id: 1,
  confirmedAt: 1,
});

bookingSchema.index({
  paymentStatus: 1,
});

// Batch reconciliation of private service-document files uses this multikey
// index instead of probing the Booking collection once for every filename.
bookingSchema.index({
  "serviceDocuments.storageName": 1,
});

// Bounded worker scans only confirmation documents awaiting their first email.
bookingSchema.index({
  bookingStatus: 1,
  isDeleted: 1,
  confirmedAt: 1,
  "serviceDocuments.documentType": 1,
  "serviceDocuments.delivery.email.status": 1,
  _id: 1,
});

bookingSchema.index({
  createdAt: -1,
});

bookingSchema.index({
  user: 1,
  isDeleted: 1,
  createdAt: -1,
});

export default mongoose.model("Booking", bookingSchema);
