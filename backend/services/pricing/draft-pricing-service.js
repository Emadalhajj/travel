import mongoose from "mongoose";
import { visaCartTestEnabled, visaCartAdmissionMatches } from "../../config/visa-cart-test-gate.js";

import ExtraService from "../../models/extra-services/extra-service-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import TripDeparture from "../../models/transportition/trip-departure-model.js";
import Trip from "../../models/transportition/trip-model.js";
import UmrahProgram from "../../models/umrah-programs/umrah-program-model.js";
import VehicleRental from "../../models/transportition/vehicle-rental-model.js";
import Visa from "../../models/visa-model.js";
import Transport from "../../models/transportition/transport-model.js";
import AppError from "../../utils/AppError.js";
import { getPriceForDate } from "./priceEngine.js";
import { calculatePricingQuote, calculatePricingQuotesByCurrency } from "./pricing-calculator.js";
import { resolveProductPricingLineInput } from "./product-pricing-policy.js";
import { applyComponentPricingSnapshots } from "./component-financial-allocation-service.js";
import { getDatesBetween } from "../availability/inventory-availability-service.js";
import { requireDraftCommercialTravelerCount, isAccommodationServiceType } from "../../constants/booking/service-types.js";
import { roundPrice } from "../../utils/roundPrice.js";
import {
  calculateRequiredVehicles,
  resolveRentalDurationUnits,
  resolveRentalUnitDates,
} from "../vehicle-rentals/vehicle-rental-contract.js";

const CATEGORY_DOMAIN = Object.freeze({
  room: "ROOM_TYPE",
  rooms: "ROOM_TYPE",
  roomtype: "ROOM_TYPE",
  roomtypes: "ROOM_TYPE",
  hotel: "ROOM_TYPE",
  hotels: "ROOM_TYPE",
  visa: "VISA",
  visas: "VISA",
  trip: "TRIP_DEPARTURE",
  trips: "TRIP_DEPARTURE",
  ticket: "TRIP_DEPARTURE",
  flight: "TRIP_DEPARTURE",
  flights: "TRIP_DEPARTURE",
  ziyarat: "TRIP_DEPARTURE",
  ziyarats: "TRIP_DEPARTURE",
  extras: "EXTRA_SERVICE",
  extraservice: "EXTRA_SERVICE",
  extraservices: "EXTRA_SERVICE",
  vehicle: "VEHICLE_RENTAL",
  vehicles: "VEHICLE_RENTAL",
  vehiclerental: "VEHICLE_RENTAL",
  vehiclerentals: "VEHICLE_RENTAL",
  transport: "TRANSPORT_RESOURCE",
  transports: "TRANSPORT_RESOURCE",
  transfer: "TRANSPORT_RESOURCE",
});

const MODEL_BY_DOMAIN = Object.freeze({
  ROOM_TYPE: RoomType,
  TRIP_DEPARTURE: TripDeparture,
  VISA: Visa,
  EXTRA_SERVICE: ExtraService,
  VEHICLE_RENTAL: VehicleRental,
});

const normalizeKey = (value) => String(value || "").replace(/[^a-z]/gi, "").toLowerCase();
const toLocalDateKey = (value) => {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};
export const productIdOf = (item = {}) =>
  item.departureId || item.roomTypeId || item.visaId || item.vehicleRentalId ||
  item.refId || item.productId || item._id || item.id || null;
const selectedProductsOf = (draft = {}) => {
  const products = draft.data?.selectedProducts || draft.data?.selectedProductsList || [];
  return Array.isArray(products) ? products : [];
};
const travelerCountOf = (draft = {}) => requireDraftCommercialTravelerCount(draft);

export const resolveDomain = (item = {}) => {
  const key = normalizeKey(item.category || item.type || item.productType || item.serviceType);
  return CATEGORY_DOMAIN[key] || null;
};

