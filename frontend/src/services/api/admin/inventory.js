import api from "../api";

export const apiGetInventory = (params) => api.get("/inventory", { params });

export const apiCreateInventory = (data) => api.post("/inventory", data);

export const apiUpsertInventoryPeriod = (data) =>
  api.post("/inventory/period", data);

export const apiUpdateInventory = (id, data) =>
  api.patch(`/inventory/${id}`, data);

export const apiDeleteInventory = (id) => api.delete(`/inventory/${id}`);
export const apiDeleteInventoryPeriod = (data) =>
  api.delete("/inventory/period", { data });

export const apiGetInventoryPeriods = (params) =>
  api.get("/inventory/periods", { params });
