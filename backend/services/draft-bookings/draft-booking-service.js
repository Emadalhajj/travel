// services/draft-bookings/draft-booking-service.js

/*
=====================================================
Draft Booking Service
=====================================================

هذا الملف مسؤول عن:
-----------------------------------------------------
- إنشاء وتحديث المسودات.
- حساب الأسعار.
- تجهيز بيانات الحجز.
- حجز وإرجاع المخزون.
- تحويل المسودة إلى حجز نهائي.
- ربط عملية الدفع بالحجز.
- إنشاء Timeline Logs.
- إرسال الإشعارات.
- إنشاء الفاوتشر.

مهم:
-----------------------------------------------------
لا يتم الوثوق في المبلغ القادم من الواجهة.
يتم حساب السعر داخل الخادم من بيانات المسودة.
=====================================================
*/

/*
=====================================================
Models
=====================================================
*/

import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import PaymentCurrencySettings from "../../models/payments/payment-currency-settings-model.js";
import { visaCartTestEnabled, visaCartNewAdmissionEnabled, visaCartAdmissionMatches } from "../../config/visa-cart-test-gate.js";
import Booking from "../../models/booking/booking-model.js";
import BookingLog from "../../models/bookingLog-model.js";
import PaymentTransaction from "../../models/payments/paymentTransaction-model.js";
import PrivateDocument from "../../models/private-document-model.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import TripDeparture from "../../models/transportition/trip-departure-model.js";
import Trip from "../../models/transportition/trip-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import VehicleRental from "../../models/transportition/vehicle-rental-model.js";
import Transport from "../../models/transportition/transport-model.js";
import Visa from "../../models/visa-model.js";
import ExtraService from "../../models/extra-services/extra-service-model.js";
import Inventory from "../../models/inventory-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import { Counter } from "../../models/counterModel.js";
import AppError from "../../utils/AppError.js";
import { buildPagination } from "../../utils/Builders/buildPagination.js";
import { INVENTORY_TYPES } from "../../constants/inventory/inventory-types.js";
import { normalizeInventoryDate } from "../booking/inventory-service.js";
import {
  requireDraftCommercialTravelerCount,
  isAccommodationServiceType,
  normalizeServiceType,
} from "../../constants/booking/service-types.js";
import { calculateStayNights } from "../../utils/dates/calculateStayNights.js";
import { assertAccommodationSelectionAvailable } from "../availability/accommodation-availability-service.js";
import { assertUniqueDraftExtraServices, buildAuthoritativeDraftQuote, calculatePaymentCurrencyQuote, pricingQuoteChanged, quoteFingerprint, productIdOf, resolveDomain } from "../pricing/draft-pricing-service.js";
import { calculateRequiredVehicles } from "../vehicle-rentals/vehicle-rental-contract.js";
import { assertDraftVisaInventoryContract, selectedVisaOf } from "../visas/visa-inventory-contract-service.js";
import { buildInventoryRequirementsFromDraft } from "./draft-inventory-builder.js";
import { resolveReadyPackageDraftContract } from "../umrah-programs/ready-package-composition-service.js";
import {
  applyDraftPolicySnapshots,
  buildAcceptanceEvidenceHash,
  buildBookingPolicyFieldsFromDraft,
  buildPublicPolicyContract,
  getApplicablePolicyVersions,
} from "../policies/cancellation-policy-service.js";
import { buildInitialComponentFulfillmentStates } from "../booking/component-cancellation-foundation-service.js";
import {
  applyCouponToDraft,
  removeCouponFromDraft,
  resolveCouponForDraft,
  consumeDraftCoupon,
} from "../pricing/coupon-service.js";

import {
  attachBookingToPaymentTransactionService,
  createPaymentTransactionService,
  findPaymentTransactionService,
  findBlockingPublicPaymentForDraftService,
} from "../payment/paymentTransaction-service.js";

import {
  PAYMENT_TRANSACTION_STATUSES,
} from "../../constants/payments/payment-transaction-statuses.js";
import { summarizeConfirmedFinancialEvents } from "../payment/payment-financial-event-service.js";
import { PAYMENT_METHOD_CODES } from "../../constants/payments/payment-method-codes.js";
import {
  CREDIT_AMOUNT_TOLERANCE,
  CREDIT_APPROVAL_STATUSES,
  CREDIT_RESERVATION_STATUSES,
} from "../../constants/payments/credit-constants.js";

import {
  PAYMENT_TRANSACTION_EVENT_SOURCES,
} from "../../constants/payments/payment-transaction-events.js";

/*
=====================================================
Constants
=====================================================
*/

import {
  DRAFT_BOOKING_STATUS,
} from "../../constants/draft-bookings/draft-booking-status.js";
import { TRIP_DEPARTURE_STATUS } from "../../constants/trips/trip-departure.constants.js";
import { TRIP_SOURCES } from "../../constants/trips/trip.constants.js";
import {
  buildExternalFlightSnapshot,
  revalidateExternalFlightOffer,
} from "../trips/external-flight-revalidation-service.js";
import { preparePublicExternalFlightOffer } from "../trips/public-external-flight-service.js";

import {
  BOOKING_STATUS,
} from "../../constants/booking/booking-status.js";

import {
  BOOKING_TYPES,
} from "../../constants/booking/booking-types.js";

import {
  BOOKING_STEPS,
} from "../../constants/booking/booking-steps.js";
import { buildInitialFulfillment } from "../../constants/booking/booking-fulfillment.js";

import {
  commitInventoryHoldService,
  getInventoryHoldForCommitService,
} from "../booking/inventory-hold-service.js";

/*
=====================================================
Booking Log Services
=====================================================
*/

import {
  logBookingCreated,
  logPaymentTransactionCreated,
  logInventoryReserved,
  logVoucherCreated,
} from "../booking/booking-log-service.js";

/*
=====================================================
Notification Services
=====================================================
*/

import {
  sendInitialBookingNotification,
} from "../notifications/booking-notification-service.js";
import { buildBookingConfirmedNotificationIntent } from "../notifications/notification-service.js";
import {
  cleanupDraftTerminalResources,
} from "./draft-terminal-cleanup-service.js";

/*
=====================================================
Voucher Service
=====================================================
*/

import {
  createVoucherForBooking,
} from "../voucher-service.js";
import {
  buildBookingConfirmationDocumentGenerationIntent,
  captureBookingConfirmationBrandingSnapshot,
} from "../booking/booking-confirmation-document-service.js";
import { buildSalesAttributionSnapshot } from "../booking/sales-attribution-service.js";

const buildDraftExpiryDate = (hours = 24) => {
  const date = new Date();
  date.setHours(date.getHours() + hours);
  return date;
};

const generateBookingNumber = async ({ session = null } = {}) => {
  const counter = await Counter.findOneAndUpdate(
    { name: "booking" },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, ...(session ? { session } : {}) },
  );

  return `BK-${String(counter.seq).padStart(6, "0")}`;
};

const getSelectedTripProduct = (data = {}) => {
  const products = data?.selectedProducts || data?.selectedProductsList || [];
  if (!Array.isArray(products)) return null;

  return products.find((item) =>
    ["trip", "ticket", "flight"].includes(
      String(item?.type || "").toLowerCase(),
    ),
  ) || null;
};

const getRequestedDraftTrip = (data = {}) => {
  if (Object.hasOwn(data, "trip")) return data.trip;
  const product = getSelectedTripProduct(data.data);
  if (!product) return null;

  return {
    tripId: product.tripId || product.refId || product.productId || null,
    departureId: product.departureId || null,
    quantity: product.quantity,
    chargeType: product.chargeType,
  };
};

const resolveDraftTripSnapshot = async (requestedTrip, requestedSeats = 1, { session = null } = {}) => {
  if (!requestedTrip) return null;

  if (!requestedTrip.departureId || !requestedTrip.tripId) {
    throw new AppError(
      "TRIP_DEPARTURE_DATA_INCOMPLETE",
      400,
      "trip.departureId",
    );
  }

  const departureQuery = TripDeparture.findOne({
    _id: requestedTrip.departureId,
    status: TRIP_DEPARTURE_STATUS.SCHEDULED,
    isActive: true,
    isDeleted: false,
    departureAt: { $gt: new Date() },
  }).select("tripId departureAt arrivalAt source providerId providerSnapshot pricing");
  if (session) departureQuery.session(session);
  const departure = await departureQuery.lean();

  if (!departure) {
    throw new AppError(
      "TRIP_DEPARTURE_NOT_AVAILABLE",
      400,
      "trip.departureId",
      { id: requestedTrip.departureId },
    );
  }

  if (String(departure.tripId) !== String(requestedTrip.tripId)) {
    throw new AppError("TRIP_DEPARTURE_TRIP_MISMATCH", 400, "trip.tripId");
  }

  const isExternal = departure.source === TRIP_SOURCES.API;
  if (isExternal && session) throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "trip.departureId");
  let external = null;

  if (isExternal) {
    const provider = departure.providerId;
    const offerId = departure.providerSnapshot?.offerId;
    if (!provider || !offerId) {
      throw new AppError("EXTERNAL_FLIGHT_UNAVAILABLE", 409, "trip.external.offerId");
    }
    const revalidated = await revalidateExternalFlightOffer({
      provider,
      offerId,
      expected: {
        pricing: {
          total: departure.providerSnapshot?.total,
          currency: departure.providerSnapshot?.currency,
        },
        passengers: { total: requestedSeats },
      },
    });
    external = buildExternalFlightSnapshot({ provider, offer: revalidated.offer });
  } else {
    const inventoryQuery = Inventory.findOne({
      inventoryType: INVENTORY_TYPES.TRIP_DEPARTURE,
      itemId: departure._id,
      date: normalizeInventoryDate(departure.departureAt),
      isActive: true,
      isDeleted: { $ne: true },
      available: { $gte: getPositiveInteger(requestedSeats, 1) },
    }).select("_id");
    if (session) inventoryQuery.session(session);
    const inventory = await inventoryQuery.lean();

    if (!inventory) {
      throw new AppError(
        "TRIP_DEPARTURE_NOT_AVAILABLE",
        400,
        "trip.departureId",
        { id: requestedTrip.departureId },
      );
    }
  }

  const tripQuery = Trip.findOne({
    _id: departure.tripId,
    isActive: true,
    isDeleted: false,
  }).select("nameAr nameEn type scope subtype source fromCity toCity");
  if (session) tripQuery.session(session);
  const trip = await tripQuery.lean();

  if (!trip) {
    throw new AppError(
      "TRIP_DEPARTURE_NOT_AVAILABLE",
      400,
      "trip.departureId",
      { id: requestedTrip.departureId },
    );
  }

  const unitPrice = isExternal
    ? Number(external?.pricing?.total || 0)
    : Number(departure.pricing?.discountPrice || departure.pricing?.basePrice || 0);

  return {
    tripId: departure.tripId,
    departureId: departure._id,
    nameAr: trip.nameAr || "",
    nameEn: trip.nameEn || "",
    tripType: trip.type || "",
    scope: trip.scope || "",
    subtype: trip.subtype || "",
    source: departure.source || trip.source || "",
    fromCity: trip.fromCity || "",
    toCity: trip.toCity || "",
    departureAt: departure.departureAt,
    arrivalAt: departure.arrivalAt || null,
    quantity: isExternal ? 1 : getPositiveInteger(requestedTrip.quantity, 1),
    chargeType: isExternal
      ? "PER_BOOKING"
      : String(requestedTrip.chargeType || "PER_TRAVELER").toUpperCase(),
    unitPrice,
    currency: external?.pricing?.currency || departure.pricing?.currency || "SAR",
    ...(external ? { external } : {}),
  };
};

const normalizeDraftData = (data = {}) => {
  const explicitPackageType = String(data.data?.packageType || "").toUpperCase();
  return {
    bookingContext: data.bookingContext ||
      (explicitPackageType === "READY_PACKAGE" ? "READY_PACKAGE" : "CUSTOM_PACKAGE"),
    serviceType: normalizeServiceType(data.serviceType || ""),
    customer: data.customer || {},
    travelers: Array.isArray(data.travelers)
      ? data.travelers.map((traveler) => ({
          ...traveler,
          travelerId: String(traveler.travelerId || traveler._id || new mongoose.Types.ObjectId()),
        }))
      : [],
    hosts: Array.isArray(data.hosts) ? data.hosts : [],
    program: data.program || null,
    hotel: data.hotel || null,
    trip: getRequestedDraftTrip(data),
    transport: data.transport || null,
    vehicleRental: null,
    // Client monetary fields are never authoritative. The server builds V2 once a selection exists.
    pricing: {},
    currentStep: data.currentStep || "customer_info",
    data: data.data || {},
  };
};

const readyPackageExtrasOf = (data = {}) => {
  const products = data.selectedProducts || data.selectedProductsList || [];
  if (!Array.isArray(products)) return [];
  return products.filter((item) =>
    item?.isExtra === true || item?.extra === true || item?.includedInPackage === false,
  );
};

export const applyAuthoritativeReadyPackageContract = async (
  source,
  dependencies = {},
) => {
  const contract = await resolveReadyPackageDraftContract({ source, dependencies });
  if (!contract) return source;

  const extras = readyPackageExtrasOf(source.data || {});
  source.bookingContext = "READY_PACKAGE";
  source.program = contract.program;
  source.readyPackageComposition = contract.composition;
  source.data = {
    ...(source.data || {}),
    packageType: "READY_PACKAGE",
    selectedProducts: [...contract.composition, ...extras],
  };
  delete source.data.selectedProductsList;
  return source;
};

const vehicleRentalSelectionOf = (source = {}) => {
  const products = source.data?.selectedProducts || source.data?.selectedProductsList || [];
  return Array.isArray(products)
    ? products.find((item) => ["vehicle", "vehicles", "vehiclerental", "vehiclerentals"].includes(
      String(item.category || item.type || item.productType || "")
        .replace(/[^a-z]/gi, "")
        .toLowerCase(),
    ))
    : null;
};

export const resolveVehicleRentalSnapshot = async (source = {}) => {
  const selection = vehicleRentalSelectionOf(source);
  if (!selection) return null;
  const rentalId = selection.vehicleRentalId || selection.productId || selection.refId || selection._id;
  if (!mongoose.Types.ObjectId.isValid(rentalId)) {
    throw new AppError("INVALID_LOOKUP_ID", 400, "vehicleRental.vehicleRentalId");
  }
  const rental = await VehicleRental.findOne({
    _id: rentalId,
    isActive: true,
    isDeleted: { $ne: true },
  }).lean();
  if (!rental) throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "vehicleRental.vehicleRentalId");
  const transport = await Transport.findOne({
    _id: rental.transport,
    isActive: true,
    isDeleted: { $ne: true },
    capacity: { $gte: 1 },
  }).lean();
  if (!transport) throw new AppError("VEHICLE_RENTAL_TRANSPORT_UNAVAILABLE", 409, "vehicleRental.transportId");
  const pilgrimsCount = Math.max(
    1,
    requireDraftCommercialTravelerCount(source),
  );
  return {
    vehicleRentalId: rental._id,
    transportId: transport._id,
    nameAr: rental.nameAr || "",
    nameEn: rental.nameEn || "",
    rentalType: rental.rentalType,
    startDate: source.program?.startDate || source.data?.searchCriteria?.startDate || null,
    endDate: source.program?.endDate || source.data?.searchCriteria?.endDate || null,
    requiredVehicles: calculateRequiredVehicles({ pilgrimsCount, capacity: transport.capacity }),
    passengerCapacityPerUnit: transport.capacity,
  };
};

const getSelectedRoomTypeId = (source = {}) => {
  const products = source.data?.selectedProducts || source.data?.selectedProductsList || [];
  const room = Array.isArray(products)
    ? products.find((item) => ["room", "roomtype", "roomtypes", "hotel", "hotels"].includes(
        String(item.type || item.category || "").replace(/[^a-z]/gi, "").toLowerCase(),
      ))
    : null;
  return source.hotel?.roomTypeId || room?.roomTypeId || room?.refId || room?.productId || room?._id || null;
};