export const assertUniqueDraftExtraServices = (draft = {}) => {
  const ids = new Set();
  const readyPackage = String(draft.bookingContext || "").toUpperCase() === "READY_PACKAGE";
  for (const item of selectedProductsOf(draft)) {
    if (readyPackage && item.isExtra !== true && item.extra !== true && item.includedInPackage !== false) continue;
    if (resolveDomain(item) !== "EXTRA_SERVICE") continue;
    const id = String(productIdOf(item) || "").toLowerCase();
    if (!id) continue;
    if (ids.has(id)) throw new AppError("DRAFT_DUPLICATE_EXTRA_SERVICE", 400, "selectedProducts");
    ids.add(id);
  }
};

const ensureObjectId = (value, field) => {
  if (!mongoose.Types.ObjectId.isValid(value)) {
    throw new AppError("INVALID_LOOKUP_ID", 400, field);
  }
};

const activeFilterFor = (domain, id) => {
  const filter = {
    _id: id,
    isActive: { $ne: false },
    isDeleted: { $ne: true },
  };
  if (domain === "TRIP_DEPARTURE") filter.status = "SCHEDULED";
  if (domain === "EXTRA_SERVICE") filter.isActive = true;
  return filter;
};

const resolveQuantity = ({ domain, item, travelersCount }) => {
  const explicit = String(item.chargeType || item.pricingMode || "").toUpperCase();
  const chargeType = ["PER_TRAVELER", "PER_UNIT", "PER_BOOKING"].includes(explicit)
    ? explicit
    : ["VISA", "TRIP_DEPARTURE", "EXTRA_SERVICE"].includes(domain)
      ? "PER_TRAVELER"
      : "PER_UNIT";
  if (chargeType === "PER_TRAVELER") return { chargeType, quantity: travelersCount };
  if (chargeType === "PER_BOOKING") return { chargeType, quantity: 1 };
  const quantity = Number(item.quantity ?? item.roomsCount ?? item.unitsCount ?? 1);
  return {
    chargeType,
    quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
  };
};

const seasonalUnitPrice = ({ domain, product, draft }) => {
  if (!["ROOM_TYPE", "VEHICLE_RENTAL"].includes(domain)) return undefined;
  const date = draft.program?.startDate || draft.data?.searchCriteria?.startDate;
  if (!date) return undefined;
  return getPriceForDate(date, product.pricing).price;
};

const rentalPeriodOf = (draft = {}) => ({
  startDate: draft.vehicleRental?.startDate || draft.program?.startDate || draft.data?.searchCriteria?.startDate,
  endDate: draft.vehicleRental?.endDate || draft.program?.endDate || draft.data?.searchCriteria?.endDate,
});

const inSession = (query, session) => session ? query.session(session) : query;

const buildVehicleRentalPricingInput = async ({ product, draft, travelersCount, session }) => {
  const transport = await inSession(Transport.findOne({
    _id: product.transport,
    isActive: true,
    isDeleted: { $ne: true },
    capacity: { $gte: 1 },
  }), session).lean();
  if (!transport) {
    throw new AppError("VEHICLE_RENTAL_TRANSPORT_UNAVAILABLE", 409, "selectedProducts.productId");
  }

  const requiredVehicles = calculateRequiredVehicles({
    pilgrimsCount: travelersCount,
    capacity: transport.capacity,
  });
  const { startDate, endDate } = rentalPeriodOf(draft);
  const durationUnits = resolveRentalDurationUnits({
    rentalType: product.rentalType,
    startDate,
    endDate,
  });
  const unitDates = product.rentalType === "trip"
    ? [startDate || null]
    : resolveRentalUnitDates({ rentalType: product.rentalType, startDate, units: durationUnits });
  const rates = unitDates.map((date) => date
    ? getPriceForDate(date, product.pricing, { endExclusive: true })
    : { price: product.pricing?.basePrice || 0, source: "base" });
  const pricePerVehicle = roundPrice(rates.reduce((sum, rate) => sum + Number(rate.price || 0), 0));
  const input = resolveProductPricingLineInput({
    domain: "VEHICLE_RENTAL",
    product,
    unitPrice: pricePerVehicle,
    priceSource: rates.some(({ source }) => source === "period") ? "seasonal" : "base",
    chargeType: "PER_UNIT",
    quantity: requiredVehicles,
  });
  return {
    ...input,
    breakdown: {
      type: "VEHICLE_RENTAL",
      rentalType: product.rentalType,
      startDate: startDate || null,
      endDate: endDate || null,
      durationUnits,
      requiredVehicles,
      passengerCapacityPerUnit: transport.capacity,
      transportId: String(transport._id),
      rates: rates.map((rate, index) => ({
        date: unitDates[index],
        rate: Number(rate.price || 0),
        source: rate.source,
      })),
    },
  };
};

