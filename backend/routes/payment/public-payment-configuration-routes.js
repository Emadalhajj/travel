import express from "express";

import {
  getEligiblePublicPaymentConfigurations,
  getPublicPaymentConfigurations,
  getAvailablePaymentCurrencies,
} from "../../controllers/payment/public-payment-configuration-controller.js";
import { protect } from "../../middleware/authMiddleware.js";

const router = express.Router();

/*
=============================================================================
Public Payment Configurations
=============================================================================

GET /api/public/payments/configurations
=============================================================================
*/

router.get("/configurations", getPublicPaymentConfigurations);
router.get("/configurations/eligible", protect, getEligiblePublicPaymentConfigurations);
router.get("/currencies", protect, getAvailablePaymentCurrencies);

export default router;
