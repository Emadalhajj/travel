import mongoose from "mongoose";

import UmrahProgram from "../../models/umrah-programs/umrah-program-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import TripDeparture from "../../models/transportition/trip-departure-model.js";
import Transport from "../../models/transportition/transport-model.js";
import VehicleRental from "../../models/transportition/vehicle-rental-model.js";
import Visa from "../../models/visa-model.js";
import ExtraService from "../../models/extra-services/extra-service-model.js";
import AppError from "../../utils/AppError.js";
import { UMRAH_PROGRAM_STATUS } from "../../constants/umrah-programs/umrah-program-status.js";
import { TRIP_DEPARTURE_STATUS } from "../../constants/trips/trip-departure.constants.js";
import { TRIP_SOURCES } from "../../constants/trips/trip.constants.js";
import { DEFAULT_CURRENCY } from "../../constants/currencies.js";
import { calculatePricingLine } from "../pricing/pricing-calculator.js";
import { resolveProductPricingLineInput } from "../pricing/product-pricing-policy.js";
import {
  calculateRequiredVehicles,
  resolveRentalDurationUnits,
  resolveRentalUnitDates,
} from "../vehicle-rentals/vehicle-rental-contract.js";
import { getPriceForDate } from "../pricing/priceEngine.js";
import { assertReadyPackageAllocationWeights } from "../pricing/component-financial-allocation-service.js";
import { revalidateExternalFlightOffer } from "../trips/external-flight-revalidation-service.js";
import { roundPrice } from "../../utils/roundPrice.js";
import { requireDraftCommercialTravelerCount } from "../../constants/booking/service-types.js";

export const READY_PACKAGE_COMPONENT_TYPES = Object.freeze({
  ROOM_TYPE: "ROOM_TYPE",
  TRIP_DEPARTURE: "TRIP_DEPARTURE",
  TRANSPORT: "TRANSPORT",
  VISA: "VISA",
  EXTRA_SERVICE: "EXTRA_SERVICE",
  VEHICLE_RENTAL: "VEHICLE_RENTAL",
});

const CATEGORY_COMPONENT_TYPE = Object.freeze({
  roomtype: READY_PACKAGE_COMPONENT_TYPES.ROOM_TYPE,
  roomtypes: READY_PACKAGE_COMPONENT_TYPES.ROOM_TYPE,
  trip: READY_PACKAGE_COMPONENT_TYPES.TRIP_DEPARTURE,
  trips: READY_PACKAGE_COMPONENT_TYPES.TRIP_DEPARTURE,
  flight: READY_PACKAGE_COMPONENT_TYPES.TRIP_DEPARTURE,
  flights: READY_PACKAGE_COMPONENT_TYPES.TRIP_DEPARTURE,
  ziyarat: READY_PACKAGE_COMPONENT_TYPES.TRIP_DEPARTURE,
  ziyarats: READY_PACKAGE_COMPONENT_TYPES.TRIP_DEPARTURE,
  transport: READY_PACKAGE_COMPONENT_TYPES.TRANSPORT,
  transports: READY_PACKAGE_COMPONENT_TYPES.TRANSPORT,
  visa: READY_PACKAGE_COMPONENT_TYPES.VISA,
  visas: READY_PACKAGE_COMPONENT_TYPES.VISA,
  extraservice: READY_PACKAGE_COMPONENT_TYPES.EXTRA_SERVICE,
  extraservices: READY_PACKAGE_COMPONENT_TYPES.EXTRA_SERVICE,
  service: READY_PACKAGE_COMPONENT_TYPES.EXTRA_SERVICE,
  services: READY_PACKAGE_COMPONENT_TYPES.EXTRA_SERVICE,
  vehiclerental: READY_PACKAGE_COMPONENT_TYPES.VEHICLE_RENTAL,
  vehiclerentals: READY_PACKAGE_COMPONENT_TYPES.VEHICLE_RENTAL,
});

const normalizeCategory = (value) =>
  String(value || "").replace(/[^a-z]/gi, "").toLowerCase();

const travelerCountOf = (source = {}) => requireDraftCommercialTravelerCount(source);

const assertObjectId = (value, field) => {
  if (!mongoose.Types.ObjectId.isValid(value)) {
    throw new AppError("INVALID_LOOKUP_ID", 400, field);
  }
};