const buildLocalProductInput = async ({ item, draft, travelersCount, session }) => {
  const domain = resolveDomain(item);
  const selectionKey = normalizeKey(
    item.category || item.type || item.productType || item.serviceType,
  );
  if (!domain) {
    throw new AppError("PRICING_PRODUCT_TYPE_UNSUPPORTED", 400, "selectedProducts.type");
  }
  // A Transport document describes the resource/provider and has no
  // authoritative selling price of its own. Priced vehicle rental selections
  // are handled by VEHICLE_RENTAL; never infer a transport price from client
  // snapshots or a generic fallback chain.
  if (domain === "TRANSPORT_RESOURCE") {
    throw new AppError(
      "TRANSPORT_RESOURCE_NOT_SELLABLE",
      400,
      "selectedProducts.type",
    );
  }
  const productId = productIdOf(item);
  ensureObjectId(productId, "selectedProducts.productId");
  const Model = MODEL_BY_DOMAIN[domain];
  const product = await inSession(Model.findOne(activeFilterFor(domain, productId)), session).lean();
  if (!product) {
    throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "selectedProducts.productId");
  }
  if (domain === "TRIP_DEPARTURE" && draft.bookingContext === "SERVICE" && isAccommodationServiceType(draft.serviceType) && product.source !== "MANUAL") {
    throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "selectedProducts");
  }
  if (["ziyarat", "ziyarats"].includes(selectionKey)) {
    const trip = await inSession(Trip.findOne({
      _id: product.tripId,
      type: "LAND",
      subtype: { $in: ["TOUR", "ACTIVITY"] },
      isActive: true,
      isDeleted: { $ne: true },
    }), session).lean();
    if (!trip) {
      throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "selectedProducts.productId");
    }
  }
  if (domain === "VEHICLE_RENTAL") {
    return buildVehicleRentalPricingInput({ product, draft, travelersCount, session });
  }
  if (domain === "EXTRA_SERVICE") {
    return {
      ...resolveProductPricingLineInput({
        domain,
        product,
        chargeType: "PER_TRAVELER",
        quantity: travelersCount,
      }),
      breakdown: {
        type: "EXTRA_SERVICE",
        isAlwaysAvailable: product.isAlwaysAvailable === true,
      },
    };
  }
  const { chargeType, quantity } = resolveQuantity({ domain, item, travelersCount });
  const resolvedSeasonalPrice = seasonalUnitPrice({ domain, product, draft });
  return resolveProductPricingLineInput({
    domain,
    product,
    unitPrice: resolvedSeasonalPrice,
    priceSource: resolvedSeasonalPrice !== undefined ? "seasonal" : "base",
    chargeType,
    quantity,
  });
};

