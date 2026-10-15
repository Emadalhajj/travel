import api from "../api";

export const apiGetMyNotifications = (params) =>
  api.get("/notifications/my", { params });

export const apiGetUnreadNotificationCount = () =>
  api.get("/notifications/my/unread-count");

export const apiMarkNotificationAsRead = (id) =>
  api.patch(`/notifications/${id}/read`);

export const apiMarkAllNotificationsAsRead = () =>
  api.patch("/notifications/my/read-all");
