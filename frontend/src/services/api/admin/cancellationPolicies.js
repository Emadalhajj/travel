import api from "../api";
const BASE = "/admin/cancellation-policies";
export const getCancellationPolicies = async (params = {}) =>
  (await api.get(BASE, { params })).data;
export const getCancellationPolicy = async (id) =>
  (await api.get(`${BASE}/${id}`)).data;
export const createCancellationPolicy = async (data) =>
  (await api.post(BASE, data)).data;
export const cloneCancellationPolicy = async (id, data) =>
  (await api.post(`${BASE}/${id}/versions`, data)).data;
export const setCancellationPolicyStatus = async (id, isActive) =>
  (await api.patch(`${BASE}/${id}/status`, { isActive })).data;