const buildProgramInput = async ({ draft, travelersCount, session }) => {
  const selected = draft.data?.selectedPackage || {};
  const readyPackage = String(draft.bookingContext || "").toUpperCase() === "READY_PACKAGE";
  const programId = readyPackage
    ? draft.program?.programId
    : selected._id || selected.id || selected.refId || selected.programId || draft.program?.programId;
  if (!programId) return null;
  ensureObjectId(programId, "program.programId");
  const program = await inSession(UmrahProgram.findOne({
    _id: programId,
    isActive: true,
    isDeleted: false,
    status: "active",
  }), session).lean();
  if (!program) throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "program.programId");
  const input = resolveProductPricingLineInput({
    domain: "UMRAH_PROGRAM",
    product: program,
    chargeType: "PER_TRAVELER",
    quantity: travelersCount,
  });
  const discountType = String(program.pricing?.discountType || "none").toLowerCase();
  const discountValue = discountType === "percentage"
    ? Number(program.pricing?.discountPercentage || 0)
    : discountType === "fixed"
      ? Number(program.pricing?.discountAmount || 0)
      : 0;
  return {
    ...input,
    adminDiscount: {
      enabled: ["percentage", "fixed"].includes(discountType),
      type: discountType === "percentage" ? "PERCENTAGE" : "FIXED",
      value: discountValue,
      expiresAt: program.pricing?.discountExpiresAt || null,
    },
  };
};

const buildExternalFlightInput = (draft) => {
  const external = draft.trip?.external;
  const amount = Number(external?.pricing?.total || 0);
  if (!external?.provider || !external?.offerId || !Number.isFinite(amount) || amount <= 0) return null;
  return {
    sourceType: "EXTERNAL_FLIGHT",
    sourceId: external.offerId,
    chargeType: "PER_BOOKING",
    unitPrice: amount,
    quantity: 1,
    currency: external.pricing.currency,
    tax: { enabled: false, rate: 0, inclusive: false },
    adminDiscount: { enabled: false, type: "PERCENTAGE", value: 0 },
    couponEligible: false,
  };
};

export const buildAccommodationPricingInput = async (
  draft,
  { RoomTypeModel = RoomType, session = null } = {},
) => {
  const externalFlightWithHotel =
    String(draft?.serviceType || "").toUpperCase() === "FLIGHT" &&
    Boolean(
      draft?.trip?.external?.provider &&
        draft?.trip?.external?.offerId &&
        draft?.hotel?.roomTypeId,
    );
  if (
    String(draft?.bookingContext || "").toUpperCase() !== "SERVICE" ||
    (!isAccommodationServiceType(draft?.serviceType) && !externalFlightWithHotel)
  ) {
    return null;
  }

  const roomTypeId = draft?.hotel?.roomTypeId;
  ensureObjectId(roomTypeId, "hotel.roomTypeId");
  const roomType = await inSession(RoomTypeModel.findOne(
    activeFilterFor("ROOM_TYPE", roomTypeId),
  ), session).lean();
  if (!roomType) {
    throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "hotel.roomTypeId");
  }

  const nights = getDatesBetween(draft.hotel?.checkIn, draft.hotel?.checkOut);
  if (!nights.length) {
    throw new AppError("ACCOMMODATION_INVALID_DATES", 400, "hotel.checkOut");
  }
  const roomsCount = Number(draft.hotel?.roomsCount || 0);
  if (!Number.isInteger(roomsCount) || roomsCount < 1) {
    throw new AppError("INVALID_POSITIVE_INTEGER", 400, "hotel.roomsCount", {
      field: "roomsCount",
    });
  }

  const nightlyRates = nights.map((date) => {
    const resolved = getPriceForDate(date, roomType.pricing);
    const rate = Number(resolved.price || 0);
    if (!Number.isFinite(rate) || rate < 0) {
      throw new AppError("PRICING_VALUE_INVALID", 400, "pricing.nightlyRate");
    }
    return {
      date: toLocalDateKey(date),
      rate: roundPrice(rate),
      roomsCount,
      subtotal: roundPrice(rate * roomsCount),
      source: resolved.source,
      periodId: resolved.periodId ? String(resolved.periodId) : null,
      periodType: resolved.type || "base",
    };
  });
  const ratePerRoomForStay = roundPrice(nightlyRates.reduce(
    (total, night) => total + night.rate,
    0,
  ));
  const input = resolveProductPricingLineInput({
    domain: "ROOM_TYPE",
    product: roomType,
    unitPrice: ratePerRoomForStay,
    quantity: roomsCount,
    chargeType: "PER_UNIT",
    priceSource: "nightly",
  });
  return {
    ...input,
    unitPrice: ratePerRoomForStay,
    breakdown: {
      type: "ACCOMMODATION_NIGHTLY",
      checkIn: nightlyRates[0].date,
      checkOut: toLocalDateKey(draft.hotel.checkOut),
      nights: nightlyRates.length,
      roomsCount,
      nightlyRates,
    },
  };
};

