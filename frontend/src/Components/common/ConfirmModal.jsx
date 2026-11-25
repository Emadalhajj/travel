import { useEffect, useId, useState } from "react";
import { AlertTriangle, Archive, Ban, CheckCircle, Trash2 } from "lucide-react";
import { Modal } from "react-bootstrap";
import { useTranslation } from "react-i18next";

import ActionButton from "./buttons/ActionButton";

const VARIANT_CONFIG = {
  delete: {
    icon: Trash2,
    iconClass: "bg-danger-soft text-danger",
  },

  danger: {
    icon: Trash2,
    iconClass: "bg-danger-soft text-danger",
  },

  archive: {
    icon: Archive,
    iconClass: "bg-warning-soft text-warning",
  },

  block: {
    icon: Ban,
    iconClass: "bg-danger-soft text-danger",
  },

  success: {
    icon: CheckCircle,
    iconClass: "bg-success-soft text-success",
  },

  warning: {
    icon: AlertTriangle,
    iconClass: "bg-warning-soft text-warning",
  },
};

const DEFAULT_CONFIG = {
  icon: AlertTriangle,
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
  const [confirming, setConfirming] = useState(false);
  const dialogId = useId();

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
  const isBusy = loading || confirming;

  useEffect(() => {
    if (!show) {
      setConfirming(false);
    }
  }, [show]);

  const handleHide = () => {
    if (!isBusy) {
      onHide?.();
    }
  };

  const handleConfirm = (event) => {
    if (isBusy || !onConfirm) return undefined;

    const result = onConfirm(event);

    if (result && typeof result.then === "function") {
      setConfirming(true);
      void Promise.resolve(result).then(
        () => setConfirming(false),
        () => setConfirming(false),
      );
    }

    return result;
  };

  return (
    <Modal
      show={show}
      onHide={handleHide}
      centered
      backdrop="static"
      size="md"
      dir={isArabic ? "rtl" : "ltr"}
      keyboard={!isBusy}
      restoreFocus
      autoFocus
      aria-labelledby={`${dialogId}-title`}
      aria-describedby={`${dialogId}-description`}
      contentClassName="overflow-hidden !rounded-app-lg border-0 bg-surface shadow-app-lg"
    >
      <div dir={isArabic ? "rtl" : "ltr"} className="flex flex-col">
        <Modal.Body className="p-app-4 text-center md:p-app-6">
          <div className="flex flex-col items-center gap-app-6">
            <div
              className={`inline-flex h-20 w-20 items-center justify-center rounded-full ${config.iconClass}`}
            >
              <Icon size={40} strokeWidth={2} aria-hidden="true" />
            </div>

            <div>
              <h2
                id={`${dialogId}-title`}
                className="mb-app-2 text-lg font-bold leading-heading text-content"
              >
                {resolvedTitle}
              </h2>

              <p
                id={`${dialogId}-description`}
                className="mb-0 max-w-md text-sm leading-body text-content-muted"
              >
                {resolvedMessage}
              </p>
            </div>
          </div>
        </Modal.Body>

        <Modal.Footer className="justify-center gap-app-2 border-0 px-app-4 pb-app-4 pt-0 md:px-app-6 md:pb-app-6">
          <ActionButton
            action="cancel"
            onClick={handleHide}
            disabled={isBusy}
            showLabel
            label={resolvedCancelText}
          />

          <ActionButton
            action="complete"
            onClick={handleConfirm}
            loading={isBusy}
            showLabel
            label={
              isBusy
                ? isArabic
                  ? "جاري المعالجة..."
                  : "Processing..."
                : resolvedConfirmText
            }
          />
        </Modal.Footer>
      </div>
    </Modal>
  );
}
