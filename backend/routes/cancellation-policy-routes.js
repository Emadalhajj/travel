import express from "express";
import { authorize, protect } from "../middleware/authMiddleware.js";
import { validate } from "../middleware/validate.js";
import {
  cloneAdminCancellationPolicy,
  createAdminCancellationPolicy,
  getAdminCancellationPolicy,
  listAdminCancellationPolicies,
  setAdminCancellationPolicyStatus,
} from "../controllers/cancellation-policy-controller.js";
import {
  cancellationPolicyStatusValidation,
  cloneCancellationPolicyValidation,
  createCancellationPolicyValidation,
} from "../services/validators/cancellation-policy-validation.js";

const router = express.Router();
router.use("/admin/cancellation-policies", protect, authorize("admin", "superAdmin"));
router.get("/admin/cancellation-policies", listAdminCancellationPolicies);
router.get("/admin/cancellation-policies/:id", getAdminCancellationPolicy);
router.post("/admin/cancellation-policies", validate(createCancellationPolicyValidation), createAdminCancellationPolicy);
router.post("/admin/cancellation-policies/:id/versions", validate(cloneCancellationPolicyValidation), cloneAdminCancellationPolicy);
router.patch("/admin/cancellation-policies/:id/status", validate(cancellationPolicyStatusValidation), setAdminCancellationPolicyStatus);
export default router;
