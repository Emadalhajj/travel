// src/api/auth.js

import api from "../api";
import { ensureAuthCsrfToken } from "../api";

export const getCurrentUser = () => api.get("/users/me");
export const updateUserProfile = (formData) => api.patch("/users/me", formData);

export const changePasswordUser = (payload) =>
  api.patch("/users/me/change-password", payload);
// Google OAuth
export const loginWithGoogle = () =>
  window.location.assign(`${api.defaults.baseURL}/auth/google`);

export const exchangeGoogleAuth = async () => {
  await ensureAuthCsrfToken();
  return api.post("/auth/google/exchange", {}, { withCredentials: true });
};
