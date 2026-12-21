import RoomType from "../../models/hotels/roomType-model.js";
import Hotel from "../../models/hotels/hotel-model.js";
import Inventory from "../../models/inventory-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import AppError from "../../utils/AppError.js";
import { normalizeString } from "../../utils/generic/normalizeString.js";
import { normalizeArray } from "../../utils/generic/normalizeArray.js";
import { normalizeBoolean } from "../../utils/generic/normalizeBoolean.js";
import { validateUniqueFields } from "../../validators/validateUniqueFields.js";
import { validatePricingPeriods } from "../validators/roomType-validation.js";
import { deleteImagesFromDisk } from "../../utils/imageManager.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { DRAFT_BOOKING_STATUS } from "../../constants/draft-bookings/draft-booking-status.js";
import { BOOKING_STATUS } from "../../constants/booking/booking-status.js";
import { INVENTORY_HOLD_STATUSES } from "../../constants/inventory/inventory-hold-statuses.js";
import { INVENTORY_TYPES } from "../../constants/inventory/inventory-types.js";
import { softDeleteDocument } from "../../utils/softDelete.js";

const auditReq = (actorId) => actorId ? { user: { _id: actorId }, headers: {} } : null;
const optionalNumber = (v) => v === "" || v == null ? undefined : Number(v);
const urls = (items) => normalizeArray(items).map((item) => item?.url || item).filter(Boolean);
const normalizePeriods = (items = []) => normalizeArray(items).map((p) => ({ ...p,
  nameAr: normalizeString(p.nameAr), nameEn: normalizeString(p.nameEn), days: normalizeArray(p.days),
  price: Number(p.price) || 0, priority: Number(p.priority) || 0, isActive: normalizeBoolean(p.isActive),
}));
const normalizeRoom = (data, current = {}) => ({
  ...data,
  hotel: data.hotel || current.hotel,
  nameAr: normalizeString(data.nameAr), nameEn: normalizeString(data.nameEn),
  descriptionAr: normalizeString(data.descriptionAr), descriptionEn: normalizeString(data.descriptionEn),
  capacity: { maxAdults: Math.max(1, Number(data.capacity?.maxAdults) || 2), maxChildren: Math.max(0, Number(data.capacity?.maxChildren) || 0) },
  pricing: { basePrice: Math.max(0, Number(data.pricing?.basePrice) || 0), weekendPrice: optionalNumber(data.pricing?.weekendPrice),
    currency: data.pricing?.currency || "SAR", discountPercent: Math.min(100, Math.max(0, Number(data.pricing?.discountPercent) || 0)),
    pricingPeriods: normalizePeriods(data.pricing?.pricingPeriods) },
  size: optionalNumber(data.size), totalRooms: Math.max(1, Number(data.totalRooms) || 1),
  bedType: data.bedType || current.bedType || "quad", mealPlan: data.mealPlan || current.mealPlan || "room_only",
  amenities: normalizeArray(data.amenities).map((amenity) =>
    amenity && typeof amenity === "object"
      ? { nameAr: normalizeString(amenity.nameAr), nameEn: normalizeString(amenity.nameEn) }
      : normalizeString(amenity),
  ).filter((amenity) => typeof amenity === "string" ? Boolean(amenity) : amenity.nameAr && amenity.nameEn), isActive: normalizeBoolean(data.isActive),
  availability: data.availability === undefined && current.availability
    ? current.availability
    : { availablePeriods: normalizeArray(data.availability?.availablePeriods).map((p) => ({ ...p, isActive: normalizeBoolean(p.isActive) })) },
});
const validateDomain = async ({ data, excludeId, isArabic }) => {
  const hotel = await Hotel.findOne({ _id: data.hotel, isDeleted: false });
  if (!hotel) throw new AppError("HOTEL_NOT_FOUND", 404, "hotel");
  const errors = validatePricingPeriods(data.pricing?.pricingPeriods || [], isArabic);
  if (errors.length) { const error = new AppError("PRICING_PERIODS_INVALID", 400, "pricing.pricingPeriods"); error.errors = errors; throw error; }
  await validateUniqueFields({ Model: RoomType, query: { hotel: data.hotel, $or: [{ nameEn: data.nameEn }, { nameAr: data.nameAr }] },
    excludeId, message: isArabic ? "نوع الغرفة موجود مسبقًا في هذا الفندق" : "Room type already exists in this hotel" });
};
const populateActors = (room) => room.populate([{ path: "createdBy", select: "name nameAr nameEn email username" }, { path: "updatedBy", select: "name nameAr nameEn email username" }]);

const assertAvailabilityPeriods = (availability) => {
  for (const period of availability?.availablePeriods || []) {
    if (period.startDate && period.endDate && new Date(period.endDate) < new Date(period.startDate)) {
      throw new AppError("AVAILABILITY_PERIOD_INVALID", 400, "availability.availablePeriods");
    }
  }
};

export const createRoomTypeService = async ({ data, actorId, isArabic = true }) => {
  const normalized = normalizeRoom(data);
  assertAvailabilityPeriods(normalized.availability);
  await validateDomain({ data: normalized, isArabic });
  const room = await RoomType.create({ ...normalized, images: urls(data.newImages), createdBy: actorId || null });
  await createAuditLog({ req: auditReq(actorId), action: AUDIT_ACTIONS.CREATE, entity: AUDIT_ENTITIES.ROOM_TYPE,
    entityId: room._id, after: room.toObject(), metadata: { module: "room_types" } });
  await populateActors(room); return room;
};

