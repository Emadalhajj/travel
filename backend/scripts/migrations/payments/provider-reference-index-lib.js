export const hasScopedProviderReference = (record = {}) =>
  record.isDeleted !== true &&
  Boolean(String(record.providerCode || "").trim()) &&
  Boolean(String(record.providerReference || "").trim());

export const auditProviderReferenceRecords = (records = []) => {
  const groups = new Map();

  records.filter(hasScopedProviderReference).forEach((record) => {
    const providerCode = String(record.providerCode).trim().toUpperCase();
    const providerReference = String(record.providerReference).trim();
    const key = `${providerCode}\u0000${providerReference}`;
    const current = groups.get(key) || {
      providerCode,
      providerReference,
      transactionIds: [],
    };
    current.transactionIds.push(record._id);
    groups.set(key, current);
  });

  return [...groups.values()].filter(
    ({ transactionIds }) => transactionIds.length > 1,
  );
};

export const PROVIDER_REFERENCE_INDEX_FILTER =
  buildPaymentProviderReferenceIndexContract().options.partialFilterExpression;
import { buildPaymentProviderReferenceIndexContract } from "../../../constants/payments/payment-index-contracts.js";
