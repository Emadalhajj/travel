import { INVENTORY_TYPES } from "../../constants/inventory/inventory-types.js";
import { getDatesBetween } from "../../services/availability/inventory-availability-service.js";
import { normalizeInventoryDate } from "../../services/booking/inventory-service.js";

const asDate = (value, field) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${field} must be a valid date`);
  return date;
};

export const buildFreshStagingAvailability = ({ programStart, programEnd }) => {
  const start = asDate(programStart, "programStart");
  const end = asDate(programEnd, "programEnd");
  if (end <= start) throw new Error("programEnd must be after programStart");

  const departureAt = new Date(start.getTime() + 60 * 60 * 1000);
  const arrivalAt = new Date(departureAt.getTime() + 4 * 60 * 60 * 1000);
  if (arrivalAt > end) throw new Error("Program window is too short for the fresh TripDeparture");

  return Object.freeze({
    departureAt,
    arrivalAt,
    tripInventoryDate: normalizeInventoryDate(departureAt),
    roomInventoryDates: getDatesBetween(start, end),
    roomInventoryType: INVENTORY_TYPES.ROOM_TYPE,
    tripInventoryType: INVENTORY_TYPES.TRIP_DEPARTURE,
  });
};
