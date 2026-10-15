import express from 'express'
import { protect, authorize } from "../../middleware/authMiddleware.js";
import { validate } from "../../middleware/validate.js";

import {
    createTripSchema , 
    updateTripSchema
} from '../../services/validators/trips/trip-validation.js'

import {
    getAllTrips,
    getTripById,
    getPublicTrips,
    getPublicTripById,
    createTrip ,
    updateTrip ,
    deleteTrip ,
    restoreTrip,
    toggleTripStatus
} from '../../controllers/trip-controller.js'

import parseFormData from "../../middleware/parseFormData.js";
import { uploadTransport } from "../../middleware/upload.js";

const uploadAndParse = [
  uploadTransport.fields([
    { name: "images", maxCount: 10 }, // ← صور متعددة، اسم الحقل "images"
  ]),
  parseFormData({
    imagesField: "images",
    uploadPath: "/uploads/transport", // نفس الدالة المعدّلة التي أرسلتها لك سابقًا
  }),
];
const tripRoutes = express.Router()
export const adminTripRoutes = express.Router()
// public reoutes

tripRoutes.get("/", getPublicTrips)
tripRoutes.get("/:id", getPublicTripById)

adminTripRoutes.get("/", protect, authorize("admin", "superAdmin"), getAllTrips)
adminTripRoutes.get("/:id", protect, authorize("admin", "superAdmin"), getTripById)

//proteced routes
adminTripRoutes.post(
    "/",
    protect,
    authorize("admin", "superAdmin") ,
    ...uploadAndParse,
    validate(createTripSchema),
    createTrip
)

adminTripRoutes.patch(
    "/:id",
    protect,
     authorize("admin", "superAdmin") ,
    ...uploadAndParse,
    validate(updateTripSchema),
    updateTrip
)

adminTripRoutes.delete(
    "/:id",
    protect,
    authorize("admin", "superAdmin"),
    deleteTrip
)

adminTripRoutes.patch(
    "/:id/restore",
    protect,
    authorize("admin", "superAdmin"),
    restoreTrip
)

adminTripRoutes.patch(
    "/toggle/:id" ,
    protect ,
    authorize("admin", "superAdmin"),
    toggleTripStatus

)

export default tripRoutes
