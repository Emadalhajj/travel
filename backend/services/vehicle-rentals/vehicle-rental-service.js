import VehicleRental from "../../models/transportition/vehicle-rental-model.js";
import Transport from "../../models/transportition/transport-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import Inventory from "../../models/inventory-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import AppError from "../../utils/AppError.js";
import { softDeleteDocument } from "../../utils/softDelete.js";
import { validatePricingPeriods } from "../validators/roomType-validation.js";
import { DRAFT_BOOKING_STATUS } from "../../constants/draft-bookings/draft-booking-status.js";
import { BOOKING_STATUS } from "../../constants/booking/booking-status.js";
import { INVENTORY_TYPES } from "../../constants/inventory/inventory-types.js";
import { INVENTORY_HOLD_STATUSES } from "../../constants/inventory/inventory-hold-statuses.js";

const rentalAliases = ["vehicle", "vehicles", "vehicleRental", "vehicleRentals", "VEHICLE_RENTAL"];
const activeSelection = (id) => ({
  $or: [
    { "vehicleRental.vehicleRentalId": id },
    { "data.selectedProducts": { $elemMatch: {
      $and: [
        { $or: [
          { category: { $in: rentalAliases } },
          { type: { $in: rentalAliases } },
          { productType: { $in: rentalAliases } },
        ] },
        { $or: [{ vehicleRentalId: id }, { productId: id }, { refId: id }, { _id: id }] },
      ],
    } } },
  ],
});

export const ensureActiveRentalTransport = async (transportId, { TransportModel = Transport } = {}) => {
  const transport = await TransportModel.findOne({
    _id: transportId,
    isActive: true,
    isDeleted: { $ne: true },
    capacity: { $gte: 1 },
  }).lean();
  if (!transport) {
    throw new AppError("VEHICLE_RENTAL_TRANSPORT_UNAVAILABLE", 409, "transport");
  }
  return transport;
};

const validateDomain = async ({ data, isArabic, dependencies = {} }) => {
  const ensureTransport = dependencies.ensureTransport || ensureActiveRentalTransport;
  await ensureTransport(data.transport);
  const errors = validatePricingPeriods(data.pricing?.pricingPeriods || [], isArabic);
  if (errors.length) {
    const error = new AppError("PRICING_PERIODS_INVALID", 400, "pricing.pricingPeriods");
    error.errors = errors;
    throw error;
  }
};

export const createVehicleRentalService = async ({ data, actorId, isArabic = true, dependencies = {} }) => {
  await validateDomain({ data, isArabic, dependencies });
  return VehicleRental.create({ ...data, createdBy: actorId || null });
};

export const updateVehicleRentalService = async ({ rentalId, data, actorId, isArabic = true, dependencies = {} }) => {
  const findRental = dependencies.findRental || ((filter) => VehicleRental.findOne(filter));
  const rental = await findRental({ _id: rentalId, isDeleted: { $ne: true } });
  if (!rental) throw new AppError("VEHICLE_RENTAL_NOT_FOUND", 404, "vehicleRental");
  await validateDomain({ data, isArabic, dependencies });
  Object.assign(rental, data, { updatedBy: actorId || null });
  await rental.save();
  return rental;
};

export const retireVehicleRentalService = async ({ rentalId, actorId, dependencies = {} }) => {
  const deps = {
    findRental: (filter) => VehicleRental.findOne(filter),
    hasActiveDraft: (id) => DraftBooking.exists({
      ...activeSelection(id),
      status: { $in: [DRAFT_BOOKING_STATUS.DRAFT, DRAFT_BOOKING_STATUS.PENDING_REVIEW] },
      isDeleted: false,
    }),
    hasActiveBooking: (id) => Booking.exists({
      "bookingItems.vehicleRental.vehicleRentalId": id,
      bookingStatus: { $in: [BOOKING_STATUS.DRAFT, BOOKING_STATUS.PENDING, BOOKING_STATUS.CONFIRMED] },
      isDeleted: false,
    }),
    hasReservedInventory: (id) => Inventory.exists({
      inventoryType: INVENTORY_TYPES.VEHICLE_RENTAL,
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
      inventoryReservations: { $elemMatch: {
        inventoryType: INVENTORY_TYPES.VEHICLE_RENTAL,
        itemId: id,
        releasedAt: null,
      } },
    }),
    softDelete: softDeleteDocument,
    ...dependencies,
  };
  const rental = await deps.findRental({ _id: rentalId, isDeleted: { $ne: true } });
  if (!rental) throw new AppError("VEHICLE_RENTAL_NOT_FOUND", 404, "vehicleRental");

  const checks = await Promise.all([
    deps.hasActiveDraft(rental._id),
    deps.hasActiveBooking(rental._id),
    deps.hasReservedInventory(rental._id),
    deps.hasActiveHold(rental._id),
  ]);
  if (checks.some(Boolean)) {
    throw new AppError("VEHICLE_RENTAL_HAS_ACTIVE_DEPENDENCIES", 409, "vehicleRental");
  }

  rental.isActive = false;
  await deps.softDelete({ document: rental, userId: actorId });
  return rental;
};

