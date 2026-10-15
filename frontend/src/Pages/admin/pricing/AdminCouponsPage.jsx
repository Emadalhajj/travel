import { useCallback, useEffect, useMemo } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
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
      ["roomType", "vehicleRental", "extraService", "visa", "umrahProgram"]
        .map((type) => loadLookup(type)),
    );
  }, [loadLookup]);
  const productOptions = useMemo(() => [
      ["roomType", "ROOM_TYPE"],
    ["vehicleRental", "VEHICLE_RENTAL"], ["extraService", "EXTRA_SERVICE"],
      ["visa", "VISA"], ["umrahProgram", "PROGRAM"],
  ].flatMap(([type, label]) => (lookups[type] || [])
    .filter((item) => item.couponEligible)
    .map((item) => ({
      value: String(item._id),
      labelAr: `${label} — ${item.nameAr || item.nameEn || item._id}`,
      labelEn: `${label} — ${item.nameEn || item.nameAr || item._id}`,
    }))), [lookups]);
  const config = useMemo(() => couponFormConfig({ productOptions }), [productOptions]);

  const prepareCouponForForm = useCallback(
    (coupon) => normalizeForForm(coupon, config),
    [config],
  );

  const {
    showModal,
    currentItem: currentCoupon,
    formMode,
    deleteModal,
    openCreate,
    openEdit,
    openDelete,
    closeForm,
    closeDelete,
    resetForm,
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
        handleApiError(
          saveError,
          (message) => message,
          isArabic ? "ar" : "en",
        ),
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
    { header: isArabic ? "الخصم" : "Discount", render: (row) => `${row.value} ${row.discountType === "PERCENTAGE" ? "%" : row.currency || ""}` },
    { header: isArabic ? "الاستخدام" : "Usage", render: (row) => `${row.usageCount ?? 0} / ${row.usageLimit ?? "∞"}` },
    { header: isArabic ? "الحالة" : "Status", render: (row) => row.isActive ? (isArabic ? "نشط" : "Active") : (isArabic ? "متوقف" : "Inactive") },
    { header: isArabic ? "الإجراءات" : "Actions", render: (row) => <div className="d-flex gap-2 justify-content-center"><ActionButton action="edit" onClick={() => openEdit(row)} /><ActionButton action="delete" onClick={() => openDelete(row, row.code || (isArabic ? "الكوبون" : "Coupon"))} /></div> },
  ];

  return <div className="container-fluid py-3">
    <PageHeader titleAr="إدارة كوبونات الخصم" titleEn="Coupon Management" actions={<ActionButton action="add" onClick={openCreate} />} />
    <LoadingOverlay show={loading} />
    <ErrorOverlay show={Boolean(error)} message={error} />
    <UniversalTable columns={columns} data={items} lang={isArabic ? "ar" : "en"} />
    <UniversalFormModal show={showModal} onHide={closeForm} onSave={save} config={config} initialData={currentCoupon} loading={saving} titleAr={formMode === "edit" ? "تعديل كوبون" : "إضافة كوبون"} titleEn={formMode === "edit" ? "Edit Coupon" : "Add Coupon"} />
    <ConfirmDialog show={deleteModal.show} onHide={closeDelete} onConfirm={confirmDelete} title={isArabic ? "حذف الكوبون" : "Delete Coupon"} message={isArabic ? `هل تريد حذف الكوبون ${deleteModal.name || ""}؟` : `Delete coupon ${deleteModal.name || ""}?`} />
  </div>;
}
