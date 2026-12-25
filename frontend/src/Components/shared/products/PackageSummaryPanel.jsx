/*
شرح الملف

هذا الملف مسؤول عن عرض ملخص البرنامج في نهاية أو جانب الصفحة.

يقوم بعرض:
الخدمات المختارة
كمية كل خدمة
سعر كل خدمة
الإجمالي قبل الخصم
قيمة الخصم
السعر النهائي
زر حفظ البرنامج

ويعتمد على البيانات القادمة من usePackageForm.
*/
import React from "react";
import { Alert, Card, Badge } from "react-bootstrap";
import { Save, ArrowLeft, ArrowRight, CheckCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import ActionButton from "../../common/buttons/ActionButton";
import PublicButton from "../buttons/PublicButton";
import { formatPrice } from "../../../Utils/roundPrice";
import {
  formatTravelRoute,
  getProductSelectionId,
  isTravelCategory,
} from "../../../Utils/products/productSelection";

export default function SelectedProductsSummary({
  selectedItems = [],
  maxCapacity = 1,
  totals = {},
  pricingPreview = null,
  pricingPreviewLoading = false,
  pricingPreviewError = "",
  loading = false,
  actionDisabled = false,
  onRemoveItem,
  onAction,
  mode = "admin", // admin | booking | custom
}) {
  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";
  const isArabic = lang === "ar";

  const getLocalizedText = (value) => {
    if (!value) return "";

    if (typeof value === "string" || typeof value === "number") {
      return value;
    }

    if (typeof value === "object") {
      return (
        (isArabic ? value.ar : value.en) ||
        value.ar ||
        value.en ||
        value.nameAr ||
        value.nameEn ||
        value.titleAr ||
        value.titleEn ||
        ""
      );
    }

    return "";
  };

  const getItemName = (item) =>
    getLocalizedText(item.name) ||
    getLocalizedText(item.nameAr) ||
    getLocalizedText(item.nameEn) ||
    getLocalizedText(item.title) ||
    getLocalizedText(item.titleAr) ||
    getLocalizedText(item.titleEn) ||
    "-";

  const getItemQuantity = (item) =>
    isTravelCategory(item.category)
      ? maxCapacity
      : item.quantity || maxCapacity;

  const previewForItem = (item) => pricingPreview?.items?.find((previewItem) =>
    String(previewItem.productId) === String(item.productId) &&
    previewItem.category === item.category);

  const actionLabel = () => {
    if (mode === "admin") {
      return loading
        ? isArabic
          ? "جارٍ الحفظ..."
          : "Saving..."
        : isArabic
          ? "حفظ البرنامج"
          : "Save Package";
    }

    if (mode === "custom") {
      return loading
        ? isArabic
          ? "جارٍ المتابعة..."
          : "Continuing..."
        : isArabic
          ? "متابعة إلى المراجعة"
          : "Continue to Review";
    }

    return loading
      ? isArabic
        ? "جارٍ المتابعة..."
        : "Continuing..."
      : isArabic
        ? "تأكيد الاختيارات"
        : "Confirm Selection";
  };

  const ActionIcon =
    mode === "admin"
      ? Save
      : mode === "custom"
        ? isArabic
          ? ArrowLeft
          : ArrowRight
        : CheckCircle;

  return (
    <Card className="shadow-sm border-0 rounded-4 sticky-top">
      <Card.Header className="bg-white border-bottom py-3">
        <h5 className="fw-bold mb-0">
          {mode === "admin"
            ? isArabic
              ? "ملخص البرنامج"
              : "Package Summary"
            : isArabic
              ? "ملخص اختياراتك"
              : "Your Selection Summary"}
        </h5>
      </Card.Header>

      <Card.Body>
        {selectedItems.length === 0 ? (
          <div className="text-center text-muted py-4">
            {isArabic
              ? "لم يتم اختيار أي خدمات بعد"
              : "No services selected yet"}
          </div>
        ) : (
          <div className="d-flex flex-column gap-3">
            {selectedItems.map((item) => {
              const pricing = previewForItem(item);
              const quantity = pricing?.quantity ?? getItemQuantity(item);
              const unitPrice = pricing?.priceAtTime ?? item.priceAtTime;
              const currency = pricing?.currency || item.currency;
              return (
              <div
                key={`${item.category}-${getProductSelectionId(item)}`}
                className="border rounded-3 p-3 bg-light"
              >
                <div className="d-flex justify-content-between align-items-start gap-2">
                  <div>
                    <Badge
                      bg={mode === "admin" ? "primary" : "success"}
                      className="mb-2"
                    >
                      {item.categoryLabel || item.category}
                    </Badge>

                    <h6 className="fw-bold mb-1">{getItemName(item)}</h6>

                    {isTravelCategory(item.category) && (
                      <div className="small text-muted mb-1 d-flex flex-column">
                        <span>
                          {item.tripType || item.subtype || "-"} —{" "}
                          {formatTravelRoute(item)}
                        </span>
                        {item.departureAt && (
                          <span>
                            {isArabic ? "المغادرة" : "Departure"}:{" "}
                            {new Date(item.departureAt).toLocaleString(
                              isArabic ? "ar-SA" : "en-GB",
                            )}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="small text-muted">
                      {isArabic ? "الكمية" : "Quantity"}:{" "}
                      <strong>{quantity}</strong>
                    </div>

                    {mode === "admin" && (
                      <div className="small text-muted">
                        {isArabic ? "وزن الاسترداد" : "Refund allocation weight"}:{" "}
                        <strong>
                          {Number(pricing?.refundAllocationWeight ?? item.refundAllocationWeight ?? 0).toFixed(2)}%
                        </strong>
                      </div>
                    )}

                    <div className="small text-muted">
                      {isArabic ? "السعر" : "Price"}:{" "}
                      <strong>
                        {formatPrice(unitPrice, currency)}
                      </strong>
                    </div>

                    <div className="small text-muted">
                      {isArabic ? "إجمالي الخدمة" : "Service Total"}:{" "}
                      <strong>
                        {formatPrice(
                          Number(
                            pricing?.serviceTotal ??
                              Number(unitPrice || 0) * Number(quantity || 1),
                          ),
                          currency,
                        )}
                      </strong>
                    </div>
                  </div>

                  <ActionButton
                    action="delete"
                    onClick={() => onRemoveItem?.(item)}
                  />
                </div>
              </div>
              );
            })}
          </div>
        )}

        <hr />

        {pricingPreviewLoading && mode === "admin" && (
          <div className="small text-muted mb-3">
            {isArabic ? "جارٍ احتساب الأسعار والتحقق من العملة..." : "Recalculating prices and validating currency..."}
          </div>
        )}
        {pricingPreviewError && mode === "admin" && (
          <Alert variant="danger" className="py-2">
            {pricingPreviewError}
          </Alert>
        )}
        {mode === "admin" && totals.unpricedComponents?.includes("TRANSPORT_RESOURCE_NOT_PRICED") && (
          <Alert variant="warning" className="py-2">
            {isArabic
              ? "النقل المحدد مورد بلا سعر بيع. استخدم خدمة تأجير المركبات لإدراج تكلفة نقل."
              : "The selected transport is an unpriced resource. Use Vehicle Rental to include a transport charge."}
          </Alert>
        )}

        {mode === "admin" && (
          <div className="d-flex justify-content-between mb-2">
            <span>
              {isArabic
                ? "مجموع أسعار الخدمات المختارة"
                : "Selected Services Total"}
            </span>
            <strong>
              {formatPrice(
                Number(totals.itemsReferenceTotal || 0),
                totals.currency,
              )}
            </strong>
          </div>
        )}

        <div className="d-flex justify-content-between mb-2">
          <span>
            {mode === "admin"
              ? isArabic
                ? "سعر البيع قبل الخصم"
                : "Selling Price Before Discount"
              : isArabic
                ? "الإجمالي قبل الخصم"
                : "Subtotal"}
          </span>
          <strong>
            {formatPrice(totals.totalBeforeDiscount, totals.currency)}
          </strong>
        </div>

        <div className="d-flex justify-content-between mb-2 text-danger">
          <span>{isArabic ? "قيمة الخصم" : "Discount"}</span>
          <strong>
            - {formatPrice(totals.discountValue, totals.currency)}
          </strong>
        </div>

        {Number(totals.taxValue || 0) > 0 && (
          <div className="d-flex justify-content-between mb-2">
            <span>{isArabic ? "الضريبة" : "Tax"}</span>
            <strong>{formatPrice(totals.taxValue, totals.currency)}</strong>
          </div>
        )}

        <div className="d-flex justify-content-between fs-5 fw-bold text-success">
          <span>{isArabic ? "السعر النهائي" : "Final Price"}</span>
          <span>{formatPrice(totals.finalPrice, totals.currency)}</span>
        </div>
      </Card.Body>

      <Card.Footer className="bg-white border-top">
        <PublicButton
          fullWidth
          loading={loading}
          icon={ActionIcon}
          disabled={actionDisabled || selectedItems.length === 0}
          onClick={onAction}
        >
          {actionLabel()}
        </PublicButton>
      </Card.Footer>
    </Card>
  );
}

/*
شرح الملف:
هذا المكون هو النسخة المشتركة من PackageSummaryPanel.
يستخدم لعرض ملخص الخدمات المختارة والسعر النهائي.
في الإدارة يستخدم لحفظ البرنامج.
في العميل يستخدم للمتابعة إلى المراجعة أو تأكيد الحجز.
*/
