import api from "./api";

const BASE_URL = "/advance-balances";

export const apiGetMyAdvanceBalances = async ({ currency } = {}) => {
  const response = await api.get(`${BASE_URL}/me`, { params: currency ? { currency } : {} });
  return response.data;
};

export const apiGetMyAdvanceBalanceLedger = async ({ currency, page = 1, limit = 20 } = {}) => {
  const response = await api.get(`${BASE_URL}/me/ledger`, { params: { ...(currency ? { currency } : {}), page, limit } });
  return response.data;
};

export const apiGetAdvanceTopUpBankAccounts = async ({ currency = "SAR" } = {}) => {
  const response = await api.get("/bank-accounts/public", { params: { currency } });
  return response.data;
};

export const apiCreateMyAdvanceBalanceBankTopUp = async (payload) => {
  const response = await api.post(`${BASE_URL}/me/top-ups/bank-transfer`, payload);
  return response.data;
};

export const apiGetMyAdvanceBalanceTopUps = async ({ page = 1, limit = 20 } = {}) => {
  const response = await api.get(`${BASE_URL}/me/top-ups`, { params: { page, limit } });
  return response.data;
};

export const apiGetAdminAdvanceBalanceAccounts = async (params = {}) => {
  const response = await api.get(`${BASE_URL}/accounts`, { params });
  return response.data;
};

export const apiGetAdminAdvanceBalanceLedger = async ({ accountId, page = 1, limit = 20 }) => {
  const response = await api.get(`${BASE_URL}/accounts/${accountId}/ledger`, { params: { page, limit } });
  return response.data;
};

export const apiCreateAdvanceBalanceCashTopUp = async ({ proofAttachments = [], ...payload }) => {
  const data = new FormData();
  Object.entries(payload).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") data.append(key, String(value));
  });
  proofAttachments.forEach((file) => data.append("proofAttachments", file));
  const response = await api.post(`${BASE_URL}/top-ups`, data);
  return response.data;
};