const findLean = (Model, filter, { populate = null } = {}) => {
  let query = Model.findOne(filter);
  if (populate) query = query.populate(populate);
  return query.lean();
};

const dependenciesOf = (dependencies = {}) => ({
  findProgram: dependencies.findProgram || ((filter) => findLean(UmrahProgram, filter)),
  findRoomType: dependencies.findRoomType || ((filter) => findLean(RoomType, filter, {
    populate: {
      path: "hotel",
      match: { isActive: true, isDeleted: { $ne: true } },
      select: "_id nameAr nameEn",
    },
  })),
  findTripDeparture: dependencies.findTripDeparture || ((filter) => findLean(TripDeparture, filter, {
    populate: {
      path: "tripId",
      match: { isActive: true, isDeleted: { $ne: true } },
      select: "_id nameAr nameEn type scope subtype source fromCity toCity",
    },
  })),
  findTransport: dependencies.findTransport || ((filter) => findLean(Transport, filter)),
  findVisa: dependencies.findVisa || ((filter) => findLean(Visa, filter)),
  findExtraService: dependencies.findExtraService || ((filter) => findLean(ExtraService, filter)),
  findVehicleRental: dependencies.findVehicleRental || ((filter) => findLean(VehicleRental, filter, {
    populate: {
      path: "transport",
      match: { isActive: true, isDeleted: { $ne: true }, capacity: { $gte: 1 } },
      select: "_id nameAr nameEn capacity vehicleType",
    },
  })),
  revalidateExternalFlightOffer:
    dependencies.revalidateExternalFlightOffer || revalidateExternalFlightOffer,
});

const baseSnapshot = ({ item, componentType, product, category }) => ({
  componentType,
  category,
  productId: product._id,
  refId: product._id,
  nameAr: product.nameAr || product.name?.ar || "",
  nameEn: product.nameEn || product.name?.en || "",
  descriptionAr: product.descriptionAr || product.description?.ar || "",
  descriptionEn: product.descriptionEn || product.description?.en || "",
  image: item.image || product.images?.[0] || null,
  currency: product.pricing?.currency || product.currency || DEFAULT_CURRENCY,
  priceAtTime: 0,
  refundAllocationWeight: Number(item.refundAllocationWeight),
  includedInPackage: true,
  isExtra: false,
});

const accommodationNightlyBasis = ({ room, startDate, endDate, rooms }) => {
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) {
    throw new AppError("PACKAGE_HOTEL_NIGHTLY_ALLOCATION_REQUIRED", 409, "items");
  }
  const nightlyRates = [];
  for (let cursor = new Date(start); cursor < end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const resolved = getPriceForDate(new Date(cursor), room.pricing);
    const rate = Number(resolved.price || 0);
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new AppError("PACKAGE_HOTEL_NIGHTLY_ALLOCATION_INVALID", 409, "items");
    }
    nightlyRates.push({
      date: new Date(cursor).toISOString().slice(0, 10),
      rooms,
      rate,
      source: resolved.source,
      subtotal: rate * rooms,
    });
  }
  if (!nightlyRates.length) {
    throw new AppError("PACKAGE_HOTEL_NIGHTLY_ALLOCATION_REQUIRED", 409, "items");
  }
  return { nightlyRates };
};

const packageLine = (options) => {
  const line = calculatePricingLine(resolveProductPricingLineInput(options));
  return {
    unitPrice: line.unitPrice,
    amount: line.amountAfterDiscount,
    currency: line.currency,
  };
};

