import { buildBookingItemsFromDraft } from "./draft-booking-service.js";
import { INVENTORY_TYPES } from "../../constants/inventory/inventory-types.js";
import { INVENTORY_RESERVATION_MODES } from "../../constants/inventory/inventory-reservation-modes.js";
import AppError from "../../utils/AppError.js";
import { TRIP_SOURCES } from "../../constants/trips/trip.constants.js";

const getPositiveInteger = (value, fallback = 1) => {
  const number = Number(value);

  if (!Number.isFinite(number) || number <= 0) {
    return fallback;
  }

  return Math.max(1, Math.floor(number));
};

const addPeriodReservation = (reservations, {
  inventoryType,
  itemId,
  startDate,
  endDate,
  quantity,
  defaultTotal = 0,
}) => {
  if (!itemId || !startDate || !endDate) return;

  reservations.push({
    inventoryType,
    reservationMode: INVENTORY_RESERVATION_MODES.PERIOD,
    itemId,
    startDate,
    endDate,
    quantity: getPositiveInteger(quantity, 1),
    defaultTotal: Math.max(Number(defaultTotal) || 0, 0),
  });
};

const addSingleReservation = (reservations, {
  inventoryType,
  itemId,
  date,
  quantity,
  defaultTotal = 0,
}) => {
  if (!itemId || !date) return;

  reservations.push({
    inventoryType,
    reservationMode: INVENTORY_RESERVATION_MODES.SINGLE,
    itemId,
    date,
    quantity: getPositiveInteger(quantity, 1),
    defaultTotal: Math.max(Number(defaultTotal) || 0, 0),
  });
};

const mergeInventoryReservations = (reservations) => {
  const merged = new Map();

  for (const reservation of reservations) {
    const key = [
      reservation.inventoryType,
      reservation.reservationMode,
      String(reservation.itemId),
      reservation.date ? new Date(reservation.date).toISOString() : "",
      reservation.startDate ? new Date(reservation.startDate).toISOString() : "",
      reservation.endDate ? new Date(reservation.endDate).toISOString() : "",
    ].join(":");
    const existing = merged.get(key);

    if (existing) {
      existing.quantity += reservation.quantity;
      existing.defaultTotal = Math.max(
        existing.defaultTotal,
        reservation.defaultTotal,
      );
    } else {
      merged.set(key, { ...reservation });
    }
  }

  return [...merged.values()];
};

