import Hotel from "../../models/hotels/hotel-model.js";
import RoomType from "../../models/hotels/roomType-model.js";
import Inventory from "../../models/inventory-model.js";
import AppError from "../../utils/AppError.js";
import { buildPagination } from "../../utils/Builders/buildPagination.js";
import { calculateStayNights } from "../../utils/dates/calculateStayNights.js";
import { getPriceForDate } from "../pricing/priceEngine.js";
import { buildAccommodationPricingInput } from "../pricing/draft-pricing-service.js";
import { calculatePricingQuote } from "../pricing/pricing-calculator.js";
import { getInventoryAvailabilityByProduct } from "./inventory-availability-service.js";
import { isRoomSellableInPeriod } from "./room-sellability-policy.js";

const escapeRegex = (value = "") => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const regex = (value) => new RegExp(escapeRegex(value), "i");

const positiveInteger = (value, fallback) => {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 ? number : fallback;
};

const nonNegativeInteger = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : fallback;
};

const parseFilterValues = (value) => {
  if (Array.isArray(value)) {
    return value.flatMap((item) =>
      typeof item === "string" || typeof item === "number"
        ? [String(item).trim()].filter(Boolean)
        : [],
    );
  }
  if (value == null) return [];

  const text = String(value).trim();
  if (!text) return [];
  if (text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parseFilterValues(parsed);
    } catch {
      // Keep legacy comma-separated filter values below.
    }
  }
  return text.split(",").map((part) => part.trim()).filter(Boolean);
};

const parseDistanceOptions = (value) =>
  parseFilterValues(value)
    .map((option) => {
      const separator = option.lastIndexOf("|");
      if (separator < 1) return null;
      const distance = Number(option.slice(0, separator));
      const unit = option.slice(separator + 1);
      return Number.isFinite(distance) && ["m", "km"].includes(unit)
        ? { value: distance, unit }
        : null;
    })
    .filter(Boolean);

export const normalizeAccommodationSearchInput = (query = {}, now = new Date()) => {
  const checkIn = query.checkIn || query.startDate || null;
  const checkOut = query.checkOut || query.endDate || null;
  const hasOneDate = Boolean(checkIn) !== Boolean(checkOut);
  const nights = checkIn && checkOut ? calculateStayNights(checkIn, checkOut) : 0;
  const validDate = (value) => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return !Number.isNaN(new Date(value).getTime());
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  if (hasOneDate || (checkIn && (!validDate(checkIn) || !validDate(checkOut) || nights < 1))) {
    throw new AppError("ACCOMMODATION_INVALID_DATES", 400, "checkOut");
  }
  if (checkIn) {
    const todayParts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
    const today = Object.fromEntries(todayParts.map(({ type, value }) => [type, value]));
    const arrival = typeof checkIn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(checkIn) ? checkIn : new Date(checkIn).toISOString().slice(0, 10);
    if (arrival < `${today.year}-${today.month}-${today.day}`) throw new AppError("ACCOMMODATION_INVALID_DATES", 400, "checkIn");
  }

  const roomsCount = positiveInteger(query.roomsCount, 1);
  const adults = positiveInteger(query.adults, 1);
  const children = nonNegativeInteger(query.children, 0);
  if (String(query.roomsCount ?? "") !== "" && roomsCount !== Number(query.roomsCount)) {
    throw new AppError("INVALID_POSITIVE_INTEGER", 400, "roomsCount", { field: "roomsCount" });
  }
  if (String(query.adults ?? "") !== "" && adults !== Number(query.adults)) {
    throw new AppError("INVALID_POSITIVE_INTEGER", 400, "adults", { field: "adults" });
  }
  if (String(query.children ?? "") !== "" && children !== Number(query.children)) {
    throw new AppError("INVALID_NON_NEGATIVE_INTEGER", 400, "children", { field: "children" });
  }

  return {
    ...query,
    checkIn,
    checkOut,
    nights,
    roomsCount,
    adults,
    children,
    search: String(query.search || "").trim(),
    city: String(query.city || "").trim(),
    country: String(query.country || "").trim(),
    stars: parseFilterValues(query.stars).map(Number).filter(Number.isFinite),
    hotelType: parseFilterValues(query.hotelType),
    bedType: parseFilterValues(query.bedType),
    mealPlan: parseFilterValues(query.mealPlan),
    facilities: parseFilterValues(query.facilities),
    area: parseFilterValues(query.area),
    distanceFromHaram: parseDistanceOptions(query.distanceFromHaram),
  };
};

