import api from "../api";

export const apiGetNotifications = (params) =>
  api.get("/notifications", { params });

export const apiRetryNotification = (id) =>
  api.post(`/notifications/${id}/retry`);
