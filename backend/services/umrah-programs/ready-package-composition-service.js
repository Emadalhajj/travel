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
import { calculateRequiredVehicles } from "../vehicle-rentals/vehicle-rental-contract.js";
import { getPriceForDate } from "../pricing/priceEngine.js";
import { assertReadyPackageAllocationWeights } from "../pricing/component-financial-allocation-service.js";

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

const travelerCountOf = (source = {}) => Math.max(
  1,
  Number(source.travelers?.length || source.data?.searchCriteria?.travelersCount || 1) || 1,
);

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
  currency: "SAR",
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
      subtotal: rate * rooms,
    });
  }
  if (!nightlyRates.length) {
    throw new AppError("PACKAGE_HOTEL_NIGHTLY_ALLOCATION_REQUIRED", 409, "items");
  }
  return { nightlyRates };
};

const resolveItem = async ({ item, program, travelersCount, dependencies }) => {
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
      pricingBasis: accommodationNightlyBasis({
        room,
        startDate: program.startDate,
        endDate: program.endDate,
        rooms: roomsCount,
      }),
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
    };
  }

  if (componentType === READY_PACKAGE_COMPONENT_TYPES.VISA) {
    const visa = await dependencies.findVisa(activeFilter);
    if (!visa) throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "items.productId");
    return {
      ...baseSnapshot({ item, componentType, product: visa, category: "visas" }),
      type: "visa",
      visaId: visa._id,
      quantity: travelersCount,
      chargeType: "PER_TRAVELER",
      isAlwaysAvailable: visa.isAlwaysAvailable === true,
      startDate: program.startDate,
      endDate: program.endDate,
    };
  }

  if (componentType === READY_PACKAGE_COMPONENT_TYPES.EXTRA_SERVICE) {
    const service = await dependencies.findExtraService(activeFilter);
    if (!service) throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "items.productId");
    return {
      ...baseSnapshot({ item, componentType, product: service, category: "extraServices" }),
      type: "extraService",
      extraServiceId: service._id,
      quantity: travelersCount,
      chargeType: "PER_TRAVELER",
      isAlwaysAvailable: service.isAlwaysAvailable === true,
      startDate: program.startDate,
      endDate: program.endDate,
    };
  }

  const rental = await dependencies.findVehicleRental(activeFilter);
  if (!rental?.transport) throw new AppError("PRICING_PRODUCT_UNAVAILABLE", 409, "items.productId");
  const requiredVehicles = calculateRequiredVehicles({
    pilgrimsCount: travelersCount,
    capacity: rental.transport.capacity,
  });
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
  };
};

export const resolveReadyPackageComposition = async ({
  program,
  travelersCount = 1,
  dependencies = {},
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
