import "dotenv/config";
import mongoose from "mongoose";

import AuditLog from "../../../models/audit/audit-log-model.js";
import PaymentTransaction from "../../../models/payments/paymentTransaction-model.js";
import { AUDIT_ACTIONS } from "../../../constants/audit/audit-actions.js";
import { AUDIT_ENTITIES } from "../../../constants/audit/audit-entities.js";
import { connectDmrStagingReadOnly } from "../../operations/dmr-staging-safety-gate.js";
import {
  assertFinancialEvidenceDryRunMode,
  runFinancialEvidenceDryRun,
} from "./financial-evidence-dry-run-lib.js";
import {
  buildFinancialEvidenceTransactionFilter,
  parseFinancialEvidenceBatchSize,
  parseFinancialEvidenceScope,
} from "./financial-evidence-scope.js";

const run = async () => {
  assertFinancialEvidenceDryRunMode(process.argv.slice(2));
  await connectDmrStagingReadOnly();
  const args = process.argv.slice(2);
  const scope = parseFinancialEvidenceScope(args);
  const batchSize = parseFinancialEvidenceBatchSize(args);
  const report = await runFinancialEvidenceDryRun({
    batchSize,
    scope,
    readTransactionBatch: ({ afterId, limit, scope: currentScope }) =>
      PaymentTransaction.find(buildFinancialEvidenceTransactionFilter({ afterId, scope: currentScope }))
        .sort({ _id: 1 })
        .limit(limit)
        .select("_id booking amount currency status providerReference transferReference createdAt +events +financialEvents")
        .lean(),
    readAuditLogsForTransactionIds: (transactionIds) => AuditLog.find({
      entity: AUDIT_ENTITIES.PAYMENT_TRANSACTION,
      entityId: { $in: transactionIds },
      action: {
        $in: [
          AUDIT_ACTIONS.CAPTURE,
          AUDIT_ACTIONS.REFUND,
          AUDIT_ACTIONS.BANK_TRANSFER_APPROVE,
        ],
      },
    })
      .sort({ entityId: 1, createdAt: 1, _id: 1 })
      .select([
        "_id", "action", "entity", "entityId", "createdAt",
        "after.amount", "after.currency", "after.status", "after.verifiedAt",
        "after.providerReference", "after.transferReference",
        "metadata.providerResult.amount", "metadata.providerResult.currency",
        "metadata.providerResult.timestamp", "metadata.providerResult.providerReference",
        "metadata.providerResult.referencedPaymentId", "metadata.providerResult.operationReference",
      ].join(" "))
      .lean(),
  });
  console.log(JSON.stringify(report, null, 2));
};

try {
  await run();
} finally {
  await mongoose.disconnect();
}