export const evaluateRoomCapacity = ({ capacity = {}, roomsCount, adults, children }) => {
  const maxAdults = Math.max(0, Number(capacity.maxAdults || 0)) * roomsCount;
  const maxChildren = Math.max(0, Number(capacity.maxChildren || 0)) * roomsCount;
  const maxGuests = (Number(capacity.maxAdults || 0) + Number(capacity.maxChildren || 0)) * roomsCount;
  const requestedGuests = adults + children;
  return {
    fits: adults <= maxAdults && children <= maxChildren && requestedGuests <= maxGuests,
    requestedGuests,
    maxGuests,
    maxAdults,
    maxChildren,
  };
};

export const buildHotelFilter = (input) => {
  const filter = { isActive: true, isDeleted: { $ne: true } };
  if (input.city) filter.$or = [
    { "location.city.ar": regex(input.city) },
    { "location.city.en": regex(input.city) },
  ];
  if (input.country) {
    filter.$and = [...(filter.$and || []), { $or: [
      { "location.country.ar": regex(input.country) },
      { "location.country.en": regex(input.country) },
      { "location.country.code": String(input.country).toUpperCase() },
    ] }];
  }
  if (input.stars.length) filter.stars = { $in: input.stars };
  if (input.hotelType.length) filter.hotelType = { $in: input.hotelType };
  if (input.area.length) {
    const areaPattern = { $in: input.area.map(regex) };
    filter.$and = [...(filter.$and || []), {
      $or: [
        { "location.area": areaPattern },
        { "location.areaEn": areaPattern },
      ],
    }];
  }
  if (input.distanceFromHaram.length) {
    filter.$and = [...(filter.$and || []), {
      $or: input.distanceFromHaram.flatMap(({ value, unit }) => [
        {
          "distanceFromHaram.value": value,
          "distanceFromHaram.unit": unit,
        },
        ...(unit === "m"
          ? [{ "distanceFromHaram.value": value, "distanceFromHaram.unit": { $exists: false } }]
          : []),
      ]),
    }];
  }
  if (input.facilities.length) {
    filter.$and = [...(filter.$and || []), {
      $or: input.facilities.flatMap((facility) => [
        { facilities: regex(facility) },
        { "facilities.nameAr": regex(facility) },
        { "facilities.nameEn": regex(facility) },
      ]),
    }];
  }
  return filter;
};

const publicHotelSelect = [
  "nameAr", "nameEn", "slug", "stars", "hotelType", "location.country",
  "location.city", "location.area", "location.areaEn", "location.address",
  "location.coordinates", "images", "facilities",
  "policies.checkIn", "policies.checkOut",
].join(" ");

const publicRoomSelect = [
  "hotel", "nameAr", "nameEn", "descriptionAr", "descriptionEn", "images",
  "capacity", "totalOccupancy", "bedType", "mealPlan", "amenities",
  "pricing.basePrice", "pricing.currency", "pricing.pricingPeriods", "pricingPolicy",
  "availability.availablePeriods", "isActive",
].join(" ");

const ACCOMMODATION_SCAN_MIN_BATCH = 100;
const ACCOMMODATION_SCAN_MAX_BATCH = 500;

const appendAnd = (filter, clause) => ({
  ...filter,
  $and: [...(filter.$and || []), clause],
});

export const buildAccommodationRoomFilter = ({ input, hotelIds, matchingHotelIds = [] }) => {
  let filter = { hotel: { $in: hotelIds }, isActive: true, isDeleted: { $ne: true } };
  if (input.bedType.length) filter.bedType = { $in: input.bedType };
  if (input.mealPlan.length) filter.mealPlan = { $in: input.mealPlan };

  const adultsPerRoom = Math.ceil(input.adults / input.roomsCount);
  if (adultsPerRoom > 0) filter["capacity.maxAdults"] = { $gte: adultsPerRoom };
  const childrenPerRoom = Math.ceil(input.children / input.roomsCount);
  if (childrenPerRoom > 0) filter["capacity.maxChildren"] = { $gte: childrenPerRoom };

  if (input.search) {
    filter = appendAnd(filter, { $or: [
      { nameAr: regex(input.search) },
      { nameEn: regex(input.search) },
      { hotel: { $in: matchingHotelIds } },
    ] });
  }
  return filter;
};

export const buildAccommodationCandidateSort = (sortValue) => {
  const value = String(sortValue || "name_asc");
  const direction = value.endsWith("_desc") ? -1 : 1;
  if (value.startsWith("price_")) return { "pricing.basePrice": direction, _id: 1 };
  return { nameEn: direction, nameAr: direction, _id: 1 };
};

