import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

import {
  buildCustomerPaymentItem,
} from "../../controllers/payment/paymentTransaction-controller.js";
import {
  PAYMENT_TRANSACTION_STATUS_TRANSITIONS,
} from "../../constants/payments/payment-transaction-transitions.js";
import {
  PAYMENT_TRANSACTION_STATUSES,
} from "../../constants/payments/payment-transaction-statuses.js";
import {
  auditProviderReferenceRecords,
  hasScopedProviderReference,
} from "../../scripts/migrations/payments/provider-reference-index-lib.js";

test("customer payment projection is an explicit safe allowlist", () => {
  const projected = buildCustomerPaymentItem({
    _id: "payment-1",
    status: "success",
    amount: 100,
    currency: "SAR",
    methodCode: "CARD",
    methodNameAr: "بطاقة",
    methodNameEn: "Card",
    paymentReference: "PUBLIC-REFERENCE",
    providerReference: "PRIVATE-PROVIDER-REFERENCE",
    metadata: { secret: true },
    idempotencyKey: "private-key",
    financialOperation: { key: "operation-key" },
    notes: "admin only",
    failureReason: "raw provider failure",
    bankAccountSnapshot: { iban: "SA00SECRET" },
    proofAttachments: [{
      name: "proof.pdf",
      url: "/private-proof",
      publicId: "internal-storage-id",
      mimeType: "application/pdf",
      size: 10,
    }],
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-02"),
  });

  assert.deepEqual(Object.keys(projected).sort(), [
    "amount",
    "createdAt",
    "currency",
    "id",
    "paymentMethodCode",
    "paymentMethodNameAr",
    "paymentMethodNameEn",
    "paymentReference",
    "proofAttachments",
    "status",
    "transferDate",
    "transferReference",
    "updatedAt",
  ].sort());
  assert.deepEqual(projected.proofAttachments[0], {
    name: "proof.pdf",
    url: "/private-proof",
    mimeType: "application/pdf",
    size: 10,
  });
  assert.doesNotMatch(JSON.stringify(projected), /SECRET|private-key|admin only/);
});

test("customer booking payments retain ownership enforcement and projected reads", async () => {
  const source = await readFile(
    new URL("../../controllers/payment/paymentTransaction-controller.js", import.meta.url),
    "utf8",
  );
  const customerHandler = source.slice(
    source.indexOf("export const getBookingPayments"),
    source.length,
  );

  assert.match(customerHandler, /ADMIN_ROLES\.has\(req\.user\.role\)[\s\S]*user:\s*req\.user\._id/);
  assert.match(customerHandler, /\.select\(\[/);
  assert.match(customerHandler, /payments\.map\(buildCustomerPaymentItem\)/);
  assert.doesNotMatch(customerHandler, /populate\("createdBy"/);
});

test("advance top-up allocation filters settled debts before applying its limit", async () => {
  const source = await readFile(
    new URL("../../services/payment/payment-transaction-admin-service.js", import.meta.url),
    "utf8",
  );
  const quoteStart = source.indexOf(
    "export const getAdvanceTopUpAllocationQuoteAdminService",
  );
  const quoteEnd = source.indexOf("Capture Payment Transaction", quoteStart);
  const quoteSource = source.slice(quoteStart, quoteEnd);

  assert.ok(quoteStart >= 0);
  assert.match(quoteSource, /"credit\.reservation\.amount":\s*\{\s*\$gt:\s*0\s*\}/);
  assert.ok(
    quoteSource.indexOf('"credit.reservation.amount"') <
      quoteSource.indexOf(".limit(50)"),
  );
});

test("admin payment details expose the authoritative payer with a safe projection", async () => {
  const source = await readFile(
    new URL("../../services/payment/payment-transaction-admin-service.js", import.meta.url),
    "utf8",
  );
  const detailsStart = source.indexOf(
    "export const getPaymentTransactionDetailsAdminService",
  );
  const detailsEnd = source.indexOf(
    "Read-only allocation quote",
    detailsStart,
  );
  const detailsSource = source.slice(detailsStart, detailsEnd);

  assert.ok(detailsStart >= 0);
  assert.match(detailsSource, /path: "user"/);
  assert.match(detailsSource, /commercialProfile\.accountType/);
  assert.match(detailsSource, /payer: transaction\.user \|\| null/);
  assert.doesNotMatch(detailsSource, /password|resetPasswordToken|googleId/);
});

test("legacy bank repair uses the central audited transition idempotently", async () => {
  const source = await readFile(
    new URL("../../services/payment/paymentTransaction-service.js", import.meta.url),
    "utf8",
  );
  const repairStart = source.indexOf("const shouldRepairLegacyBankTransfer");
  const repairEnd = source.indexOf("return existing;", repairStart);
  const repairSource = source.slice(repairStart, repairEnd);

  assert.ok(repairStart >= 0);
  assert.match(repairSource, /updatePaymentTransactionStatusService/);
  assert.match(repairSource, /bankAccountSnapshot/);
  assert.match(repairSource, /req,/);
  assert.doesNotMatch(repairSource, /existing\.status\s*=(?!=)/);
  assert.ok(
    PAYMENT_TRANSACTION_STATUS_TRANSITIONS[
      PAYMENT_TRANSACTION_STATUSES.PENDING_APPROVAL
    ].includes(PAYMENT_TRANSACTION_STATUSES.PENDING_PROOF),
  );
});

test("provider-reference gate ignores missing/manual references and scopes duplicates per provider", () => {
  assert.equal(hasScopedProviderReference({ providerCode: "", providerReference: "" }), false);
  assert.equal(hasScopedProviderReference({ providerCode: "STRIPE", providerReference: null }), false);
  assert.equal(hasScopedProviderReference({ providerCode: "STRIPE", providerReference: "pi_1", isDeleted: true }), false);

  const duplicates = auditProviderReferenceRecords([
    { _id: "1", providerCode: "STRIPE", providerReference: "shared", isDeleted: false },
    { _id: "2", providerCode: "HYPERPAY", providerReference: "shared", isDeleted: false },
    { _id: "3", providerCode: "STRIPE", providerReference: "duplicate", isDeleted: false },
    { _id: "4", providerCode: "stripe", providerReference: "duplicate", isDeleted: false },
    { _id: "5", providerCode: "", providerReference: "manual", isDeleted: false },
  ]);

  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].providerCode, "STRIPE");
  assert.equal(duplicates[0].providerReference, "duplicate");
  assert.deepEqual(duplicates[0].transactionIds, ["3", "4"]);
});

test("provider-reference migration remains read-only unless execute is explicitly approved", async () => {
  const source = await readFile(
    new URL("../../scripts/migrations/payments/ensure-provider-reference-index.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /process\.argv\.includes\("--execute"\)/);
  assert.match(source, /assertExecuteApproved/);
  assert.match(source, /if \(!execute\)/);
  assert.ok(source.indexOf("if (!execute)") < source.indexOf("createIndex("));
});
