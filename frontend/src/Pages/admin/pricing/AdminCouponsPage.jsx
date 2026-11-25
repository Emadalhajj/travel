import { useCallback, useEffect, useMemo } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import EntityDetailsModal from "../../../Components/common/cards/EntityDetailsModal";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import PageHeader from "../../../Components/layout/PageHeader";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import useAdminLookups from "../../../hooks/admin/useAdminLookups";
import useAdminEntityCrudState from "../../../hooks/admin/useAdminEntityCrudState";
import { couponFormConfig } from "../../../Components/common/ModalForms/pricing/couponFormConfig";
import { normalizeForForm } from "../../../Utils/formData/normalize";
import { handleApiError } from "../../../Utils/handleApiError";
import {
  createCoupon,
  deleteCoupon,
  fetchCoupons,
  selectCouponError,
  selectCouponLoading,
  selectCouponMutationLoading,
  selectCoupons,
  updateCoupon,
} from "../../../redux/pricing/couponSlice";

export default function AdminCouponsPage() {
  const dispatch = useDispatch();
  const { i18n } = useTranslation();
  const isArabic = (i18n.language || "ar") === "ar";
  const items = useSelector(selectCoupons);
  const loading = useSelector(selectCouponLoading);
  const saving = useSelector(selectCouponMutationLoading);
  const error = useSelector(selectCouponError);
  const { lookups, loadLookup } = useAdminLookups();
  useEffect(() => {
    void Promise.allSettled(
      ["roomType", "vehicleRental", "extraService", "visa", "umrahProgram"].map(
        (type) => loadLookup(type),
      ),
    );
  }, [loadLookup]);
  const productOptions = useMemo(
    () =>
      [
        ["roomType", "ROOM_TYPE"],
        ["vehicleRental", "VEHICLE_RENTAL"],
        ["extraService", "EXTRA_SERVICE"],
        ["visa", "VISA"],
        ["umrahProgram", "PROGRAM"],
      ].flatMap(([type, label]) =>
        (lookups[type] || [])
          .filter((item) => item.couponEligible)
          .map((item) => ({
            value: String(item._id),
            labelAr: `${label} — ${item.nameAr || item.nameEn || item._id}`,
            labelEn: `${label} — ${item.nameEn || item.nameAr || item._id}`,
          })),
      ),
    [lookups],
  );
  const config = useMemo(
    () => couponFormConfig({ productOptions }),
    [productOptions],
  );

  const prepareCouponForForm = useCallback(
    (coupon) => normalizeForForm(coupon, config),
    [config],
  );

  const {
    showModal,
    showDetails,
    currentItem: currentCoupon,
    formMode,
    deleteModal,
    openCreate,
    openEdit,
    openDelete,
    closeForm,
    closeDelete,
    resetForm,
    openClone,
    openDetails,
    closeDetails,
  } = useAdminEntityCrudState({
    prepareForForm: prepareCouponForForm,
  });

  useEffect(() => {
    dispatch(fetchCoupons({ page: 1, limit: 100 }));
  }, [dispatch]);

  const save = async (data) => {
    try {
      const payload = {
        ...data,
        applicableTo: {
          scope: data.applicableTo?.scope || "ALL",
          serviceTypes: data.applicableTo?.serviceTypes || [],
          productIds: data.applicableTo?.productIds || [],
        },
      };
      if (formMode === "edit" && currentCoupon?._id) {
        await dispatch(
          updateCoupon({ id: currentCoupon._id, data: payload }),
        ).unwrap();
      } else {
        await dispatch(createCoupon(payload)).unwrap();
      }

      closeForm();
      resetForm();
      await dispatch(fetchCoupons({ page: 1, limit: 100 })).unwrap();
      toast.success(isArabic ? "تم حفظ الكوبون" : "Coupon saved");
    } catch (saveError) {
      toast.error(
        handleApiError(saveError, (message) => message, isArabic ? "ar" : "en"),
      );
    }
  };

  const confirmDelete = async () => {
    if (!deleteModal.id) return;

    try {
      await dispatch(deleteCoupon(deleteModal.id)).unwrap();
      closeDelete();
      await dispatch(fetchCoupons({ page: 1, limit: 100 })).unwrap();
      toast.success(isArabic ? "تم حذف الكوبون" : "Coupon deleted");
    } catch (deleteError) {
      toast.error(
        handleApiError(
          deleteError,
          (message) => message,
          isArabic ? "ar" : "en",
        ),
      );
    }
  };

  const columns = [
    { header: isArabic ? "الرمز" : "Code", accessor: "code" },
    {
      header: isArabic ? "الخصم" : "Discount",
      render: (row) =>
        `${row.value} ${row.discountType === "PERCENTAGE" ? "%" : row.currency || ""}`,
    },
    {
      header: isArabic ? "الاستخدام" : "Usage",
      render: (row) => `${row.usageCount ?? 0} / ${row.usageLimit ?? "∞"}`,
    },
    {
      header: isArabic ? "الحالة" : "Status",
      render: (row) =>
        row.isActive
          ? isArabic
            ? "نشط"
            : "Active"
          : isArabic
            ? "متوقف"
            : "Inactive",
    },
    {
      header: isArabic ? "الإجراءات" : "Actions",
      render: (row) => (
        <div className="d-flex gap-2 justify-content-center">
          <ActionButton action="edit" onClick={() => openEdit(row)} />
          <ActionButton
            action="delete"
            onClick={() =>
              openDelete(row, row.code || (isArabic ? "الكوبون" : "Coupon"))
            }
          />
          <ActionButton action="view" onClick={() => openDetails(row)} />
          <ActionButton action="clone" onClick={() => openClone(row)} />
        </div>
      ),
    },
  ];
  const unavailable = isArabic ? "غير متوفر" : "Not available";
  const applicableTo = currentCoupon?.applicableTo || {};
  const detailsFields = [
    {
      label: isArabic ? "رمز الكوبون" : "Coupon code",
      value: currentCoupon?.code || unavailable,
    },
    {
      label: isArabic ? "نوع الخصم" : "Discount type",
      value:
        currentCoupon?.discountType === "PERCENTAGE"
          ? isArabic
            ? "نسبة مئوية"
            : "Percentage"
          : isArabic
            ? "مبلغ ثابت"
            : "Fixed amount",
    },
    {
      label: isArabic ? "قيمة الخصم" : "Discount value",
      value: currentCoupon
        ? `${currentCoupon.value}${currentCoupon.discountType === "PERCENTAGE" ? "%" : ` ${currentCoupon.currency || ""}`}`.trim()
        : unavailable,
    },
    {
      label: isArabic ? "نطاق التطبيق" : "Applicability scope",
      value:
        applicableTo.scope === "SELECTED"
          ? isArabic
            ? "محدد"
            : "Selected"
          : isArabic
            ? "الكل"
            : "All",
    },
    {
      label: isArabic ? "أنواع الخدمات" : "Service types",
      value:
        applicableTo.scope === "SELECTED"
          ? (applicableTo.serviceTypes || []).join(", ") || unavailable
          : isArabic
            ? "جميع الخدمات"
            : "All services",
    },
    {
      label: isArabic ? "المنتجات المحددة" : "Selected products",
      value:
        applicableTo.scope === "SELECTED"
          ? (applicableTo.productIds || [])
              .map((product) => String(product?._id || product))
              .join(", ") || unavailable
          : isArabic
            ? "جميع المنتجات"
            : "All products",
    },
    {
      label: isArabic ? "الحد الأدنى للطلب" : "Minimum amount",
      value: currentCoupon?.minimumAmount ?? 0,
    },
    {
      label: isArabic ? "حد الاستخدام" : "Usage limit",
      value:
        currentCoupon?.usageLimit ?? (isArabic ? "غير محدود" : "Unlimited"),
    },
    {
      label: isArabic ? "عدد مرات الاستخدام" : "Usage count",
      value: currentCoupon?.usageCount ?? 0,
    },
    {
      label: isArabic ? "حد الاستخدام لكل عميل" : "Per-customer limit",
      value: currentCoupon?.perCustomerLimit ?? unavailable,
    },
    {
      label: isArabic ? "يبدأ في" : "Starts at",
      value: currentCoupon?.startsAt
        ? new Date(currentCoupon.startsAt).toLocaleString(
            isArabic ? "ar" : "en",
          )
        : unavailable,
    },
    {
      label: isArabic ? "ينتهي في" : "Expires at",
      value: currentCoupon?.expiresAt
        ? new Date(currentCoupon.expiresAt).toLocaleString(
            isArabic ? "ar" : "en",
          )
        : unavailable,
    },
    {
      label: isArabic ? "الحالة" : "Status",
      value: currentCoupon?.isActive
        ? isArabic
          ? "نشط"
          : "Active"
        : isArabic
          ? "متوقف"
          : "Inactive",
    },
  ];

  return (
    <div className="container-fluid py-3">
      <PageHeader
        titleAr="إدارة كوبونات الخصم"
        titleEn="Coupon Management"
        actions={
          <ActionButton
            action="add"
            label={isArabic ? "إضافة كوبون" : "Add Coupon"}
            onClick={openCreate}
          />
        }
      />
      <LoadingOverlay show={loading} />
      <ErrorOverlay show={Boolean(error)} message={error} />
      <UniversalTable
        columns={columns}
        data={items}
        lang={isArabic ? "ar" : "en"}
      />
      <UniversalFormModal
        show={showModal}
        onHide={closeForm}
        onSave={save}
        config={config}
        initialData={currentCoupon}
        loading={saving}
        titleAr={formMode === "edit" ? "تعديل كوبون" : "إضافة كوبون"}
        titleEn={formMode === "edit" ? "Edit Coupon" : "Add Coupon"}
      />
      <EntityDetailsModal
        show={showDetails}
        onHide={closeDetails}
        title={isArabic ? "تفاصيل كوبون الخصم" : "Coupon Details"}
        fields={detailsFields}
      />
      <ConfirmDialog
        show={deleteModal.show}
        onHide={closeDelete}
        onConfirm={confirmDelete}
        title={isArabic ? "حذف الكوبون" : "Delete Coupon"}
        message={
          isArabic
            ? `هل تريد حذف الكوبون ${deleteModal.name || ""}؟`
            : `Delete coupon ${deleteModal.name || ""}?`
        }
      />
    </div>
  );
}
