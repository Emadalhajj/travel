import { logoutUser } from "./auth/authSlice";
import { rootReducer } from "./store";

test("logout clears user-owned feature state at the root reducer", () => {
  const initial = rootReducer(undefined, { type: "@@INIT" });
  const populated = {
    ...initial,
    users: {
      ...initial.users,
      usersList: [{ _id: "user-from-previous-session" }],
      total: 1,
    },
    publicBooking: {
      ...initial.publicBooking,
      myBookings: [{ _id: "booking-from-previous-session" }],
      myDraftBookings: [{ _id: "draft-from-previous-session" }],
    },
    notifications: {
      ...initial.notifications,
      items: [{ _id: "notification-from-previous-session" }],
      unreadCount: 4,
    },
  };

  const reset = rootReducer(populated, logoutUser());

  expect(reset.auth.currentUser).toBeNull();
  expect(reset.users.usersList).toEqual([]);
  expect(reset.users.total).toBe(0);
  expect(reset.publicBooking.myBookings).toEqual([]);
  expect(reset.publicBooking.myDraftBookings).toEqual([]);
  expect(reset.notifications.items).toEqual([]);
  expect(reset.notifications.unreadCount).toBe(0);
});