const resolveItem = async ({
  item,
  program,
  travelersCount,
  dependencies,
  includePricing = false,
}) => {
  const normalizedCategory = normalizeCategory(item.category);
  const componentType = CATEGORY_COMPONENT_TYPE[normalizedCategory];
  if (!componentType) {
    throw new AppError("UMRAH_PROGRAM_COMPONENT_UNSUPPORTED", 400, "items.category", {
      category: item.category || "",
    });
  }

  assertObjectId(item.productId, "items.productId");
  const activeFilter = { _id: item.productId, isActive: true, isDeleted: { $ne: true } };

  if (componentType === READY_PACKAGE_COMPONENT_TYPES.ROOM_TYPE) {
    const room = await dependencies.findRoomType(activeFilter);
    if (!room?.hotel) throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "items.productId");
    const maxOccupancy = Math.max(
      1,
      Number(room.capacity?.maxOccupancy || room.totalOccupancy ||
        Number(room.capacity?.maxAdults || 0) + Number(room.capacity?.maxChildren || 0)) || 1,
    );
    const roomsCount = Math.ceil(travelersCount / maxOccupancy);
    const pricingBasis = accommodationNightlyBasis({
      room,
      startDate: program.startDate,
      endDate: program.endDate,
      rooms: roomsCount,
    });
    const nightlyUnitPrice = pricingBasis.nightlyRates.reduce(
      (sum, night) => sum + Number(night.rate || 0),
      0,
    );
    const pricingSnapshot = includePricing
      ? packageLine({
          domain: "ROOM_TYPE",
          product: room,
          unitPrice: nightlyUnitPrice,
          priceSource: pricingBasis.nightlyRates.some(({ source }) => source === "period")
            ? "seasonal"
            : "base",
          chargeType: "PER_UNIT",
          quantity: roomsCount,
        })
      : undefined;
    return {
      ...baseSnapshot({ item, componentType, product: room, category: "roomTypes" }),
      type: "room",
      roomTypeId: room._id,
      hotelId: room.hotel._id,
      hotel: {
        _id: room.hotel._id,
        nameAr: room.hotel.nameAr || "",
        nameEn: room.hotel.nameEn || "",
      },
      mealPlan: room.mealPlan || "",
      maxOccupancy,
      quantity: roomsCount,
      roomsCount,
      checkIn: program.startDate,
      checkOut: program.endDate,
      chargeType: "PER_UNIT",
      pricingBasis,
      ...(pricingSnapshot ? { pricingSnapshot } : {}),
    };
  }

  if (componentType === READY_PACKAGE_COMPONENT_TYPES.TRIP_DEPARTURE) {
    const departure = await dependencies.findTripDeparture({
      ...activeFilter,
      status: TRIP_DEPARTURE_STATUS.SCHEDULED,
      departureAt: { $gt: new Date() },
    });
    if (!departure?.tripId) throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "items.productId");
    const trip = departure.tripId;
    if (
      ["ziyarat", "ziyarats"].includes(normalizedCategory) &&
      (trip.type !== "LAND" || !["TOUR", "ACTIVITY"].includes(trip.subtype))
    ) {
      throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "items.productId");
    }
    let pricingSnapshot;
    if (includePricing && departure.source === TRIP_SOURCES.API) {
      const offerId = departure.providerSnapshot?.offerId;
      const provider = departure.providerId || trip.providerId;
      if (!provider || !offerId) {
        throw new AppError("EXTERNAL_FLIGHT_UNAVAILABLE", 409, "items.productId");
      }
      const providerTotal = Number(departure.providerSnapshot?.total);
      const providerCurrency = String(
        departure.providerSnapshot?.currency || departure.pricing?.currency || "",
      ).toUpperCase();
      const result = await dependencies.revalidateExternalFlightOffer({
        provider,
        offerId,
        expected: {
          pricing: { total: providerTotal, currency: providerCurrency },
          passengers: { total: travelersCount },
        },
      });
      pricingSnapshot = {
        unitPrice: roundPrice(Number(result.offer.pricing.total) / travelersCount),
        amount: roundPrice(Number(result.offer.pricing.total)),
        currency: String(result.offer.pricing.currency || "").toUpperCase(),
      };
    } else if (includePricing) {
      pricingSnapshot = packageLine({
        domain: "TRIP_DEPARTURE",
        product: departure,
        chargeType: "PER_TRAVELER",
        quantity: travelersCount,
      });
    }
    return {
      ...baseSnapshot({
        item,
        componentType,
        product: trip,
        category: ["ziyarat", "ziyarats"].includes(normalizedCategory)
          ? "ziyarats"
          : normalizedCategory === "flights" || normalizedCategory === "flight"
            ? "flights"
            : "trips",
      }),
      type: trip.type === "AIR" ? "flight" : "trip",
      productId: departure._id,
      refId: departure._id,
      tripId: trip._id,
      departureId: departure._id,
      tripType: trip.type || "",
      scope: trip.scope || "",
      subtype: trip.subtype || "",
      source: departure.source || trip.source || "",
      fromCity: trip.fromCity || "",
      toCity: trip.toCity || "",
      departureAt: departure.departureAt,
      arrivalAt: departure.arrivalAt || null,
      quantity: travelersCount,
      chargeType: "PER_TRAVELER",
      external: departure.source === TRIP_SOURCES.API,
      ...(pricingSnapshot ? { pricingSnapshot } : {}),
    };
  }

  if (componentType === READY_PACKAGE_COMPONENT_TYPES.TRANSPORT) {
    const transport = await dependencies.findTransport(activeFilter);
    if (!transport) throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "items.productId");
    return {
      ...baseSnapshot({ item, componentType, product: transport, category: "transports" }),
      type: "transport",
      transportId: transport._id,
      startDate: program.startDate,
      endDate: program.endDate,
      quantity: travelersCount,
      chargeType: "PER_TRAVELER",
      isAlwaysAvailable: transport.isAlwaysAvailable === true,
      ...(includePricing
        ? {
            pricingSnapshot: {
              unitPrice: 0,
              amount: 0,
              currency: DEFAULT_CURRENCY,
              unpricedReason: "TRANSPORT_RESOURCE_NOT_PRICED",
            },
          }
        : {}),
    };
  }

  if (componentType === READY_PACKAGE_COMPONENT_TYPES.VISA) {
    const visa = await dependencies.findVisa(activeFilter);
    if (!visa) throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "items.productId");
    const pricingSnapshot = includePricing
      ? packageLine({
          domain: "VISA",
          product: visa,
          chargeType: "PER_TRAVELER",
          quantity: travelersCount,
        })
      : undefined;
    return {
      ...baseSnapshot({ item, componentType, product: visa, category: "visas" }),
      type: "visa",
      visaId: visa._id,
      quantity: travelersCount,
      chargeType: "PER_TRAVELER",
      isAlwaysAvailable: visa.isAlwaysAvailable === true,
      startDate: program.startDate,
      endDate: program.endDate,
      ...(pricingSnapshot ? { pricingSnapshot } : {}),
    };
  }

  if (componentType === READY_PACKAGE_COMPONENT_TYPES.EXTRA_SERVICE) {
    const service = await dependencies.findExtraService(activeFilter);
    if (!service) throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "items.productId");
    const pricingSnapshot = includePricing
      ? packageLine({
          domain: "EXTRA_SERVICE",
          product: service,
          chargeType: "PER_TRAVELER",
          quantity: travelersCount,
        })
      : undefined;
    return {
      ...baseSnapshot({ item, componentType, product: service, category: "extraServices" }),
      type: "extraService",
      extraServiceId: service._id,
      quantity: travelersCount,
      chargeType: "PER_TRAVELER",
      isAlwaysAvailable: service.isAlwaysAvailable === true,
      startDate: program.startDate,
      endDate: program.endDate,
      ...(pricingSnapshot ? { pricingSnapshot } : {}),
    };
  }

  const rental = await dependencies.findVehicleRental(activeFilter);
  if (!rental?.transport) throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "items.productId");
  const requiredVehicles = calculateRequiredVehicles({
    pilgrimsCount: travelersCount,
    capacity: rental.transport.capacity,
  });
  let pricingSnapshot;
  if (includePricing) {
    const durationUnits = rental.rentalType === "trip"
      ? 1
      : resolveRentalDurationUnits({
          rentalType: rental.rentalType,
          startDate: program.startDate,
          endDate: program.endDate,
        });
    const unitDates = rental.rentalType === "trip"
      ? [program.startDate || null]
      : resolveRentalUnitDates({
          rentalType: rental.rentalType,
          startDate: program.startDate,
          units: durationUnits,
        });
    const rates = unitDates.map((date) =>
      date
        ? getPriceForDate(date, rental.pricing, { endExclusive: true })
        : { price: rental.pricing?.basePrice || 0, source: "base" },
    );
    const pricePerVehicle = roundPrice(
      rates.reduce((sum, rate) => sum + Number(rate.price || 0), 0),
    );
    pricingSnapshot = packageLine({
      domain: "VEHICLE_RENTAL",
      product: rental,
      unitPrice: pricePerVehicle,
      priceSource: rates.some(({ source }) => source === "period") ? "seasonal" : "base",
      chargeType: "PER_UNIT",
      quantity: requiredVehicles,
    });
  }
  return {
    ...baseSnapshot({ item, componentType, product: rental, category: "vehicleRentals" }),
    type: "vehicleRental",
    vehicleRentalId: rental._id,
    transportId: rental.transport._id,
    rentalType: rental.rentalType,
    passengerCapacityPerUnit: rental.transport.capacity,
    requiredVehicles,
    quantity: requiredVehicles,
    chargeType: "PER_UNIT",
    isAlwaysAvailable: rental.isAlwaysAvailable === true,
    startDate: program.startDate,
    endDate: program.endDate,
    ...(pricingSnapshot ? { pricingSnapshot } : {}),
  };
};

