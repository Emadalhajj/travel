import "dotenv/config";
import mongoose from "mongoose";

import { connectDB } from "../../../DB/mongoose.js";
import AuditLog from "../../../models/audit/audit-log-model.js";
import PaymentTransaction from "../../../models/payments/paymentTransaction-model.js";
import { AUDIT_ACTIONS } from "../../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../../constants/audit/audit-entities.js";
import { createAuditLog } from "../../../services/audit/audit-log-service.js";
import { appendConfirmedFinancialEventWithResult } from "../../../services/payment/payment-financial-event-service.js";
import {
  assertExecuteApproved,
  getDatabaseConfig,
} from "../../operations/database-safety.js";
import { runFinancialEvidenceExecute } from "./financial-evidence-execute-lib.js";
import {
  buildFinancialEvidenceTransactionFilter,
  parseFinancialEvidenceBatchSize,
  parseFinancialEvidenceScope,
} from "./financial-evidence-scope.js";

const relevantAuditFilter = (transactionIds) => ({
  entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
  entityId: { $in: transactionIds },
  action: {
    $in: [AUDIT_ACTIONS.CAPTURE, AUDIT_ACTIONS.REFUND, AUDIT_ACTIONS.BANK_TRANSFER_APPROVE],
  },
});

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
  if (!args.includes("--execute")) throw new Error("Explicit --execute is required");
  getDatabaseConfig();
  assertExecuteApproved({
    execute: true,
    operation: "historical financial evidence migration",
  });
  const scope = parseFinancialEvidenceScope(args);
  const batchSize = parseFinancialEvidenceBatchSize(args);
  await connectDB();

  const report = await runFinancialEvidenceExecute({
    scope,
    batchSize,
    readTransactionBatch: ({ afterId, limit, scope: currentScope }) =>
      PaymentTransaction.find(buildFinancialEvidenceTransactionFilter({ afterId, scope: currentScope }))
        .sort({ _id: 1 })
        .limit(limit)
        .select("_id")
        .lean(),
    readCurrentEvidence: async (transactionId) => {
      const [transaction, auditLogs] = await Promise.all([
        PaymentTransaction.findOne({ _id: transactionId })
          .select("_id booking amount currency status providerReference transferReference createdAt +events +financialEvents")
          .lean(),
        AuditLog.find(relevantAuditFilter([transactionId]))
          .sort({ createdAt: 1, _id: 1 })
          .select(safeAuditProjection)
          .lean(),
      ]);
      return { transaction, auditLogs };
    },
    appendFinancialEvent: appendConfirmedFinancialEventWithResult,
    recordMigrationAudit: (trace) => createAuditLog({
      action: AUDIT_ACTIONS.FINANCIAL_EVIDENCE_MIGRATION,
      entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
      entityId: trace.transactionId,
      metadata: trace,
    }),
  });

  console.log(JSON.stringify(report, null, 2));
  if (report.summary.appendFailed || report.audit.failed) process.exitCode = 2;
};

try {
  await run();
} finally {
  await mongoose.disconnect();
}