const resolveAccommodationSnapshot = async (source = {}, { session = null } = {}) => {
  if (
    source.bookingContext !== "SERVICE" ||
    !isAccommodationServiceType(source.serviceType)
  ) {
    return source.hotel || null;
  }

  const requested = source.hotel || {};
  const searchCriteria = source.data?.searchCriteria || {};
  const roomTypeId = getSelectedRoomTypeId(source);
  if (!roomTypeId) {
    throw new AppError("ROOM_TYPE_NOT_FOUND", 400, "hotel.roomTypeId");
  }

  const roomQuery = RoomType.findOne({
    _id: roomTypeId,
    isActive: true,
    isDeleted: { $ne: true },
  })
    .populate({
      path: "hotel",
      match: { isActive: true, isDeleted: { $ne: true } },
      select: "nameAr nameEn",
    })
    .select("hotel nameAr nameEn mealPlan");
  if (session) roomQuery.session(session);
  const roomType = await roomQuery.lean();

  if (!roomType?.hotel) {
    throw new AppError("ROOM_TYPE_NOT_FOUND", 404, "hotel.roomTypeId");
  }

  const checkIn = requested.checkIn || searchCriteria.startDate;
  const checkOut = requested.checkOut || searchCriteria.endDate;
  const nights = calculateStayNights(checkIn, checkOut);
  if (!checkIn || !checkOut || nights < 1) {
    throw new AppError("INVALID_DATE_RANGE", 400, "hotel.checkOut");
  }

  const roomsCount = Number(requested.roomsCount ?? requested.quantity ?? 1);
  const adults = Number(requested.adults ?? searchCriteria.adults ?? searchCriteria.travelersCount ?? 1);
  const children = Number(requested.children ?? searchCriteria.children ?? 0);
  if (!Number.isInteger(roomsCount) || roomsCount < 1) {
    throw new AppError("INVALID_POSITIVE_INTEGER", 400, "hotel.roomsCount", { field: "roomsCount" });
  }
  if (!Number.isInteger(adults) || adults < 1) {
    throw new AppError("INVALID_POSITIVE_INTEGER", 400, "hotel.adults", { field: "adults" });
  }
  if (!Number.isInteger(children) || children < 0) {
    throw new AppError("INVALID_NON_NEGATIVE_INTEGER", 400, "hotel.children", { field: "children" });
  }

  const snapshot = {
    hotelId: roomType.hotel._id,
    roomTypeId: roomType._id,
    nameAr: roomType.hotel.nameAr || "",
    nameEn: roomType.hotel.nameEn || "",
    roomType: roomType.nameAr || roomType.nameEn || "",
    roomTypeNameAr: roomType.nameAr || "",
    roomTypeNameEn: roomType.nameEn || "",
    checkIn,
    checkOut,
    roomsCount,
    adults,
    children,
    nights,
    mealPlan: roomType.mealPlan || "",
  };
  await assertAccommodationSelectionAvailable({ ...snapshot, ...(session ? { session } : {}) });
  return snapshot;
};

const buildPilgrimNameParts = (fullName = "") => {
  const parts = String(fullName || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  return {
    first: parts[0] || "غير محدد",
    second: parts[1] || "",
    third: parts[2] || "",
    last: parts.slice(3).join(" ") || parts[1] || "غير محدد",
  };
};

const validateCustomerPhone = (phone) => {
  const normalizedPhone = String(phone || "").trim();

  // يسمح بإنشاء مسودة أولية فارغة، لكن أي رقم مرسل يجب أن يكون صالحًا.
  if (normalizedPhone && !/^\+?\d{7,15}$/.test(normalizedPhone)) {
    throw new AppError(
      "PHONE_INVALID",
      400,
      "customer.phone",
    );
  }
};

const validateHostAssignments = ({ hosts = [], travelers = [] }) => {
  const hostIds = new Set();
  const nationalIds = new Set();

  for (const host of Array.isArray(hosts) ? hosts : []) {
    const hostId = String(host?.hostId || "").trim();
    const nationalId = String(host?.nationalId || "").trim();
    if (!hostId) throw new AppError("HOST_ID_REQUIRED", 400, "hosts");
    if (hostIds.has(hostId)) throw new AppError("DUPLICATE_HOST", 400, "hosts");
    if (nationalId && nationalIds.has(nationalId)) throw new AppError("HOST_ALREADY_ADDED", 400, "hosts");
    hostIds.add(hostId);
    if (nationalId) nationalIds.add(nationalId);
  }

  const assignments = new Map();
  for (const traveler of Array.isArray(travelers) ? travelers : []) {
    const hostId = String(traveler?.hostId || "").trim();
    if (!hostId) continue;
    if (!hostIds.has(hostId)) throw new AppError("TRAVELER_HOST_NOT_FOUND", 400, "travelers");
    const count = (assignments.get(hostId) || 0) + 1;
    if (count > 5) throw new AppError("HOST_TRAVELER_LIMIT_EXCEEDED", 400, "travelers");
    assignments.set(hostId, count);
  }
};

const normalizeAndValidateResponsibleAdults = (travelers = []) => {
  const normalizedTravelers = Array.isArray(travelers) ? travelers : [];
  const travelerByLegacyId = new Map();
  const adultIds = new Set();

  for (const traveler of normalizedTravelers) {
    const stableId = String(traveler?.travelerId || traveler?._id || "").trim();
    if (!stableId) continue;
    traveler.travelerId = stableId;
    if (traveler?._id) travelerByLegacyId.set(String(traveler._id), stableId);
    if (traveler?.id) travelerByLegacyId.set(String(traveler.id), stableId);
    if ((traveler.passengerCategory || "adult") === "adult") adultIds.add(stableId);
  }

  for (const [index, traveler] of normalizedTravelers.entries()) {
    if (traveler.passengerCategory !== "infant_without_seat") continue;
    const submittedId = String(traveler.responsibleAdultTravelerId || "").trim();
    const stableAdultId = travelerByLegacyId.get(submittedId) || submittedId;
    if (!stableAdultId || !adultIds.has(stableAdultId)) {
      throw new AppError(
        "DRAFT_RESPONSIBLE_ADULT_INVALID",
        400,
        `travelers.${index}.responsibleAdultTravelerId`,
      );
    }
    traveler.responsibleAdultTravelerId = stableAdultId;
  }

  return normalizedTravelers;
};

export const validateRequiredDraftDocuments = ({ travelers = [], hosts = [], requireVisaPhoto = false }) => {
  for (const [index, traveler] of (Array.isArray(travelers) ? travelers : []).entries()) {
    if (!String(traveler?.passportImage || "").trim()) {
      throw new AppError(
        "TRAVELER_PASSPORT_REQUIRED",
        400,
        `travelers.${index}.passportImage`,
        { index: index + 1 },
      );
    }
    if (requireVisaPhoto && !String(traveler?.personalPhoto || "").trim()) {
      throw new AppError("TRAVELER_PERSONAL_PHOTO_REQUIRED", 400, `travelers.${index}.personalPhoto`, { index: index + 1 });
    }
  }

  for (const [index, host] of (Array.isArray(hosts) ? hosts : []).entries()) {
    if (!String(host?.idImage || "").trim()) {
      throw new AppError(
        "HOST_ID_DOCUMENT_REQUIRED",
        400,
        `hosts.${index}.idImage`,
        { index: index + 1 },
      );
    }

    if (!String(host?.nationalAddressImage || "").trim()) {
      throw new AppError(
        "HOST_ADDRESS_DOCUMENT_REQUIRED",
        400,
        `hosts.${index}.nationalAddressImage`,
        { index: index + 1 },
      );
    }
  }
};

const collectDraftDocumentPaths = (draft = {}) => {
  const paths = new Set();
  const addPath = (value) => {
    const normalized = String(value || "").trim();
    if (normalized) paths.add(normalized);
  };

  const travelers = Array.isArray(draft.travelers) ? draft.travelers : [];
  for (const traveler of travelers) {
    addPath(traveler?.passportImage);
    addPath(traveler?.personalPhoto);
    addPath(traveler?.vaccinationCertificate);
    addPath(traveler?.visaAttachment);
  }

  const hosts = Array.isArray(draft.hosts) ? draft.hosts : [];
  for (const host of hosts) {
    addPath(host?.idImage);
    addPath(host?.nationalAddressImage);
  }

  return paths;
};

const getRemovedDraftDocumentPaths = ({ previousPaths, currentPaths }) =>
  [...previousPaths].filter((filePath) => !currentPaths.has(filePath));

const cleanupRemovedDraftDocuments = async (filePaths = []) => {
  // Physical and ownership-record deletion is deliberately deferred. Immediate
  // cleanup (including legacy references) can race with Draft -> Booking handoff.
  // The migration plus reference-aware orphan sweep owns eventual deletion.
  return filePaths.length;
};

const mapDraftTravelersToBookingPilgrims = (travelers = [], customer = {}) => {
  return travelers.map((traveler, index) => {
    const firstName = traveler.firstName || traveler.givenName || "";
    const lastName = traveler.lastName || traveler.familyName || "";
    const nameParts = buildPilgrimNameParts(
      traveler.fullName ||
      [firstName, traveler.middleName, lastName].filter(Boolean).join(" ") ||
      customer.name,
    );

    return {
      travelerId: String(traveler.travelerId || traveler._id),
      title: traveler.title || "",
      firstName,
      middleName: traveler.middleName || "",
      lastName,
      documentType: traveler.documentType || "PASSPORT",
      documentNumber: traveler.documentNumber || traveler.passportNumber || "",
      documentIssuingCountry:
        traveler.documentIssuingCountry || traveler.passportIssuingCountryCode || "",
      passengerCategory: traveler.passengerCategory || "adult",
      responsibleAdultTravelerId: traveler.responsibleAdultTravelerId || "",
      passportNumber:
        traveler.documentNumber ||
        traveler.passportNumber ||
        `DRAFT-${Date.now()}-${index}`,

      firstNameAr: traveler.firstNameAr || nameParts.first,
      secondNameAr: traveler.secondNameAr || nameParts.second,
      thirdNameAr: traveler.thirdNameAr || nameParts.third,
      lastNameAr: traveler.lastNameAr || nameParts.last,

      firstNameEn: traveler.firstNameEn || firstName || nameParts.first,
      secondNameEn: traveler.secondNameEn || nameParts.second,
      thirdNameEn: traveler.thirdNameEn || nameParts.third,
      lastNameEn: traveler.lastNameEn || lastName || nameParts.last,

      nationality: traveler.nationality || customer.nationality || "غير محدد",
      gender: traveler.gender || "male",
      birthDate: traveler.birthDate || new Date("1990-01-01"),
      passportImage: traveler.passportImage || "",
      personalPhoto: traveler.personalPhoto || "",
      vaccinationCertificate: traveler.vaccinationCertificate || "",
      visaAttachment: traveler.visaAttachment || "",
      hostId: traveler.hostId || "",

      mobile: traveler.mobile || customer.phone || "",
      whatsapp: traveler.whatsapp || customer.phone || "",

      isMainPilgrim: index === 0,
    };
  });
};

/*
=====================================================
Pricing Helpers
=====================================================
*/

const roundMoney = (value) => {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return 0;
  }

  return Number(number.toFixed(2));
};

const toNonNegativeNumber = (
  value,
  fallback = 0,
) => {
  const number = Number(value);

  if (!Number.isFinite(number) || number < 0) {
    return fallback;
  }

  return number;
};

const getFirstPositiveNumber = (...values) => {
  for (const value of values) {
    if (
      value === null ||
      value === undefined ||
      value === ""
    ) {
      continue;
    }

    const number = Number(value);

    if (
      Number.isFinite(number) &&
      number > 0
    ) {
      return number;
    }
  }

  return 0;
};

const getProductUnitPrice = (item = {}) => {
  return getFirstPositiveNumber(
    item.pricingSnapshot?.unitPrice,
    item.pricing?.finalPrice,
    item.pricing?.unitPrice,
    item.finalPrice,
    item.priceAtTime,
    item.unitPrice,
    item.price,
  );
};

const normalizeProductType = (item = {}) => {
  return String(
    item.type ||
      item.productType ||
      item.serviceType ||
      "",
  ).toLowerCase();
};

const resolveChargeType = (item = {}) => {
  const explicitChargeType = String(
    item.chargeType ||
      item.pricingMode ||
      item.billingMode ||
      item.pricingSnapshot?.chargeType ||
      "",
  ).toUpperCase();

  if (
    [
      "PER_TRAVELER",
      "PER_UNIT",
      "PER_BOOKING",
    ].includes(explicitChargeType)
  ) {
    return explicitChargeType;
  }

  const productType = normalizeProductType(item);

  if (
    [
      "visa",
      "trip",
      "ticket",
      "flight",
    ].includes(productType)
  ) {
    return "PER_TRAVELER";
  }

  if (
    [
      "room",
      "roomtype",
      "hotel",
    ].includes(productType)
  ) {
    return "PER_UNIT";
  }

  if (
    [
      "transport",
      "transfer",
    ].includes(productType)
  ) {
    return "PER_BOOKING";
  }

  return "PER_UNIT";
};

const resolveProductQuantity = ({
  item,
  chargeType,
  travelersCount,
}) => {
  if (chargeType === "PER_TRAVELER") {
    return travelersCount;
  }

  if (chargeType === "PER_BOOKING") {
    return 1;
  }

  return Math.max(
    1,
    toNonNegativeNumber(
      item.quantity ??
        item.roomsCount ??
        item.unitsCount ??
        1,
      1,
    ),
  );
};

const isPackageExtra = (item = {}) => {
  return (
    item.isExtra === true ||
    item.extra === true ||
    item.includedInPackage === false ||
    item.isIncluded === false
  );
};

const calculateProductPricingLine = ({
  item,
  travelersCount,
}) => {
  const unitPrice = getProductUnitPrice(item);
  const chargeType = resolveChargeType(item);
  const quantity = resolveProductQuantity({
    item,
    chargeType,
    travelersCount,
  });
  const total = roundMoney(
    unitPrice * quantity,
  );

  return {
    refId:
      item.refId ||
      item.productId ||
      item._id ||
      null,
    type:
      item.type ||
      item.productType ||
      "",
    nameAr:
      item.nameAr ||
      item.name?.ar ||
      "",
    nameEn:
      item.nameEn ||
      item.name?.en ||
      "",
    chargeType,
    unitPrice,
    quantity,
    total,
    isExtra: isPackageExtra(item),
  };
};

const getPositiveInteger = (
  value,
  fallback = 1,
) => {
  const number = Number(value);

  if (
    !Number.isFinite(number) ||
    number <= 0
  ) {
    return fallback;
  }

  return Math.max(
    1,
    Math.floor(number),
  );
};

/*
=====================================================
buildBookingItemsFromDraft
=====================================================
*/

