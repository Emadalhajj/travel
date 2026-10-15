import { useCallback, useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";

import {
  createPaymentMethod,
  deletePaymentMethod,
  fetchPaymentMethods,
  setLimit,
  setPage,
  updatePaymentMethod,
  updatePaymentMethodStatus,
  selectPaymentMethodItems,
  selectPaymentMethodPagination,
  selectPaymentMethodListLoading,
  selectPaymentMethodListError,
} from "../../../redux/payments/paymentMethodSlice";
import { paymentMethodFormConfig } from "../../../Components/common/ModalForms/payments/paymentMethodFormConfig";
import { buildQuery } from "../../../Utils/buildQuery";
import { createHandleSave } from "../../../Utils/formData/createHandleSave";
import { createHandleDelete } from "../../../Utils/formData/createHandleDelete";
import { normalizeForForm } from "../../../Utils/formData/normalize";
import { handleApiError } from "../../../Utils/handleApiError";
import useAdminEntityCrudState from "../../../hooks/admin/useAdminEntityCrudState";
import PageHeader from "../../../Components/layout/PageHeader";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import ExportTableButtons from "../../../Components/common/buttons/ExportTableButtons";
import EntityFilter from "../../../Components/common/EntityFilter";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import PaginationComponent from "../../../Components/common/Pagination";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import EntityDetailsModal from "../../../Components/common/cards/EntityDetailsModal";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import AdminPageActions from "../../../Components/layout/AdminPageActions";

const PAYMENT_METHOD_TYPE_OPTIONS = [
  { value: "offline", labelAr: "غير إلكتروني", labelEn: "Offline" },
  { value: "online", labelAr: "إلكتروني", labelEn: "Online" },
  { value: "invoice", labelAr: "فاتورة", labelEn: "Invoice" },
  { value: "cash", labelAr: "نقدي", labelEn: "Cash" },
  { value: "credit", labelAr: "آجل", labelEn: "Credit" },
];

const ACTIVE_STATUS_OPTIONS = [
  { value: "true", labelAr: "مفعل", labelEn: "Active" },
  { value: "false", labelAr: "غير مفعل", labelEn: "Inactive" },
];

const INITIAL_FILTERS = {
  search: "",
  type: "",
  isActive: "",
};

const preparePaymentMethodClone = (method, normalized) => ({
  ...normalized,
  _id: null,
  code: "",
  nameAr: `${method.nameAr || ""} (نسخة)`,
  nameEn: `${method.nameEn || method.nameAr || ""} (Copy)`,
  isActive: false,
});

export default function AdminPaymentMethodsPage() {
  const dispatch = useDispatch();
  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";
  const isArabic = lang === "ar";
  const paymentMethodsList = useSelector(selectPaymentMethodItems);
  const pagination = useSelector(selectPaymentMethodPagination);
  const loading = useSelector(selectPaymentMethodListLoading);
  const error = useSelector(selectPaymentMethodListError);
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [methodToDeactivate, setMethodToDeactivate] = useState(null);
  const [statusLoading, setStatusLoading] = useState(false);

  const formConfig = useMemo(() => paymentMethodFormConfig(), []);

  const preparePaymentMethodForForm = useCallback(
    (method) => normalizeForForm(method, formConfig),
    [formConfig],
  );

  const {
    showModal,
    showDetails,
    currentItem: currentMethod,
    formMode,
    formErrors,
    loadingSave,
    deleteModal,
    openCreate,
    openEdit,
    openClone,
    openDetails,
    openDelete,
    closeForm,
    closeDetails,
    closeDelete,
    resetForm,
    setFormErrors,
    setLoadingSave,
  } = useAdminEntityCrudState({
    prepareForForm: preparePaymentMethodForForm,
    prepareClone: preparePaymentMethodClone,
  });

  const filterConfig = useMemo(
    () => ({
      search: {
        type: "text",
        col: 4,
        placeholder: isArabic
          ? "بحث بالاسم أو الكود"
          : "Search by name or code",
      },
      type: {
        type: "select",
        col: 4,
        options: PAYMENT_METHOD_TYPE_OPTIONS,
      },
      isActive: {
        type: "select",
        col: 4,
        options: ACTIVE_STATUS_OPTIONS,
      },
    }),
    [isArabic],
  );

  const listQuery = useMemo(
    () =>
      buildQuery(filters, {
        page: pagination.page,
        limit: pagination.limit,
      }),
    [filters, pagination.page, pagination.limit],
  );

  useEffect(() => {
    dispatch(fetchPaymentMethods(listQuery));
  }, [dispatch, listQuery]);

  const handleSave = createHandleSave({
    dispatch,
    createAction: createPaymentMethod,
    updateAction: updatePaymentMethod,
    fetchAction: () => fetchPaymentMethods(listQuery),
    getId: (item) => item._id,
    formConfig,
    toast,
    lang,
    closeModal: closeForm,
    resetItem: resetForm,
    setLoading: setLoadingSave,
    setFormErrors,
    useFormData: false,
  });

  const handleStatusChange = async (method) => {
    const isActive = !method.isActive;
    setStatusLoading(true);
    try {
      await dispatch(
        updatePaymentMethodStatus({ id: method._id, data: { isActive } }),
      ).unwrap();
      toast.success(
        isActive
          ? isArabic ? "تم تفعيل طريقة الدفع" : "Payment method activated"
          : isArabic ? "تم تعطيل طريقة الدفع" : "Payment method deactivated",
      );
      dispatch(fetchPaymentMethods(listQuery));
    } catch (err) {
      toast.error(handleApiError(err, (message) => message, lang));
    } finally {
      setStatusLoading(false);
    }
  };

  const confirmGlobalDeactivation = async () => {
    if (!methodToDeactivate) return;
    await handleStatusChange(methodToDeactivate);
    setMethodToDeactivate(null);
  };

  const handleDelete = createHandleDelete({
    dispatch,
    deleteAction: deletePaymentMethod,
    refreshAction: () => fetchPaymentMethods(listQuery),
    toast,
    lang,
    closeDelete,
    successMessageAr: "تم حذف طريقة الدفع",
    successMessageEn: "Payment method deleted",
  });

  const typeLabel = (type) => {
    const option = PAYMENT_METHOD_TYPE_OPTIONS.find(
      (item) => item.value === type,
    );

    return option
      ? isArabic
        ? option.labelAr
        : option.labelEn
      : type || "—";
  };

  const requirementsLabel = (method) => {
    const values = [
      method.requiresBankAccount ? (isArabic ? "حساب بنكي" : "Bank Account") : null,
      method.requiresPaymentProvider ? (isArabic ? "مزود دفع" : "Provider") : null,
      method.requiresProofUpload ? (isArabic ? "رفع إثبات" : "Proof Upload") : null,
    ].filter(Boolean);
    return values.join(" • ") || "-";
  };

  const columns = [
    {
      header: "#",
      align: "center",
      exportable: false,
      render: (_, index) =>
        ((pagination.page || 1) - 1) * (pagination.limit || 10) + index + 1,
    },
    {
      header: isArabic ? "طريقة الدفع" : "Payment Method",
      render: (row) => (
        <div><strong>{isArabic ? row.nameAr : row.nameEn || row.nameAr}</strong><div className="small text-muted">{row.code}</div></div>
      ),
      excelValue: (row) => isArabic ? row.nameAr : row.nameEn || row.nameAr,
    },
    { header: isArabic ? "النوع" : "Type", render: (row) => typeLabel(row.type) },
    { header: isArabic ? "المتطلبات" : "Requirements", render: requirementsLabel, excelValue: requirementsLabel },
    { header: isArabic ? "الترتيب" : "Order", align: "center", render: (row) => row.sortOrder ?? 0, excelValue: (row) => row.sortOrder ?? 0, excelType: "number" },
    {
      header: isArabic ? "الحالة" : "Status",
      align: "center",
      render: (row) => <StatusBadge value={row.isActive ? "active" : "inactive"} type="user" isArabic={isArabic} />,
    },
    {
      header: isArabic ? "الإجراءات" : "Actions",
      align: "center",
      exportable: false,
      render: (row) => (
        <div className="d-flex justify-content-center gap-1">
          <ActionButton action="edit" onClick={() => openEdit(row)} />
          <ActionButton action="clone" onClick={() => openClone(row)} />
          <ActionButton action="view" onClick={() => openDetails(row)} />
          <ActionButton
            action={row.isActive ? "deactivate" : "activate"}
            onClick={() =>
              row.isActive
                ? setMethodToDeactivate(row)
                : handleStatusChange(row)
            }
          />
          <ActionButton action="delete" onClick={() => openDelete(row, isArabic ? row.nameAr : row.nameEn || row.nameAr)} />
        </div>
      ),
    },
  ];

  const unavailable = isArabic ? "غير متوفر" : "Not available";

  const detailsFields = [
    {
      label: isArabic ? "الاسم بالعربية" : "Arabic Name",
      value: currentMethod?.nameAr || unavailable,
    },
    {
      label: isArabic ? "الاسم بالإنجليزية" : "English Name",
      value: currentMethod?.nameEn || unavailable,
    },
    {
      label: isArabic ? "الكود" : "Code",
      value: currentMethod?.code || unavailable,
    },
    {
      label: isArabic ? "النوع" : "Type",
      value: typeLabel(currentMethod?.type),
    },
    {
      label: isArabic ? "المتطلبات" : "Requirements",
      value: currentMethod ? requirementsLabel(currentMethod) : unavailable,
    },
    {
      label: isArabic ? "الحالة" : "Status",
      value: currentMethod?.isActive
        ? isArabic
          ? "مفعل"
          : "Active"
        : isArabic
          ? "غير مفعل"
          : "Inactive",
    },
  ];

  return (
    <div className="container-fluid py-3">
      <PageHeader titleAr="إدارة طرق الدفع" titleEn="Payment Methods Management" subtitleAr="إدارة طرق الدفع ومتطلبات كل طريقة وحالة تفعيلها" subtitleEn="Manage payment methods, requirements, status, and display order" actions={<AdminPageActions><ActionButton action="add" size="md" label={isArabic ? "إضافة طريقة دفع" : "Add Payment Method"} onClick={openCreate} /><ExportTableButtons data={paymentMethodsList} columns={columns} fileName="payment-methods" lang={lang} title={isArabic ? "طرق الدفع" : "Payment Methods"} /></AdminPageActions>} />
      <EntityFilter
        filters={filters}
        setFilters={setFilters}
        config={filterConfig}
      />
      <LoadingOverlay show={loading} />
      <ErrorOverlay show={Boolean(error)} message={error} />
      <UniversalTable columns={columns} data={paymentMethodsList} lang={lang} emptyMessage={isArabic ? "لا توجد طرق دفع" : "No payment methods found"} />
      <PaginationComponent total={pagination.total} page={pagination.page} limit={pagination.limit} totalPages={pagination.totalPages} onPageChange={(page) => dispatch(setPage(page))} onLimitChange={(limit) => dispatch(setLimit(limit))} />
      <UniversalFormModal show={showModal} onHide={closeForm} onSave={(data) => handleSave(data, { formMode, currentItem: currentMethod })} config={formConfig} initialData={currentMethod} titleAr={formMode === "edit" ? "تعديل طريقة الدفع" : "إضافة طريقة دفع"} titleEn={formMode === "edit" ? "Edit Payment Method" : "Add Payment Method"} errors={formErrors} loading={loadingSave} />
      <EntityDetailsModal
        show={showDetails}
        onHide={closeDetails}
        title={isArabic ? "تفاصيل طريقة الدفع" : "Payment Method Details"}
        entity={currentMethod}
        fields={detailsFields}
      />
      <ConfirmDialog show={deleteModal.show} onHide={closeDelete} onConfirm={() => handleDelete(deleteModal.id)} title={isArabic ? "تأكيد الحذف" : "Confirm Delete"} message={isArabic ? `هل أنت متأكد من حذف ${deleteModal.name}؟` : `Are you sure you want to delete ${deleteModal.name}?`} confirmText={isArabic ? "نعم، احذف" : "Yes, Delete"} cancelText={isArabic ? "إلغاء" : "Cancel"} variant="danger" />
      <ConfirmDialog
        show={Boolean(methodToDeactivate)}
        onHide={() => setMethodToDeactivate(null)}
        onConfirm={confirmGlobalDeactivation}
        loading={statusLoading}
        title={isArabic ? "تعطيل طريقة الدفع عالميًا؟" : "Disable Payment Method Globally?"}
        message={isArabic
          ? "سيؤدي التعطيل إلى إيقاف هذه الوسيلة عالميًا وإخفاء جميع إعداداتها المرتبطة من خيارات الدفع حتى إعادة تفعيلها."
          : "Disabling this method will stop it globally and hide all related configurations from checkout until it is re-enabled."}
        confirmText={isArabic ? "نعم، عطّل عالميًا" : "Disable Globally"}
        cancelText={isArabic ? "إلغاء" : "Cancel"}
        variant="warning"
      />
    </div>
  );
}