const publicHotel = (hotel = {}) => ({
  _id: hotel._id,
  nameAr: hotel.nameAr || "",
  nameEn: hotel.nameEn || "",
  slug: hotel.slug || "",
  stars: Number(hotel.stars || 0),
  hotelType: hotel.hotelType || "hotel",
  location: hotel.location || {},
  images: hotel.images || [],
  facilities: hotel.facilities || [],
  policies: hotel.policies || {},
});

const uniqueOptions = (values) =>
  [...new Set(values.filter((value) => value !== undefined && value !== null && value !== ""))]
    .sort((left, right) => String(left).localeCompare(String(right)));

export const buildAccommodationFilterOptions = ({
  hotels = [],
  bedTypes = [],
  mealPlans = [],
}) => {
  const facilityOptions = new Map();
  const areas = [];
  const distances = new Map();
  const stars = [];
  const hotelTypes = [];

  hotels.forEach((hotel) => {
    if (hotel.stars != null) stars.push(String(hotel.stars));
    if (hotel.hotelType) hotelTypes.push(String(hotel.hotelType));
    if (hotel.location?.area) areas.push(String(hotel.location.area).trim());
    if (hotel.location?.areaEn) areas.push(String(hotel.location.areaEn).trim());
    if (hotel.distanceFromHaram?.value != null) {
      const value = Number(hotel.distanceFromHaram.value);
      const unit = hotel.distanceFromHaram.unit || "m";
      if (Number.isFinite(value) && ["m", "km"].includes(unit)) {
        const optionValue = `${value}|${unit}`;
        distances.set(optionValue, {
          value: optionValue,
          labelAr: `${value} ${unit === "km" ? "كم" : "متر"}`,
          labelEn: `${value} ${unit}`,
        });
      }
    }

    (Array.isArray(hotel.facilities) ? hotel.facilities : []).forEach((facility) => {
      const nameAr =
        typeof facility === "string"
          ? facility.trim()
          : String(facility?.nameAr || facility?.label?.ar || "").trim();
      const nameEn =
        typeof facility === "string"
          ? facility.trim()
          : String(facility?.nameEn || facility?.label?.en || "").trim();
      const value = nameAr || nameEn;
      if (value && !facilityOptions.has(value)) {
        facilityOptions.set(value, {
          value,
          labelAr: nameAr || nameEn,
          labelEn: nameEn || nameAr,
        });
      }
    });
  });

  return {
    stars: uniqueOptions(stars).map((value) => ({
      value,
      labelAr: `${value} نجوم`,
      labelEn: `${value} stars`,
    })),
    hotelType: uniqueOptions(hotelTypes).map((value) => ({ value })),
    bedType: uniqueOptions(bedTypes).map((value) => ({ value })),
    mealPlan: uniqueOptions(mealPlans).map((value) => ({ value })),
    facilities: [...facilityOptions.values()].sort((a, b) =>
      a.labelAr.localeCompare(b.labelAr),
    ),
    distanceFromHaram: [...distances.values()].sort(
      (a, b) => Number(a.value.split("|")[0]) - Number(b.value.split("|")[0]),
    ),
    area: uniqueOptions(areas).map((value) => ({
      value,
      labelAr: value,
      labelEn: value,
    })),
  };
};

const getAccommodationFilterOptions = async (HotelModel, RoomTypeModel) => {
  const activeHotelFilter = {
    isActive: true,
    isDeleted: { $ne: true },
  };
  const hotels = await HotelModel.find(activeHotelFilter)
    .select("stars hotelType location.area location.areaEn distanceFromHaram facilities")
    .lean();
  const hotelIds = hotels.map(({ _id }) => _id);
  const [bedTypes, mealPlans] = hotelIds.length
    ? await Promise.all([
        RoomTypeModel.distinct("bedType", {
          hotel: { $in: hotelIds },
          isActive: true,
          isDeleted: { $ne: true },
        }),
        RoomTypeModel.distinct("mealPlan", {
          hotel: { $in: hotelIds },
          isActive: true,
          isDeleted: { $ne: true },
        }),
      ])
    : [[], []];

  return buildAccommodationFilterOptions({ hotels, bedTypes, mealPlans });
};

