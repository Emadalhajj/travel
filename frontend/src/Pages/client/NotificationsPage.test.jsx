import { fireEvent, render, screen } from "@testing-library/react";

let mockNotifications;
const mockDispatch = jest.fn();
const mockFetch = jest.fn((payload) => ({ type: "notifications/fetch", payload }));
const mockMarkOne = jest.fn((payload) => ({ type: "notifications/mark-one", payload }));
const mockMarkAll = jest.fn(() => ({ type: "notifications/mark-all" }));

jest.mock("react-redux", () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector) => selector({}),
}));
jest.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: "en" } }) }));
jest.mock("react-toastify", () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock("../../Components/layout/PageHeader", () => ({ children, actions, titleEn }) => <header><h1>{titleEn}</h1>{actions}{children}</header>);
jest.mock("../../Components/common/feedback/LoadingOverlay", () => () => null);
jest.mock("../../Components/common/feedback/ErrorOverlay", () => () => null);
jest.mock("../../Components/common/Pagination", () => () => null);
jest.mock("../../Components/common/buttons/ActionButton", () => ({ label, onClick }) => <button type="button" onClick={onClick}>{label}</button>);
jest.mock("../../redux/notifications/notificationSlice", () => ({
  fetchMyNotifications: (payload) => mockFetch(payload),
  markAllNotificationsAsRead: () => mockMarkAll(),
  markNotificationAsRead: (payload) => mockMarkOne(payload),
  selectNotifications: () => mockNotifications,
}));

import NotificationsPage from "./NotificationsPage";

beforeEach(() => {
  jest.clearAllMocks();
  mockDispatch.mockImplementation((action) => ({ unwrap: async () => action }));
  mockNotifications = {
    items: [],
    pagination: null,
    loading: false,
    error: null,
    unreadCount: 0,
  };
});

test("loads notifications and renders the empty state", () => {
  render(<NotificationsPage />);

  expect(mockFetch).toHaveBeenCalledWith({ page: 1, limit: 20 });
  expect(screen.getByText("No notifications yet")).toBeTruthy();
});

test("marks one notification or all unread notifications through the existing actions", async () => {
  mockNotifications = {
    items: [{
      _id: "notification-1",
      isRead: false,
      titleEn: "Payment received",
      messageEn: "Your booking is being processed",
      createdAt: "2030-01-01T00:00:00.000Z",
    }],
    pagination: null,
    loading: false,
    error: null,
    unreadCount: 1,
  };
  render(<NotificationsPage />);

  fireEvent.click(screen.getByText("Payment received"));
  expect(mockMarkOne).toHaveBeenCalledWith("notification-1");

  fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
  expect(mockMarkAll).toHaveBeenCalledTimes(1);
});
