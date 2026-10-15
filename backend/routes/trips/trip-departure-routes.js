import express from "express";

import {
  cancelTripDeparture,
  completeTripDeparture,
  createTripDeparture,
  deleteTripDeparture,
  getAllTripDepartures,
  getPublicTripDepartureById,
  getPublicTripDepartures,
  getTripDepartureById,
  restoreTripDeparture,
  scheduleTripDeparture,
  toggleTripDepartureActive,
  updateTripDeparture,
} from "../../controllers/trips/trip-departure-controller.js";
import { authorize, protect } from "../../middleware/authMiddleware.js";
import { validate } from "../../middleware/validate.js";
import {
  createTripDepartureSchema,
  updateTripDepartureSchema,
} from "../../validations/trips/trip-departure-validation.js";

const tripDepartureRoutes = express.Router();
export const adminTripDepartureRoutes = express.Router();
const adminOnly = authorize("admin", "superAdmin");

tripDepartureRoutes.get("/", getPublicTripDepartures);
tripDepartureRoutes.get("/:id", getPublicTripDepartureById);

adminTripDepartureRoutes.get(
  "/",
  protect,
  adminOnly,
  getAllTripDepartures,
);
adminTripDepartureRoutes.get(
  "/:id",
  protect,
  adminOnly,
  getTripDepartureById,
);

adminTripDepartureRoutes.post(
  "/",
  protect,
  adminOnly,
  validate(createTripDepartureSchema),
  createTripDeparture,
);

adminTripDepartureRoutes.patch(
  "/:id",
  protect,
  adminOnly,
  validate(updateTripDepartureSchema),
  updateTripDeparture,
);

adminTripDepartureRoutes.post("/:id/schedule", protect, adminOnly, scheduleTripDeparture);
adminTripDepartureRoutes.post("/:id/cancel", protect, adminOnly, cancelTripDeparture);
adminTripDepartureRoutes.post("/:id/complete", protect, adminOnly, completeTripDeparture);

adminTripDepartureRoutes.patch(
  "/:id/toggle-active",
  protect,
  adminOnly,
  toggleTripDepartureActive,
);

adminTripDepartureRoutes.patch(
  "/:id/restore",
  protect,
  adminOnly,
  restoreTripDeparture,
);

adminTripDepartureRoutes.delete(
  "/:id",
  protect,
  adminOnly,
  deleteTripDeparture,
);

export default tripDepartureRoutes;
