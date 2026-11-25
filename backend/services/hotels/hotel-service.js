import Hotel from "../../models/hotels/hotel-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import DraftBooking from "../../models/draft-bookings/draft-booking-model.js";
import Booking from "../../models/booking/booking-model.js";
import UmrahProgram from "../../models/umrah-programs/umrah-program-model.js";
import AppError from "../../utils/AppError.js";
import { normalizeString } from "../../utils/generic/normalizeString.js";
import { normalizeArray } from "../../utils/generic/normalizeArray.js";
import { validateUniqueFields } from "../../validators/validateUniqueFields.js";
import { deleteImagesFromDisk, deleteAttachmentsFromDisk } from "../../utils/imageManager.js";
import { createAuditLog } from "../audit/audit-log-service.js";
import { AUDIT_ACTIONS } from "../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../constants/audit/audit-entities.js";
import { DRAFT_BOOKING_STATUS } from "../../constants/draft-bookings/draft-booking-status.js";
import { BOOKING_STATUS } from "../../constants/booking/booking-status.js";
import { UMRAH_PROGRAM_STATUS } from "../../constants/umrah-programs/umrah-program-status.js";
import { softDeleteDocument } from "../../utils/softDelete.js";

const auditReq = (actorId) => actorId ? { user: { _id: actorId }, headers: {} } : null;
const urls = (items) => normalizeArray(items).map((item) => item?.url || item).filter(Boolean);
const attachmentDownloadUrl = (hotelId, attachmentId) =>
  `/api/private-files/hotels/${hotelId}/${attachmentId}`;

const assignPrivateAttachmentUrls = (hotel) => {
  for (const attachment of hotel.attachments || []) {
    attachment.url = attachmentDownloadUrl(hotel._id, attachment._id);
  }
};
const normalizeHotel = (data = {}) => ({
  ...data,
  nameAr: normalizeString(data.nameAr),
  nameEn: normalizeString(data.nameEn),
  contact: data.contact ? Object.fromEntries(Object.entries(data.contact).map(([k, v]) => [k, String(v || "").trim()])) : undefined,
  facilities: normalizeArray(data.facilities).map((facility) =>
    facility && typeof facility === "object"
      ? { nameAr: normalizeString(facility.nameAr), nameEn: normalizeString(facility.nameEn) }
      : normalizeString(facility),
  ).filter((facility) => typeof facility === "string" ? Boolean(facility) : facility.nameAr && facility.nameEn),
  roomTypes: normalizeArray(data.roomTypes).filter(Boolean),
  location: data.location ? { ...data.location, coordinates: data.location.coordinates ? {
    lat: data.location.coordinates.lat || undefined,
    lng: data.location.coordinates.lng || undefined,
  } : undefined } : undefined,
});

export const listPublicMapHotels = async () => {
  const hotels = await Hotel.find({
    isActive: true,
    isDeleted: { $ne: true },
    "location.coordinates.lat": { $gte: -90, $lte: 90 },
    "location.coordinates.lng": { $gte: -180, $lte: 180 },
  }).select("nameAr nameEn descriptionAr descriptionEn stars images location.coordinates").lean();
  return hotels.map((hotel) => ({
    id: hotel._id,
    nameAr: hotel.nameAr || "",
    nameEn: hotel.nameEn || "",
    descriptionAr: hotel.descriptionAr || "",
    descriptionEn: hotel.descriptionEn || "",
    stars: Number(hotel.stars || 0),
    image: hotel.images?.[0] || "",
    coordinates: hotel.location?.coordinates,
  }));
};

const assertUniqueHotel = ({ data, excludeId, isArabic }) => validateUniqueFields({
  Model: Hotel,
  query: { $or: [{ nameEn: normalizeString(data.nameEn) }, { nameAr: normalizeString(data.nameAr) }] },
  excludeId,
  message: isArabic ? "اسم الفندق موجود مسبقًا" : "Hotel name already exists",
});

export const createHotelService = async ({ data, actorId, isArabic = true }) => {
  await assertUniqueHotel({ data, isArabic });
  const normalized = normalizeHotel(data);
  const hotel = await Hotel.create({
    ...normalized,
    images: urls(data.newImages),
    attachments: normalizeArray(data.newAttachments),
    createdBy: actorId || null,
  });
  assignPrivateAttachmentUrls(hotel);
  await hotel.save();
  await createAuditLog({ req: auditReq(actorId), action: AUDIT_ACTIONS.CREATE,
    entity: AUDIT_ENTITIES.HOTEL, entityId: hotel._id, after: hotel.toObject(), metadata: { module: "hotels" } });
  return hotel;
};

