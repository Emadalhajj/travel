import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";

import {
  apiGetMyNotifications,
  apiGetUnreadNotificationCount,
  apiMarkAllNotificationsAsRead,
  apiMarkNotificationAsRead,
} from "../../services/api/public/notifications";
import { handleApiError } from "../../Utils/handleApiError";

const runRequest = async (request, rejectWithValue) => {
  try {
    const response = await request();
    return response.data;
  } catch (error) {
    return handleApiError(error, rejectWithValue, "ar", { structured: true });
  }
};

export const fetchMyNotifications = createAsyncThunk(
  "notifications/fetchMyNotifications",
  (params, { rejectWithValue }) =>
    runRequest(() => apiGetMyNotifications(params), rejectWithValue),
);

export const fetchUnreadCount = createAsyncThunk(
  "notifications/fetchUnreadCount",
  (_, { rejectWithValue }) =>
    runRequest(apiGetUnreadNotificationCount, rejectWithValue),
);

export const markNotificationAsRead = createAsyncThunk(
  "notifications/markAsRead",
  (id, { rejectWithValue }) =>
    runRequest(() => apiMarkNotificationAsRead(id), rejectWithValue),
);

export const markAllNotificationsAsRead = createAsyncThunk(
  "notifications/markAllAsRead",
  (_, { rejectWithValue }) =>
    runRequest(apiMarkAllNotificationsAsRead, rejectWithValue),
);

const initialState = {
  items: [],
  unreadCount: 0,
  pagination: null,
  loading: false,
  error: null,
};

const notificationSlice = createSlice({
  name: "notifications",
  initialState,
  reducers: { clearNotificationError: (state) => { state.error = null; } },
  extraReducers: (builder) => {
    builder
      .addCase(fetchMyNotifications.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchMyNotifications.fulfilled, (state, action) => {
        state.loading = false;
        state.items = action.payload?.data || [];
        const page = action.payload?.page || 1;
        const limit = action.payload?.limit || 20;
        const total = action.payload?.total || 0;
        state.pagination = { page, limit, total, totalPages: Math.ceil(total / limit) };
      })
      .addCase(fetchMyNotifications.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload || action.error?.message;
      })
      .addCase(fetchUnreadCount.fulfilled, (state, action) => {
        state.unreadCount = Math.max(0, Number(action.payload?.data?.count) || 0);
      })
      .addCase(fetchUnreadCount.rejected, (state, action) => {
        state.error = action.payload || action.error?.message;
      })
      .addCase(markNotificationAsRead.fulfilled, (state, action) => {
        const updated = action.payload?.data;
        const item = state.items.find((entry) => entry._id === updated?._id);
        if (item && !item.isRead) {
          item.isRead = true;
          item.readAt = updated.readAt;
          state.unreadCount = Math.max(0, state.unreadCount - 1);
        }
      })
      .addCase(markAllNotificationsAsRead.fulfilled, (state) => {
        state.items.forEach((item) => { item.isRead = true; });
        state.unreadCount = 0;
      });
  },
});

export const { clearNotificationError } = notificationSlice.actions;
export const selectNotifications = (state) => state.notifications;
export default notificationSlice.reducer;