export const mapPublicAccommodationResult = ({ roomType, availability, input }) => {
  const price = Number(getPriceForDate(input.checkIn || new Date(), roomType.pricing).price || 0);
  return {
    _id: roomType._id,
    productId: roomType._id,
    type: "room",
    category: "roomTypes",
    roomTypeId: roomType._id,
    hotelId: roomType.hotel._id,
    nameAr: roomType.nameAr || "",
    nameEn: roomType.nameEn || "",
    descriptionAr: roomType.descriptionAr || "",
    descriptionEn: roomType.descriptionEn || "",
    images: roomType.images || [],
    capacity: roomType.capacity || {},
    totalOccupancy: roomType.totalOccupancy || 0,
    size: roomType.size ?? null,
    bedType: roomType.bedType || "",
    mealPlan: roomType.mealPlan || "",
    amenities: roomType.amenities || [],
    hotel: publicHotel(roomType.hotel),
    price,
    currency: roomType.pricing?.currency || "SAR",
    pricing: { basePrice: price, currency: roomType.pricing?.currency || "SAR", semantics: "NIGHTLY_PREVIEW" },
    availableCount: availability?.minAvailable ?? null,
    availability: {
      available: availability?.isAvailable ?? null,
      availableCount: availability?.minAvailable ?? null,
      requestedRooms: input.roomsCount,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      nights: input.nights,
    },
  };
};

export const searchPublicAccommodations = async (query = {}, dependencies = {}) => {
  const HotelModel = dependencies.HotelModel || Hotel;
  const RoomTypeModel = dependencies.RoomTypeModel || RoomType;
  const InventoryModel = dependencies.InventoryModel || Inventory;
  const input = normalizeAccommodationSearchInput(query);
  const filterOptions = await getAccommodationFilterOptions(
    HotelModel,
    RoomTypeModel,
  );
  const hotelFilter = buildHotelFilter(input);
  const hotels = await HotelModel.find(hotelFilter).select(publicHotelSelect).lean();
  const hotelIds = hotels.map(({ _id }) => _id);
  if (!hotelIds.length) {
    const { page, limit } = buildPagination(input);
    return {
      data: [],
      pagination: { page, limit, total: 0, totalPages: 0, pages: 0 },
      filterOptions,
    };
  }

  let matchingHotelIds = [];
  if (input.search) {
    const hotelNameFilter = appendAnd(hotelFilter, { $or: [
      { nameAr: regex(input.search) },
      { nameEn: regex(input.search) },
    ] });
    matchingHotelIds = (await HotelModel.find(hotelNameFilter).select("_id").lean())
      .map(({ _id }) => _id);
  }

  const roomFilter = buildAccommodationRoomFilter({ input, hotelIds, matchingHotelIds });
  const hotelsById = new Map(hotels.map((hotel) => [String(hotel._id), hotel]));
  const { page, limit, skip } = buildPagination(input);
  const batchSize = Math.min(
    ACCOMMODATION_SCAN_MAX_BATCH,
    Math.max(ACCOMMODATION_SCAN_MIN_BATCH, limit * 4),
  );
  const candidateSort = buildAccommodationCandidateSort(input.sort);
  const results = [];
  const roomsForQuote = new Map();
  let scanned = 0;

  // Availability and seasonal pricing are post-query policies. Scan in bounded
  // batches and refill until exhaustion so totals and pages remain exact.
  while (true) {
    const roomTypes = await RoomTypeModel.find(roomFilter)
      .select(publicRoomSelect)
      .sort(candidateSort)
      .skip(scanned)
      .limit(batchSize)
      .lean();
    if (!roomTypes.length) break;
    scanned += roomTypes.length;

    const eligible = roomTypes.map((roomType) => ({
      ...roomType,
      hotel: hotelsById.get(String(roomType.hotel)) || null,
    })).filter((roomType) =>
      roomType.hotel &&
      evaluateRoomCapacity({ ...input, capacity: roomType.capacity }).fits &&
      isRoomSellableInPeriod({
        roomType,
        startDate: input.checkIn,
        endDate: input.checkOut,
      }),
    );
    eligible.forEach((roomType) => roomsForQuote.set(String(roomType._id), roomType));

    const availabilityById = input.checkIn
      ? await getInventoryAvailabilityByProduct({
          products: eligible,
          Inventory: InventoryModel,
          inventoryType: "roomType",
          startDate: input.checkIn,
          endDate: input.checkOut,
          requestedQuantity: input.roomsCount,
        })
      : new Map();

    results.push(...eligible.filter((roomType) =>
      !input.checkIn || availabilityById.get(String(roomType._id))?.isAvailable,
    ).map((roomType) => mapPublicAccommodationResult({
      roomType,
      availability: availabilityById.get(String(roomType._id)),
      input,
    })).filter((item) =>
      (!input.minPrice || item.price >= Number(input.minPrice)) &&
      (!input.maxPrice || item.price <= Number(input.maxPrice)),
    ));

    if (roomTypes.length < batchSize) break;
  }

  const sort = String(input.sort || "name_asc");
  const direction = sort.endsWith("_desc") ? -1 : 1;
  const field = sort.replace(/_(asc|desc)$/, "");
  results.sort((a, b) => {
    if (field === "price") return (a.price - b.price) * direction;
    if (field === "stars") return (a.hotel.stars - b.hotel.stars) * direction;
    return String(a.nameEn || a.nameAr).localeCompare(String(b.nameEn || b.nameAr)) * direction;
  });

  const total = results.length;
  const totalPages = Math.ceil(total / limit);
  const pageItems = results.slice(skip, skip + limit);
  if (input.checkIn) {
    await Promise.all(pageItems.map(async (item) => {
      const roomType = roomsForQuote.get(String(item._id));
      const line = await buildAccommodationPricingInput({ bookingContext: "SERVICE", serviceType: "ACCOMMODATION", hotel: { roomTypeId: item._id, checkIn: input.checkIn, checkOut: input.checkOut, roomsCount: input.roomsCount } }, { RoomTypeModel: { findOne: () => ({ lean: async () => roomType }) } });
      item.stayPricing = calculatePricingQuote([line]);
    }));
  }
  return {
    data: pageItems,
    pagination: { page, limit, total, totalPages, pages: totalPages },
    filterOptions,
  };
};

