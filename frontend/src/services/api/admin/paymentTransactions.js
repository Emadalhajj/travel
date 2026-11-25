import api from "../api";

const BASE_URL = "/payment-transactions";

export const apiGetPaymentTransactions = async (
  params = {},
) => {
  const debtStatus = String(params?.creditDebtStatus || "").trim();
  const isDebtReport = params?.creditDebtReport === true || debtStatus;
  const response = await api.get(isDebtReport ? `${BASE_URL}/credit/debts` : BASE_URL, {
    params,
  });
  return response.data;
};

export const apiGetPaymentTransactionDetails = async (
  transactionId,
) => {
  const response = await api.get(
    `${BASE_URL}/${transactionId}`,
  );
  return response.data;
};

export const apiApproveBankTransfer = async ({
  transactionId,
  notes = "",
}) => {
  const response = await api.patch(
    `${BASE_URL}/${transactionId}/bank-transfer/approve`,
    { notes },
  );
  return response.data;
};

export const apiRejectBankTransfer = async ({
  transactionId,
  reason,
}) => {
  const response = await api.patch(
    `${BASE_URL}/${transactionId}/bank-transfer/reject`,
    { reason },
  );
  return response.data;
};

export const apiApproveCredit = async ({ transactionId }) => {
  const response = await api.patch(
    `${BASE_URL}/${transactionId}/credit/approve`,
  );
  return response.data;
};

export const apiRejectCredit = async ({
  transactionId,
  reason,
}) => {
  const response = await api.patch(
    `${BASE_URL}/${transactionId}/credit/reject`,
    { reason },
  );
  return response.data;
};

export const apiRecordCreditCollection = async ({
  transactionId,
  amount,
  paymentMethodCode,
  bankAccountId,
  transferReference = "",
  proofAttachments = [],
  idempotencyKey,
}) => {
  const data = new FormData();
  data.append("amount", String(amount));
  data.append("paymentMethodCode", paymentMethodCode || "");
  if (bankAccountId) data.append("bankAccountId", bankAccountId);
  if (transferReference) data.append("transferReference", transferReference);
  data.append("idempotencyKey", idempotencyKey || "");
  proofAttachments.forEach((file) => data.append("proofAttachments", file));
  const response = await api.post(
    `${BASE_URL}/${transactionId}/credit/collections`,
    data,
  );
  return response.data;
};

export const apiConfirmCreditCancellationRefund = async ({
  collectionTransactionId,
  refundMethod,
  refundReference = "",
  idempotencyKey,
}) => {
  const response = await api.patch(
    `${BASE_URL}/${collectionTransactionId}/credit/cancellation-refund/confirm`,
    { refundMethod, refundReference, idempotencyKey },
  );
  return response.data;
};

export const apiCapturePaymentTransaction = async ({
  transactionId,
  notes = "",
}) => {
  const response = await api.patch(
    `${BASE_URL}/${transactionId}/capture`,
    { notes },
  );
  return response.data;
};

export const apiVerifyProviderPaymentTransaction = async ({
  transactionId,
}) => {
  const response = await api.post(
    "/payment/callback",
    { transactionId },
  );

  return response.data;
};

export const apiRefundPaymentTransaction = async ({
  transactionId,
  reason,
}) => {
  const response = await api.patch(
    `${BASE_URL}/${transactionId}/refund`,
    { reason },
  );
  return response.data;
};

export const apiCancelPaymentTransaction = async ({
  transactionId,
  reason,
}) => {
  const response = await api.patch(
    `${BASE_URL}/${transactionId}/cancel`,
    { reason },
  );
  return response.data;
};

export const apiGetAdvanceTopUpAllocationQuote = async ({ transactionId }) => {
  const response = await api.get(`${BASE_URL}/${transactionId}/advance-balance/allocation-quote`);
  return response.data;
};

export const apiAllocateAdvanceTopUpToCredit = async ({ transactionId, ...payload }) => {
  const response = await api.post(`${BASE_URL}/${transactionId}/advance-balance/allocate-credit`, payload);
  return response.data;
};

export const apiApproveAdvanceWithdrawal = async ({ transactionId, payoutReference }) => {
  const response = await api.patch(`/advance-balances/external-refunds/${transactionId}/approve`, { payoutReference });
  return response.data;
};

export const apiRejectAdvanceWithdrawal = async ({ transactionId, reason }) => {
  const response = await api.patch(`/advance-balances/external-refunds/${transactionId}/reject`, { reason });
  return response.data;
};

export const apiUploadAdvanceWithdrawalPayoutProof = async ({ transactionId, payoutReference, proofAttachments = [] }) => {
  const data = new FormData();
  data.append("payoutReference", payoutReference || "");
  proofAttachments.forEach((file) => data.append("proofAttachments", file));
  const response = await api.post(`/advance-balances/external-refunds/${transactionId}/payout-proof`, data);
  return response.data;
};
