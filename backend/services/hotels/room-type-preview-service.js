import RoomType from "../../models/hotels/roomType-model.js";
import AppError from "../../utils/AppError.js";
import { buildAuthoritativeDraftQuote } from "../pricing/draft-pricing-service.js";
import { checkAvailability } from "../booking/availability.js";
import { normalizeAccommodationSearchInput } from "../availability/accommodation-availability-service.js";

export const previewRoomTypeBookingPrice = async ({
  roomTypeId,
  checkIn,
  checkOut,
  adults = 1,
  children = 0,
  roomsCount = 1,
  req,
  dependencies = {},
}) => {
  if (!roomTypeId || !checkIn || !checkOut) {
    throw new AppError("REQUIRED_FIELDS_MISSING", 400, "roomTypeId");
  }
  normalizeAccommodationSearchInput({ checkIn, checkOut });

  const findRoomType = dependencies.findRoomType || ((filter) => RoomType.findOne(filter));
  const verifyAvailability = dependencies.checkAvailability || checkAvailability;
  const buildQuote = dependencies.buildQuote || buildAuthoritativeDraftQuote;
  const roomType = await findRoomType({
    _id: roomTypeId,
    isActive: true,
    isDeleted: false,
  });
  if (!roomType) throw new AppError("ROOM_TYPE_NOT_FOUND", 404, "roomTypeId");

  const availability = await verifyAvailability({
    roomTypeId,
    checkIn,
    checkOut,
    requestedRooms: Number(roomsCount) || 1,
    RoomType,
    req,
  });
  if (!availability.canBook) {
    const error = new AppError("ACCOMMODATION_NOT_AVAILABLE", 409, "checkIn");
    error.availability = availability;
    throw error;
  }

  return {
    availability,
    pricing: await buildQuote({
      draft: {
        bookingContext: "SERVICE",
        serviceType: "ACCOMMODATION",
        hotel: {
          roomTypeId,
          checkIn,
          checkOut,
          roomsCount: Number(roomsCount) || 1,
          adults: Number(adults) || 1,
          children: Number(children) || 0,
        },
      },
    }),
  };
};