export const assertAccommodationSelectionAvailable = async ({
  roomTypeId, checkIn, checkOut, roomsCount, adults, children,
  dependencies = {},
  session = null,
}) => {
  const RoomTypeModel = dependencies.RoomTypeModel || RoomType;
  const InventoryModel = dependencies.InventoryModel || Inventory;
  const input = normalizeAccommodationSearchInput({ checkIn, checkOut, roomsCount, adults, children });
  if (!input.checkIn) throw new AppError("ACCOMMODATION_INVALID_DATES", 400, "checkIn");
  const query = RoomTypeModel.findOne({ _id: roomTypeId, isActive: true, isDeleted: { $ne: true } })
    .populate({ path: "hotel", match: { isActive: true, isDeleted: { $ne: true } }, select: "_id" })
    .select("hotel capacity availability.availablePeriods");
  if (session) query.session(session);
  const roomType = await query.lean();
  if (!roomType?.hotel) throw new AppError("ACCOMMODATION_ROOM_TYPE_NOT_FOUND", 404, "hotel.roomTypeId");
  const capacity = evaluateRoomCapacity({ ...input, capacity: roomType.capacity });
  if (!capacity.fits) {
    throw new AppError("ACCOMMODATION_CAPACITY_EXCEEDED", 409, "hotel.adults", capacity);
  }
  if (!isRoomSellableInPeriod({
    roomType,
    startDate: input.checkIn,
    endDate: input.checkOut,
  })) {
    throw new AppError("ACCOMMODATION_NOT_AVAILABLE", 409, "hotel.checkIn");
  }
  const availability = (await getInventoryAvailabilityByProduct({
    products: [roomType], Inventory: InventoryModel, inventoryType: "roomType",
    startDate: input.checkIn, endDate: input.checkOut, requestedQuantity: input.roomsCount,
    ...(session ? { session } : {}),
  })).get(String(roomType._id));
  if (!availability?.isAvailable) {
    throw new AppError("ACCOMMODATION_NOT_AVAILABLE", 409, "hotel.roomsCount", {
      requestedRooms: input.roomsCount,
      availableCount: availability?.minAvailable || 0,
    });
  }
  return availability;
};

export const assertDraftAccommodationAvailable = async (draft) => {
  const externalFlightWithHotel =
    String(draft?.serviceType || "").toUpperCase() === "FLIGHT" &&
    Boolean(
      draft?.trip?.external?.provider &&
        draft?.trip?.external?.offerId &&
        draft?.hotel?.roomTypeId,
    );
  if (
    draft?.bookingContext !== "SERVICE" ||
    (!["ACCOMMODATION", "HOTEL"].includes(String(draft?.serviceType || "").toUpperCase()) &&
      !externalFlightWithHotel)
  ) {
    return null;
  }

  return assertAccommodationSelectionAvailable({
    roomTypeId: draft.hotel?.roomTypeId,
    checkIn: draft.hotel?.checkIn,
    checkOut: draft.hotel?.checkOut,
    roomsCount: draft.hotel?.roomsCount,
    adults: draft.hotel?.adults,
    children: draft.hotel?.children,
  });
};