export const buildBookingItemsFromDraft = (
  draft,
  externalFlightOrderSnapshot = null,
  authoritativeVisaSnapshot = null,
  authoritativeExtraServiceSnapshots = [],
) => {
  const selectedProductsSource =
    draft.data?.selectedProducts ||
    draft.data?.selectedProductsList ||
    [];

  const selectedProducts =
    Array.isArray(selectedProductsSource)
      ? selectedProductsSource
      : [];

  const roomProduct =
    selectedProducts.find((item) =>
      [
        "room",
        "roomtype",
        "hotel",
      ].includes(
        String(item.type || "").toLowerCase(),
      ),
    );

  const accommodationRoom = draft.bookingContext === "SERVICE" &&
    (isAccommodationServiceType(draft.serviceType) ||
      (draft.serviceType === "FLIGHT" && draft.trip?.external?.offerId)) &&
    Boolean(draft.hotel?.roomTypeId);
  const roomPricingLine = (draft.pricing?.lines || []).find((line) =>
    line.sourceType === "ROOM_TYPE" && String(line.sourceId || "") === String(draft.hotel?.roomTypeId || ""),
  );
  if (accommodationRoom && !roomPricingLine) {
    throw new AppError("PRICING_LINES_REQUIRED", 409, "pricing");
  }

  const visaProduct =
    selectedProducts.find(
      (item) =>
        String(
          item.type || "",
        ).toLowerCase() === "visa",
    );

  const tripProduct =
    selectedProducts.find((item) =>
      [
        "trip",
        "ticket",
        "flight",
      ].includes(
        String(item.type || "").toLowerCase(),
      ),
    );

  const visaPricingLine = (draft.pricing?.lines || []).find(
    (line) =>
      line.sourceType === "VISA" &&
      String(line.sourceId || "") === String(
        visaProduct?.visaId || visaProduct?.refId || visaProduct?.productId || visaProduct?._id || "",
      ),
  );

  const draftTrip = draft.trip || null;
  const departureId =
    draftTrip?.departureId ||
    tripProduct?.departureId ||
    (tripProduct?.tripId
      ? tripProduct?._id || tripProduct?.refId || tripProduct?.productId
      : null);
  const hasDepartureIdentity = Boolean(departureId);
  const resolvedTripId =
    draftTrip?.tripId ||
    tripProduct?.tripId ||
    (!hasDepartureIdentity
      ? tripProduct?.refId || tripProduct?.productId || null
      : null);
  const tripPricingLine = (draft.pricing?.lines || []).find((line) => line.sourceType === "TRIP_DEPARTURE" && String(line.sourceId || "") === String(departureId || ""));

  const transportProduct =
    selectedProducts.find((item) =>
      [
        "transport",
        "transfer",
      ].includes(
        String(item.type || "").toLowerCase(),
      ),
    );

  const vehicleRentalProduct = vehicleRentalSelectionOf(draft);
  const vehicleRentalSnapshot = draft.vehicleRental || null;
  const vehicleRentalPricingLine = (draft.pricing?.lines || []).find(
    (line) => line.sourceType === "VEHICLE_RENTAL" &&
      String(line.sourceId || "") === String(vehicleRentalSnapshot?.vehicleRentalId || ""),
  );

  const roomQuantity =
    getPositiveInteger(
      (accommodationRoom ? draft.hotel?.roomsCount : undefined) ??
        roomProduct?.quantity ??
        roomProduct?.roomsCount ??
        roomProduct?.unitsCount ??
        draft.hotel?.quantity ??
        draft.hotel?.roomsCount ??
        1,
      1,
    );

  const transportQuantity =
    getPositiveInteger(
      transportProduct?.quantity ??
        transportProduct?.vehiclesCount ??
        transportProduct?.unitsCount ??
        draft.transport?.quantity ??
        1,
      1,
    );

  return {
    room: {
      roomTypeId:
        draft.hotel?.roomTypeId ||
        roomProduct?.roomTypeId ||
        roomProduct?.refId ||
        roomProduct?.productId ||
        null,
      roomNameAr:
        draft.hotel?.roomTypeNameAr ||
        roomProduct?.nameAr ||
        roomProduct?.name?.ar ||
        draft.hotel?.roomType ||
        "",
      roomNameEn:
        draft.hotel?.roomTypeNameEn ||
        roomProduct?.nameEn ||
        roomProduct?.name?.en ||
        draft.hotel?.roomType ||
        "",
      hotelId:
        draft.hotel?.hotelId ||
        roomProduct?.hotelId ||
        roomProduct?.hotel?._id ||
        null,
      hotelNameAr:
        draft.hotel?.nameAr ||
        roomProduct?.hotel?.nameAr ||
        "",
      hotelNameEn:
        draft.hotel?.nameEn ||
        roomProduct?.hotel?.nameEn ||
        "",
      checkIn:
        draft.hotel?.checkIn ||
        roomProduct?.checkIn ||
        draft.program?.startDate ||
        null,
      checkOut:
        draft.hotel?.checkOut ||
        roomProduct?.checkOut ||
        draft.program?.endDate ||
        null,
      nights: Number(draft.hotel?.nights || 0),
      adults: Number(draft.hotel?.adults || 1),
      children: Number(draft.hotel?.children || 0),
      mealPlan: draft.hotel?.mealPlan || roomProduct?.mealPlan || "",
      quantity: roomQuantity,
      chargeType:
        accommodationRoom ? "PER_UNIT" : String(
          roomProduct?.chargeType ||
          "PER_UNIT",
        ).toUpperCase(),
      unitPrice:
        accommodationRoom ? Number(roomPricingLine?.unitPrice ?? 0) : getProductUnitPrice(
          roomProduct || {},
        ),
      price:
        accommodationRoom ? Number(roomPricingLine?.subtotal ?? 0) : roundMoney(
          getProductUnitPrice(
            roomProduct || {},
          ) * roomQuantity,
        ),
    },

    visa: authoritativeVisaSnapshot || {
      visaId:
        visaProduct?.visaId ||
        visaProduct?.refId ||
        visaProduct?.productId ||
        null,
      visaNameAr:
        visaProduct?.nameAr ||
        visaProduct?.name?.ar ||
        "",
      visaNameEn:
        visaProduct?.nameEn ||
        visaProduct?.name?.en ||
        "",
      quantity:
        getPositiveInteger(
          visaPricingLine?.quantity ||
            (String(visaPricingLine?.chargeType || "PER_TRAVELER") === "PER_TRAVELER"
              ? requireDraftCommercialTravelerCount(draft)
              : visaProduct?.quantity || 1),
          1,
        ),
      chargeType:
        String(
          visaPricingLine?.chargeType ||
          "PER_TRAVELER",
        ).toUpperCase(),
      unitPrice:
        Number(visaPricingLine?.unitPrice || 0),
      price:
        Number(visaPricingLine?.subtotal || 0),
    },

    trip: {
      tripId: resolvedTripId,
      departureId,
      tripNameAr:
        draftTrip?.nameAr ||
        tripProduct?.nameAr ||
        tripProduct?.name?.ar ||
        "",
      tripNameEn:
        draftTrip?.nameEn ||
        tripProduct?.nameEn ||
        tripProduct?.name?.en ||
        "",
      tripType: draftTrip?.tripType || tripProduct?.tripType || "",
      scope: draftTrip?.scope || tripProduct?.scope || "",
      subtype: draftTrip?.subtype || tripProduct?.subtype || "",
      source: draftTrip?.source || tripProduct?.source || "",
      fromCity: draftTrip?.fromCity || tripProduct?.fromCity || "",
      toCity: draftTrip?.toCity || tripProduct?.toCity || "",
      departureAt:
        draftTrip?.departureAt || tripProduct?.departureAt || null,
      arrivalAt:
        draftTrip?.arrivalAt || tripProduct?.arrivalAt || null,
      travelDate:
        draftTrip?.departureAt ||
        tripProduct?.departureAt ||
        tripProduct?.travelDate ||
        draft.program?.startDate ||
        null,
      returnDate:
        draftTrip?.arrivalAt ||
        tripProduct?.arrivalAt ||
        tripProduct?.returnDate ||
        draft.program?.endDate ||
        null,
      quantity:
        getPositiveInteger(
          tripPricingLine?.quantity ?? draftTrip?.quantity ?? tripProduct?.quantity ?? 1,
          1,
        ),
      chargeType:
        String(
          tripPricingLine?.chargeType || draftTrip?.chargeType || tripProduct?.chargeType ||
          "PER_TRAVELER",
        ).toUpperCase(),
      unitPrice:
        tripPricingLine ? Number(tripPricingLine.unitPrice) : getFirstPositiveNumber(
          draftTrip?.unitPrice,
          tripProduct?.pricingSnapshot?.unitPrice,
          getProductUnitPrice(tripProduct || {}),
        ),
      price:
        tripPricingLine ? Number(tripPricingLine.subtotal) : getFirstPositiveNumber(
          draftTrip?.unitPrice,
          getProductUnitPrice(tripProduct || {}),
        ),
      external: externalFlightOrderSnapshot || null,
    },

    transport: (transportProduct || draft.transport) ? {
      transportId:
        draft.transport?.transportId ||
        transportProduct?.transportId ||
        transportProduct?.refId ||
        transportProduct?.productId ||
        null,
      transportNameAr:
        transportProduct?.nameAr ||
        transportProduct?.name?.ar ||
        "",
      transportNameEn:
        transportProduct?.nameEn ||
        transportProduct?.name?.en ||
        "",
      vehicleType:
        draft.transport?.type ||
        transportProduct?.vehicleType ||
        transportProduct?.transportType ||
        "",
      startDate:
        transportProduct?.startDate ||
        draft.program?.startDate ||
        null,
      endDate:
        transportProduct?.endDate ||
        draft.program?.endDate ||
        null,
      quantity: transportQuantity,
      chargeType:
        String(
          transportProduct?.chargeType ||
          "PER_BOOKING",
        ).toUpperCase(),
      unitPrice:
        getProductUnitPrice(
          transportProduct || {},
        ),
      price:
        roundMoney(
          getProductUnitPrice(
            transportProduct || {},
          ) * transportQuantity,
        ),
    } : null,

    vehicleRental: vehicleRentalSnapshot ? {
      itemId: vehicleRentalSnapshot.vehicleRentalId,
      vehicleRentalId: vehicleRentalSnapshot.vehicleRentalId,
      transportId: vehicleRentalSnapshot.transportId,
      nameAr: vehicleRentalSnapshot.nameAr || vehicleRentalProduct?.nameAr || "",
      nameEn: vehicleRentalSnapshot.nameEn || vehicleRentalProduct?.nameEn || "",
      rentalType: vehicleRentalSnapshot.rentalType,
      startDate: vehicleRentalSnapshot.startDate,
      endDate: vehicleRentalSnapshot.endDate,
      quantity: vehicleRentalSnapshot.requiredVehicles,
      passengerCapacityPerUnit: vehicleRentalSnapshot.passengerCapacityPerUnit,
      chargeType: "PER_UNIT",
      unitPrice: Number(vehicleRentalPricingLine?.unitPrice || 0),
      price: Number(vehicleRentalPricingLine?.subtotal || 0),
    } : null,
    extraServices: authoritativeExtraServiceSnapshots.length
      ? authoritativeExtraServiceSnapshots
      : undefined,
  };
};

export const resolveAuthoritativeBookingExtraServiceSnapshots = async ({
  draft,
  dependencies = {},
  session = null,
}) => {
  const pricingLines = (draft.pricing?.lines || []).filter(
    (line) => String(line?.sourceType || "").toUpperCase() === "EXTRA_SERVICE",
  );
  const findExtraService = dependencies.findExtraService ||
    ((filter) => {
      const query = ExtraService.findOne(filter);
      if (session) query.session(session);
      return query.lean();
    });
  const snapshots = (Array.isArray(draft.readyPackageComposition)
    ? draft.readyPackageComposition
    : [])
    .filter((item) => item?.componentType === "EXTRA_SERVICE")
    .map((item) => ({
      extraServiceId: item.extraServiceId,
      nameAr: item.nameAr || "",
      nameEn: item.nameEn || "",
      quantity: Number(item.quantity || 1),
      chargeType: "PER_TRAVELER",
      unitPrice: 0,
      price: 0,
    }));
  for (const line of pricingLines) {
    const service = await findExtraService({
      _id: line.sourceId,
      isActive: true,
      isDeleted: { $ne: true },
    });
    if (!service) {
      throw new AppError(
        "PRICING_PRODUCT_UNAVAILABLE",
        409,
        "extraServices.extraServiceId",
      );
    }
    if (String(line.chargeType || "").toUpperCase() !== "PER_TRAVELER") {
      throw new AppError("PRICING_CHARGE_TYPE_INVALID", 400, "pricing.lines.chargeType");
    }
    const resolved = {
      extraServiceId: service._id,
      nameAr: service.nameAr || "",
      nameEn: service.nameEn || "",
      quantity: Number(line.quantity),
      chargeType: "PER_TRAVELER",
      unitPrice: Number(line.unitPrice || 0),
      price: Number(line.subtotal || 0),
    };
    const existingIndex = snapshots.findIndex(
      (item) => String(item.extraServiceId) === String(service._id),
    );
    if (existingIndex >= 0) snapshots[existingIndex] = resolved;
    else snapshots.push(resolved);
  }
  return snapshots;
};

export const resolveAuthoritativeBookingVisaSnapshot = async ({
  draft,
  dependencies = {},
  session = null,
}) => {
  const selectedProducts = draft.data?.selectedProducts || draft.data?.selectedProductsList || [];
  const selection = Array.isArray(selectedProducts)
    ? selectedProducts.find((item) =>
        ["visa", "visas"].includes(
          String(item.type || item.category || item.productType || "")
            .replace(/[^a-z]/gi, "")
            .toLowerCase(),
        ),
      )
    : null;
  if (!selection) return null;

  const selectedId = selection.visaId || selection.refId || selection.productId || selection._id;
  const pricingLine = (draft.pricing?.lines || []).find(
    (line) => line.sourceType === "VISA" && String(line.sourceId) === String(selectedId),
  );
  const visaId = pricingLine?.sourceId || selectedId;
  const findVisa = dependencies.findVisa || ((filter) => {
    const query = Visa.findOne(filter);
    if (session) query.session(session);
    return query.lean();
  });
  const visa = await findVisa({
    _id: visaId,
    isActive: true,
    isDeleted: { $ne: true },
  });
  if (!visa) throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "visa.visaId");

  const defaultChargeType = String(visa.pricingPolicy?.chargeType || "PER_TRAVELER").toUpperCase();
  const chargeType = pricingLine?.chargeType || defaultChargeType;
  const travelersCount = requireDraftCommercialTravelerCount(draft);
  const quantity = pricingLine?.quantity ?? (chargeType === "PER_TRAVELER" ? travelersCount : 1);

  return {
    visaId: visa._id,
    executionStatus: "pending",
    visaNameAr: visa.name?.ar || "",
    visaNameEn: visa.name?.en || "",
    quantity: Number(quantity),
    chargeType,
    unitPrice: Number(pricingLine?.unitPrice || 0),
    price: Number(pricingLine?.subtotal || 0),
  };
};

const handoffDraftDocumentsToBooking = async ({ draft, booking, session = null }) => {
  let documentsQuery = PrivateDocument.find({
    ownerType: "DRAFT_BOOKING",
    ownerId: draft._id,
  });
  if (session) documentsQuery = documentsQuery.session(session);
  const documents = await documentsQuery.lean();
  if (!documents.length) return booking;
  const ownershipUpdates = documents.map((document) => ({
    updateOne: {
      filter: { ownerType: "BOOKING", ownerId: booking._id, storageName: document.storageName },
      update: { $setOnInsert: {
        ownerType: "BOOKING", ownerId: booking._id, storageName: document.storageName,
        originalName: document.originalName, documentType: document.documentType,
        mimeType: document.mimeType, size: document.size, uploadedBy: document.uploadedBy,
      } },
      upsert: true,
    },
  }));
  if (session) {
    await PrivateDocument.bulkWrite(ownershipUpdates, { session });
  } else {
    await PrivateDocument.bulkWrite(ownershipUpdates);
  }
  let bookingDocumentsQuery = PrivateDocument.find({
    ownerType: "BOOKING",
    ownerId: booking._id,
  });
  if (session) bookingDocumentsQuery = bookingDocumentsQuery.session(session);
  const bookingDocuments = await bookingDocumentsQuery.lean();
  const byStorage = new Map(bookingDocuments.map((item) => [item.storageName, item]));
  const byDraftId = new Map(documents.map((item) => [String(item._id), byStorage.get(item.storageName)]));
  const replaceReference = (value) => {
    const id = String(value || "").match(/\/private-files\/draft-documents\/([a-f\d]{24})$/i)?.[1];
    const target = id ? byDraftId.get(id) : null;
    return target ? `/api/private-files/draft-documents/${target._id}` : value;
  };
  const fields = ["passportImage", "personalPhoto", "vaccinationCertificate", "visaAttachment"];
  for (const pilgrim of booking.pilgrims || []) for (const field of fields) pilgrim[field] = replaceReference(pilgrim[field]);
  for (const host of booking.hosts || []) {
    host.idImage = replaceReference(host.idImage);
    host.nationalAddressImage = replaceReference(host.nationalAddressImage);
  }
  if (session) {
    await booking.save({ session });
  } else {
    await booking.save();
  }
  return booking;
};

/*
الخدمات الإضافية تُحجز للعميل/الطلب نفسه، ولا تتطلب إنشاء
سجل مسافر. بقية العقود الحالية تعتمد على مسافر واحد على الأقل.
يبقى Backend هو صاحب القرار النهائي ولا يعتمد على إخفاء الحقل في الواجهة.
*/
export const draftRequiresTravelers = (draft = {}) =>
  Boolean(selectedVisaOf(draft)) || !(
    String(draft.bookingContext || "").toUpperCase() === "SERVICE" &&
    String(draft.serviceType || "").toUpperCase() === "EXTRA_SERVICE"
  );

// Run at review/conversion, not while customers are still entering a draft.
export const validateDraftBeneficiaries = (draft = {}) => {
  const type = String(draft.serviceType || "").toUpperCase();
  const composition = Array.isArray(draft.readyPackageComposition) ? draft.readyPackageComposition : [];
  const selected = draft.data?.selectedProducts || draft.data?.selectedProductsList || [];
  const hasVisa = type === "VISA" || Boolean(selectedVisaOf(draft)) || composition.some((item) => item.componentType === "VISA");
  const hasFlight = type === "FLIGHT" || Boolean(draft.trip?.external?.offerId);
  const hasTrip = type === "TRIP" || (type !== "ZIYARAT" && Boolean(draft.trip?.departureId)) ||
    (type !== "ZIYARAT" && Array.isArray(selected) && selected.some((item) => ["trip", "trips", "tripdeparture"].includes(String(item.category || item.type || item.productType || "").replace(/[^a-z]/gi, "").toLowerCase())));
  const allRequired = hasVisa || hasFlight || hasTrip;
  const travelers = Array.isArray(draft.travelers) ? draft.travelers : [];
  const count = requireDraftCommercialTravelerCount(draft);
  if (!travelers.length || (allRequired && travelers.length !== count)) {
    throw new AppError("BOOKING_TRAVELER_COUNT_INVALID", 400, "travelers");
  }
  for (const [index, traveler] of travelers.entries()) {
    const required = hasFlight
      ? ["firstName", "lastName", "birthDate", "gender", "email", "phoneNumber", "documentNumber", "passportExpiryDate"]
      : ["fullName"];
    if (hasVisa) required.push("passportNumber", "nationality", "birthDate", "gender");
    if (hasTrip) required.push("nationality", "birthDate", "gender");
    for (const field of new Set(required)) {
      if (!String(traveler[field] ?? "").trim()) {
        throw new AppError("BOOKING_TRAVELER_FIELD_REQUIRED", 400, `travelers.${index}.${field}`);
      }
    }
  }
};

export const buildBookingProductReferences = (bookingItems = {}) => ({
  hotel: bookingItems.room?.hotelId || undefined,
  roomType: bookingItems.room?.roomTypeId || undefined,
  visa: bookingItems.visa?.visaId || undefined,
  trip: bookingItems.trip?.tripId || undefined,
  tripDeparture: bookingItems.trip?.departureId || undefined,
  transport:
    bookingItems.vehicleRental?.transportId ||
    bookingItems.transport?.transportId ||
    undefined,
});

/*
=====================================================
buildBookingPricingFromDraft
=====================================================
*/