export const buildAuthoritativeDraftQuote = async ({ draft, coupon = null, couponCandidate = coupon || draft?.pricing?.couponCandidate || null, ignoreDraftAdminDiscount = false, now = new Date(), session = null, experimentalVisaCart = visaCartTestEnabled(), allowMixedCurrencies = false }) => {
  const priceLines = (lines) => {
    const options = { now, coupon, couponCandidate, draftAdminDiscount: ignoreDraftAdminDiscount ? null : draft.draftAdminDiscount };
    if (!allowMixedCurrencies) return calculatePricingQuote(lines, options);
    const groups = calculatePricingQuotesByCurrency(lines, options);
    if (groups.length === 1) return { ...groups[0], currencyTotals: groups };
    return { version: groups[0].version, currency: null, total: null,
      lines: groups.flatMap((group) => group.lines), currencyTotals: groups };
  };
  experimentalVisaCart = experimentalVisaCart || visaCartAdmissionMatches(draft);
  assertUniqueDraftExtraServices(draft);
  const selections = selectedProductsOf(draft);
  if (String(draft?.bookingContext || "").toUpperCase() !== "READY_PACKAGE") {
    const counts = new Map();
    for (const item of selections) {
      const domain = resolveDomain(item);
      if (!domain || domain === "EXTRA_SERVICE") continue;
      counts.set(domain, (counts.get(domain) || 0) + 1);
      if (counts.get(domain) > 1) throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "selectedProducts");
    }
  }
  if (
    String(draft?.bookingContext || "").toUpperCase() === "SERVICE" &&
    String(draft?.serviceType || "").toUpperCase() === "TRANSPORT"
  ) {
    throw new AppError(
      "TRANSPORT_RESOURCE_NOT_SELLABLE",
      400,
      "serviceType",
    );
  }

  const externalInput = buildExternalFlightInput(draft);
  if (externalInput) {
    const roomTypeId = String(draft.hotel?.roomTypeId || "");
    const externalFlightWithHotel =
      String(draft.serviceType || "").toUpperCase() === "FLIGHT";
    if (
      draft.trip?.departureId ||
      draft.vehicleRental?.vehicleRentalId ||
      (roomTypeId &&
        !isAccommodationServiceType(draft.serviceType) &&
        !externalFlightWithHotel) ||
      selections.some((item) => {
        const domain = resolveDomain(item);
        if (domain === "EXTRA_SERVICE") return false;
        return domain !== "ROOM_TYPE" ||
          !roomTypeId ||
          String(productIdOf(item) || "") !== roomTypeId;
      })
    ) {
      throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "selectedProducts");
    }
    const lines = [externalInput];
    if (roomTypeId) {
      const accommodationInput = await buildAccommodationPricingInput(draft, { session });
      if (!accommodationInput) {
        throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "hotel.roomTypeId");
      }
      lines.push(accommodationInput);
    }
    for (const item of selections.filter((selection) => resolveDomain(selection) === "EXTRA_SERVICE")) {
      lines.push(await buildLocalProductInput({ item, draft, travelersCount: travelerCountOf(draft), session }));
    }
    const quote = priceLines(lines);
    applyComponentPricingSnapshots(draft, quote);
    return quote;
  }

  if (String(draft?.bookingContext || "").toUpperCase() === "SERVICE" && isAccommodationServiceType(draft?.serviceType) && (selections.some((item) => resolveDomain(item) !== "EXTRA_SERVICE" && !(experimentalVisaCart && resolveDomain(item) === "VISA") && !(resolveDomain(item) === "ROOM_TYPE" && String(productIdOf(item) || "") === String(draft.hotel?.roomTypeId || "")) && !(resolveDomain(item) === "TRIP_DEPARTURE" && draft.trip?.source === "MANUAL" && !draft.trip?.external && String(productIdOf(item) || "") === String(draft.trip?.departureId || ""))) || (draft.trip?.departureId && !selections.some((item) => resolveDomain(item) === "TRIP_DEPARTURE" && String(productIdOf(item) || "") === String(draft.trip.departureId))))) {
    throw new AppError("DRAFT_UNSUPPORTED_COMBINATION", 400, "selectedProducts");
  }
  const accommodationInput = await buildAccommodationPricingInput(draft, { session });
  if (accommodationInput) {
    const lines = [accommodationInput];
    for (const item of selections.filter((selection) => ["TRIP_DEPARTURE", "EXTRA_SERVICE", ...(experimentalVisaCart ? ["VISA"] : [])].includes(resolveDomain(selection)))) {
      lines.push(await buildLocalProductInput({ item, draft, travelersCount: travelerCountOf(draft), session }));
    }
    const quote = priceLines(lines);
    applyComponentPricingSnapshots(draft, quote);
    return quote;
  }

  const travelersCount = travelerCountOf(draft);
  const lines = [];
  const programInput = await buildProgramInput({ draft, travelersCount, session });
  if (programInput) lines.push(programInput);

  const readyPackage = String(draft.bookingContext || "").toUpperCase() === "READY_PACKAGE";
  for (const item of selectedProductsOf(draft)) {
    if (readyPackage && item.isExtra !== true && item.extra !== true && item.includedInPackage !== false) {
      continue;
    }
    const line = await buildLocalProductInput({ item, draft, travelersCount, session });
    if (line) lines.push(line);
  }

  if (!lines.length) throw new AppError("PRICING_LINES_REQUIRED", 400, "selectedProducts");
  const quote = priceLines(lines);
  applyComponentPricingSnapshots(draft, quote);
  return quote;
};

