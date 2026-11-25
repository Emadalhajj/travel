import { fireEvent, render, screen } from "@testing-library/react";

let mockNotifications;
const mockDispatch = jest.fn();
const mockFetchUnread = jest.fn(() => ({ type: "notifications/unread" }));
const mockFetchNotifications = jest.fn((payload) => ({
  type: "notifications/fetch",
  payload,
}));
const mockMarkRead = jest.fn((payload) => ({
  type: "notifications/mark",
  payload,
}));

jest.mock("react-redux", () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector) => selector({}),
}));
jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: "en" } }),
}));
jest.mock("react-router-dom", () => ({
  Link: ({ children, ...props }) => <a {...props}>{children}</a>,
}));
jest.mock("lucide-react", () => ({ Bell: () => <svg aria-hidden="true" /> }));
jest.mock("react-bootstrap", () => {
  const React = require("react");
  const ToggleContext = React.createContext(() => {});
  const Dropdown = ({ children, onToggle }) => (
    <ToggleContext.Provider value={onToggle}>{children}</ToggleContext.Provider>
  );
  Dropdown.Toggle = ({ children, ...props }) => {
    const onToggle = React.useContext(ToggleContext);
    return (
      <button {...props} onClick={() => onToggle(true)}>
        {children}
      </button>
    );
  };
  Dropdown.Menu = ({ children, ...props }) => <div {...props}>{children}</div>;
  Dropdown.Item = ({ children, onClick, as: _as, ...props }) => (
    <button type="button" {...props} onClick={onClick}>
      {children}
    </button>
  );
  return { Dropdown, Spinner: () => <span>Loading</span> };
});
jest.mock("../../redux/notifications/notificationSlice", () => ({
  fetchMyNotifications: (payload) => mockFetchNotifications(payload),
  fetchUnreadCount: () => mockFetchUnread(),
  markNotificationAsRead: (payload) => mockMarkRead(payload),
  selectNotifications: () => mockNotifications,
}));

import NotificationBell from "./NotificationBell";

beforeEach(() => {
  jest.clearAllMocks();
  mockNotifications = { items: [], unreadCount: 0, loading: false };
});

test("opens the notification menu by refreshing the unread count and latest items", () => {
  mockNotifications = {
    items: [
      {
        _id: "notification-1",
        isRead: false,
        titleEn: "Payment received",
        messageEn: "Processed",
        createdAt: new Date(2030, 0, 1, 0, 0, 0).toISOString(),
      },
    ],
    unreadCount: 2,
    loading: false,
  };
  render(<NotificationBell />);

  expect(screen.getByText("2")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
  expect(mockFetchUnread).toHaveBeenCalledTimes(1);
  expect(mockFetchNotifications).toHaveBeenCalledWith({ page: 1, limit: 5 });
  expect(screen.getByText(/00:00:00/)).toBeTruthy();

  fireEvent.click(screen.getByText("Payment received"));
  expect(mockMarkRead).toHaveBeenCalledWith("notification-1");
});

test("shows the localized empty notification state", () => {
  render(<NotificationBell />);
  expect(screen.getByText("No notifications")).toBeTruthy();
});
