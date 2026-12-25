import AppError from "../../utils/AppError.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const validDate = (value, field) => {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) {
    throw new AppError("VEHICLE_RENTAL_INVALID_PERIOD", 400, field);
  }
  return date;
};

export const calculateRequiredVehicles = ({ pilgrimsCount, capacity }) => {
  const passengers = Number(pilgrimsCount);
  const unitCapacity = Number(capacity);

  if (!Number.isInteger(unitCapacity) || unitCapacity <= 0) {
    throw new AppError("VEHICLE_RENTAL_INVALID_TRANSPORT_CAPACITY", 409, "transport.capacity");
  }
  if (!Number.isInteger(passengers) || passengers <= 0) {
    throw new AppError("VEHICLE_RENTAL_INVALID_PASSENGER_COUNT", 400, "travelersCount");
  }

  return Math.ceil(passengers / unitCapacity);
};

const exactCalendarUnits = ({ start, end, unit }) => {
  const amount = unit === "month"
    ? (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth()
    : end.getUTCFullYear() - start.getUTCFullYear();
  if (amount <= 0) return 0;

  const expected = new Date(start);
  if (unit === "month") expected.setUTCMonth(expected.getUTCMonth() + amount);
  else expected.setUTCFullYear(expected.getUTCFullYear() + amount);

  return expected.getTime() === end.getTime() ? amount : 0;
};

export const resolveRentalDurationUnits = ({ rentalType, startDate, endDate }) => {
  if (rentalType === "trip") return 1;

  const start = validDate(startDate, "vehicleRental.startDate");
  const end = validDate(endDate, "vehicleRental.endDate");
  const duration = end.getTime() - start.getTime();
  if (duration <= 0) {
    throw new AppError("VEHICLE_RENTAL_INVALID_PERIOD", 400, "vehicleRental.endDate");
  }

  if (rentalType === "hourly") {
    const hours = duration / HOUR_MS;
    if (!Number.isInteger(hours)) {
      throw new AppError("VEHICLE_RENTAL_DURATION_NOT_DETERMINISTIC", 400, "vehicleRental.endDate");
    }
    return hours;
  }
  if (rentalType === "daily") {
    const days = duration / DAY_MS;
    if (!Number.isInteger(days)) {
      throw new AppError("VEHICLE_RENTAL_DURATION_NOT_DETERMINISTIC", 400, "vehicleRental.endDate");
    }
    return days;
  }
  if (rentalType === "monthly") {
    const months = exactCalendarUnits({ start, end, unit: "month" });
    if (months) return months;
  }
  if (rentalType === "yearly") {
    const years = exactCalendarUnits({ start, end, unit: "year" });
    if (years) return years;
  }

  throw new AppError("VEHICLE_RENTAL_DURATION_NOT_DETERMINISTIC", 400, "vehicleRental.endDate");
};

export const resolveRentalUnitDates = ({ rentalType, startDate, units }) => {
  const dates = [];
  const cursor = new Date(startDate);
  for (let index = 0; index < units; index += 1) {
    dates.push(new Date(cursor));
    if (rentalType === "hourly") cursor.setUTCHours(cursor.getUTCHours() + 1);
    else if (rentalType === "daily") cursor.setUTCDate(cursor.getUTCDate() + 1);
    else if (rentalType === "monthly") cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else if (rentalType === "yearly") cursor.setUTCFullYear(cursor.getUTCFullYear() + 1);
  }
  return dates;
};