export const buildBookingPricingFromDraft = (
  draft,
) => {
  if (Number(draft.pricing?.version) === 2) {
    const snapshot = typeof draft.pricing?.toObject === "function"
      ? draft.pricing.toObject()
      : { ...draft.pricing };
    return {
      ...snapshot,
      discount: Number(snapshot.adminDiscountAmount || 0) + Number(snapshot.couponDiscountAmount || 0),
      tax: Number(snapshot.taxAmount || 0),
      totalPrice: Number(snapshot.total || 0),
      totalAmount: Number(snapshot.total || 0),
    };
  }
  const externalFlightPrice = Number(draft.trip?.external?.pricing?.total || 0);
  if (
    draft.bookingContext === "SERVICE" &&
    draft.serviceType === "FLIGHT" &&
    externalFlightPrice > 0
  ) {
    const currency = draft.trip.external.pricing.currency || draft.trip.currency || "SAR";
    return {
      pricingSource: "EXTERNAL_FLIGHT",
      travelersCount: requireDraftCommercialTravelerCount(draft),
      packageUnitPrice: 0,
      packageSubtotal: 0,
      productsSubtotal: externalFlightPrice,
      roomPrice: 0,
      visaPrice: 0,
      tripPrice: externalFlightPrice,
      transportPrice: 0,
      subtotal: externalFlightPrice,
      discount: 0,
      taxRate: 0,
      taxAmount: 0,
      tax: 0,
      totalPrice: externalFlightPrice,
      total: externalFlightPrice,
      currency,
    };
  }
  const travelersCount = requireDraftCommercialTravelerCount(draft);

  const selectedPackage =
    draft.data?.selectedPackage || null;

  const selectedProductsSource =
    draft.data?.selectedProducts ||
    draft.data?.selectedProductsList ||
    [];

  const selectedProducts =
    Array.isArray(selectedProductsSource)
      ? selectedProductsSource
      : [];

  const packageUnitPrice =
    getFirstPositiveNumber(
      selectedPackage?.pricingSnapshot
        ?.unitPrice,
      selectedPackage?.pricing?.finalPrice,
      selectedPackage?.pricing?.totalPrice,
      selectedPackage?.pricing?.basePrice,
      selectedPackage?.finalPrice,
      selectedPackage?.priceAtTime,
      selectedPackage?.unitPrice,
      selectedPackage?.price,
      draft.pricing?.unitPrice,
    );

  const explicitPackageType = String(
    draft.data?.packageType ||
      draft.data?.bookingMode ||
      draft.data?.bookingType ||
      "",
  ).toUpperCase();

  const hasSelectedPackage = Boolean(
    selectedPackage?._id ||
      selectedPackage?.id ||
      selectedPackage?.refId ||
      selectedPackage?.programId,
  );

  const hasReadyPackage =
    packageUnitPrice > 0 &&
    (
      hasSelectedPackage ||
      explicitPackageType === "READY_PACKAGE" ||
      explicitPackageType === "PREDEFINED_PACKAGE"
    );

  const productLines =
    selectedProducts.map((item) =>
      calculateProductPricingLine({
        item,
        travelersCount,
      }),
    );

  let packageSubtotal = 0;
  let productsSubtotal = 0;
  let pricingSource = "CUSTOM_PACKAGE";

  if (hasReadyPackage) {
    packageSubtotal = roundMoney(
      packageUnitPrice * travelersCount,
    );

    productsSubtotal = roundMoney(
      productLines
        .filter((line) => line.isExtra)
        .reduce(
          (sum, line) =>
            sum + line.total,
          0,
        ),
    );

    pricingSource = "READY_PACKAGE";
  } else {
    productsSubtotal = roundMoney(
      productLines.reduce(
        (sum, line) =>
          sum + line.total,
        0,
      ),
    );
  }

  let subtotal = roundMoney(
    packageSubtotal + productsSubtotal,
  );

  if (subtotal <= 0) {
    subtotal = roundMoney(
      getFirstPositiveNumber(
        draft.pricing?.subtotal,
        draft.pricing?.subTotal,
        draft.pricing?.totalBeforeTax,
      ),
    );

    pricingSource = "LEGACY_DRAFT_PRICING";
  }

  const requestedDiscount =
    toNonNegativeNumber(
      draft.pricing?.discount,
      0,
    );

  const discount = roundMoney(
    Math.min(
      requestedDiscount,
      subtotal,
    ),
  );

  const taxRate =
    toNonNegativeNumber(
      draft.pricing?.taxRate,
      15,
    );

  const pricesIncludeTax =
    draft.pricing?.pricesIncludeTax === true ||
    draft.pricing?.taxIncluded === true;

  const taxableAmount = roundMoney(
    Math.max(
      0,
      subtotal - discount,
    ),
  );

  const taxAmount = pricesIncludeTax
    ? 0
    : roundMoney(
        taxableAmount *
          (taxRate / 100),
      );

  const totalPrice = roundMoney(
    taxableAmount + taxAmount,
  );

  /*
  في الباقة الجاهزة نعرض فقط الخدمات المدفوعة كإضافات.
  أما في البرنامج المخصص فنعرض جميع المنتجات.
  */
  const billableProductLines =
    hasReadyPackage
      ? productLines.filter(
          (line) => line.isExtra,
        )
      : productLines;

  const getTypeTotal = (...types) => {
    const normalizedTypes =
      types.map((type) =>
        String(type).toLowerCase(),
      );

    return roundMoney(
      billableProductLines
        .filter((line) =>
          normalizedTypes.includes(
            String(
              line.type || "",
            ).toLowerCase(),
          ),
        )
        .reduce(
          (sum, line) =>
            sum + line.total,
          0,
        ),
    );
  };

  return {
    pricingSource,
    travelersCount,
    packageUnitPrice:
      hasReadyPackage
        ? roundMoney(packageUnitPrice)
        : 0,
    packageSubtotal,
    productsSubtotal,
    roomPrice:
      getTypeTotal(
        "room",
        "roomType",
        "hotel",
      ),
    visaPrice:
      getTypeTotal("visa"),
    tripPrice:
      getTypeTotal(
        "trip",
        "ticket",
        "flight",
      ),
    transportPrice:
      getTypeTotal(
        "transport",
        "transfer",
      ),
    subtotal,
    discount,
    taxableAmount,
    taxRate,
    taxAmount,
    pricesIncludeTax,
    totalPrice,
    totalAmount: totalPrice,
    currency: String(
      draft.pricing?.currency ||
      selectedPackage?.pricing?.currency ||
      "SAR",
    ).toUpperCase(),
    breakdown: {
      package: hasReadyPackage
        ? {
            unitPrice:
              roundMoney(
                packageUnitPrice,
              ),
            travelersCount,
            total:
              packageSubtotal,
          }
        : null,
      products: hasReadyPackage
        ? productLines.filter(
            (line) =>
              line.isExtra,
          )
        : productLines,
    },
  };
};

export const buildBookingPaymentFromDraft = (
  draft,
  pricing,
  paymentData = null,
) => {
  const totalAmount =
    Number(pricing?.totalAmount) ||
    Number(pricing?.totalPrice) ||
    Number(pricing?.total) ||
    0;

  const rawPaidAmount = Number(
    paymentData?.paidAmount ??
      draft.payment?.paidAmount ??
      draft.data?.payment?.paidAmount ??
      0,
  );

  const safePaidAmount = Math.max(
    0,
    Math.min(
      Number.isFinite(rawPaidAmount)
        ? rawPaidAmount
        : 0,
      totalAmount,
    ),
  );

  const remainingAmount = Math.max(0, totalAmount - safePaidAmount);

  let paymentStatus = "pending";

  if (safePaidAmount >= totalAmount && totalAmount > 0) {
    paymentStatus = "paid";
  } else if (safePaidAmount > 0) {
    paymentStatus = "partial";
  }

  return {
    paymentMethod: String(
      paymentData?.paymentMethod ||
      draft.payment?.paymentMethod ||
      draft.data?.payment?.paymentMethod ||
      "CASH",
    ).toUpperCase(),

    paymentStatus,
    paidAmount: safePaidAmount,
    remainingAmount,

    transactionId:
      paymentData?.transactionId ||
      draft.payment?.transactionId ||
      draft.data?.payment?.transactionId ||
      "",

    gateway: paymentData?.gateway || "",
    paymentReference: paymentData?.paymentReference || "",
    currency: paymentData?.currency || pricing?.currency || "SAR",
  };
};

// The same selection can occur both in data and in a resolved snapshot.
// Count its identity once, and preserve previously saved mixed drafts without
// permitting new services to be added to them.
const serviceSelectionIds = (draft = {}) => {
  const ids = new Set();
  const add = (domain, value) => { if (value) ids.add(`${domain}:${String(value)}`); };
  const items = draft.data?.selectedProducts || draft.data?.selectedProductsList || [];
  if (Array.isArray(items)) for (const item of items) {
    if (!item || typeof item !== "object") continue;
    add(resolveDomain(item) || "UNKNOWN", productIdOf(item));
  }
  add("ROOM_TYPE", draft.hotel?.roomTypeId);
  if (draft.trip?.external?.offerId) add("FLIGHT_OFFER", draft.trip.external.offerId);
  else add("TRIP_DEPARTURE", draft.trip?.departureId);
  if (draft.vehicleRental?.vehicleRentalId) add("VEHICLE_RENTAL", draft.vehicleRental.vehicleRentalId);
  else add("TRANSPORT_RESOURCE", draft.transport?.transportId);
  const selectedPackage = draft.data?.selectedPackage || {};
  add("UMRAH_PROGRAM", selectedPackage._id || selectedPackage.id || selectedPackage.refId || selectedPackage.programId || draft.program?.programId);
  return ids;
};

export const assertSingleServiceSelection = (draft, previousIds = new Set()) => {
  if (String(draft?.bookingContext || "").toUpperCase() !== "SERVICE") return;
  const nextIds = serviceSelectionIds(draft);
  if (nextIds.size > 1 && (previousIds.size <= 1 || [...nextIds].some((id) => !previousIds.has(id)))) {
    throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "items");
  }
};

export const createDraftBooking = async ({ data = {}, userId, actor = null }) => {
  const normalized = normalizeDraftData(data);
  assertSingleServiceSelection(normalized);
  const salesAttribution = buildSalesAttributionSnapshot({ actor, bookingOwnerUserId: userId });
  normalized.travelers = normalizeAndValidateResponsibleAdults(normalized.travelers);
  await applyAuthoritativeReadyPackageContract(normalized);
  assertUniqueDraftExtraServices(normalized);
  normalized.hotel = await resolveAccommodationSnapshot(normalized);
  if (
    normalized.bookingContext === "SERVICE" &&
    isAccommodationServiceType(normalized.serviceType)
  ) {
    normalized.data = {
      ...normalized.data,
      accommodationPricingPending: true,
    };
  }
  normalized.trip = await resolveDraftTripSnapshot(
    getRequestedDraftTrip(normalized),
    requireDraftCommercialTravelerCount(normalized),
  );
  normalized.vehicleRental = await resolveVehicleRentalSnapshot(normalized);
  if (normalized.vehicleRental) normalized.transport = null;
  await assertDraftVisaInventoryContract({ draft: normalized });
  validateCustomerPhone(normalized.customer?.phone);
  validateHostAssignments({ hosts: normalized.hosts, travelers: normalized.travelers });
  const initialPolicyFields = await applyDraftPolicySnapshots(normalized);

  const draft = await DraftBooking.create({
    bookingContext: normalized.bookingContext,
    serviceType: normalized.serviceType,
    user: userId || null,
    ...(salesAttribution ? { salesAttribution } : {}),

    customer: normalized.customer,
    travelers: normalized.travelers,
    hosts: normalized.hosts,
    program: normalized.program,
    hotel: normalized.hotel,
    trip: normalized.trip,
    transport: normalized.transport,
    vehicleRental: normalized.vehicleRental,
    readyPackageComposition: normalized.readyPackageComposition || [],
    pricing: normalized.pricing,
    cancellationPolicySnapshot: initialPolicyFields.cancellationPolicySnapshot,
    componentCancellationPolicies: initialPolicyFields.componentCancellationPolicies,
    data: normalized.data,

    currentStep: normalized.currentStep,

    status: DRAFT_BOOKING_STATUS.DRAFT,
    expiresAt: buildDraftExpiryDate(24),
  });

  const hasSelection = Boolean(
    normalized.trip?.external ||
    normalized.data?.selectedPackage ||
    normalized.data?.selectedProducts?.length ||
    normalized.data?.selectedProductsList?.length,
  );
  if (hasSelection) {
    draft.pricing = await buildAuthoritativeDraftQuote({ draft });
    if (normalized.data?.accommodationPricingPending) {
      draft.data = {
        ...(draft.data || {}),
        accommodationPricingPending: false,
      };
    }
    await applyDraftPolicySnapshots(draft);
    await draft.save();
  }

  return draft;
};
export const assertDraftHasNoBlockingPayment = async (draftId) => {
  if (await findBlockingPublicPaymentForDraftService({ draftBookingId: draftId })) {
    throw new AppError("DRAFT_PAYMENT_IN_PROGRESS", 409, "draftId");
  }
};

const throwDraftSaveConflict = async (error, draftId, previousPricing) => {
  if (!(error instanceof mongoose.Error.VersionError)) throw error;
  const latest = await DraftBooking.findOne({ _id: draftId, isDeleted: false }).select("pricing priceChangeConsent").lean();
  const consent = latest?.priceChangeConsent;
  if (latest?.pricing && previousPricing && pricingQuoteChanged(previousPricing, latest.pricing) && consent &&
      (!consent.acceptedAt || !consent.acceptedBy || consent.pricingFingerprint !== quoteFingerprint(latest.pricing))) {
    const priceError = new AppError("PRICE_CHANGED", 409, "pricing");
    priceError.quote = latest.pricing;
    throw priceError;
  }
  throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
};

