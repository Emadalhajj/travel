import express from "express";

import { protect, authorize } from "../middleware/authMiddleware.js";
import {
  downloadPaymentProof,
  downloadLegacyPrivateFile,
  downloadBookingActionDocument,
  downloadServiceDocument,
  downloadLegacyVoucher,
  downloadHotelAttachment,
  downloadOwnedPrivateDocument,
} from "../controllers/private-file-controller.js";

const router = express.Router();

router.get(
  "/private-files/draft-documents/:documentId",
  protect,
  downloadOwnedPrivateDocument,
);

router.get(
  "/private-files/hotels/:hotelId/:attachmentId",
  protect,
  authorize("admin", "superAdmin"),
  downloadHotelAttachment,
);

router.get(
  "/private-files/legacy/:folder/:filename",
  protect,
  downloadLegacyPrivateFile,
);
router.get(
  "/private-files/service-documents/:bookingId/:documentId",
  protect,
  downloadServiceDocument,
);
router.get(
  "/private-files/vouchers/:voucherId",
  protect,
  downloadLegacyVoucher,
);
router.get(
  "/private-files/booking-actions/:bookingId/:filename",
  protect,
  downloadBookingActionDocument,
);

router.get(
  "/private-files/payment-proofs/:transactionId/:filename",
  protect,
  downloadPaymentProof,
);

export default router;