export const updateRoomTypeService = async ({ roomTypeId, data, actorId, isArabic = true, dependencies = {} }) => {
  const deps = {
    findRoomType: (filter) => RoomType.findOne(filter),
    deleteImages: deleteImagesFromDisk,
    createAudit: createAuditLog,
    validateDomain,
    ...dependencies,
  };
  const room = await deps.findRoomType({ _id: roomTypeId, isDeleted: false });
  if (!room) throw new AppError("ROOM_TYPE_NOT_FOUND", 404, "roomType");
  const current = room.toObject();
  const merged = {
    ...current,
    ...data,
    capacity: data.capacity === undefined ? current.capacity : { ...current.capacity, ...data.capacity },
    pricing: data.pricing === undefined ? current.pricing : { ...current.pricing, ...data.pricing },
    availability: data.availability === undefined ? current.availability : { ...current.availability, ...data.availability },
    pricingPolicy: data.pricingPolicy === undefined ? current.pricingPolicy : {
      ...current.pricingPolicy,
      ...data.pricingPolicy,
      ...(data.pricingPolicy?.tax === undefined ? {} : { tax: { ...current.pricingPolicy?.tax, ...data.pricingPolicy.tax } }),
      ...(data.pricingPolicy?.discount === undefined ? {} : { discount: { ...current.pricingPolicy?.discount, ...data.pricingPolicy.discount } }),
    },
  };
  const normalized = normalizeRoom(merged, current);
  assertAvailabilityPeriods(merged.availability);
  await deps.validateDomain({ data: normalized, excludeId: roomTypeId, isArabic });
  const changes = Object.fromEntries(Object.keys(data).filter((key) => data[key] !== undefined).map((key) => [key, normalized[key]]));
  for (const key of ["capacity", "pricing", "availability"]) {
    if (data[key] && typeof data[key] === "object") {
      changes[key] = { ...current[key], ...Object.fromEntries(Object.keys(data[key])
        .filter((field) => data[key][field] !== undefined)
        .map((field) => [field, normalized[key][field]])) };
    }
  }
  const before = room.toObject(); const deleted = urls(data.deleteImages);
  delete changes.newImages; delete changes.deleteImages;
  Object.assign(room, changes, { images: [...(room.images || []).filter((url) => !deleted.includes(url)), ...urls(data.newImages)], updatedBy: actorId || null });
  await room.save();
  await deps.createAudit({ req: auditReq(actorId), action: AUDIT_ACTIONS.UPDATE, entity: AUDIT_ENTITIES.ROOM_TYPE,
    entityId: room._id, before, after: room.toObject(), metadata: { module: "room_types" } });
  if (deleted.length) await deps.deleteImages(deleted).catch(() => {});
  await populateActors(room); return room;
};

export const deleteRoomTypeService = async ({
  roomTypeId,
  actorId,
  req = null,
  dependencies = {},
}) => {
  const deps = {
    findRoomType: (filter) => RoomType.findOne(filter),
    hasReservedInventory: (id) => Inventory.exists({
      inventoryType: INVENTORY_TYPES.ROOM_TYPE,
      itemId: id,
      reserved: { $gt: 0 },
      isDeleted: { $ne: true },
    }),
    hasActiveHold: (id) => InventoryHold.exists({
      status: { $in: [
        INVENTORY_HOLD_STATUSES.CREATING,
        INVENTORY_HOLD_STATUSES.HELD,
        INVENTORY_HOLD_STATUSES.RELEASING,
        INVENTORY_HOLD_STATUSES.RELEASE_FAILED,
      ] },
      inventoryReservations: { $elemMatch: {
        inventoryType: INVENTORY_TYPES.ROOM_TYPE,
        itemId: id,
        releasedAt: null,
      } },
    }),
    hasActiveDraft: (id) => DraftBooking.exists({
      "hotel.roomTypeId": id,
      status: { $in: [
        DRAFT_BOOKING_STATUS.DRAFT,
        DRAFT_BOOKING_STATUS.PENDING_REVIEW,
      ] },
      isDeleted: false,
    }),
    hasActiveBooking: (id) => Booking.exists({
      $or: [{ roomType: id }, { "bookingItems.room.roomTypeId": id }],
      bookingStatus: { $in: [
        BOOKING_STATUS.DRAFT,
        BOOKING_STATUS.PENDING,
        BOOKING_STATUS.CONFIRMED,
      ] },
      isDeleted: false,
    }),
    softDelete: softDeleteDocument,
    createAudit: createAuditLog,
    ...dependencies,
  };
  const room = await deps.findRoomType({ _id: roomTypeId, isDeleted: false });
  if (!room) throw new AppError("ROOM_TYPE_NOT_FOUND", 404, "roomType");

  if (await deps.hasActiveHold(room._id)) {
    throw new AppError("ROOM_TYPE_DELETE_ACTIVE_HOLD", 409, "roomType");
  }
  if (await deps.hasReservedInventory(room._id)) {
    throw new AppError("ROOM_TYPE_DELETE_RESERVED_INVENTORY", 409, "roomType");
  }
  if (await deps.hasActiveDraft(room._id)) {
    throw new AppError("ROOM_TYPE_DELETE_ACTIVE_DRAFT", 409, "roomType");
  }
  if (await deps.hasActiveBooking(room._id)) {
    throw new AppError("ROOM_TYPE_DELETE_ACTIVE_BOOKING", 409, "roomType");
  }

  const before = room.toObject();
  await deps.softDelete({ document: room, userId: actorId });
  await deps.createAudit({ req, action: AUDIT_ACTIONS.DELETE,
    entity: AUDIT_ENTITIES.ROOM_TYPE, entityId: room._id, before,
    after: room.toObject(), metadata: { module: "room_types", softDelete: true } });
  return room;
};