/*
ترجمة نقية من شكل DraftBooking إلى متطلبات المخزون.
لا تحجز موارد ولا تعرف أي شيء عن InventoryHold أو Payment.
*/
export const buildInventoryRequirementsFromDraft = ({ draft, visaInventory = null }) => {
  const safeDraft = draft || {};
  const travelersCount = Math.max(
    1,
    (Array.isArray(safeDraft.travelers) ? safeDraft.travelers.length : 0) || Number(safeDraft.data?.searchCriteria?.travelersCount || 0),
  );
  const bookingItems = buildBookingItemsFromDraft(safeDraft);
  const readyComposition = Array.isArray(safeDraft.readyPackageComposition)
    ? safeDraft.readyPackageComposition
    : [];
  const readyComponent = (type) => readyComposition.find(
    (item) => item?.componentType === type,
  );
  const inventoryReservations = [];

  const room = bookingItems?.room;
  addPeriodReservation(inventoryReservations, {
    inventoryType: INVENTORY_TYPES.ROOM_TYPE,
    itemId: room?.roomTypeId,
    startDate: room?.checkIn,
    endDate: room?.checkOut,
    quantity: room?.quantity,
  });

  const trip = bookingItems?.trip;
  const tripQuantity =
    trip?.chargeType === "PER_UNIT" ? trip?.quantity : travelersCount;
  const isExternalTrip =
    trip?.source === TRIP_SOURCES.API ||
    Boolean(trip?.external?.provider) ||
    Boolean(safeDraft?.trip?.external?.provider);

  if (!isExternalTrip && (trip?.tripId || trip?.departureId || trip?.departureAt)) {
    if (!trip?.tripId || !trip?.departureId || !trip?.departureAt) {
      throw new AppError(
        "TRIP_DEPARTURE_DATA_INCOMPLETE",
        400,
        "trip.departureId",
      );
    }

    addSingleReservation(inventoryReservations, {
      inventoryType: INVENTORY_TYPES.TRIP_DEPARTURE,
      itemId: trip.departureId,
      date: trip.departureAt,
      quantity: tripQuantity,
      defaultTotal: 0,
    });
  }

  const transport = bookingItems?.transport;
  if (readyComponent("TRANSPORT")?.isAlwaysAvailable !== true) {
    addPeriodReservation(inventoryReservations, {
      inventoryType: INVENTORY_TYPES.TRANSPORT,
      itemId: transport?.transportId,
      startDate: transport?.startDate,
      endDate: transport?.endDate,
      quantity:
        transport?.chargeType === "PER_TRAVELER"
          ? travelersCount
          : transport?.quantity,
    });
  }

  const vehicleRental = bookingItems?.vehicleRental;
  if (readyComponent("VEHICLE_RENTAL")?.isAlwaysAvailable !== true) {
    addPeriodReservation(inventoryReservations, {
      inventoryType: INVENTORY_TYPES.VEHICLE_RENTAL,
      itemId: vehicleRental?.vehicleRentalId,
      startDate: vehicleRental?.startDate,
      endDate: vehicleRental?.endDate,
      quantity: vehicleRental?.quantity,
    });
  }

  const visa = bookingItems?.visa;
  if (readyComponent("VISA")?.isAlwaysAvailable !== true && visaInventory?.isAlwaysAvailable !== true) {
    addPeriodReservation(inventoryReservations, {
      inventoryType: INVENTORY_TYPES.VISA,
      itemId: visa?.visaId,
      startDate: visaInventory?.startDate || safeDraft.program?.startDate,
      endDate: visaInventory?.endDate || safeDraft.program?.endDate,
      quantity:
        visa?.chargeType === "PER_UNIT"
          ? visa?.quantity
          : travelersCount,
    });
  }

  for (const service of readyComposition.filter(
    (item) => item?.componentType === "EXTRA_SERVICE" && item.isAlwaysAvailable !== true,
  )) {
    addPeriodReservation(inventoryReservations, {
      inventoryType: INVENTORY_TYPES.EXTRA_SERVICE,
      itemId: service.extraServiceId,
      startDate: service.startDate,
      endDate: service.endDate,
      quantity: service.quantity,
    });
  }

  for (const line of safeDraft.pricing?.lines || []) {
    if (String(line?.sourceType || "").toUpperCase() !== "EXTRA_SERVICE") continue;
    if (line.breakdown?.type !== "EXTRA_SERVICE") {
      throw new AppError(
        "EXTRA_SERVICE_INVENTORY_POLICY_REQUIRED",
        409,
        "pricing.lines",
      );
    }
    if (line.breakdown.isAlwaysAvailable === true) continue;
    const startDate = safeDraft.program?.startDate || safeDraft.data?.searchCriteria?.startDate;
    const endDate = safeDraft.program?.endDate || safeDraft.data?.searchCriteria?.endDate;
    if (!startDate || !endDate || new Date(endDate) <= new Date(startDate)) {
      throw new AppError(
        "EXTRA_SERVICE_INVENTORY_PERIOD_REQUIRED",
        400,
        "program",
      );
    }
    addPeriodReservation(inventoryReservations, {
      inventoryType: INVENTORY_TYPES.EXTRA_SERVICE,
      itemId: line.sourceId,
      startDate,
      endDate,
      quantity: line.quantity,
    });
  }

  return {
    programReservation: safeDraft.program?.programId
      ? {
          programId: safeDraft.program.programId,
          seats: travelersCount,
        }
      : null,
    inventoryReservations: mergeInventoryReservations(inventoryReservations),
  };
};
