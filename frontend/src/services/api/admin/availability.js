import api from "../api";

export const apiGetAvailablePackageProducts = (params, { signal } = {}) =>
  api.get("/availability/products", { params, signal });

export const apiGetPublicAvailableProducts = (params, { signal } = {}) =>
  api.get("/availability/public/products", {
    params,
    signal,
    skipAuth: true,
  });

export const apiSearchPublicAccommodations = (params, { signal } = {}) =>
  api.get("/public/accommodations/search", { params, signal, skipAuth: true });