// FX amounts are computed in integer minor units; rates remain exact decimal
// strings so binary floating-point never participates in the conversion.
export const calculatePaymentCurrencyQuote = ({ pricing, paymentCurrency, settings, now = new Date() }) => {
  const target = String(paymentCurrency || "").trim().toUpperCase();
  if (!settings?.enabledCurrencies?.includes(target) || !Number.isFinite(now.getTime())) throw new AppError("PAYMENT_CURRENCY_SETTINGS_INVALID", 400, "paymentCurrency");
  const totals = pricing?.currencyTotals?.length ? pricing.currencyTotals : [{ currency: pricing?.currency, total: pricing?.total }];
  if (!totals.length || new Set(totals.map((item) => item.currency)).size !== totals.length) throw new AppError("PRICING_CURRENCY_MISMATCH", 409, "pricing.currencyTotals");
  const parseRate = (value) => {
    const match = String(value).match(/^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/);
    if (!match) throw new AppError("PRICING_CURRENCY_MISMATCH", 409, "exchangeRate");
    const digits = BigInt(match[1] + (match[2] || ""));
    const scale = (match[2] || "").length - Number(match[3] || 0);
    if (digits <= 0n || Math.abs(scale) > 30) throw new AppError("PRICING_CURRENCY_MISMATCH", 409, "exchangeRate");
    return scale >= 0 ? [digits, 10n ** BigInt(scale)] : [digits * 10n ** BigInt(-scale), 1n];
  };
  let amount = 0n;
  let validUntil = new Date(now.getTime() + 10 * 60 * 1000);
  const conversions = totals.map((item) => {
    const source = String(item.currency || "").trim().toUpperCase();
    const input = Number(item.total);
    const minor = Math.round(input * 100);
    if (!source || !Number.isFinite(input) || input < 0 || !Number.isSafeInteger(minor) || Math.abs(input - minor / 100) > 1e-8) throw new AppError("PRICING_CURRENCY_MISMATCH", 409, "pricing.currencyTotals");
    let numerator = 1n; let denominator = 1n; let rate = null;
    if (source !== target) {
      const matches = (settings.exchangeRates || []).filter((entry) => entry.isActive && entry.fromCurrency === source && entry.toCurrency === target && new Date(entry.validFrom) <= now && new Date(entry.validUntil) > now);
      if (matches.length !== 1) throw new AppError("PRICING_CURRENCY_MISMATCH", 409, "exchangeRate");
      rate = matches[0];
      [numerator, denominator] = parseRate(rate.rate);
      if (new Date(rate.validUntil) < validUntil) validUntil = new Date(rate.validUntil);
    }
    const converted = (BigInt(minor) * numerator * 2n + denominator) / (2n * denominator);
    amount += converted;
    return { fromCurrency: source, toCurrency: target, sourceTotal: input, convertedMinorUnits: converted.toString(), rate: rate ? String(rate.rate) : "1", rateId: rate ? String(rate._id) : null, source: rate?.source || "IDENTITY", sourceReference: rate?.sourceReference || null, validFrom: rate?.validFrom || null, validUntil: rate?.validUntil || null };
  });
  return { paymentCurrency: target, totalMinorUnits: amount.toString(), rounding: "HALF_UP_PER_CURRENCY_2_DECIMALS", validUntil, pricingFingerprint: quoteFingerprint(pricing), conversions };
};

