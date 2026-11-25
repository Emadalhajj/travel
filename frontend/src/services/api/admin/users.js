// src/api/users.js
import api from "../api";

export const getAllUsers = (params) => api.get("/users", { params });
export const getUserById = (id) => api.get(`/users/${id}`);

export const createUser = (data) => api.post("/users", data);

export const updatedUser = (id, data) => api.patch(`/users/${id}`, data);
export const deleteUser = (id) => api.delete(`/users/${id}`);
export const toggleUserStatus = (id) => api.patch(`/users/${id}/toggle-status`);
export const changePasswordUser = (id, newPassword) =>
  api.patch(`/users/${id}/change-password`, { password: newPassword });
export const getUserCreditAccount = (id) => api.get(`/users/${id}/credit-account`);
export const updateUserCreditAccount = (id, data) =>
  api.patch(`/users/${id}/credit-account`, data);
export const updateUserCommercialProfile = (id, data) =>
  api.patch(`/users/${id}/commercial-profile`, data);
export const updateUserCreditSectionGrant = (id, sectionCode, data) =>
  api.patch(`/users/${id}/credit-section-grants/${sectionCode}`, data);
export const getUserCreditEligibility = (id, sectionCode, params = {}) =>
  api.get(`/users/${id}/credit-eligibility/${sectionCode}`, { params });