export const updateHotelService = async ({ hotelId, data, actorId, isArabic = true, dependencies = {} }) => {
  const deps = {
    findHotel: (filter) => Hotel.findOne(filter),
    deleteImages: deleteImagesFromDisk,
    deleteAttachments: deleteAttachmentsFromDisk,
    createAudit: createAuditLog,
    assertUnique: assertUniqueHotel,
    ...dependencies,
  };
  const hotel = await deps.findHotel({ _id: hotelId, isDeleted: false });
  if (!hotel) throw new AppError("HOTEL_NOT_FOUND", 404, "hotel");
  await deps.assertUnique({ data: { ...hotel.toObject(), ...data }, excludeId: hotelId, isArabic });
  const before = hotel.toObject();
  const deleteImages = urls(data.deleteImages);
  const deleteAttachments = urls(data.deleteAttachments);
  const keptImages = (hotel.images || []).filter((url) => !deleteImages.includes(url));
  const keptAttachments = (hotel.attachments || []).filter((item) => !deleteAttachments.includes(item.url));
  const normalized = normalizeHotel(data);
  delete normalized.newImages; delete normalized.newAttachments;
  delete normalized.deleteImages; delete normalized.deleteAttachments;
  Object.assign(hotel, normalized, {
    images: [...keptImages, ...urls(data.newImages)],
    attachments: [...keptAttachments, ...normalizeArray(data.newAttachments)],
    updatedBy: actorId || null,
  });
  assignPrivateAttachmentUrls(hotel);
  await hotel.save();
  await deps.createAudit({ req: auditReq(actorId), action: AUDIT_ACTIONS.UPDATE,
    entity: AUDIT_ENTITIES.HOTEL, entityId: hotel._id, before, after: hotel.toObject(), metadata: { module: "hotels" } });
  if (deleteImages.length) await deps.deleteImages(deleteImages).catch(() => {});
  if (deleteAttachments.length) await deps.deleteAttachments(deleteAttachments).catch(() => {});
  return hotel;
};

export const deleteHotelService = async ({
  hotelId,
  actorId,
  req = null,
  dependencies = {},
}) => {
  const deps = {
    findHotel: (filter) => Hotel.findOne(filter),
    hasActiveRoomType: (id) => RoomType.exists({ hotel: id, isDeleted: false }),
    hasActiveDraft: (id) => DraftBooking.exists({
      "hotel.hotelId": id,
      status: { $in: [DRAFT_BOOKING_STATUS.DRAFT, DRAFT_BOOKING_STATUS.PENDING_REVIEW] },
      isDeleted: false,
    }),
    hasActiveBooking: (id) => Booking.exists({
      $or: [{ hotel: id }, { "bookingItems.room.hotelId": id }],
      bookingStatus: { $in: [BOOKING_STATUS.DRAFT, BOOKING_STATUS.PENDING, BOOKING_STATUS.CONFIRMED] },
      isDeleted: false,
    }),
    hasActiveProgram: (id) => UmrahProgram.exists({
      "hotel.hotelId": id,
      status: { $in: [UMRAH_PROGRAM_STATUS.DRAFT, UMRAH_PROGRAM_STATUS.ACTIVE, UMRAH_PROGRAM_STATUS.SOLD_OUT] },
      isDeleted: { $ne: true },
    }),
    softDelete: softDeleteDocument,
    createAudit: createAuditLog,
    ...dependencies,
  };
  const hotel = await deps.findHotel({ _id: hotelId, isDeleted: false });
  if (!hotel) throw new AppError("HOTEL_NOT_FOUND", 404, "hotel");

  if (await deps.hasActiveRoomType(hotel._id)) {
    throw new AppError("HOTEL_DELETE_ACTIVE_ROOM_TYPES", 409, "hotel");
  }
  if (await deps.hasActiveDraft(hotel._id)) {
    throw new AppError("HOTEL_DELETE_ACTIVE_DRAFT", 409, "hotel");
  }
  if (await deps.hasActiveBooking(hotel._id)) {
    throw new AppError("HOTEL_DELETE_ACTIVE_BOOKING", 409, "hotel");
  }
  if (await deps.hasActiveProgram(hotel._id)) {
    throw new AppError("HOTEL_DELETE_ACTIVE_PROGRAM", 409, "hotel");
  }

  const before = hotel.toObject();
  await deps.softDelete({ document: hotel, userId: actorId });
  await deps.createAudit({ req, action: AUDIT_ACTIONS.DELETE,
    entity: AUDIT_ENTITIES.HOTEL, entityId: hotel._id, before,
    after: hotel.toObject(), metadata: { module: "hotels", softDelete: true } });
  return hotel;
};