export const resolveReadyPackageComposition = async ({
  program,
  travelersCount = 1,
  dependencies = {},
  includePricing = false,
}) => {
  const safeTravelersCount = Math.max(1, Number(travelersCount) || 1);
  const deps = dependenciesOf(dependencies);
  const snapshots = [];
  const singletonTypes = new Set();

  for (const item of program.items || []) {
    const snapshot = await resolveItem({
      item,
      program,
      travelersCount: safeTravelersCount,
      dependencies: deps,
      includePricing,
    });
    if (snapshot.componentType !== READY_PACKAGE_COMPONENT_TYPES.EXTRA_SERVICE) {
      if (singletonTypes.has(snapshot.componentType)) {
        throw new AppError("UMRAH_PROGRAM_COMPONENT_DUPLICATE", 400, "items", {
          componentType: snapshot.componentType,
        });
      }
      singletonTypes.add(snapshot.componentType);
    }
    snapshots.push(snapshot);
  }

  return snapshots;
};

const allocationWeightsFor = (items) => {
  const values = items.map((item) => Number(item.pricingSnapshot?.amount || 0));
  const total = values.reduce((sum, value) => sum + value, 0);
  const positiveIndexes = values
    .map((value, index) => (value > 0 ? index : -1))
    .filter((index) => index >= 0);
  if (total <= 0) {
    const weight = roundPrice(100 / items.length);
    return items.map((item, index) =>
      index === items.length - 1
        ? roundPrice(100 - weight * (items.length - 1))
        : weight,
    );
  }

  let allocated = 0;
  return values.map((value, index) => {
    if (value <= 0) return 0;
    const isLast = index === positiveIndexes[positiveIndexes.length - 1];
    const weight = isLast
      ? roundPrice(100 - allocated)
      : roundPrice((value / total) * 100);
    allocated = roundPrice(allocated + weight);
    return weight;
  });
};

