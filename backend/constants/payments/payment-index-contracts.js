export const PAYMENT_PROVIDER_REFERENCE_INDEX_NAME = "unique_payment_provider_reference";

export const buildPaymentProviderReferenceIndexContract = () => ({
  name: PAYMENT_PROVIDER_REFERENCE_INDEX_NAME,
  keys: { providerCode: 1, providerReference: 1 },
  options: {
    unique: true,
    name: PAYMENT_PROVIDER_REFERENCE_INDEX_NAME,
    partialFilterExpression: {
      providerCode: { $type: "string", $gt: "" },
      providerReference: { $type: "string", $gt: "" },
      isDeleted: false,
    },
  },
});
