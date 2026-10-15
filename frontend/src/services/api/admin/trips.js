import api from "../api";

const base = "/admin/trips";

export const getAllTrips = (params) => api.get(base, { params });
export const getTripById = (id) => api.get(`${base}/${id}`);
export const createTripApi = (data) => api.post(base, data);
export const updateTripApi = (id, data) => api.patch(`${base}/${id}`, data);
export const deleteTripApi = (id) => api.delete(`${base}/${id}`);
export const searchExternalFlightsApi = (criteria) =>
  api.post("/admin/trips/providers/search", criteria);
export const importExternalFlightApi = ({ provider = "DUFFEL", offerId }) =>
  api.post("/admin/trips/providers/import", { provider, offerId });
