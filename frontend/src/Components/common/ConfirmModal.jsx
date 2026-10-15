import { AlertTriangle, Archive, Ban, CheckCircle, Trash2 } from "lucide-react";
import { Modal } from "react-bootstrap";
import { useTranslation } from "react-i18next";

import ActionButton from "./buttons/ActionButton";

const VARIANT_CONFIG = {
  delete: {
    icon: Trash2,
    action: "delete",
    iconClass: "bg-rose-50 text-rose-700",
  },

  archive: {
    icon: Archive,
    action: "complete",
    iconClass: "bg-amber-50 text-amber-700",
  },

  block: {
    icon: Ban,
    action: "deactivate",
    iconClass: "bg-rose-50 text-rose-700",
  },

  success: {
    icon: CheckCircle,
    action: "complete",
    iconClass: "bg-emerald-50 text-emerald-700",
  },

  warning: {
    icon: AlertTriangle,
    action: "cancel",
    iconClass: "bg-amber-50 text-amber-700",
  },
};

const DEFAULT_CONFIG = {
  icon: AlertTriangle,
  action: "complete",
  iconClass: "bg-primary-soft text-primary",
};

export default function ConfirmDialog({
  show,
  onHide,
  onConfirm,

  title,
  message,

  confirmText,
  cancelText,

  variant = "delete",
  loading = false,

  icon: CustomIcon,
}) {
  const { i18n } = useTranslation();

  const isArabic = i18n.language === "ar";

  const config = VARIANT_CONFIG[variant] || DEFAULT_CONFIG;

  const Icon = CustomIcon || config.icon;

  const resolvedTitle =
    title || (isArabic ? "تأكيد العملية" : "Confirm action");

  const resolvedMessage =
    message ||
    (isArabic
      ? "هل أنت متأكد من تنفيذ هذه العملية؟"
      : "Are you sure you want to perform this action?");

  const resolvedConfirmText =
    confirmText || (isArabic ? "نعم، تأكيد" : "Confirm");

  const resolvedCancelText = cancelText || (isArabic ? "إلغاء" : "Cancel");

  return (
    <Modal
      show={show}
      onHide={loading ? undefined : onHide}
      centered
      backdrop="static"
      size="md"
      dir={isArabic ? "rtl" : "ltr"}
    >
      <Modal.Body className="p-4 p-md-5 text-center">
        <div className="d-flex flex-column align-items-center gap-4">
          <div
            className={[
              "d-inline-flex",
              "align-items-center",
              "justify-content-center",
              "rounded-circle",
              config.iconClass,
            ].join(" ")}
            style={{
              width: 80,
              height: 80,
            }}
          >
            <Icon size={40} strokeWidth={2} aria-hidden="true" />
          </div>

          <div>
            <h5 className="fw-bold text-dark mb-2">{resolvedTitle}</h5>

            <p
              className="text-muted mb-0"
              style={{
                maxWidth: 400,
              }}
            >
              {resolvedMessage}
            </p>
          </div>
        </div>
      </Modal.Body>

      <Modal.Footer className="border-0 justify-content-center gap-2 px-4 pb-4">
        <ActionButton
          action="cancel"
          onClick={onHide}
          disabled={loading}
          showLabel
          label={resolvedCancelText}
        />

        <ActionButton
          action={config.action}
          onClick={onConfirm}
          loading={loading}
          showLabel
          label={
            loading
              ? isArabic
                ? "جاري المعالجة..."
                : "Processing..."
              : resolvedConfirmText
          }
        />
      </Modal.Footer>
    </Modal>
  );
}
