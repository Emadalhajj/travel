import Transport from "../../models/transportition/transport-model.js";
import Trip from "../../models/transportition/trip-model.js";
import TripDeparture from "../../models/transportition/trip-departure-model.js";
import VehicleRental from "../../models/transportition/vehicle-rental-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import Inventory from "../../models/inventory-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import { BOOKING_STATUS } from "../../constants/booking/booking-status.js";
import { DRAFT_BOOKING_STATUS } from "../../constants/draft-bookings/draft-booking-status.js";
import { INVENTORY_HOLD_STATUSES } from "../../constants/inventory/inventory-hold-statuses.js";
import { INVENTORY_TYPES } from "../../constants/inventory/inventory-types.js";
import { TRIP_DEPARTURE_STATUS } from "../../constants/trips/trip-departure.constants.js";
import AppError from "../../utils/AppError.js";
import { softDeleteDocument } from "../../utils/softDelete.js";

const activeTransportSelection = (id) => ({
  $or: [
    { "transport.transportId": id },
    {
      "data.selectedProducts": {
        $elemMatch: {
          $and: [
            {
              $or: [
                { category: { $in: ["transport", "transports", "transfer"] } },
                { type: { $in: ["transport", "transports", "transfer"] } },
                { productType: { $in: ["transport", "transports", "transfer"] } },
              ],
            },
            {
              $or: [
                { transportId: id },
                { productId: id },
                { refId: id },
                { _id: id },
              ],
            },
          ],
        },
      },
    },
  ],
});

export const retireTransportService = async ({
  transportId,
  actorId,
  now = new Date(),
  dependencies = {},
}) => {
  const deps = {
    findTransport: (filter) => Transport.findOne(filter),
    hasActiveVehicleRental: (id) => VehicleRental.exists({
      transport: id,
      isActive: true,
      isDeleted: false,
    }),
    hasActiveTrip: (id) => Trip.exists({
      $or: [{ transportId: id }, { vehicleType: id }],
      isActive: true,
      isDeleted: false,
    }),
    hasFutureDeparture: (id) => TripDeparture.exists({
      "segments.transportId": id,
      departureAt: { $gte: now },
      status: { $in: [
        TRIP_DEPARTURE_STATUS.DRAFT,
        TRIP_DEPARTURE_STATUS.SCHEDULED,
      ] },
      isActive: true,
      isDeleted: false,
    }),
    hasActiveDraft: (id) => DraftBooking.exists({
      ...activeTransportSelection(id),
      status: { $in: [
        DRAFT_BOOKING_STATUS.DRAFT,
        DRAFT_BOOKING_STATUS.PENDING_REVIEW,
      ] },
      isDeleted: false,
    }),
    hasActiveBooking: (id) => Booking.exists({
      "bookingItems.transport.transportId": id,
      bookingStatus: { $in: [
        BOOKING_STATUS.DRAFT,
        BOOKING_STATUS.PENDING,
        BOOKING_STATUS.CONFIRMED,
      ] },
      isDeleted: false,
    }),
    hasReservedInventory: (id) => Inventory.exists({
      inventoryType: INVENTORY_TYPES.TRANSPORT,
      itemId: id,
      isDeleted: false,
      $or: [{ reserved: { $gt: 0 } }, { blocked: { $gt: 0 } }],
    }),
    hasActiveHold: (id) => InventoryHold.exists({
      status: { $in: [
        INVENTORY_HOLD_STATUSES.CREATING,
        INVENTORY_HOLD_STATUSES.HELD,
        INVENTORY_HOLD_STATUSES.RELEASING,
        INVENTORY_HOLD_STATUSES.RELEASE_FAILED,
      ] },
      isActive: true,
      inventoryReservations: {
        $elemMatch: {
          inventoryType: INVENTORY_TYPES.TRANSPORT,
          itemId: id,
          releasedAt: null,
        },
      },
    }),
    softDelete: softDeleteDocument,
    ...dependencies,
  };

  const transport = await deps.findTransport({
    _id: transportId,
    isDeleted: { $ne: true },
  });
  if (!transport) throw new AppError("TRANSPORT_NOT_FOUND", 404, "transport");

  const dependencyChecks = await Promise.all([
    deps.hasActiveVehicleRental(transport._id),
    deps.hasActiveTrip(transport._id),
    deps.hasFutureDeparture(transport._id),
    deps.hasActiveDraft(transport._id),
    deps.hasActiveBooking(transport._id),
    deps.hasReservedInventory(transport._id),
    deps.hasActiveHold(transport._id),
  ]);
  if (dependencyChecks.some(Boolean)) {
    throw new AppError("TRANSPORT_HAS_ACTIVE_DEPENDENCIES", 409, "transport");
  }

  transport.isActive = false;
  await deps.softDelete({ document: transport, userId: actorId });
  return transport;
};