export const updateDraftCartService = async ({ draftId, userId, expectedVersion, items, travelersCount, startDate, endDate, removeComponents = [] }, { flightOfferDependencies = {}, experimentalVisaCart = visaCartTestEnabled() } = {}) => {
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
  if (!Array.isArray(removeComponents) || removeComponents.some((type) => !["ROOM_TYPE", "TRIP_DEPARTURE", "FLIGHT_OFFER"].includes(type)) || new Set(removeComponents).size !== removeComponents.length) throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "removeComponents");
  const visaItem = Array.isArray(items) ? items.find((item) => item?.type === "VISA") : null;
  const guardDraft = await DraftBooking.findOne({ _id: draftId, user: userId, status: DRAFT_BOOKING_STATUS.DRAFT, isDeleted: false, finalBooking: null }).select("data visaCartAdmission __v").lean();
  if (guardDraft && guardDraft.__v !== expectedVersion) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
  const priorAdmission = visaCartAdmissionMatches(guardDraft);
  const rolloutAdmission = visaCartNewAdmissionEnabled(userId);
  if (visaItem && !experimentalVisaCart && !rolloutAdmission && !(priorAdmission && String(guardDraft.visaCartAdmission) === String(visaItem.productId))) throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "items");
  experimentalVisaCart = experimentalVisaCart || rolloutAdmission || priorAdmission;
  const isFlightOffer = (item) => item?.type === "FLIGHT_OFFER";
  if (!Array.isArray(items) || items.length > 50 || items.some((item) => {
    if (!item || !["EXTRA_SERVICE", "ROOM_TYPE", "TRIP_DEPARTURE", "FLIGHT_OFFER", ...(experimentalVisaCart ? ["VISA"] : [])].includes(item.type)) return true;
    if (isFlightOffer(item)) {
      return typeof item.offerId !== "string" ||
        !item.offerId.trim() ||
        item.offerId.length > 300 ||
        !item.expected ||
        typeof item.expected !== "object" ||
        Array.isArray(item.expected) ||
        !String(item.expected.route?.origin || "").trim() ||
        !String(item.expected.route?.destination || "").trim() ||
        !Number.isFinite(Number(item.expected.pricing?.total)) ||
        Number(item.expected.pricing.total) <= 0 ||
        !String(item.expected.pricing?.currency || "").trim() ||
        !Number.isSafeInteger(Number(item.expected.passengers?.total)) ||
        Number(item.expected.passengers.total) < 1;
    }
    return !mongoose.isValidObjectId(item.productId);
  }) || items.filter((item) => item.type === "ROOM_TYPE").length > 1 || items.filter((item) => item.type === "TRIP_DEPARTURE").length > 1 || items.filter((item) => item.type === "VISA").length > 1 || items.filter(isFlightOffer).length > 1 || (items.some((item) => item.type === "VISA") && items.some(isFlightOffer))) {
    throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "items");
  }
  const requestedFlight = items.find(isFlightOffer);
  const selectedProducts = items.filter((item) => item.type === "EXTRA_SERVICE" || item.type === "VISA").map(({ type, productId }) => ({ type: type === "VISA" ? "visa" : "extraService", productId: String(productId) }));
  assertUniqueDraftExtraServices({ data: { selectedProducts } });
  if (!Number.isSafeInteger(travelersCount) || travelersCount < 1) throw new AppError("INVALID_POSITIVE_INTEGER", 400, "travelersCount", { field: "travelersCount" });
  let existingFlight = null;
  if (!requestedFlight && !removeComponents.includes("FLIGHT_OFFER")) {
    const existingDraft = await DraftBooking.findOne({
      _id: draftId,
      user: userId,
      bookingContext: "SERVICE",
      status: DRAFT_BOOKING_STATUS.DRAFT,
      isDeleted: false,
      finalBooking: null,
    }).select("trip.external __v").lean();
    if (existingDraft && existingDraft.__v !== expectedVersion) {
      throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
    }
    existingFlight = existingDraft?.trip?.external || null;
  }
  const flightToPrepare = requestedFlight || (existingFlight?.offerId
    ? {
        offerId: existingFlight.offerId,
        expected: {
          pricing: existingFlight.pricing,
          route: existingFlight.route,
          passengers: existingFlight.passengers,
        },
      }
    : null);
  let preparedFlight = null;
  if (flightToPrepare) {
    preparedFlight = await preparePublicExternalFlightOffer(
      { offerId: flightToPrepare.offerId, expected: flightToPrepare.expected },
      flightOfferDependencies,
    );
    if (preparedFlight.snapshot.passengers.total !== travelersCount) {
      throw new AppError("EXTERNAL_FLIGHT_UNAVAILABLE", 409, "trip.external.passengers");
    }
  }
  const validDate = (value) => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  if ((startDate || endDate) && (!validDate(startDate) || !validDate(endDate) || endDate <= startDate)) throw new AppError("EXTRA_SERVICE_INVENTORY_PERIOD_REQUIRED", 400, "startDate");
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const draft = await DraftBooking.findOne({ _id: draftId, user: userId, status: DRAFT_BOOKING_STATUS.DRAFT, isDeleted: false, finalBooking: null }).session(session);
      if (!draft) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 404, "draftId");
      if (draft.__v !== expectedVersion) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
      const previousServiceIds = String(draft.bookingContext || "").toUpperCase() === "SERVICE" ? serviceSelectionIds(draft) : new Set();
      if (visaItem && !rolloutAdmission && !visaCartTestEnabled() && !(visaCartAdmissionMatches(draft) && String(draft.visaCartAdmission) === String(visaItem.productId)) && !experimentalVisaCart) throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "items");
      if (await findBlockingPublicPaymentForDraftService({ draftBookingId: draft._id, session })) throw new AppError("DRAFT_PAYMENT_IN_PROGRESS", 409, "draftId");
      if (removeComponents.length && await InventoryHold.exists({ draftBooking: draft._id, isActive: true }).session(session)) throw new AppError("DRAFT_PAYMENT_IN_PROGRESS", 409, "draftId");
      const previousProducts = draft.data?.selectedProducts || draft.data?.selectedProductsList || [];
      let externalFlight = draft.bookingContext === "SERVICE" && Boolean(draft.trip?.external?.provider && draft.trip?.external?.offerId);
      let accommodation = draft.bookingContext === "SERVICE" && Boolean(draft.hotel?.roomTypeId) && (isAccommodationServiceType(draft.serviceType) || externalFlight);
      let localTrip = draft.bookingContext === "SERVICE" && (["TRIP", "FLIGHT", "ZIYARAT"].includes(draft.serviceType) || accommodation) && draft.trip?.departureId && draft.trip.source === TRIP_SOURCES.MANUAL && !draft.trip.external;
      const existingSupported = Array.isArray(previousProducts) && previousProducts.every((item) => {
        const type = String(item.category || item.type || "").replace(/[^a-z]/gi, "").toLowerCase();
        return ["extras", "extraservice", "extraservices"].includes(type) || (experimentalVisaCart && ["visa", "visas"].includes(type)) || (accommodation && ["room", "rooms", "roomtype", "roomtypes", "hotel", "hotels"].includes(type) && String(item.roomTypeId || item.refId || item.productId || item._id || "") === String(draft.hotel.roomTypeId)) || (localTrip && ["trip", "trips", "flight", "flights", "ticket", "ziyarat", "ziyarats"].includes(type) && String(item.departureId || item.refId || item.productId || item._id || "") === String(draft.trip.departureId));
      });
      const requestedRoom = items.find((item) => item.type === "ROOM_TYPE");
      const requestedTrip = items.find((item) => item.type === "TRIP_DEPARTURE");
      if ((externalFlight || preparedFlight) && selectedProducts.some((item) => item.type === "visa")) throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "items");
      if (!existingSupported || draft.data?.selectedPackage || draft.program?.programId || (!accommodation && draft.hotel?.roomTypeId) || (draft.trip && !localTrip && !externalFlight) || draft.transport || draft.vehicleRental || draft.bookingContext === "READY_PACKAGE" || (draft.serviceType && draft.serviceType !== "EXTRA_SERVICE" && !accommodation && !localTrip && !externalFlight) || (requestedRoom && accommodation && String(requestedRoom.productId) !== String(draft.hotel.roomTypeId) && !removeComponents.includes("ROOM_TYPE")) || (requestedRoom && !accommodation && !requestedRoom.hotel) || (requestedTrip && (externalFlight || (localTrip && String(requestedTrip.productId) !== String(draft.trip.departureId) && !removeComponents.includes("TRIP_DEPARTURE")))) || (requestedFlight && localTrip) || (requestedFlight && externalFlight && String(requestedFlight.offerId) !== String(draft.trip.external.offerId) && !removeComponents.includes("FLIGHT_OFFER")) || (removeComponents.includes("FLIGHT_OFFER") && !externalFlight) || (removeComponents.includes("TRIP_DEPARTURE") && externalFlight) || (removeComponents.includes("ROOM_TYPE") && !accommodation) || (removeComponents.includes("TRIP_DEPARTURE") && !localTrip) || (removeComponents.includes("ROOM_TYPE") && requestedRoom && !requestedRoom.hotel)) throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "items");
      if (draft.travelers?.length && draft.travelers.length !== travelersCount) throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "travelersCount");
      const previous = draft.pricing?.toObject?.() || draft.pricing || {};
      if (previous.couponCandidate || previous.coupon) throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 409, "couponCode");
      draft.bookingContext = "SERVICE";
      if (removeComponents.includes("ROOM_TYPE")) { draft.hotel = undefined; accommodation = false; }
      if (removeComponents.includes("TRIP_DEPARTURE")) { draft.trip = null; localTrip = false; }
      if (removeComponents.includes("FLIGHT_OFFER")) { draft.trip = null; externalFlight = false; }
      if (removeComponents.length) {
        draft.termsAcceptance = { accepted: false };
        draft.currentStep = "customer_info";
      }
      if (requestedTrip && !localTrip) {
        if (!mongoose.isValidObjectId(requestedTrip.tripId)) throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "items");
        const departure = await TripDeparture.findOne({ _id: requestedTrip.productId, source: TRIP_SOURCES.MANUAL, isActive: true, isDeleted: false }).session(session).lean();
        if (!departure) throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "items");
        draft.trip = await resolveDraftTripSnapshot({ departureId: requestedTrip.productId, tripId: requestedTrip.tripId }, travelersCount, { session });
        if (!accommodation && !requestedRoom) draft.serviceType = "TRIP";
        localTrip = true;
      }
      if (requestedRoom && !accommodation) {
        draft.hotel = await resolveAccommodationSnapshot({ bookingContext: "SERVICE", serviceType: "ACCOMMODATION", hotel: { ...(requestedRoom.hotel || {}), roomTypeId: requestedRoom.productId }, data: { searchCriteria: { travelersCount } } }, { session });
        draft.serviceType = "ACCOMMODATION";
        accommodation = draft.hotel.roomTypeId;
      }
      if (preparedFlight) {
        const preparedCategories = preparedFlight.travelers.map((traveler) => traveler.passengerCategory);
        if (draft.travelers?.length) {
          const currentTravelers = draft.travelers.map((traveler) => traveler.toObject?.() || traveler);
          if (currentTravelers.some((traveler, index) => traveler.passengerCategory && traveler.passengerCategory !== preparedCategories[index])) {
            throw new AppError("EXTERNAL_FLIGHT_PASSENGER_CATEGORY_MISMATCH", 400, "travelers");
          }
          draft.travelers = currentTravelers.map((traveler, index) => ({
            ...traveler,
            passengerCategory: preparedCategories[index],
          }));
        } else {
          draft.travelers = preparedFlight.travelers;
        }
        draft.trip = preparedFlight.trip;
        const currentExpiry = draft.expiresAt ? new Date(draft.expiresAt) : null;
        if (!currentExpiry || preparedFlight.expiresAt < currentExpiry) {
          draft.expiresAt = preparedFlight.expiresAt;
        }
      }
      const activeFlight = preparedFlight?.snapshot || draft.trip?.external;
      if (activeFlight && activeFlight.passengers?.total !== travelersCount) {
        throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "travelersCount");
      }
      if (activeFlight && draft.hotel?.roomTypeId) {
        const hotelGuests = Number(draft.hotel.adults || 0) + Number(draft.hotel.children || 0);
        if (hotelGuests > 0 && hotelGuests !== activeFlight.passengers.total) {
          throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "travelersCount");
        }
      }
      if (preparedFlight || externalFlight) draft.serviceType = "FLIGHT";
      else if (accommodation) draft.serviceType = "ACCOMMODATION";
      else if (localTrip) draft.serviceType = "TRIP";
      else draft.serviceType = "EXTRA_SERVICE";
      const cartProducts = localTrip ? [{ type: "trip", productId: String(draft.trip.departureId) }, ...selectedProducts] : selectedProducts;
      const searchCriteria = draft.data?.searchCriteria || {};
      draft.data = { ...(draft.data || {}), selectedProducts: cartProducts, selectedProductsList: undefined, selectedProductsByCategory: undefined, searchCriteria: { ...searchCriteria, travelersCount, startDate: startDate === undefined ? searchCriteria.startDate || null : startDate || null, endDate: endDate === undefined ? searchCriteria.endDate || null : endDate || null } };
      assertSingleServiceSelection(draft, previousServiceIds);
      draft.visaCartAdmission = visaItem ? visaItem.productId : null;
      if (selectedProducts.some((item) => item.type === "visa")) {
        if (!accommodation || !localTrip) throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "items");
        await assertDraftVisaInventoryContract({ draft, session });
      }
      if (selectedProducts.length || accommodation || localTrip || externalFlight || preparedFlight) {
        const quote = await buildAuthoritativeDraftQuote({ draft, session, experimentalVisaCart, allowMixedCurrencies: true });
        if (quote.lines.some((line) => line.sourceType === "EXTRA_SERVICE" && line.breakdown?.isAlwaysAvailable !== true) && (!startDate || !endDate)) throw new AppError("EXTRA_SERVICE_INVENTORY_PERIOD_REQUIRED", 400, "startDate");
        if (Number(previous.version) !== 2 || pricingQuoteChanged(previous, quote)) {
          draft.priceChangeConsent = { previousPricing: draft.priceChangeConsent?.acceptedAt ? previous : (draft.priceChangeConsent?.previousPricing || previous), pricingFingerprint: quoteFingerprint(quote), pricingVersion: Number(quote.version), total: Number(quote.total), acceptedBy: null, acceptedAt: null };
        }
        draft.pricing = quote;
      } else {
        draft.pricing = {};
        draft.priceChangeConsent = null;
        draft.componentPricingSnapshots = [];
      }
      await applyDraftPolicySnapshots(draft, { session });
      result = await draft.save({ session });
    });
  } catch (error) {
    await throwDraftSaveConflict(error, draftId, null);
  } finally { await session.endSession(); }
  return result;
};

export const setDraftAdminDiscountService = async ({ draftId, discount, reason, req }) => {
  const note = String(reason || discount?.reason || "").trim();
  if (!note) throw new AppError("ADMIN_DISCOUNT_REASON_REQUIRED", 400, "reason");
  let next = null;
  if (discount != null) {
    const type = String(discount.type || "").toUpperCase();
    const value = Number(discount.value);
    if (!["FIXED", "PERCENTAGE"].includes(type) || !Number.isFinite(value) || value <= 0 || (type === "PERCENTAGE" && value > 100)) {
      throw new AppError("ADMIN_DISCOUNT_INVALID", 400, "discount");
    }
    next = { type, value, reason: note };
  }
  const session = await mongoose.startSession();
  let pricing;
  try {
    await session.withTransaction(async () => {
      const draft = await DraftBooking.findOne({ _id: draftId, status: DRAFT_BOOKING_STATUS.DRAFT, finalBooking: null, isDeleted: false }).session(session);
      if (!draft) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 409, "draftId");
      if (await findBlockingPublicPaymentForDraftService({ draftBookingId: draft._id, session })) throw new AppError("DRAFT_PAYMENT_IN_PROGRESS", 409, "draftId");
      const before = draft.draftAdminDiscount?.toObject?.() || null;
      draft.draftAdminDiscount = next;
      const code = draft.pricing?.couponCandidate?.code || draft.pricing?.coupon?.code;
      const coupon = code ? await resolveCouponForDraft({ code, draft, userId: draft.user, session }) : null;
      pricing = await buildAuthoritativeDraftQuote({ draft, coupon, session });
      draft.pricing = pricing;
      await draft.save({ session });
      await createAuditLog({ req, action: next ? (before ? AUDIT_ACTIONS.UPDATE : AUDIT_ACTIONS.CREATE) : AUDIT_ACTIONS.DELETE, entity: AUDIT_ENTITIES.DRAFT_BOOKING, entityId: draft._id, before, after: next, metadata: { operation: "draft_admin_discount", reason: note }, session });
    });
  } catch (error) {
    await throwDraftSaveConflict(error, draftId, null);
  } finally { await session.endSession(); }
  return pricing;
};

