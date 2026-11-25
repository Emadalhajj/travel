import express from "express";
import { protect, authorize } from "../../middleware/authMiddleware.js";
import { uploadPaymentProof } from "../../middleware/upload/index.js";
import {
  createAdvanceBalanceTopUp,
  approveAdvanceBalanceExternalRefund,
  attachAdvanceBalanceExternalRefundPayoutProof,
  getAdminAdvanceBalanceLedger,
  getAdminAdvanceBalanceAccountLedger,
  getAdminAdvanceBalances,
  listAdminAdvanceBalanceAccounts,
  getMyAdvanceBalanceLedger,
  getMyAdvanceBalances,
  getMyAdvanceBalanceTopUps,
  createMyAdvanceBalanceBankTopUp,
  refundAdvanceBalanceExternally,
  rejectAdvanceBalanceExternalRefund,
} from "../../controllers/payment/advance-balance-controller.js";

const router = express.Router();

router.get("/advance-balances/me", protect, getMyAdvanceBalances);
router.get("/advance-balances/me/ledger", protect, getMyAdvanceBalanceLedger);
router.get("/advance-balances/me/top-ups", protect, getMyAdvanceBalanceTopUps);
router.post("/advance-balances/me/top-ups/bank-transfer", protect, createMyAdvanceBalanceBankTopUp);
router.get("/advance-balances/accounts", protect, authorize("admin", "superAdmin"), listAdminAdvanceBalanceAccounts);
router.get("/advance-balances/accounts/:accountId/ledger", protect, authorize("admin", "superAdmin"), getAdminAdvanceBalanceAccountLedger);
router.get("/advance-balances/users/:userId", protect, authorize("admin", "superAdmin"), getAdminAdvanceBalances);
router.get("/advance-balances/users/:userId/ledger", protect, authorize("admin", "superAdmin"), getAdminAdvanceBalanceLedger);
router.post("/advance-balances/top-ups", protect, authorize("admin", "superAdmin"), uploadPaymentProof.array("proofAttachments", 3), createAdvanceBalanceTopUp);
router.post("/advance-balances/external-refunds", protect, authorize("superAdmin"), refundAdvanceBalanceExternally);
router.post("/advance-balances/external-refunds/:id/payout-proof", protect, authorize("superAdmin"), uploadPaymentProof.array("proofAttachments", 3), attachAdvanceBalanceExternalRefundPayoutProof);
router.patch("/advance-balances/external-refunds/:id/approve", protect, authorize("superAdmin"), approveAdvanceBalanceExternalRefund);
router.patch("/advance-balances/external-refunds/:id/reject", protect, authorize("superAdmin"), rejectAdvanceBalanceExternalRefund);

export default router;
