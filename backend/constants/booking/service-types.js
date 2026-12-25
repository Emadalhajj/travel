import AppError from "../../utils/AppError.js";

export const SERVICE_TYPES = Object.freeze({
  FLIGHT: "FLIGHT",
  TRIP: "TRIP",
  ACCOMMODATION: "ACCOMMODATION",
  HOTEL: "HOTEL",
  TRANSPORT: "TRANSPORT",
  VISA: "VISA",
  ZIYARAT: "ZIYARAT",
  EXTRA_SERVICE: "EXTRA_SERVICE",
});

export const normalizeServiceType = (value = "") => {
  const normalized = String(value || "").trim().toUpperCase();
  return normalized === SERVICE_TYPES.HOTEL
    ? SERVICE_TYPES.ACCOMMODATION
    : normalized;
};

export const isAccommodationServiceType = (value) =>
  normalizeServiceType(value) === SERVICE_TYPES.ACCOMMODATION;

// These are selected booking quantities, not the number of completed person records.
// Null means no commercial quantity has been recorded.
export const getDraftCommercialTravelerCount = (draft = {}) => {
  const positiveInteger = (value) => {
    const number = Number(value);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
  };
  const flightCount = positiveInteger(draft.trip?.external?.passengers?.total);
  if (flightCount) return flightCount;
  if (draft.bookingContext === "SERVICE" && isAccommodationServiceType(draft.serviceType)) {
    const adults = positiveInteger(draft.hotel?.adults);
    const children = Number(draft.hotel?.children ?? 0);
    if (adults && Number.isSafeInteger(children) && children >= 0) return adults + children;
  }
  return positiveInteger(draft.data?.searchCriteria?.travelersCount) ||
    positiveInteger(draft.data?.travelersCount) ||
    positiveInteger(draft.data?.pilgrimsCount);
};

export const requireDraftCommercialTravelerCount = (draft) => {
  const count = getDraftCommercialTravelerCount(draft);
  if (!count) throw new AppError("DRAFT_COMMERCIAL_QUANTITY_REQUIRED", 409, "data.searchCriteria.travelersCount");
  return count;
};