export const updateDraftBooking = async ({ draftId, data, userId, req = null, expectedVersion = undefined }, { experimentalVisaCart = visaCartTestEnabled() } = {}) => {
  const draft = await DraftBooking.findOne({
    _id: draftId,
    isDeleted: false,
  });

  if (!draft) {
    throw new AppError("DRAFT_BOOKING_NOT_FOUND", 404);
  }

  if (userId && String(draft.user || "") !== String(userId)) {
    throw new AppError("DRAFT_UPDATE_FORBIDDEN", 403);
  }

  if (draft.status !== DRAFT_BOOKING_STATUS.DRAFT) {
    throw new AppError("DRAFT_STATUS_UPDATE_FORBIDDEN", 400);
  }

  if (expectedVersion !== undefined && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || expectedVersion !== draft.__v)) {
    throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "draftId");
  }

  const previousServiceIds = String(draft.bookingContext || "").toUpperCase() === "SERVICE" ? serviceSelectionIds(draft) : new Set();

  if (
    String(draft.bookingContext || "").toUpperCase() === "SERVICE" &&
    previousServiceIds.size > 0 &&
    data.bookingContext !== undefined &&
    String(data.bookingContext || "").toUpperCase() !== "SERVICE"
  ) {
    throw new AppError("DRAFT_BOOKING_CONTEXT_IMMUTABLE", 409, "bookingContext");
  }

  if (visaCartAdmissionMatches(draft) && (data.hotel !== undefined || data.trip !== undefined || data.bookingContext !== undefined || data.serviceType !== undefined)) {
    throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "items");
  }

  await assertDraftHasNoBlockingPayment(draft._id);


  const previousPricing = draft.pricing?.toObject?.() || draft.pricing || {};
  const previousDocumentPaths = collectDraftDocumentPaths(draft);

  if (data.bookingContext !== undefined) {
    if (
      String(draft.bookingContext || "").toUpperCase() === "READY_PACKAGE" &&
      String(data.bookingContext || "").toUpperCase() !== "READY_PACKAGE"
    ) {
      throw new AppError("DRAFT_BOOKING_CONTEXT_IMMUTABLE", 409, "bookingContext");
    }
    draft.bookingContext = data.bookingContext;
  }

  if (data.serviceType !== undefined) {
    draft.serviceType = normalizeServiceType(data.serviceType || "");
  }

  if (data.customer) {
    validateCustomerPhone(data.customer.phone);

    draft.customer = {
      ...draft.customer,
      ...data.customer,
    };
  }

  const nextTravelers = normalizeAndValidateResponsibleAdults(Array.isArray(data.travelers)
    ? data.travelers.map((traveler) => ({
        ...traveler,
        travelerId: String(traveler.travelerId || traveler._id || new mongoose.Types.ObjectId()),
      }))
    : draft.travelers);
  const nextHosts = Array.isArray(data.hosts) ? data.hosts : draft.hosts;
  validateHostAssignments({ hosts: nextHosts, travelers: nextTravelers });

  const requiresVisaDocuments = draft.serviceType === "VISA" || Boolean(selectedVisaOf(draft)) || Boolean(selectedVisaOf({ data: data.data })) || (draft.readyPackageComposition || []).some((item) => item.componentType === "VISA");
  const requiresUmrahDocuments =
    draft.bookingContext !== "SERVICE" ||
    requiresVisaDocuments;

  if (
    requiresUmrahDocuments &&
    ["review", "payment", "success"].includes(data.currentStep)
  ) {
    validateRequiredDraftDocuments({ hosts: nextHosts, travelers: nextTravelers, requireVisaPhoto: requiresVisaDocuments });
  }

  if (Array.isArray(data.travelers)) {
    const identities = new Set();
    for (const traveler of nextTravelers) {
      const type = String(traveler.documentType || "PASSPORT").trim().toUpperCase();
      const number = String(traveler.documentNumber || traveler.passportNumber || "").trim().toUpperCase();
      if (!number) continue;
      const identity = `${type}:${number}`;
      if (identities.has(identity)) throw new AppError("DUPLICATE_TRAVELER_DOCUMENT", 400, "travelers");
      identities.add(identity);
    }
    draft.travelers = nextTravelers;
  }

  const urls = [...collectDraftDocumentPaths({ travelers: nextTravelers, hosts: nextHosts })];
  if (urls.length) {
    const documentIds = urls.map((url) => String(url).match(/\/private-files\/draft-documents\/([a-f\d]{24})$/i)?.[1]);
    if (documentIds.some((id) => !id)) throw new AppError("INVALID_DRAFT_DOCUMENT_REFERENCE", 400, "documents");
    const ownedCount = await PrivateDocument.countDocuments({
      _id: { $in: documentIds }, ownerType: "DRAFT_BOOKING", ownerId: draft._id,
    });
    if (ownedCount !== new Set(documentIds).size) throw new AppError("INVALID_DRAFT_DOCUMENT_REFERENCE", 400, "documents");
  }

  if (Array.isArray(data.hosts)) draft.hosts = nextHosts;

  if (data.program !== undefined) {
    draft.program = data.program;
  }

  if (data.hotel !== undefined) {
    draft.hotel = data.hotel;
  }

  const hasSelectedTripUpdate = Boolean(
    data.data &&
    (Object.hasOwn(data.data, "selectedProducts") ||
      Object.hasOwn(data.data, "selectedProductsList")),
  );
  if (
    draft.bookingContext !== "READY_PACKAGE" &&
    (data.trip !== undefined || hasSelectedTripUpdate)
  ) {
    draft.trip = await resolveDraftTripSnapshot(
      getRequestedDraftTrip(data),
      requireDraftCommercialTravelerCount({ ...draft.toObject(), data: { ...(draft.data || {}), ...(data.data || {}) } }),
    );
  }

  if (data.transport !== undefined) {
    draft.transport = data.transport;
  }

  if (data.currentStep) {
    draft.currentStep = data.currentStep;
  }

  if (data.data) {
    draft.data = {
      ...(draft.data || {}),
      ...data.data,
    };
  }
  assertSingleServiceSelection(draft, previousServiceIds);
  if (draft.visaCartAdmission && !visaCartAdmissionMatches(draft)) throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "items");

  if (["review", "payment", "success"].includes(data.currentStep)) validateDraftBeneficiaries(draft);

  await applyAuthoritativeReadyPackageContract(draft);
  if (draft.bookingContext === "READY_PACKAGE") {
    draft.trip = await resolveDraftTripSnapshot(
      getRequestedDraftTrip(draft),
      requireDraftCommercialTravelerCount(draft),
    );
  }

  if (data.data !== undefined || data.program !== undefined || data.travelers !== undefined) {
    draft.vehicleRental = await resolveVehicleRentalSnapshot(draft);
    if (draft.vehicleRental) draft.transport = null;
  }

  const externalFlightWithHotel =
    draft.bookingContext === "SERVICE" &&
    draft.serviceType === "FLIGHT" &&
    Boolean(draft.trip?.external?.offerId && draft.hotel?.roomTypeId);
  if (
    draft.bookingContext === "SERVICE" &&
    (isAccommodationServiceType(draft.serviceType) || externalFlightWithHotel) &&
    (data.hotel !== undefined || data.data !== undefined || data.serviceType !== undefined)
  ) {
    draft.hotel = await resolveAccommodationSnapshot({
      bookingContext: draft.bookingContext,
      serviceType: externalFlightWithHotel ? "ACCOMMODATION" : draft.serviceType,
      hotel: data.hotel !== undefined ? data.hotel : draft.hotel?.toObject?.() || draft.hotel,
      data: draft.data,
    });
    draft.data = {
      ...(draft.data || {}),
      accommodationPricingPending: true,
    };
  }

  await assertDraftVisaInventoryContract({ draft });

  const hasSelection = Boolean(
    draft.trip?.external ||
    draft.data?.selectedPackage ||
    draft.data?.selectedProducts?.length ||
    draft.data?.selectedProductsList?.length ||
    (isAccommodationServiceType(draft.serviceType) && draft.hotel?.roomTypeId),
  );
  if (hasSelection) {
    const couponCode = draft.pricing?.couponCandidate?.code || draft.pricing?.coupon?.code;
    const coupon = couponCode
      ? await resolveCouponForDraft({ code: couponCode, draft, userId })
      : null;
    const quote = await buildAuthoritativeDraftQuote({ draft, coupon, experimentalVisaCart, allowMixedCurrencies: true });
    if (Number(previousPricing.version) !== 2 || pricingQuoteChanged(previousPricing, quote)) {
      draft.priceChangeConsent = {
        previousPricing: draft.priceChangeConsent?.acceptedAt ? previousPricing : (draft.priceChangeConsent?.previousPricing || previousPricing),
        pricingFingerprint: quoteFingerprint(quote),
        pricingVersion: Number(quote.version),
        total: Number(quote.total),
        acceptedBy: null,
        acceptedAt: null,
      };
    }
    draft.pricing = quote;
    if (
      draft.bookingContext === "SERVICE" &&
      (isAccommodationServiceType(draft.serviceType) || externalFlightWithHotel)
    ) {
      draft.data = {
        ...(draft.data || {}),
        accommodationPricingPending: false,
      };
    }
  }

  const currentDocumentPaths = collectDraftDocumentPaths(draft);
  const removedDocumentPaths = getRemovedDraftDocumentPaths({
    previousPaths: previousDocumentPaths,
    currentPaths: currentDocumentPaths,
  });

  await applyDraftPolicySnapshots(draft);
  try {
    await draft.save();
  } catch (error) {
    await throwDraftSaveConflict(error, draft._id, previousPricing);
  }

  await cleanupRemovedDraftDocuments(removedDocumentPaths);
  await Promise.allSettled(removedDocumentPaths.map((reference) => createAuditLog({
    req,
    action: AUDIT_ACTIONS.TRAVELER_DOCUMENT_DELETED,
    entity: AUDIT_ENTITIES.DRAFT_BOOKING,
    entityId: draft._id,
    metadata: {
      documentId: String(reference).match(/\/private-files\/draft-documents\/([a-f\d]{24})$/i)?.[1] || "legacy",
    },
  })));

  return draft;
};

export const createDraftPaymentCurrencyQuoteService = async ({ draftId, userId, expectedVersion, paymentCurrency }, { experimentalVisaCart = visaCartTestEnabled() } = {}) => {
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "expectedVersion");
  await assertDraftHasNoBlockingPayment(draftId);
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const draft = await DraftBooking.findOne({ _id: draftId, user: userId, status: DRAFT_BOOKING_STATUS.DRAFT, isDeleted: false }).session(session);
      if (!draft) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 404, "draftId");
      if (draft.__v !== expectedVersion) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "expectedVersion");
      const originalFingerprint = quoteFingerprint(draft.pricing);
      const consent = draft.priceChangeConsent;
      if (consent && (!consent.acceptedAt || !consent.acceptedBy || consent.pricingFingerprint !== originalFingerprint)) throw new AppError("PRICE_CHANGED", 409, "pricing");
      const couponCode = draft.pricing?.couponCandidate?.code || draft.pricing?.coupon?.code;
      const coupon = couponCode ? await resolveCouponForDraft({ code: couponCode, draft, userId, session }) : null;
      const authoritative = await buildAuthoritativeDraftQuote({ draft, coupon, session, experimentalVisaCart, allowMixedCurrencies: true });
      if (quoteFingerprint(authoritative) !== originalFingerprint) throw new AppError("PRICE_CHANGED", 409, "pricing");
      const settings = await PaymentCurrencySettings.findById("global").session(session).lean() || { enabledCurrencies: ["SAR"], exchangeRates: [] };
      const issuedAt = new Date();
      const calculated = calculatePaymentCurrencyQuote({ pricing: draft.pricing, paymentCurrency, settings, now: issuedAt });
      const snapshot = { ...calculated, pricingVersion: Number(draft.pricing.version), draftVersion: expectedVersion + 1, issuedAt };
      snapshot.fingerprint = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
      result = await DraftBooking.findOneAndUpdate({ _id: draft._id, user: userId, status: DRAFT_BOOKING_STATUS.DRAFT, __v: expectedVersion }, { $set: { paymentCurrencyQuote: snapshot }, $inc: { __v: 1 } }, { new: true, session, runValidators: true });
      if (!result) throw new AppError("DRAFT_CONCURRENT_UPDATE", 409, "expectedVersion");
    });
  } finally { await session.endSession(); }
  return result;
};

export const acceptDraftPaymentCurrencyQuoteService = async ({ draftId, userId, expectedVersion, fingerprint, accepted }, { experimentalVisaCart = visaCartTestEnabled() } = {}) => {
  if (accepted !== true || typeof fingerprint !== "string" || !Number.isSafeInteger(expectedVersion)) throw new AppError("PRICE_CHANGED", 409, "paymentCurrencyQuote");
  await assertDraftHasNoBlockingPayment(draftId);
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const draft = await DraftBooking.findOne({ _id: draftId, user: userId, status: DRAFT_BOOKING_STATUS.DRAFT, isDeleted: false }).session(session);
      if (!draft) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 404, "draftId");
      const fx = draft.paymentCurrencyQuote;
      if (draft.__v !== expectedVersion || !fx || fx.draftVersion !== expectedVersion || fx.fingerprint !== fingerprint || fx.validUntil <= new Date() || fx.pricingFingerprint !== quoteFingerprint(draft.pricing) || fx.pricingVersion !== Number(draft.pricing.version)) throw new AppError("PRICE_CHANGED", 409, "paymentCurrencyQuote");
      const consent = draft.priceChangeConsent;
      if (consent && (!consent.acceptedAt || !consent.acceptedBy || consent.pricingFingerprint !== fx.pricingFingerprint)) throw new AppError("PRICE_CHANGED", 409, "pricing");
      const couponCode = draft.pricing?.couponCandidate?.code || draft.pricing?.coupon?.code;
      const coupon = couponCode ? await resolveCouponForDraft({ code: couponCode, draft, userId, session }) : null;
      const authoritative = await buildAuthoritativeDraftQuote({ draft, coupon, session, experimentalVisaCart, allowMixedCurrencies: true });
      if (quoteFingerprint(authoritative) !== fx.pricingFingerprint) throw new AppError("PRICE_CHANGED", 409, "pricing");
      result = await DraftBooking.findOneAndUpdate({ _id: draft._id, user: userId, status: DRAFT_BOOKING_STATUS.DRAFT, __v: expectedVersion, "paymentCurrencyQuote.fingerprint": fingerprint, "paymentCurrencyQuote.validUntil": { $gt: new Date() } }, { $set: { "paymentCurrencyQuote.acceptedBy": userId, "paymentCurrencyQuote.acceptedAt": new Date(), "paymentCurrencyQuote.draftVersion": expectedVersion + 1 }, $inc: { __v: 1 } }, { new: true, session });
      if (!result) throw new AppError("PRICE_CHANGED", 409, "paymentCurrencyQuote");
    });
  } finally { await session.endSession(); }
  return result;
};

export const acceptDraftPriceChangeService = async ({ draftId, userId, accepted, pricingFingerprint }, { experimentalVisaCart = visaCartTestEnabled() } = {}) => {
  if (accepted !== true || typeof pricingFingerprint !== "string") throw new AppError("PRICE_CHANGED", 409, "pricing");
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const draft = await DraftBooking.findOne({ _id: draftId, user: userId, status: DRAFT_BOOKING_STATUS.DRAFT, isDeleted: false }).session(session);
      if (!draft) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 404, "draftId");
      const consent = draft.priceChangeConsent;
      if (!consent || consent.pricingFingerprint !== pricingFingerprint || quoteFingerprint(draft.pricing) !== pricingFingerprint) {
        throw new AppError("PRICE_CHANGED", 409, "pricing");
      }
      const couponCode = draft.pricing?.couponCandidate?.code || draft.pricing?.coupon?.code;
      const coupon = couponCode ? await resolveCouponForDraft({ code: couponCode, draft, userId, session }) : null;
      const quote = await buildAuthoritativeDraftQuote({ draft, coupon, session, experimentalVisaCart, allowMixedCurrencies: true });
      if (quoteFingerprint(quote) !== pricingFingerprint || Number(consent.pricingVersion) !== Number(quote.version) || Number(consent.total) !== Number(quote.total)) {
        const error = new AppError("PRICE_CHANGED", 409, "pricing");
        error.quote = quote;
        throw error;
      }
      result = await DraftBooking.findOneAndUpdate(
        { _id: draft._id, user: userId, status: DRAFT_BOOKING_STATUS.DRAFT, __v: draft.__v, "priceChangeConsent.pricingFingerprint": pricingFingerprint },
        { $set: { "priceChangeConsent.acceptedBy": userId, "priceChangeConsent.acceptedAt": new Date() }, $inc: { __v: 1 } },
        { new: true, session },
      );
      if (!result) throw new AppError("PRICE_CHANGED", 409, "pricing");
    });
  } finally { await session.endSession(); }
  return result;
};

export const resumeDraftBookingService = async ({ draftId, userId }, { experimentalVisaCart = visaCartTestEnabled() } = {}) => {
  const draft = await DraftBooking.findOne({ _id: draftId, user: userId, isDeleted: false, status: DRAFT_BOOKING_STATUS.DRAFT });
  if (!draft) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 404, "draftId");
  await assertDraftHasNoBlockingPayment(draft._id);
  if (draft.bookingContext === "SERVICE" && draft.hotel?.roomTypeId && (isAccommodationServiceType(draft.serviceType) || (draft.serviceType === "FLIGHT" && draft.trip?.external?.offerId))) {
    await assertAccommodationSelectionAvailable(draft.hotel);
  }
  return updateDraftBooking({ draftId, userId, data: {} }, { experimentalVisaCart });
};

export const acceptDraftTermsService = async ({
  draftId,
  userId,
  locale = "ar",
  accepted = false,
  termsVersion = "",
  privacyVersion = "",
  cancellationPolicyVersions = [],
  req = null,
}) => {
  if (accepted !== true) throw new AppError("TERMS_ACCEPTANCE_REQUIRED", 400, "accepted");
  const draft = await DraftBooking.findOne({
    _id: draftId,
    user: userId,
    status: DRAFT_BOOKING_STATUS.DRAFT,
    isDeleted: false,
  });
  if (!draft) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 404, "draftId");

  await applyDraftPolicySnapshots(draft);
  const policyVersions = await getApplicablePolicyVersions(draft);
  const policyContract = await buildPublicPolicyContract(draft);
  const legalDocumentVersions = policyContract.acceptanceVersions.legalDocuments;
  const termsDocument = policyContract.legalDocuments.terms;
  const privacyDocument = policyContract.legalDocuments.privacy;
  const displayedPolicyVersions = [...cancellationPolicyVersions].sort();
  if (
    termsVersion !== termsDocument?.version ||
    privacyVersion !== privacyDocument?.version ||
    JSON.stringify(displayedPolicyVersions) !== JSON.stringify(policyVersions)
  ) {
    throw new AppError("TERMS_ACCEPTANCE_STALE", 409, "termsAcceptance");
  }
  const normalizedLocale = locale === "en" ? "en" : "ar";
  const wasAccepted = Boolean(draft.termsAcceptance?.acceptedAt);
  draft.termsAcceptance = {
    accepted: true,
    acceptedAt: new Date(),
    termsVersion: termsDocument?.version || "",
    privacyVersion: privacyDocument?.version || "",
    cancellationPolicyVersions: policyVersions,
    legalDocumentVersions,
    locale: normalizedLocale,
    evidenceHash: buildAcceptanceEvidenceHash({
      draftId: draft._id,
      userId: draft.user,
      locale: normalizedLocale,
      policyVersions,
      legalDocumentVersions,
    }),
    ipAddress: String(req?.ip || "").slice(0, 128),
    userAgent: String(req?.get?.("user-agent") || "").slice(0, 512),
  };
  // Accepting legal terms alone does not change the agreed price. Carry the
  // quote version across this optimistic-concurrency write only when the
  // snapshot was current beforehand; all other draft edits still invalidate it.
  if (draft.paymentCurrencyQuote?.draftVersion === draft.__v &&
      draft.paymentCurrencyQuote.pricingFingerprint === quoteFingerprint(draft.pricing) &&
      draft.paymentCurrencyQuote.validUntil > new Date()) {
    draft.paymentCurrencyQuote.draftVersion = draft.__v + 1;
  }
  try {
    await draft.save();
  } catch (error) {
    await throwDraftSaveConflict(error, draft._id, draft.pricing);
  }
  await createAuditLog({
    req,
    action: wasAccepted ? AUDIT_ACTIONS.TERMS_REACCEPTED : AUDIT_ACTIONS.TERMS_ACCEPTED,
    entity: AUDIT_ENTITIES.DRAFT_BOOKING,
    entityId: draft._id,
    metadata: {
      termsVersion: draft.termsAcceptance.termsVersion,
      privacyVersion: draft.termsAcceptance.privacyVersion,
      cancellationPolicyVersions: policyVersions,
      legalDocumentVersions,
      evidenceHash: draft.termsAcceptance.evidenceHash,
    },
  });
  return { draft, policyContract };
};

export const applyDraftCouponService = async ({ draftId, code, userId }) => {
  const draft = await DraftBooking.findOne({
    _id: draftId,
    user: userId,
    status: DRAFT_BOOKING_STATUS.DRAFT,
    isDeleted: false,
  });
  if (!draft) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 404, "draftId");
  await assertDraftHasNoBlockingPayment(draft._id);
  const previousPricing = draft.pricing?.toObject?.() || draft.pricing;
  try {
    return await applyCouponToDraft({ draft, code, userId });
  } catch (error) {
    return throwDraftSaveConflict(error, draft._id, previousPricing);
  }
};

export const removeDraftCouponService = async ({ draftId, userId }) => {
  const draft = await DraftBooking.findOne({
    _id: draftId,
    user: userId,
    status: DRAFT_BOOKING_STATUS.DRAFT,
    isDeleted: false,
  });
  if (!draft) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 404, "draftId");
  await assertDraftHasNoBlockingPayment(draft._id);
  const previousPricing = draft.pricing?.toObject?.() || draft.pricing;
  try {
    return await removeCouponFromDraft({ draft });
  } catch (error) {
    return throwDraftSaveConflict(error, draft._id, previousPricing);
  }
};

