import express from "express";
import { protect, authorize } from "../../middleware/authMiddleware.js";
import { USER_ROLES } from "../../constants/auth/roles.js";
import { validate } from "../../middleware/validate.js";
import {
  createVisaTypeSchema,
  updateVisaTypeSchema,
} from "../../services/validators/visaType-validation.js";

import {
  getAllVisaTypes,
  getAdminVisaTypes,
  createVisaType,
  updateVisaType,
  deleteVisaType,
} from "../../controllers/visaType-controller.js";
const router = express.Router();

router.get("/visa-types", getAllVisaTypes);
router.get(
  "/admin/visa-types",
  protect,
  authorize(USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN),
  getAdminVisaTypes,
);

router.post(
  "/visa-types",
  protect,
  authorize(USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN),
  validate(createVisaTypeSchema),
  createVisaType,
);

router.put(
  "/visa-types/:id",
  protect,
  authorize(USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN),
  validate(updateVisaTypeSchema),
  updateVisaType,
);

router.delete(
  "/visa-types/:id",
  protect,
  authorize(USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN),
  deleteVisaType,
);

export default router;