export const resolveReadyPackagePricing = async ({
  program,
  dependencies = {},
}) => {
  const travelersCount = Math.max(1, Number(program.capacity?.totalSeats) || 1);
  const composition = await resolveReadyPackageComposition({
    program,
    travelersCount,
    dependencies,
    includePricing: true,
  });
  if (!composition.length) {
    throw new AppError("PACKAGE_PRICING_ITEMS_REQUIRED", 400, "items");
  }

  const currency = String(program.pricing?.currency || DEFAULT_CURRENCY).toUpperCase();
  const pricedCurrencies = new Set(
    composition
      .filter((item) => Number(item.pricingSnapshot?.amount || 0) > 0)
      .map((item) => item.pricingSnapshot.currency),
  );
  if (
    pricedCurrencies.size > 1 ||
    (pricedCurrencies.size === 1 && !pricedCurrencies.has(currency))
  ) {
    throw new AppError("PRICING_CURRENCY_MISMATCH", 400, "pricing.currency", {
      programCurrency: currency,
      serviceCurrencies: [...pricedCurrencies],
    });
  }

  const componentTotal = roundPrice(
    composition.reduce(
      (sum, item) => sum + Number(item.pricingSnapshot?.amount || 0),
      0,
    ),
  );
  const componentTotals = composition.map((item) =>
    roundPrice(Number(item.pricingSnapshot?.amount || 0)),
  );
  const weights = allocationWeightsFor(composition);
  const items = (program.items || []).map((item, index) => ({
    ...item,
    priceAtTime: Number(composition[index].pricingSnapshot?.unitPrice || 0),
    refundAllocationWeight: weights[index],
    quantity: Number(composition[index].quantity || 1),
    currency: Number(composition[index].pricingSnapshot?.amount || 0) > 0
      ? composition[index].pricingSnapshot.currency
      : currency,
  }));
  const mode = String(program.pricing?.mode || "FIXED").toUpperCase();
  let basePrice = Number(program.pricing?.basePrice || 0);
  if (mode === "AUTO") {
    basePrice = roundPrice(componentTotal / travelersCount);
  } else if (mode === "MARKUP") {
    const markupType = String(program.pricing?.markup?.type || "").toUpperCase();
    const markupValue = Number(program.pricing?.markup?.value || 0);
    if (!["AMOUNT", "PERCENTAGE"].includes(markupType) || !Number.isFinite(markupValue) || markupValue < 0) {
      throw new AppError("PROGRAM_MARKUP_INVALID", 400, "pricing.markup");
    }
    const perTravelerTotal = componentTotal / travelersCount;
    const markupAmount = markupType === "PERCENTAGE"
      ? perTravelerTotal * (markupValue / 100)
      : markupValue;
    basePrice = roundPrice(perTravelerTotal + markupAmount);
  } else if (mode !== "FIXED") {
    throw new AppError("PROGRAM_PRICING_MODE_INVALID", 400, "pricing.mode");
  }

  if (!Number.isFinite(basePrice) || basePrice < 0) {
    throw new AppError("PRICING_VALUE_INVALID", 400, "pricing.basePrice");
  }

  const discountType = String(program.pricing?.discountType || "none").toLowerCase();
  const discountValue = discountType === "percentage"
    ? Number(program.pricing?.discountPercentage || 0)
    : discountType === "fixed"
      ? Number(program.pricing?.discountAmount || 0)
      : 0;
  const saleLine = calculatePricingLine({
    sourceType: "UMRAH_PROGRAM",
    sourceId: program._id || null,
    chargeType: "PER_TRAVELER",
    unitPrice: basePrice,
    quantity: 1,
    currency,
    adminDiscount: {
      enabled: ["percentage", "fixed"].includes(discountType),
      type: discountType === "percentage" ? "PERCENTAGE" : "FIXED",
      value: discountValue,
      expiresAt: program.pricing?.discountExpiresAt || null,
    },
    tax: program.pricingPolicy?.tax || { enabled: false, rate: 0, inclusive: false },
    couponEligible: program.pricingPolicy?.couponEligible === true,
  });

  return {
    items,
    componentTotals,
    pricing: {
      mode,
      markup: program.pricing?.markup || null,
      basePrice,
      totalPrice: saleLine.total,
      finalPrice: saleLine.total,
      tax: saleLine.tax.amount,
      discount: saleLine.adminDiscount.amount,
      discountType,
      discountPercentage: discountType === "percentage" ? discountValue : 0,
      discountAmount: discountType === "fixed" ? discountValue : 0,
      currency,
    },
    summary: {
      currency,
      itemsReferenceTotal: componentTotal,
      totalBeforeDiscount: saleLine.subtotal,
      discountValue: saleLine.adminDiscount.amount,
      taxValue: saleLine.tax.amount,
      finalPrice: saleLine.total,
      perTravelerServiceTotal: roundPrice(componentTotal / travelersCount),
      unpricedComponents: composition
        .filter((item) => item.pricingSnapshot?.unpricedReason)
        .map((item) => item.pricingSnapshot.unpricedReason),
    },
  };
};

