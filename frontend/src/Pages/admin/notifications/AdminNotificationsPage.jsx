import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";

import PageHeader from "../../../Components/layout/PageHeader";
import EntityFilter from "../../../Components/common/EntityFilter";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import Pagination from "../../../Components/common/Pagination";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import {
  apiGetNotifications,
  apiRetryNotification,
} from "../../../services/api/admin/notifications";
import { handleApiError } from "../../../Utils/handleApiError";
import { formatDateTime } from "../../../Utils/dateUtils";
import { getAdminDisplayLabel } from "../../../Utils/adminDisplayLabels";

const INITIAL_FILTERS = {
  user: "",
  booking: "",
  type: "",
  channel: "",
  status: "",
  page: 1,
  limit: 20,
};

export default function AdminNotificationsPage() {
  const { i18n } = useTranslation();
  const isArabic = i18n.language === "ar";
  const lang = isArabic ? "ar" : "en";
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryTarget, setRetryTarget] = useState(null);
  const [retrying, setRetrying] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = Object.fromEntries(
        Object.entries(filters).filter(([, value]) => value !== ""),
      );
      const response = await apiGetNotifications(params);
      const payload = response.data || {};
      const total = payload.total || 0;
      const page = payload.page || filters.page;
      const limit = payload.limit || filters.limit;
      setItems(payload.data || []);
      setPagination({
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      });
    } catch (requestError) {
      setError(handleApiError(requestError, (message) => message, lang));
    } finally {
      setLoading(false);
    }
  }, [filters, lang]);

  useEffect(() => {
    load();
  }, [load]);

  const filterConfig = useMemo(
    () => ({
      search: { hidden: true },
      user: {
        type: "text",
        placeholder: isArabic ? "معرّف المستخدم" : "User ID",
        col: 2,
      },
      booking: {
        type: "text",
        placeholder: isArabic ? "معرّف الحجز" : "Booking ID",
        col: 2,
      },
      type: {
        type: "select",
        placeholder: isArabic ? "نوع الإشعار" : "Notification type",
        options: [
          "booking_created",
          "booking_confirmed",
          "booking_cancelled",
          "payment_received",
          "payment_failed",
          "paid_pending_booking",
          "bank_transfer_submitted",
          "bank_transfer_approved",
          "bank_transfer_rejected",
          "refund_pending",
          "refund_completed",
          "partial_refund_completed",
          "documents_ready",
          "general",
        ].map((value) => ({
          value,
          label: getAdminDisplayLabel(value, isArabic),
        })),
      },
      channel: {
        type: "select",
        placeholder: isArabic ? "القناة" : "Channel",
        options: ["database", "email", "sms", "whatsapp"].map((value) => ({
          value,
          label: getAdminDisplayLabel(value, isArabic),
        })),
      },
      status: {
        type: "select",
        placeholder: isArabic ? "الحالة" : "Status",
        options: ["pending", "sending", "sent", "failed"].map((value) => ({
          value,
          label: getAdminDisplayLabel(value, isArabic),
        })),
      },
    }),
    [isArabic],
  );

  const columns = useMemo(
    () => [
      {
        header: isArabic ? "النوع" : "Type",
        render: (row) => getAdminDisplayLabel(row.type, isArabic),
        wrap: true,
      },
      {
        header: isArabic ? "المستلم" : "Recipient",
        render: (row) =>
          row.user
            ? `${row.user.firstName || ""} ${row.user.lastName || ""}`.trim() ||
              row.user.email
            : "—",
        wrap: true,
      },
      {
        header: isArabic ? "الحجز" : "Booking",
        render: (row) => row.booking?.bookingNumber || "—",
      },
      {
        header: isArabic ? "القناة" : "Channel",
        render: (row) => getAdminDisplayLabel(row.channel, isArabic),
      },
      {
        header: isArabic ? "الحالة" : "Status",
        render: (row) => (
          <StatusBadge
            value={row.status}
            type="notification"
            isArabic={isArabic}
          />
        ),
      },
      {
        header: isArabic ? "وقت الإنشاء" : "Created",
        render: (row) => formatDateTime(row.createdAt, { isArabic }),
      },
      {
        header: isArabic ? "سبب الفشل" : "Failure",
        accessor: "failedReason",
        wrap: true,
      },
      {
        header: isArabic ? "الإجراءات" : "Actions",
        render: (row) =>
          row.retryEligible ? (
            <ActionButton action="retry" onClick={() => setRetryTarget(row)} />
          ) : row.retryAvailableAt ? (
            <span className="text-xs text-slate-500">
              {new Date(row.retryAvailableAt).toLocaleTimeString(
                isArabic ? "ar-SA" : "en-US",
              )}
            </span>
          ) : (
            "—"
          ),
      },
    ],
    [isArabic],
  );

  const retry = async () => {
    if (!retryTarget) return;
    setRetrying(true);
    try {
      await apiRetryNotification(retryTarget._id);
      toast.success(
        isArabic ? "تمت إعادة محاولة الإرسال" : "Notification retry completed",
      );
      setRetryTarget(null);
      await load();
    } catch (requestError) {
      toast.error(handleApiError(requestError, (message) => message, lang));
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="position-relative" dir={isArabic ? "rtl" : "ltr"}>
      <PageHeader
        titleAr="تشغيل الإشعارات"
        titleEn="Notification Operations"
        subtitleAr="متابعة القنوات الخارجية وإعادة محاولة الإشعارات المؤهلة."
        subtitleEn="Monitor external delivery and retry eligible notifications."
      />
      <EntityFilter
        filters={filters}
        setFilters={(updater) =>
          setFilters((current) => ({
            ...(typeof updater === "function" ? updater(current) : updater),
            page: 1,
          }))
        }
        config={filterConfig}
        initialFilters={INITIAL_FILTERS}
      />
      <LoadingOverlay show={loading} />
      <ErrorOverlay show={Boolean(error)} message={error} />
      {!error && (
        <UniversalTable
          columns={columns}
          data={items}
          lang={lang}
          emptyMessage={isArabic ? "لا توجد إشعارات" : "No notifications found"}
        />
      )}
      <Pagination
        {...pagination}
        onPageChange={(page) => setFilters((old) => ({ ...old, page }))}
        onLimitChange={(limit) =>
          setFilters((old) => ({ ...old, page: 1, limit }))
        }
      />
      <ConfirmDialog
        show={Boolean(retryTarget)}
        onHide={() => setRetryTarget(null)}
        onConfirm={retry}
        loading={retrying}
        variant="warning"
        title={isArabic ? "إعادة محاولة الإرسال" : "Retry notification"}
        message={
          isArabic
            ? "قد يؤدي هذا الإجراء إلى إرسال الرسالة الخارجية مرة أخرى. هل تريد المتابعة؟"
            : "This may send the external message again. Do you want to continue?"
        }
        confirmText={isArabic ? "إعادة المحاولة" : "Retry"}
      />
    </div>
  );
}
