import { useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";

import PageHeader from "../../Components/layout/PageHeader";
import LoadingOverlay from "../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../Components/common/feedback/ErrorOverlay";
import Pagination from "../../Components/common/Pagination";
import ActionButton from "../../Components/common/buttons/ActionButton";
import { formatDateTime } from "../../Utils/dateUtils";
import {
  fetchMyNotifications,
  markAllNotificationsAsRead,
  markNotificationAsRead,
  selectNotifications,
} from "../../redux/notifications/notificationSlice";

export default function NotificationsPage() {
  const dispatch = useDispatch();
  const { i18n } = useTranslation();
  const isArabic = i18n.language === "ar";
  const { items, pagination, loading, error, unreadCount } =
    useSelector(selectNotifications);
  const limit = pagination?.limit || 20;

  useEffect(() => {
    dispatch(fetchMyNotifications({ page: 1, limit: 20 }));
  }, [dispatch]);

  const loadPage = (nextPage, nextLimit = limit) =>
    dispatch(fetchMyNotifications({ page: nextPage, limit: nextLimit }));

  const markOne = async (item) => {
    if (item.isRead) return;
    try {
      await dispatch(markNotificationAsRead(item._id)).unwrap();
    } catch {
      toast.error(
        isArabic ? "تعذر تحديث الإشعار" : "Unable to update notification",
      );
    }
  };

  const markAll = async () => {
    try {
      await dispatch(markAllNotificationsAsRead()).unwrap();
      toast.success(
        isArabic
          ? "تم تعليم جميع الإشعارات كمقروءة"
          : "All notifications marked as read",
      );
    } catch {
      toast.error(
        isArabic ? "تعذر تحديث الإشعارات" : "Unable to update notifications",
      );
    }
  };

  return (
    <main
      className="container-fluid position-relative py-4"
      dir={isArabic ? "rtl" : "ltr"}
    >
      <PageHeader
        titleAr="الإشعارات"
        titleEn="Notifications"
        subtitleAr="آخر تحديثات الحجوزات والمدفوعات والخدمات."
        subtitleEn="Your latest booking, payment, and service updates."
        actions={
          unreadCount > 0 ? (
            <ActionButton
              action="complete"
              showLabel
              label={isArabic ? "تعليم الكل كمقروء" : "Mark all as read"}
              onClick={markAll}
            />
          ) : null
        }
      />
      <LoadingOverlay show={loading} overlay={false} />
      <ErrorOverlay show={Boolean(error)} message={error} />
      {!loading && !error && (
        <section className="mx-auto max-w-4xl overflow-hidden rounded-app border border-line bg-white">
          {!items.length ? (
            <div className="p-5 text-center text-content-muted">
              {isArabic ? "لا توجد إشعارات حتى الآن" : "No notifications yet"}
            </div>
          ) : (
            items.map((item) => {
              const title = isArabic
                ? item.titleAr || item.titleEn
                : item.titleEn || item.titleAr;
              const message = isArabic
                ? item.messageAr || item.messageEn
                : item.messageEn || item.messageAr;
              return (
                <button
                  type="button"
                  key={item._id}
                  onClick={() => markOne(item)}
                  className={`flex w-full gap-3 border-0 border-bottom p-4 text-start ${item.isRead ? "bg-white" : "bg-primary-soft/40"}`}
                >
                  <span
                    className={`mt-2 h-2.5 w-2.5 shrink-0 rounded-full ${item.isRead ? "bg-slate-300" : "bg-primary"}`}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-semibold text-content">
                      {title}
                    </span>
                    <span className="mt-1 block break-words text-sm leading-6 text-content-muted">
                      {message}
                    </span>
                    <time
                      className="mt-2 block text-xs text-slate-400"
                      dateTime={item.createdAt}
                    >
                      {formatDateTime(item.createdAt, { isArabic })}
                    </time>
                  </span>
                </button>
              );
            })
          )}
        </section>
      )}
      {pagination && (
        <Pagination
          {...pagination}
          onPageChange={(nextPage) => loadPage(nextPage)}
          onLimitChange={(nextLimit) => loadPage(1, nextLimit)}
        />
      )}
    </main>
  );
}