export const getDraftBookingById = async ({ draftId, userId }) => {
  const draft = await DraftBooking.findOne({
    _id: draftId,
    user: userId,
    isDeleted: false,
  })
    .populate("user", "name email role")
    .populate("finalBooking");

  if (!draft) throw new AppError("DRAFT_BOOKING_UNAVAILABLE", 404, "draftId");

  return draft;
};

/*
=====================================================
Draft Payment Review Status
=====================================================
*/

export const markDraftPendingPaymentReviewService = async ({ draftId }) => {
  const draft = await DraftBooking.findOne({
    _id: draftId,
    isDeleted: false,
    status: {
      $in: [
        DRAFT_BOOKING_STATUS.DRAFT,
        DRAFT_BOOKING_STATUS.PENDING_REVIEW,
      ],
    },
  });

  if (!draft) {
    throw new Error("Draft booking is not available for payment review");
  }

  draft.status = DRAFT_BOOKING_STATUS.PENDING_REVIEW;
  draft.currentStep = "payment";
  draft.expiresAt = null;
  await draft.save();

  return draft;
};

export const restoreDraftAfterPaymentRejectionService = async ({ draftId, session = null }) => {
  const draft = await DraftBooking.findOne({
    _id: draftId,
    isDeleted: false,
    status: DRAFT_BOOKING_STATUS.PENDING_REVIEW,
  }).session(session);

  if (!draft) return null;

  draft.status = DRAFT_BOOKING_STATUS.DRAFT;
  draft.currentStep = "payment";
  draft.expiresAt = buildDraftExpiryDate(24);
  await draft.save(session ? { session } : undefined);

  return draft;
};

export const buildMyDraftListPipeline = ({ filter, status, skip, limit }) => [
  { $match: filter },
  {
    $lookup: {
      from: PaymentTransaction.collection.name,
      let: { draftId: "$_id" },
      pipeline: [
        {
          $match: {
            $expr: { $eq: ["$draftBooking", "$$draftId"] },
            status: {
              $in: [
                PAYMENT_TRANSACTION_STATUSES.PENDING_VERIFICATION,
                PAYMENT_TRANSACTION_STATUSES.PENDING_REVIEW,
              ],
            },
            isDeleted: { $ne: true },
          },
        },
        { $sort: { updatedAt: -1, _id: -1 } },
        { $limit: 1 },
        {
          $project: {
            status: 1,
            methodCode: 1,
            paymentReference: 1,
          },
        },
      ],
      as: "reviewTransactions",
    },
  },
  {
    $set: {
      reviewTransaction: { $arrayElemAt: ["$reviewTransactions", 0] },
    },
  },
  {
    $match: status === DRAFT_BOOKING_STATUS.PENDING_REVIEW
      ? {
          $or: [
            { status: DRAFT_BOOKING_STATUS.PENDING_REVIEW },
            { reviewTransaction: { $ne: null } },
          ],
        }
      : {
          status: DRAFT_BOOKING_STATUS.DRAFT,
          reviewTransaction: null,
        },
  },
  {
    $facet: {
      items: [
        { $sort: { createdAt: -1, _id: -1 } },
        { $skip: skip },
        { $limit: limit },
        {
          $project: {
            _id: 1,
            status: 1,
            currentStep: 1,
            bookingContext: 1,
            serviceType: 1,
            "customer.name": 1,
            "program.nameAr": 1,
            "program.nameEn": 1,
            "pricing.total": 1,
            "pricing.currency": 1,
            finalBooking: 1,
            expiresAt: 1,
            createdAt: 1,
            updatedAt: 1,
            reviewTransaction: 1,
            travelersCount: {
              $size: { $ifNull: ["$travelers", []] },
            },
          },
        },
      ],
      total: [{ $count: "count" }],
    },
  },
  {
    $project: {
      items: 1,
      total: { $ifNull: [{ $arrayElemAt: ["$total.count", 0] }, 0] },
    },
  },
];

export const serializeDraftListItem = (draft = {}, reviewTransaction = null) => ({
  _id: draft._id,
  status: reviewTransaction
    ? DRAFT_BOOKING_STATUS.PENDING_REVIEW
    : draft.status,
  currentStep: draft.currentStep || "",
  bookingContext: draft.bookingContext || "",
  serviceType: draft.serviceType || "",
  customer: { name: draft.customer?.name || "" },
  program: {
    nameAr: draft.program?.nameAr || "",
    nameEn: draft.program?.nameEn || "",
  },
  pricing: {
    total: Number(draft.pricing?.total) || 0,
    currency: draft.pricing?.currency || "SAR",
  },
  travelersCount: Number(draft.travelersCount) || 0,
  finalBooking: draft.finalBooking || null,
  expiresAt: draft.expiresAt || null,
  createdAt: draft.createdAt,
  updatedAt: draft.updatedAt,
  ...(reviewTransaction ? {
    paymentTransactionId: reviewTransaction._id,
    paymentStatus: String(reviewTransaction.status || "").toUpperCase(),
    paymentMethodCode: reviewTransaction.methodCode || "",
    paymentReference: reviewTransaction.paymentReference || "",
  } : {}),
});

export const getMyDraftBookings = async ({
  userId,
  page = 1,
  limit = 10,
  status = DRAFT_BOOKING_STATUS.DRAFT,
}) => {
  const pagination = buildPagination({ page, limit });

  const filter = {
    user: userId,
    isDeleted: false,
  };
  const [result = { items: [], total: 0 }] = await DraftBooking.aggregate(
    buildMyDraftListPipeline({
      filter,
      status,
      skip: pagination.skip,
      limit: pagination.limit,
    }),
  );

  return {
    items: result.items.map((draft) =>
      serializeDraftListItem(draft, draft.reviewTransaction)),
    total: result.total,
    page: pagination.page,
    pages: Math.ceil(result.total / pagination.limit),
    limit: pagination.limit,
  };
};

export const getAllDraftBookings = async ({ page = 1, limit = 10, status }) => {
  const pagination = buildPagination({ page, limit });

  const filter = {
    isDeleted: false,
  };

  if (status) {
    filter.status = status;
  }

  const [items, total] = await Promise.all([
    DraftBooking.find(filter)
      .select("_id user status currentStep bookingContext serviceType customer.name program.nameAr program.nameEn pricing draftAdminDiscount finalBooking expiresAt createdAt updatedAt")
      .populate("user", "name email role")
      .populate("finalBooking")
      .sort({ createdAt: -1 })
      .skip(pagination.skip)
      .limit(pagination.limit),

    DraftBooking.countDocuments(filter),
  ]);

  return {
    items: await Promise.all(items.map(async (item) => ({ ...item.toObject(), paymentBlocked: Boolean(await findBlockingPublicPaymentForDraftService({ draftBookingId: item._id })) }))),
    total,
    page: pagination.page,
    pages: Math.ceil(total / pagination.limit),
    limit: pagination.limit,
  };
};

export const createCancelDraftBookingService = ({
  findDraft = (filter) => DraftBooking.findOne(filter),
  cleanup = cleanupDraftTerminalResources,
} = {}) => async ({ draftId, userId, req = null }) => {
  const draft = await findDraft({
    _id: draftId,
    user: userId,
    isDeleted: false,
  });

  if (!draft) {
    throw new Error("Draft booking not found");
  }

  if (![DRAFT_BOOKING_STATUS.DRAFT, DRAFT_BOOKING_STATUS.CANCELLED].includes(draft.status)) {
    throw new Error("Only draft bookings can be cancelled");
  }

  await cleanup({
    draftId: draft._id,
    reason: "draft_cancelled",
    req,
  });

  if (draft.status === DRAFT_BOOKING_STATUS.DRAFT) {
    draft.status = DRAFT_BOOKING_STATUS.CANCELLED;
    await draft.save();
  }

  return draft;
};

export const cancelDraftBooking = createCancelDraftBookingService();

// ============
const createPaymentTransactionFromDraft = async ({
  draft,
  booking,
  payment,
  userId,
  paymentData = null,
  session = null,
}) => {
  const paidAmount = Number(
    payment?.paidAmount || 0,
  );

  if (
    !Number.isFinite(paidAmount) ||
    paidAmount <= 0
  ) {
    return null;
  }

  /*
  =====================================================
  معاملة موجودة مسبقًا من Checkout أو Bank Transfer
  =====================================================

  لا نحدث MongoDB مباشرة هنا.
  يتم ربط الحجز من خلال PaymentTransaction Layer فقط.
  */

  if (paymentData?.paymentTransactionId) {
    const transaction =
      await findPaymentTransactionService({
        transactionId:
          paymentData.paymentTransactionId,
        session,
      });

    await attachBookingToPaymentTransactionService({
      transactionId: transaction._id,
      bookingId: booking._id,
      updatedBy:
        userId || booking.user || draft.user || null,
      source:
        PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
      message:
        "Booking attached during draft conversion",
      session,
    });

    return findPaymentTransactionService({
      transactionId: transaction._id,
      session,
    });
  }

  /*
  =====================================================
  دفعة إدارية أو يدوية بدون معاملة سابقة
  =====================================================

  يتم إنشاؤها عبر الخدمة المركزية ولا يتم استخدام
  PaymentTransaction.create() داخل Draft Service.
  */

  return createPaymentTransactionService({
    draftBooking: draft._id,
    booking: booking._id,
    user:
      booking.user || draft.user || userId || null,
    paymentMethodCode:
      paymentData?.paymentMethod ||
      payment?.paymentMethod ||
      "CASH",
    providerCode:
      paymentData?.gateway ||
      payment?.gateway ||
      "",
    amount: paidAmount,
    currency:
      paymentData?.currency ||
      payment?.currency ||
      booking.pricing?.currency ||
      draft.pricing?.currency ||
      "SAR",
    status:
      PAYMENT_TRANSACTION_STATUSES.SUCCESS,
    paymentReference:
      paymentData?.paymentReference ||
      payment?.paymentReference ||
      "",
    createdBy:
      userId || booking.user || draft.user || null,
    reuseExisting: true,
    eventSource:
      PAYMENT_TRANSACTION_EVENT_SOURCES.SYSTEM,
    session,
  });
};
// =======================

