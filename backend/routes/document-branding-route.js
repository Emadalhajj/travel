import express from "express";
import { getDocumentBranding, updateDocumentBranding } from "../controllers/document-branding-controller.js";
import { authorize, protect } from "../middleware/authMiddleware.js";
import { USER_ROLES } from "../constants/auth/roles.js";

const router = express.Router();
router.use(
  "/document-branding",
  protect,
  authorize(USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN),
);
router.get("/document-branding", getDocumentBranding);
router.patch(
  "/document-branding",
  updateDocumentBranding,
);

export default router;
