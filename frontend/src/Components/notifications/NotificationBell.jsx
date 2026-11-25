import { Bell } from "lucide-react";
import { Dropdown, Spinner } from "react-bootstrap";
import { useDispatch, useSelector } from "react-redux";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "../../Utils/dateUtils";

import {
  fetchMyNotifications,
  fetchUnreadCount,
  markNotificationAsRead,
  selectNotifications,
} from "../../redux/notifications/notificationSlice";

const notificationText = (item, isArabic) => ({
  title: isArabic ? item.titleAr || item.titleEn : item.titleEn || item.titleAr,
  message: isArabic
    ? item.messageAr || item.messageEn
    : item.messageEn || item.messageAr,
});

export default function NotificationBell() {
  const dispatch = useDispatch();
  const { i18n } = useTranslation();
  const isArabic = i18n.language === "ar";
  const { items, unreadCount, loading } = useSelector(selectNotifications);

  const handleToggle = (show) => {
    if (show) {
      dispatch(fetchUnreadCount());
      dispatch(fetchMyNotifications({ page: 1, limit: 5 }));
    }
  };

  const markRead = (item) => {
    if (!item.isRead) dispatch(markNotificationAsRead(item._id));
  };

  return (
    <Dropdown align={"end"} onToggle={handleToggle}>
      <Dropdown.Toggle
        as="button"
        type="button"
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-full border-0 bg-transparent text-white"
        aria-label={isArabic ? "الإشعارات" : "Notifications"}
      >
        <Bell size={21} aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute -end-1 -top-1 min-w-5 rounded-full bg-rose-600 px-1 text-center text-[11px] font-bold text-white">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </Dropdown.Toggle>
      <Dropdown.Menu
        className="w-[min(22rem,calc(100vw-2rem))] p-0"
        dir={isArabic ? "rtl" : "ltr"}
      >
        <div className="border-bottom px-3 py-2 fw-bold">
          {isArabic ? "الإشعارات" : "Notifications"}
        </div>
        {loading ? (
          <div className="p-4 text-center">
            <Spinner size="sm" />
          </div>
        ) : items.length ? (
          items.slice(0, 5).map((item) => {
            const text = notificationText(item, isArabic);
            return (
              <Dropdown.Item
                as="button"
                key={item._id}
                onClick={() => markRead(item)}
                className={`border-bottom px-3 py-3 text-wrap ${item.isRead ? "bg-white" : "bg-light"}`}
              >
                <span className="d-block fw-semibold text-truncate">
                  {text.title}
                </span>
                <span className="d-block small text-muted text-truncate">
                  {text.message}
                </span>
                <time
                  className="d-block mt-1 small text-muted"
                  dateTime={item.createdAt}
                >
                  {formatDateTime(item.createdAt, { isArabic })}
                </time>
              </Dropdown.Item>
            );
          })
        ) : (
          <div className="p-4 text-center text-muted">
            {isArabic ? "لا توجد إشعارات" : "No notifications"}
          </div>
        )}
        <Dropdown.Item
          as={Link}
          to="/notifications"
          className="px-3 py-2 text-center fw-semibold"
        >
          {isArabic ? "عرض جميع الإشعارات" : "View all notifications"}
        </Dropdown.Item>
      </Dropdown.Menu>
    </Dropdown>
  );
}
