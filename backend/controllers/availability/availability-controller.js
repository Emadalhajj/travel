import asyncHandler from "express-async-handler";

import { normalizeDate } from "../../services/booking/availability.js";
import { getAvailablePackageProductsService } from "../../services/availability/package-availability-service.js";
import { searchPublicAccommodations } from "../../services/availability/accommodation-availability-service.js";
import AppError from "../../utils/AppError.js";

const PUBLIC_PRODUCT_CATEGORIES = new Set([
  "extraServices",
  "flights",
  "trips",
  "ziyarats",
  "transports",
  "vehicleRentals",
  "visas",
]);
const PUBLIC_PRODUCT_FIELDS = [
  "_id",
  "type",
  "category",
  "tripId",
  "departureId",
  "nameAr",
  "nameEn",
  "descriptionAr",
  "descriptionEn",
  "images",
  "price",
  "basePrice",
  "discountPrice",
  "currency",
  "availableCount",
  "tripType",
  "scope",
  "subtype",
  "fromCity",
  "toCity",
  "originAirport",
  "destinationAirport",
  "routeStops",
  "ports",
  "departureAt",
  "arrivalAt",
  "airline",
  "flightNumber",
  "cabinClass",
  "baggage",
  "vesselName",
  "cabinTypes",
  "mealsIncluded",
  "baggagePolicy",
  "vehicleType",
  "capacity",
  "features",
  "specs",
  "rentalType",
  "requiredVehicles",
];

export const projectPublicAvailabilityProducts = (data = {}) => {
  const projected = {};
  for (const category of PUBLIC_PRODUCT_CATEGORIES) {
    if (!Array.isArray(data[category])) continue;
    projected[category] = data[category].map((product) => {
      const safeProduct = Object.fromEntries(
        PUBLIC_PRODUCT_FIELDS.filter(
          (field) => product?.[field] !== undefined,
        ).map((field) => [field, product[field]]),
      );
      if (product?.pricing) {
        safeProduct.pricing = Object.fromEntries(
          ["basePrice", "discountPrice", "finalPrice", "currency"]
            .filter((field) => product.pricing[field] !== undefined)
            .map((field) => [field, product.pricing[field]]),
        );
      }
      if (product?.transport && typeof product.transport === "object") {
        safeProduct.transport = Object.fromEntries(
          ["_id", "nameAr", "nameEn", "vehicleType", "capacity", "features"]
            .filter((field) => product.transport[field] !== undefined)
            .map((field) => [field, product.transport[field]]),
        );
      }
      return safeProduct;
    });
  }
  return projected;
};

export const getPublicAvailablePackageProducts = asyncHandler(
  async (req, res) => {
    const {
      startDate,
      endDate,
      pilgrimsCount = 1,
      category,
      mode = "availability",
    } = req.query;
    if (!PUBLIC_PRODUCT_CATEGORIES.has(String(category || ""))) {
      throw new AppError(
        "PUBLIC_PRODUCT_CATEGORY_UNAVAILABLE",
        404,
        "category",
      );
    }
    if (!["browse", "availability"].includes(String(mode))) {
      throw new AppError("INVALID_AVAILABILITY_MODE", 400, "mode");
    }

    const isBrowseMode = mode === "browse";
    if (!isBrowseMode && (!startDate || !endDate)) {
      throw new AppError("AVAILABILITY_DATES_REQUIRED", 400, "dates");
    }
    const normalizedStartDate = isBrowseMode ? null : normalizeDate(startDate);
    const normalizedEndDate = isBrowseMode ? null : normalizeDate(endDate);
    if (!isBrowseMode && (!normalizedStartDate || !normalizedEndDate)) {
      throw new AppError("INVALID_DATE_FORMAT", 400);
    }
    if (!isBrowseMode && normalizedEndDate <= normalizedStartDate) {
      throw new AppError("PROGRAM_END_BEFORE_START", 400);
    }

    const data = await getAvailablePackageProductsService({
      startDate: normalizedStartDate,
      endDate: normalizedEndDate,
      pilgrimsCount,
      category,
      mode,
    });
    res.status(200).json({
      success: true,
      message: "Public products fetched successfully",
      data: projectPublicAvailabilityProducts(data),
    });
  },
);

export const getAvailablePackageProducts = asyncHandler(async (req, res) => {
  const {
    startDate,
    endDate,
    pilgrimsCount = 1,
    category = "",
    mode = "availability",
  } = req.query;

  const isBrowseMode = mode === "browse";

  if (!isBrowseMode && (!startDate || !endDate)) {
    throw new AppError("AVAILABILITY_DATES_REQUIRED", 400, "dates");
  }

  const normalizedStartDate = isBrowseMode ? null : normalizeDate(startDate);
  const normalizedEndDate = isBrowseMode ? null : normalizeDate(endDate);

  if (!isBrowseMode && (!normalizedStartDate || !normalizedEndDate)) {
    throw new AppError("INVALID_DATE_FORMAT", 400);
  }
  if (!isBrowseMode && normalizedEndDate <= normalizedStartDate) {
    throw new AppError("PROGRAM_END_BEFORE_START", 400);
  }

  const data = await getAvailablePackageProductsService({
    startDate: normalizedStartDate,
    endDate: normalizedEndDate,
    pilgrimsCount,
    category,
    mode,
  });

  res.status(200).json({
    success: true,
    message: "Available products fetched successfully",
    data,
  });
});

export const searchPublicAccommodationsController = asyncHandler(
  async (req, res) => {
    const result = await searchPublicAccommodations(req.query);
    res.status(200).json({ success: true, ...result });
  },
);