export const quoteFingerprint = (quote = {}) => JSON.stringify({
  version: Number(quote.version || 0),
  currencyTotals: (quote.currencyTotals?.length > 1 ? quote.currencyTotals : []).map(({ currency, subtotal, taxableAmount, taxAmount, total }) => ({ currency, subtotal, taxableAmount, taxAmount, total })),
  currency: String(quote.currency || ""),
  lines: (quote.lines || []).map((line) => ({
    sourceType: line.sourceType,
    sourceId: String(line.sourceId || ""),
    currency: String(line.currency || "").trim().toUpperCase(),
    chargeType: line.chargeType,
    unitPrice: Number(line.unitPrice || 0),
    quantity: Number(line.quantity || 0),
    subtotal: Number(line.subtotal || 0),
    adminDiscount: {
      type: line.adminDiscount?.type || null,
      value: Number(line.adminDiscount?.value || 0),
      amount: Number(line.adminDiscount?.amount || 0),
      applied: line.adminDiscount?.applied === true,
    },
    couponDiscountAmount: Number(line.couponDiscountAmount || 0),
    draftAdminDiscountAmount: Number(line.draftAdminDiscountAmount || 0),
    taxableAmount: Number(line.taxableAmount || 0),
    tax: {
      enabled: line.tax?.enabled === true,
      rate: Number(line.tax?.rate || 0),
      inclusive: line.tax?.inclusive === true,
      amount: Number(line.tax?.amount || 0),
    },
    total: Number(line.total || 0),
    breakdown: line.breakdown || null,
  })),
  coupon: quote.coupon ? {
    couponId: String(quote.coupon.couponId || ""),
    code: quote.coupon.code,
    discountType: quote.coupon.discountType,
    value: Number(quote.coupon.value || 0),
  } : null,
  subtotal: Number(quote.subtotal || 0),
  adminDiscountAmount: Number(quote.adminDiscountAmount || 0),
  draftAdminDiscountAmount: Number(quote.draftAdminDiscountAmount || 0),
  couponDiscountAmount: Number(quote.couponDiscountAmount || 0),
  taxableAmount: Number(quote.taxableAmount || 0),
  taxAmount: Number(quote.taxAmount || 0),
  total: Number(quote.total ?? quote.totalPrice ?? 0),
});

export const pricingQuoteChanged = (previous = {}, next = {}) =>
  quoteFingerprint(previous) !== quoteFingerprint(next);
