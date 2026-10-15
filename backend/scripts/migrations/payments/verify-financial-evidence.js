import "dotenv/config";
import mongoose from "mongoose";

import { connectDB } from "../../../DB/mongoose.js";
import AuditLog from "../../../models/audit/audit-log-model.js";
import PaymentTransaction from "../../../models/payments/paymentTransaction-model.js";
import { AUDIT_ACTIONS } from "../../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../../constants/audit/audit-entities.js";
import { getDatabaseConfig } from "../../operations/database-safety.js";
import {
  buildFinancialEvidenceTransactionFilter,
  parseFinancialEvidenceBatchSize,
  parseFinancialEvidenceScope,
} from "./financial-evidence-scope.js";
import { runFinancialEvidenceVerification } from "./financial-evidence-verification-lib.js";

const safeAuditProjection = [
  "_id", "action", "entity", "entityId", "createdAt",
  "after.amount", "after.currency", "after.status", "after.verifiedAt",
  "after.providerReference", "after.transferReference",
  "metadata.providerResult.amount", "metadata.providerResult.currency",
  "metadata.providerResult.timestamp", "metadata.providerResult.providerReference",
  "metadata.providerResult.referencedPaymentId", "metadata.providerResult.operationReference",
].join(" ");

const run = async () => {
  const args = process.argv.slice(2);
  if (args.includes("--execute")) throw new Error("Verification is read-only; --execute is not supported");
  getDatabaseConfig();
  const scope = parseFinancialEvidenceScope(args);
  const batchSize = parseFinancialEvidenceBatchSize(args);
  await connectDB();

  const report = await runFinancialEvidenceVerification({
    scope,
    batchSize,
    readTransactionBatch: ({ afterId, limit, scope: currentScope }) =>
      PaymentTransaction.find(buildFinancialEvidenceTransactionFilter({ afterId, scope: currentScope }))
        .sort({ _id: 1 })
        .limit(limit)
        .select("_id amount currency status providerReference transferReference createdAt +events +financialEvents")
        .lean(),
    readAuditLogsForTransactionIds: (transactionIds) => AuditLog.find({
      entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
      entityId: { $in: transactionIds },
      action: { $in: [AUDIT_ACTIONS.CAPTURE, AUDIT_ACTIONS.REFUND, AUDIT_ACTIONS.BANK_TRANSFER_APPROVE] },
    })
      .sort({ entityId: 1, createdAt: 1, _id: 1 })
      .select(safeAuditProjection)
      .lean(),
  });
  console.log(JSON.stringify(report, null, 2));
  if (report.integrity.status === "FAIL") process.exitCode = 2;
};

try {
  await run();
} finally {
  await mongoose.disconnect();
}