export const resolveReadyPackageDraftContract = async ({ source, dependencies = {} }) => {
  const explicitContext = String(
    source.bookingContext || source.data?.packageType || source.data?.bookingType || "",
  ).toUpperCase();
  if (explicitContext !== "READY_PACKAGE") return null;

  const programId = source.program?.programId;
  assertObjectId(programId, "program.programId");
  const deps = dependenciesOf(dependencies);
  const program = await deps.findProgram({
    _id: programId,
    isDeleted: false,
    isActive: true,
    status: UMRAH_PROGRAM_STATUS.ACTIVE,
  });
  if (!program) throw new AppError("PROGRAM_NOT_BOOKABLE", 409, "program.programId");

  const composition = await resolveReadyPackageComposition({
    program,
    travelersCount: travelerCountOf(source),
    dependencies,
  });

  return {
    program: {
      programId: program._id,
      nameAr: program.nameAr || "",
      nameEn: program.nameEn || "",
      startDate: program.startDate,
      endDate: program.endDate,
    },
    composition,
  };
};

export const validateReadyPackageCompositionForPublication = async ({
  program,
  dependencies = {},
}) => {
  assertReadyPackageAllocationWeights(program.items || []);
  return resolveReadyPackageComposition({
    program,
    travelersCount: Math.max(1, Number(program.capacity?.totalSeats) || 1),
    dependencies,
  });
};