const convertDraftToBookingInSession = async ({
  draftId,
  userId,
  req = null,
  paymentData = null,
  inventoryHoldId = null,
  allowExpiredInventoryHold = false,
  externalFlightOrderSnapshot = null,
  session,
}) => {
  /*
  =====================================================
  1) جلب المسودة والتحقق منها
  =====================================================
  */

  const draft = await DraftBooking.findOne({
    _id: draftId,
    isDeleted: false,
  }).session(session);

  if (!draft) {
    throw new Error("Draft booking not found");
  }

  /*
  تكرار Webhook أو Callback لا ينشئ حجزًا جديدًا.
  إذا اكتمل التحويل سابقًا نعيد الحجز الموجود.
  */
  if (
    draft.status === DRAFT_BOOKING_STATUS.COMPLETED &&
    draft.finalBooking
  ) {
    const existingBooking =
      await Booking.findOne({
        _id: draft.finalBooking,
        isDeleted: false,
      }).session(session);

    if (existingBooking) {
      if (inventoryHoldId) {
        if (!paymentData?.paymentTransactionId) {
          throw new AppError(
            "PAYMENT_REQUIRED_FOR_HOLD_CONVERSION",
            400,
            "paymentTransaction",
          );
        }
        const existingHold = await getInventoryHoldForCommitService({
          holdId: inventoryHoldId,
          draftBooking: draft._id,
          paymentTransaction: paymentData?.paymentTransactionId,
          allowExpired: allowExpiredInventoryHold,
          session,
        });
        await commitInventoryHoldService({
          holdId: existingHold._id,
          allowExpired: allowExpiredInventoryHold,
          session,
        });
      }

      const existingPaymentTransaction =
        paymentData?.paymentTransactionId
          ? await findPaymentTransactionService({
              transactionId:
                paymentData.paymentTransactionId,
              session,
            })
          : null;

      // Recovery or a repeated callback may arrive after the booking was
      // committed but before coupon consumption completed. The coupon update
      // is itself idempotent, so retrying it here closes that narrow window
      // without incrementing usage twice.
      if (existingPaymentTransaction && draft.pricing?.coupon?.couponId) {
        await consumeDraftCoupon({
          draft,
          userId: existingBooking.user || draft.user || userId,
          paymentTransactionId: existingPaymentTransaction._id,
          bookingId: existingBooking._id,
          session,
        });
      }

      return {
        draft,
        booking: existingBooking,
        paymentTransaction:
          existingPaymentTransaction,
        inventoryReservations: [],
        voucher: null,
        reused: true,
      };
    }
  }

  // Mixed selling currencies require a single, specifically evidenced FX payment.
  if (draft.pricing?.currencyTotals?.length > 1 && !paymentData?.paymentTransactionId) {
    throw new AppError("PRICING_CURRENCY_MISMATCH", 409, "pricing.currencyTotals");
  }

  if (
    ![
      DRAFT_BOOKING_STATUS.DRAFT,
      DRAFT_BOOKING_STATUS.PENDING_REVIEW,
    ].includes(draft.status)
  ) {
    throw new Error("Only draft bookings can be converted");
  }

  if (!draft.user && !userId) {
    throw new Error("User is required to convert draft booking");
  }

  if (draftRequiresTravelers(draft) && !draft.travelers?.length) {
    throw new AppError(
      "BOOKING_TRAVELER_REQUIRED",
      400,
      "travelers",
    );
  }
  validateDraftBeneficiaries(draft);

  const interruptedBooking = await Booking.findOne({
    sourceDraft: draft._id,
    isDeleted: false,
  }).session(session);
  if (interruptedBooking && !draft.finalBooking) {
    await handoffDraftDocumentsToBooking({
      draft,
      booking: interruptedBooking,
      session,
    });
    draft.status = DRAFT_BOOKING_STATUS.COMPLETED;
    draft.finalBooking = interruptedBooking._id;
    draft.currentStep = "success";
    await draft.save({ session });
    return { draft, booking: interruptedBooking, paymentTransaction: null, inventoryReservations: [], voucher: null, reused: true };
  }

  draft.travelers = normalizeAndValidateResponsibleAdults(draft.travelers);
  validateHostAssignments({ hosts: draft.hosts, travelers: draft.travelers });
  const requiresVisaDocuments = draft.serviceType === "VISA" || Boolean(selectedVisaOf(draft)) || (draft.readyPackageComposition || []).some((item) => item.componentType === "VISA");
  const requiresUmrahDocuments =
    draft.bookingContext !== "SERVICE" ||
    requiresVisaDocuments;
  if (requiresUmrahDocuments) {
    validateRequiredDraftDocuments({ hosts: draft.hosts, travelers: draft.travelers, requireVisaPhoto: requiresVisaDocuments });
  }

  let inventoryHold = null;
  if (inventoryHoldId) {
    if (!paymentData?.paymentTransactionId) {
      throw new AppError(
        "PAYMENT_REQUIRED_FOR_HOLD_CONVERSION",
        400,
        "paymentTransaction",
      );
    }

    inventoryHold = await getInventoryHoldForCommitService({
      holdId: inventoryHoldId,
      draftBooking: draft._id,
      paymentTransaction: paymentData.paymentTransactionId,
      allowExpired: allowExpiredInventoryHold,
      session,
    });
  }

  /*
  =====================================================
  2) تجهيز بيانات الحجز
  =====================================================
  */

  const bookingNumber = await generateBookingNumber({ session });

  const pilgrims = mapDraftTravelersToBookingPilgrims(
    draft.travelers,
    draft.customer,
  );

  const pricing = buildBookingPricingFromDraft(draft);
  let verifiedPaymentData = { ...paymentData, paidAmount: 0, currency: pricing.currency };
  let paymentCurrencyQuote = null;
  if (paymentData?.paymentTransactionId && !paymentData.approvedCreditTransactionId) {
    const transaction = await findPaymentTransactionService({
      transactionId: paymentData.paymentTransactionId, includeFinancialEvents: true, includeMetadata: true, session,
    });
    const settledStatuses = [PAYMENT_TRANSACTION_STATUSES.CAPTURED, PAYMENT_TRANSACTION_STATUSES.SUCCESS, PAYMENT_TRANSACTION_STATUSES.PAID_PENDING_BOOKING, "paid"];
    if (String(transaction.draftBooking || "") !== String(draft._id) ||
        (transaction.user && String(transaction.user) !== String(draft.user || userId)) ||
        !settledStatuses.includes(transaction.status)) {
      throw new AppError("PAYMENT_TRANSACTION_INVALID", 409, "paymentTransaction");
    }
    let currency = String(pricing.currency || "").toUpperCase();
    const isFx = String(transaction.currency || "").toUpperCase() !== currency || (pricing.currencyTotals?.length || 0) > 1;
    if (isFx) {
      const fx = transaction.metadata?.paymentCurrencyQuote;
      const currentFx = draft.paymentCurrencyQuote;
      if (!fx || !currentFx) throw new AppError((pricing.currencyTotals?.length || 0) > 1 ? "PRICING_CURRENCY_MISMATCH" : "PAYMENT_CURRENCY_MISMATCH", 409, "currency");
      const captured = (transaction.financialEvents || []).filter((event) => event.type === "CAPTURE" && event.evidenceSource === "PROVIDER");
      const cents = Number(fx?.totalMinorUnits);
      const requirements = buildInventoryRequirementsFromDraft({ draft, visaInventory: await assertDraftVisaInventoryContract({ draft, session }) });
      const requiresHold = Boolean(requirements.programReservation || requirements.inventoryReservations.length);
      if (transaction.paymentGroupKey || !fx.acceptedAt || String(fx.acceptedBy || "") !== String(draft.user || userId) || fx.fingerprint !== currentFx.fingerprint || fx.paymentCurrency !== currentFx.paymentCurrency || fx.totalMinorUnits !== currentFx.totalMinorUnits || JSON.stringify(fx.conversions) !== JSON.stringify(currentFx.conversions) || new Date(fx.validUntil).getTime() !== new Date(currentFx.validUntil).getTime() || fx.pricingFingerprint !== quoteFingerprint(draft.pricing) || fx.pricingVersion !== Number(draft.pricing?.version) || transaction.metadata?.draftVersion !== draft.__v || fx.draftVersion + 1 !== transaction.metadata?.draftVersion || !Number.isSafeInteger(cents) || cents <= 0 || !captured.length || (transaction.financialEvents || []).some((event) => event.type === "CAPTURE" && event.evidenceSource !== "PROVIDER") || !Number.isFinite(new Date(fx.validUntil).getTime()) || !transaction.providerHandoffStartedAt || new Date(fx.acceptedAt) > new Date(transaction.providerHandoffStartedAt) || new Date(transaction.providerHandoffStartedAt) >= new Date(fx.validUntil) || String(fx.paymentCurrency || "").toUpperCase() !== String(transaction.currency || "").toUpperCase() || Math.round(Number(transaction.amount) * 100) !== cents || (requiresHold && (!inventoryHold || inventoryHold.expiresAt <= new Date()))) {
        throw new AppError("PAYMENT_TRANSACTION_INVALID", 409, "paymentCurrencyQuote");
      }
      const consent = draft.priceChangeConsent;
      if (consent && (!consent.acceptedAt || String(consent.acceptedBy || "") !== String(draft.user || userId) || consent.pricingFingerprint !== fx.pricingFingerprint)) throw new AppError("PRICE_CHANGED", 409, "pricing");
      paymentCurrencyQuote = fx;
      currency = fx.paymentCurrency;
    }
    if (String(transaction.currency || "").toUpperCase() !== currency ||
        (transaction.financialEvents || []).some((event) => String(event.currency || "").toUpperCase() !== currency)) {
      throw new AppError("PAYMENT_CURRENCY_MISMATCH", 409, "currency");
    }
    const { netPaid } = summarizeConfirmedFinancialEvents([transaction]);
    if (!(netPaid > 0)) throw new AppError("PAYMENT_AMOUNT_INVALID", 409, "amount");
    const amountDue = paymentCurrencyQuote ? Number(paymentCurrencyQuote.totalMinorUnits) / 100 : Number(pricing.total ?? pricing.totalPrice ?? pricing.totalAmount);
    if (!Number.isFinite(amountDue) || netPaid > Number(transaction.amount) + 0.001 || netPaid > amountDue + 0.001) {
      throw new AppError("PAYMENT_AMOUNT_MISMATCH", 409, "amount");
    }
    if (paymentCurrencyQuote && Math.round(netPaid * 100) !== Math.round(amountDue * 100)) throw new AppError("PAYMENT_AMOUNT_MISMATCH", 409, "amount");
    verifiedPaymentData = { ...paymentData, paidAmount: netPaid, currency, paymentMethod: transaction.methodCode };
  }
  const payment = buildBookingPaymentFromDraft(draft, paymentCurrencyQuote ? { total: Number(paymentCurrencyQuote.totalMinorUnits) / 100, currency: paymentCurrencyQuote.paymentCurrency } : pricing, verifiedPaymentData);
  let approvedCreditTransaction = null;
  if (paymentData?.approvedCreditTransactionId) {
    approvedCreditTransaction = await PaymentTransaction.findOne({
      _id: paymentData.approvedCreditTransactionId,
      draftBooking: draft._id,
      user: draft.user || userId,
      isDeleted: false,
      methodCode: PAYMENT_METHOD_CODES.CREDIT,
      status: PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL,
      "credit.approvalStatus": CREDIT_APPROVAL_STATUSES.PENDING,
      "credit.reservation.status": CREDIT_RESERVATION_STATUSES.RESERVED,
    }).session(session);

    const approvedAmount = Number(approvedCreditTransaction?.credit?.reservation?.amount || 0);
    const expectedAmount = Number(pricing.totalAmount || pricing.totalPrice || pricing.total || 0);
    if (
      !approvedCreditTransaction ||
      String(approvedCreditTransaction.currency || "").toUpperCase() !== String(payment.currency || "").toUpperCase() ||
      Math.abs(approvedAmount - expectedAmount) >= CREDIT_AMOUNT_TOLERANCE
    ) {
      throw new AppError("CREDIT_REQUEST_NOT_PENDING", 409, "credit");
    }
  }
  const authoritativeVisaSnapshot = await resolveAuthoritativeBookingVisaSnapshot({
    draft,
    session,
  });
  const authoritativeExtraServiceSnapshots =
    await resolveAuthoritativeBookingExtraServiceSnapshots({ draft, session });
  const bookingItems = buildBookingItemsFromDraft(
    draft,
    externalFlightOrderSnapshot,
    authoritativeVisaSnapshot,
    authoritativeExtraServiceSnapshots,
  );
  const bookingPolicyFields = buildBookingPolicyFieldsFromDraft(draft);
  const componentFulfillmentStates = buildInitialComponentFulfillmentStates({
    bookingContext: draft.bookingContext,
    componentPricingSnapshots: bookingPolicyFields.componentPricingSnapshots,
    componentCancellationPolicies: bookingPolicyFields.componentCancellationPolicies,
  });

  let inventoryReservations = inventoryHold?.inventoryReservations || [];
  let booking = null;
  let paymentTransaction = null;

  {
    if (!inventoryHold) {
      const { ensureDraftInventoryHoldService } = await import(
        "./draft-inventory-hold-service.js"
      );
      inventoryHold = await ensureDraftInventoryHoldService({
        draft,
        idempotencyKey: `booking-conversion:${draft._id}`,
        userId: userId || draft.user || null,
        req,
        session,
      });
      inventoryReservations = inventoryHold?.inventoryReservations || [];
    }

    /*
    =====================================================
    4) إنشاء الحجز Booking
    =====================================================
    */
    const isFullyPaid =
      payment.paymentStatus === "paid" &&
      Number(payment.remainingAmount || 0) <= 0;
    // This path can only be enabled after the transaction above has been
    // read and verified in the same MongoDB session. A client payload alone
    // can never turn an unpaid booking into a confirmed booking.
    const isApprovedCredit = Boolean(approvedCreditTransaction);
    const fulfillment = buildInitialFulfillment({
      serviceType: draft.serviceType || "",
      paymentStatus: payment.paymentStatus,
      bookingItems,
    });
    const bookingId = new mongoose.Types.ObjectId();
    const confirmedAt = isFullyPaid || isApprovedCredit ? new Date() : null;
    const confirmationBrandingSnapshot = isFullyPaid || isApprovedCredit
      ? await captureBookingConfirmationBrandingSnapshot()
      : null;

    const createdBooking = await Booking.create([{
      _id: bookingId,
      sourceDraft: draft._id,
      bookingNumber,

      user: draft.user || userId,
      ...(draft.salesAttribution ? { salesAttribution: draft.salesAttribution } : {}),

      customer: {
        name: draft.customer?.name || "",
        email: draft.customer?.email || "",
        phone: draft.customer?.phone || "",
        whatsapp: draft.customer?.whatsapp || draft.customer?.phone || "",
        nationality: draft.customer?.nationality || "",
      },

      program: {
        programId: draft.program?.programId || null,
        nameAr: draft.program?.nameAr || "",
        nameEn: draft.program?.nameEn || "",
        startDate: draft.program?.startDate || null,
        endDate: draft.program?.endDate || null,
      },

      pilgrims,

      hosts: Array.isArray(draft.hosts) ? draft.hosts : [],

      ...buildBookingProductReferences(bookingItems),

      bookingItems,

      pricing,
      ...(paymentCurrencyQuote ? { paymentCurrencyQuote } : {}),
      ...bookingPolicyFields,
      componentFulfillmentStates,

      paymentStatus: payment.paymentStatus,
      paymentMethod: payment.paymentMethod,
      paidAmount: payment.paidAmount,
      remainingAmount: payment.remainingAmount,

      bookingType: BOOKING_TYPES.UMRAH_PACKAGE,
      bookingContext: draft.bookingContext || "CUSTOM_PACKAGE",
      serviceType: draft.serviceType || "",
      currentStep: BOOKING_STEPS.PAYMENT,
      bookingStatus: isFullyPaid || isApprovedCredit
        ? BOOKING_STATUS.CONFIRMED
        : BOOKING_STATUS.PENDING,
      confirmedAt,
      ...(isFullyPaid || isApprovedCredit ? {
        notificationDeliveryIntent: buildBookingConfirmedNotificationIntent({
          bookingId,
          recipientEmail: draft.customer?.email || "",
          now: confirmedAt,
        }),
        confirmationDocumentGenerationIntent: buildBookingConfirmationDocumentGenerationIntent({
          bookingId,
          now: confirmedAt,
          brandingSnapshot: confirmationBrandingSnapshot,
        }),
      } : {}),
      fulfillment,

      notes: draft.data?.notes || "",
      attachments: draft.data?.attachments || [],
      data: draft.data || {},

      createdBy: userId || draft.user || null,
    }], { session });
    booking = createdBooking[0];

    await handoffDraftDocumentsToBooking({ draft, booking, session });

    /*
    =====================================================
    5) تسجيل Log إنشاء الحجز
    =====================================================
    */

    await logBookingCreated({
      BookingLog,
      booking,
      req,
      session,
    });

    /*
    =====================================================
    6) تسجيل Log حجز المخزون
    =====================================================
    */

    if (inventoryReservations?.length) {
      await logInventoryReserved({
        BookingLog,
        booking,
        inventoryReservations,
        req,
        session,
      });
    }

    /*
    =====================================================
    7) إنشاء Payment Transaction إذا يوجد مبلغ مدفوع

    داخل createPaymentTransactionFromDraft
    يجب أن يتم تجاهل العملية إذا paidAmount = 0
    وترجع null.
    =====================================================
    */

    paymentTransaction = await createPaymentTransactionFromDraft({
      draft,
      booking,
      payment,
      userId,
      paymentData,
      session,
    });

    if (approvedCreditTransaction) {
      paymentTransaction = await attachBookingToPaymentTransactionService({
        transactionId: approvedCreditTransaction._id,
        bookingId: booking._id,
        updatedBy: userId || draft.user || null,
        source: PAYMENT_TRANSACTION_EVENT_SOURCES.ADMIN,
        message: "Credit-approved booking attached to payment transaction",
        session,
      });
    }

    if (paymentTransaction && draft.pricing?.coupon?.couponId) {
      await consumeDraftCoupon({
        draft,
        userId: booking.user || draft.user || userId,
        paymentTransactionId: paymentTransaction._id,
        bookingId: booking._id,
        session,
      });
    }

    /*
    =====================================================
    8) تسجيل Log عملية الدفع
    =====================================================
    */

    if (paymentTransaction) {
      await logPaymentTransactionCreated({
        BookingLog,
        booking,
        paymentTransaction,
        req,
        session,
      });
    }

    /*
    =====================================================
    9) تحديث المسودة إلى Completed

    مهم جدًا:
    يتم هذا قبل Notification و Voucher.
    لأن الحجز الآن أصبح مكتملًا من ناحية النظام الأساسية.
    =====================================================
    */

    draft.status = DRAFT_BOOKING_STATUS.COMPLETED;
    draft.finalBooking = booking._id;
    draft.currentStep = "success";

    await draft.save({ session });
    if (inventoryHold) {
      await commitInventoryHoldService({
        holdId: inventoryHold._id,
        allowExpired: allowExpiredInventoryHold,
        session,
      });
    }

    return {
      draft,
      booking,
      paymentTransaction,
      inventoryReservations,
      voucher: null,
      inventoryHold,
      postCommitRequired: true,
    };
  }
};

/*
Side effects intentionally run only after the conversion transaction commits.
The durable confirmation/document intents are persisted with the Booking above;
these best-effort legacy actions must never decide whether a paid booking exists.
*/
export const runDraftBookingPostCommitSideEffects = async ({
  conversion,
  userId = null,
  req = null,
}) => {
  const booking = conversion?.booking;
  const draft = conversion?.draft;
  if (!booking) return conversion;

  try {
    await sendInitialBookingNotification({ booking, req });
  } catch (notificationError) {
    console.error(
      "Booking notification failed:",
      notificationError?.message || String(notificationError),
    );
  }

  let voucher = null;
  try {
    const usesOperationalVoucher =
      booking.bookingContext === "SERVICE" &&
      ["ACCOMMODATION", "HOTEL"].includes(
        String(booking.serviceType || "").toUpperCase(),
      );
    voucher = usesOperationalVoucher
      ? null
      : await createVoucherForBooking({
          bookingId: booking._id,
          userId: userId || draft?.user || null,
        });

    if (voucher) {
      await logVoucherCreated({ BookingLog, booking, voucher, req });
    }
  } catch (voucherError) {
    console.error(
      "Voucher generation failed:",
      voucherError?.message || String(voucherError),
    );
  }

  return { ...conversion, voucher, postCommitRequired: false };
};

export const convertDraftToBooking = async ({ session = null, ...options }) => {
  if (session) {
    // The caller owns the transaction and must call the exported post-commit
    // action only after its own commit succeeds.
    return convertDraftToBookingInSession({ ...options, session });
  }

  const ownedSession = await mongoose.startSession();
  try {
    let conversion;
    try {
      await ownedSession.withTransaction(async () => {
        conversion = await convertDraftToBookingInSession({
          ...options,
          session: ownedSession,
        });
      });
    } catch (error) {
      /*
      A competing callback can commit the unique sourceDraft booking between
      this transaction's read and its insert. Re-read only after the aborted
      transaction; returning that durable conversion preserves idempotency.
      */
      if (error?.code !== 11000) throw error;

      const draft = await DraftBooking.findOne({
        _id: options.draftId,
        isDeleted: false,
      });
      const booking = draft?.finalBooking
        ? await Booking.findOne({ _id: draft.finalBooking, isDeleted: false })
        : await Booking.findOne({ sourceDraft: options.draftId, isDeleted: false });
      if (!draft || !booking) throw error;

      return {
        draft,
        booking,
        paymentTransaction: null,
        inventoryReservations: [],
        voucher: null,
        reused: true,
        postCommitRequired: false,
      };
    }

    if (conversion?.reused) return conversion;
    return runDraftBookingPostCommitSideEffects({
      conversion,
      userId: options.userId,
      req: options.req,
    });
  } finally {
    await ownedSession.endSession();
  }
};

/*
=====================================================
expireOldDraftBookings
=====================================================

تغلق المسودات التي انتهت صلاحيتها ولم تتحول إلى حجز.
=====================================================
*/

export const buildExpiredDraftUpdate = () => ({
  $set: { status: DRAFT_BOOKING_STATUS.EXPIRED },
});

export const createExpireOldDraftBookingsService = ({
  findDrafts = (filter) => DraftBooking.find(filter).select("_id status"),
  markExpired = (draftId, now) => DraftBooking.findOneAndUpdate(
    {
      _id: draftId,
      status: DRAFT_BOOKING_STATUS.DRAFT,
      expiresAt: { $ne: null, $lte: now },
    },
    buildExpiredDraftUpdate(),
    { new: true },
  ),
  cleanup = cleanupDraftTerminalResources,
} = {}) => async ({ now = new Date(), excludedDraftIds = [], req = null } = {}) => {
    const filter = {
      status: DRAFT_BOOKING_STATUS.DRAFT,
      isDeleted: false,
      expiresAt: {
        $ne: null,
        $lte: now,
      },
    };

    if (excludedDraftIds.length) {
      filter._id = { $nin: excludedDraftIds };
    }

    const candidates = await findDrafts(filter);
    let modifiedCount = 0;
    let cleanedCount = 0;
    let deferredCount = 0;

    for (const candidate of candidates) {
      try {
        await cleanup({ draftId: candidate._id, reason: "draft_expired", req });
      } catch (error) {
        if (error?.message === "PAYMENT_OPERATION_IN_PROGRESS") {
          deferredCount += 1;
          continue;
        }
        throw error;
      }
      const expired = await markExpired(candidate._id, now);
      if (!expired) continue;
      modifiedCount += 1;
      cleanedCount += 1;
    }

    return { modifiedCount, cleanedCount, deferredCount };
  };

export const expireOldDraftBookings = createExpireOldDraftBookingsService();

/*
=====================================================
softDeleteDraftBooking
=====================================================

حذف منطقي للمسودة دون حذفها نهائيًا من MongoDB.
=====================================================
*/

export const softDeleteDraftBooking = async ({
  draftId,
  userId,
}) => {
  const draft =
    await DraftBooking.findOne({
      _id: draftId,
      isDeleted: false,
    });

  if (!draft) {
    throw new Error(
      "Draft booking not found",
    );
  }

  draft.isDeleted = true;
  draft.deletedAt = new Date();
  draft.deletedBy = userId || null;

  await draft.save();

  return draft;
};

export const convertOwnedDraftToBooking = async ({ draftId, userId, ...options }) => {
  const owned = await DraftBooking.exists({ _id: draftId, user: userId, isDeleted: false });
  if (!owned) throw new AppError("DRAFT_BOOKING_NOT_FOUND", 404, "draftId");
  return convertDraftToBooking({ draftId, userId, ...options });
};
