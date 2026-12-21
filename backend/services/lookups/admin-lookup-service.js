import Hotel from "../../models/hotels/hotel-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import Trip from "../../models/transportition/trip-model.js";
import Transport from "../../models/transportition/transport-model.js";
import VehicleRental from "../../models/transportition/vehicle-rental-model.js";
import ExtraService from "../../models/extra-services/extra-service-model.js";
import Visa from "../../models/visa-model.js";
import UmrahProgram from "../../models/umrah-programs/umrah-program-model.js";
import PaymentMethod from "../../models/payments/payment-method-model.js";
import PaymentProvider from "../../models/payments/payment-provider-model.js";
import BankAccount from "../../models/payments/bank-account-model.js";
import TripDeparture from "../../models/transportition/trip-departure-model.js";
import { TRIP_DEPARTURE_STATUS } from "../../constants/trips/trip-departure.constants.js";
import { TRIP_SOURCES } from "../../constants/trips/trip.constants.js";
import { getCompatibleTransportTypesForTrip } from "../transports/transport-capacity-service.js";

const MAX_LIMIT = 100;

export const ADMIN_LOOKUP_DEFINITIONS = Object.freeze({
  hotels: { model: Hotel, fields: "nameAr nameEn" },
  "room-types": { model: RoomType, fields: "nameAr nameEn hotel pricingPolicy.couponEligible", populate: { path: "hotel", select: "nameAr nameEn" } },
  trips: { model: Trip, fields: "nameAr nameEn" },
  "trip-departures": {
    model: TripDeparture,
    fields: "tripId departureAt capacity.totalSeats serviceNumber pricingPolicy.couponEligible",
    populate: { path: "tripId", select: "nameAr nameEn" },
    query: () => ({
      status: TRIP_DEPARTURE_STATUS.SCHEDULED,
      source: TRIP_SOURCES.MANUAL,
      departureAt: { $gt: new Date() },
      isActive: true,
    }),
    sort: { departureAt: 1 },
    map: (row) => {
      const departureAt = row.departureAt instanceof Date
        ? row.departureAt.toISOString()
        : row.departureAt;
      const suffix = [row.serviceNumber, departureAt]
        .filter(Boolean)
        .join(" — ");
      const label = (name) => [name, suffix].filter(Boolean).join(" — ");

      return {
        value: row._id,
        _id: row._id,
        couponEligible: row.pricingPolicy?.couponEligible === true,
        labelAr: label(row.tripId?.nameAr || row.tripId?.nameEn || ""),
        labelEn: label(row.tripId?.nameEn || row.tripId?.nameAr || ""),
        date: departureAt,
        total: Number(row.capacity?.totalSeats || 0),
      };
    },
  },
  // Departure scheduling validates the selected vehicle's capacity in the
  // client before submission, so this lookup must include the authoritative
  // persisted capacity rather than making an absent field look like zero.
  transports: {
    model: Transport,
    fields: "nameAr nameEn capacity vehicleType",
    map: (row) => ({
      _id: row._id,
      nameAr: row.nameAr || "",
      nameEn: row.nameEn || "",
      capacity: Number(row.capacity || 0),
      vehicleType: row.vehicleType || "",
    }),
  },
  "vehicle-rentals": { model: VehicleRental, fields: "nameAr nameEn pricingPolicy.couponEligible" },
  "extra-services": { model: ExtraService, fields: "nameAr nameEn pricingPolicy.couponEligible" },
  visas: { model: Visa, fields: "name.ar name.en pricingPolicy.couponEligible" },
  "umrah-programs": { model: UmrahProgram, fields: "nameAr nameEn pricingPolicy.couponEligible" },
  "payment-methods": {
    model: PaymentMethod,
    fields: "code nameAr nameEn configurationType requiresBankAccount requiresPaymentProvider isActive",
    map: (row) => row,
  },
  "payment-providers": {
    model: PaymentProvider,
    fields: "code nameAr nameEn supportedPaymentMethods isActive",
    map: (row) => row,
  },
  "bank-accounts": {
    model: BankAccount,
    fields: "bankNameAr bankNameEn accountNameAr accountNameEn beneficiaryName iban isActive",
    map: (row) => row,
  },
});

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function getAdminLookupService({
  type,
  search,
  tripType,
  limit = 100,
  offset = 0,
  couponTargets = false,
  definitionsMap = ADMIN_LOOKUP_DEFINITIONS,
}) {
  const definition = definitionsMap[type];
  if (!definition) {
    const error = new Error("Unsupported lookup type");
    error.statusCode = 400;
    throw error;
  }

  const boundedLimit = Math.min(Math.max(Number(limit) || 100, 1), MAX_LIMIT);
  const query = {
    isActive: { $ne: false },
    isDeleted: { $ne: true },
    ...(couponTargets && type === "trip-departures" ? { status: TRIP_DEPARTURE_STATUS.SCHEDULED } : definition.query?.() || {}),
  };
  if (type === "transports" && tripType) {
    const vehicleTypes = getCompatibleTransportTypesForTrip(tripType);
    if (vehicleTypes) query.vehicleType = { $in: vehicleTypes };
  }
  if (search) {
    const pattern = new RegExp(escapeRegex(search), "i");
    query.$or = type === "visas"
      ? [{ "name.ar": pattern }, { "name.en": pattern }]
      : [{ nameAr: pattern }, { nameEn: pattern }];
  }

  let rowsQuery = definition.model
    .find(query)
    .select(definition.fields)
    .sort(definition.sort || (type === "visas" ? { "name.en": 1 } : { nameEn: 1 }))
    .limit(boundedLimit);

  if (Number(offset) > 0) rowsQuery = rowsQuery.skip(Math.floor(Number(offset)));

  if (definition.populate) {
    rowsQuery = rowsQuery.populate(definition.populate);
  }

  const rows = await rowsQuery.lean();

  return rows.map(definition.map || ((row) => ({
    _id: row._id,
    nameAr: row.nameAr ?? row.name?.ar ?? "",
    nameEn: row.nameEn ?? row.name?.en ?? "",
    couponEligible: row.pricingPolicy?.couponEligible === true,
    ...(row.hotel && typeof row.hotel === "object" ? { hotel: row.hotel } : {}),
  })));
}

export async function getHotelLookupByIdService(hotelId) {
  return Hotel.findOne({ _id: hotelId, isDeleted: { $ne: true } })
    .select("nameAr nameEn")
    .lean();
}
