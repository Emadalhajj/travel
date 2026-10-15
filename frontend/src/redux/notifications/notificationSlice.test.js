import reducer, {
  fetchMyNotifications,
  fetchUnreadCount,
  markAllNotificationsAsRead,
  markNotificationAsRead,
} from "./notificationSlice";

test("loads paginated notifications and the dedicated unread count", () => {
  let state = reducer(undefined, fetchMyNotifications.fulfilled({
    data: [{ _id: "n1", isRead: false }], page: 2, limit: 10, total: 21,
  }));
  state = reducer(state, fetchUnreadCount.fulfilled({ data: { count: 3 } }));
  expect(state.items).toHaveLength(1);
  expect(state.pagination).toEqual({ page: 2, limit: 10, total: 21, totalPages: 3 });
  expect(state.unreadCount).toBe(3);
});

test("mark one decrements only when the loaded notification was unread", () => {
  const initial = {
    items: [{ _id: "n1", isRead: false }, { _id: "n2", isRead: true }],
    unreadCount: 2,
    pagination: null,
    loading: false,
    error: null,
  };
  let state = reducer(initial, markNotificationAsRead.fulfilled({ data: { _id: "n1", readAt: "now" } }));
  expect(state.unreadCount).toBe(1);
  state = reducer(state, markNotificationAsRead.fulfilled({ data: { _id: "n1", readAt: "now" } }));
  expect(state.unreadCount).toBe(1);
  state = reducer(state, markNotificationAsRead.fulfilled({ data: { _id: "n2", readAt: "now" } }));
  expect(state.unreadCount).toBe(1);
});

test("mark all updates loaded rows and resets unread count", () => {
  const state = reducer({
    items: [{ _id: "n1", isRead: false }],
    unreadCount: 1,
    pagination: null,
    loading: false,
    error: null,
  }, markAllNotificationsAsRead.fulfilled({ data: { modifiedCount: 1 } }));
  expect(state.items[0].isRead).toBe(true);
  expect(state.unreadCount).toBe(0);
});
