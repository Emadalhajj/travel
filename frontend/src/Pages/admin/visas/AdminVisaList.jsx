import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";

import {
  createVisa,
  deleteVisa,
  fetchVisas,
  setLimit,
  setPage,
  toggleVisa,
  updateVisa,
  selectVisaItems,
  selectVisaPagination,
  selectVisaListLoading,
  selectVisaError,
} from "../../../redux/visas/visaSlice";
import {
  ensureVisaTypes,
  selectVisaTypeItems,
} from "../../../redux/visas/visaTypeSlice";
import { buildQuery } from "../../../Utils/buildQuery";
import { createHandleSave } from "../../../Utils/formData/createHandleSave";
import { createHandleDelete } from "../../../Utils/formData/createHandleDelete";
import { normalizeForForm } from "../../../Utils/formData/normalize";
import { handleApiError } from "../../../Utils/handleApiError";
import { formatPrice } from "../../../Utils/roundPrice";
import { VISA_SORT_OPTIONS } from "../../../constants/filters/productSortOptions";
import { visaFormConfig } from "../../../Components/common/ModalForms/visa/visaFormConfig";
import PageHeader from "../../../Components/layout/PageHeader";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import ExportTableButtons from "../../../Components/common/buttons/ExportTableButtons";
import EntityFilter from "../../../Components/common/EntityFilter";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import ImagePreviewCell from "../../../Components/common/tables/ImagePreviewCell";
import PaginationComponent from "../../../Components/common/Pagination";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import EntityDetailsModal from "../../../Components/common/cards/EntityDetailsModal";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import useAdminEntityCrudState from "../../../hooks/admin/useAdminEntityCrudState";
import AdminPageActions from "../../../Components/layout/AdminPageActions";

const INITIAL_FILTERS = {
  search: "",
  visaType: "",
  isActive: "",
  sort: "createdAt_desc",
};

const ACTIVE_STATUS_OPTIONS = [
  { value: "true", labelAr: "نشط", labelEn: "Active" },
  { value: "false", labelAr: "غير نشط", labelEn: "Inactive" },
];

const prepareVisaClone = (visa, normalized) => ({
  ...normalized,
  _id: null,
  name: {
    ar: `${visa.name?.ar || ""} (نسخة)`,
    en: `${visa.name?.en || ""} (Copy)`,
  },
});

export default function AdminVisaList() {
  const dispatch = useDispatch();
  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";
  const visas = useSelector(selectVisaItems);
  const pagination = useSelector(selectVisaPagination);
  const loading = useSelector(selectVisaListLoading);
  const error = useSelector(selectVisaError);
  const visaTypes = useSelector(selectVisaTypeItems);

  const [filters, setFilters] = useState(INITIAL_FILTERS);

  const formConfig = useMemo(() => visaFormConfig(visaTypes), [visaTypes]);
  const prepareVisaForForm = useCallback(
    (visa) => ({
      ...normalizeForForm(visa, formConfig),
      visaType:
        typeof visa.visaType === "object"
          ? visa.visaType?._id || ""
          : visa.visaType || "",
    }),
    [formConfig],
  );
  const {
    showModal,
    showDetails,
    currentItem: currentVisa,
    formMode,
    formErrors,
    loadingSave,
    deleteModal,
    openCreate: openCreateModal,
    openEdit: openEditModal,
    openClone: openCloneModal,
    openDetails,
    openDelete,
    closeForm,
    closeDetails,
    closeDelete,
    resetForm,
    setFormErrors,
    setLoadingSave,
  } = useAdminEntityCrudState({
    prepareForForm: prepareVisaForForm,
    prepareClone: prepareVisaClone,
  });

  const filterConfig = useMemo(
    () => ({
      search: {
        type: "text",
        col: 3,
        placeholder: lang === "ar" ? "ابحث باسم التأشيرة" : "Search visas",
      },
      visaType: {
        type: "select",
        col: 3,
        placeholder: lang === "ar" ? "نوع التأشيرة" : "Visa Type",
        options: visaTypes.map((type) => ({
          value: type._id,
          labelAr: type.name?.ar || type.nameAr,
          labelEn: type.name?.en || type.nameEn,
        })),
      },
      isActive: {
        type: "select",
        col: 2,
        placeholder: lang === "ar" ? "الحالة" : "Status",
        options: ACTIVE_STATUS_OPTIONS,
      },
      sort: {
        type: "select",
        col: 3,
        showAllOption: false,
        placeholder: lang === "ar" ? "الترتيب" : "Sort",
        options: VISA_SORT_OPTIONS,
      },
    }),
    [lang, visaTypes],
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
    dispatch(ensureVisaTypes());
  }, [dispatch]);

  useEffect(() => {
    dispatch(fetchVisas(listQuery));
  }, [dispatch, listQuery]);

  const handleSave = createHandleSave({
    dispatch,
    createAction: createVisa,
    updateAction: updateVisa,
    fetchAction: () => fetchVisas(listQuery),
    getId: (item) => item._id,
    formConfig,
    toast,
    lang,
    closeModal: closeForm,
    resetItem: resetForm,
    setLoading: setLoadingSave,
    setFormErrors,
  });

  const handleDelete = createHandleDelete({
    dispatch,
    deleteAction: deleteVisa,
    refreshAction: () => fetchVisas(listQuery),
    toast,
    lang,
    closeDelete,
  });

  const handleToggleStatus = async (visa) => {
    try {
      await dispatch(toggleVisa(visa._id)).unwrap();
      toast.success(
        lang === "ar"
          ? visa.isActive
            ? "تم تعطيل التأشيرة"
            : "تم تفعيل التأشيرة"
          : visa.isActive
            ? "Visa deactivated"
            : "Visa activated",
      );
      dispatch(fetchVisas(listQuery));
    } catch (err) {
      toast.error(handleApiError(err, (message) => message, lang));
    }
  };

  const getVisaTypeName = (visa) => {
    const visaType = visa.visaType;

    if (!visaType || typeof visaType !== "object") {
      return "-";
    }

    return (
      (lang === "ar"
        ? visaType.name?.ar || visaType.nameAr
        : visaType.name?.en || visaType.nameEn) || "-"
    );
  };

  const columns = [
    {
      header: lang === "ar" ? "الرقم" : "No",
      align: "center",
      exportable: false,
      render: (_, index) =>
        (pagination.page - 1) * pagination.limit + index + 1,
    },
    {
      header: lang === "ar" ? "الصور" : "Images",
      align: "center",
      exportImageAccessor: "images",
      pdfWidth: 52,
      render: (row) => <ImagePreviewCell images={row.images || []} />,
    },
    {
      header: lang === "ar" ? "الاسم" : "Name",
      render: (row) => (lang === "ar" ? row.name?.ar : row.name?.en) || "-",
      excelValue: (row) => (lang === "ar" ? row.name?.ar : row.name?.en) || "",
    },
    {
      header: lang === "ar" ? "نوع التأشيرة" : "Visa Type",
      render: getVisaTypeName,
      excelValue: getVisaTypeName,
    },
    {
      header: lang === "ar" ? "السعر" : "Price",
      align: "center",
      render: (row) => formatPrice(row.price, row.currency || "SAR"),
      excelValue: (row) => row.price ?? 0,
      excelType: "number",
    },
    {
      header: lang === "ar" ? "المدة" : "Duration",
      render: (row) => row.duration || "-",
    },
    {
      header: lang === "ar" ? "الحالة" : "Status",
      align: "center",
      render: (row) => (
        <StatusBadge
          value={row.isActive ? "active" : "inactive"}
          type="user"
          isArabic={lang === "ar"}
        />
      ),
    },
    {
      header: lang === "ar" ? "الإجراءات" : "Actions",
      align: "center",
      exportable: false,
      render: (row) => (
        <div className="d-flex justify-content-center gap-1">
          <ActionButton action="edit" onClick={() => openEditModal(row)} />
          <ActionButton action="clone" onClick={() => openCloneModal(row)} />
          <ActionButton
            action="view"
            onClick={() => {
              openDetails(row);
            }}
          />
          <ActionButton
            action="delete"
            onClick={() =>
              openDelete(row, lang === "ar" ? row.name?.ar : row.name?.en)
            }
          />
          <ActionButton
            action={row.isActive ? "deactivate" : "activate"}
            onClick={() => handleToggleStatus(row)}
          />
        </div>
      ),
    },
  ];

  const unavailable = lang === "ar" ? "غير متوفر" : "Not available";
  const detailsFields = [
    {
      label: lang === "ar" ? "الاسم بالعربية" : "Arabic Name",
      value: currentVisa?.name?.ar || unavailable,
    },
    {
      label: lang === "ar" ? "الاسم بالإنجليزية" : "English Name",
      value: currentVisa?.name?.en || unavailable,
    },
    {
      label: lang === "ar" ? "نوع التأشيرة" : "Visa Type",
      value: currentVisa ? getVisaTypeName(currentVisa) : unavailable,
    },
    {
      label: lang === "ar" ? "السعر" : "Price",
      value:
        currentVisa?.price != null
          ? formatPrice(currentVisa.price, currentVisa.currency || "SAR")
          : unavailable,
    },
    {
      label: lang === "ar" ? "المدة" : "Duration",
      value: currentVisa?.duration || unavailable,
    },
    {
      label: lang === "ar" ? "الصلاحية" : "Validity",
      value: currentVisa?.validity || unavailable,
    },
    {
      label: lang === "ar" ? "الدولة" : "Country",
      value:
        (lang === "ar"
          ? currentVisa?.country?.ar
          : currentVisa?.country?.en) || unavailable,
    },
    {
      label: lang === "ar" ? "الحالة" : "Status",
      value:
        lang === "ar"
          ? currentVisa?.isActive
            ? "نشط"
            : "غير نشط"
          : currentVisa?.isActive
            ? "Active"
            : "Inactive",
    },
  ];

  return (
    <div className="container-fluid py-3">
      <PageHeader
        titleAr="إدارة خدمات التأشيرات"
        titleEn="Visa Services Management"
        subtitleAr="إضافة وتعديل وحذف خدمات التأشيرات"
        subtitleEn="Create, edit, and delete visa services"
        actions={
          <AdminPageActions>
          <ActionButton
            size="md"
            action="add"
            label={lang === "ar" ? "إضافة تأشيرة جديدة" : "Add Visa"}
            onClick={openCreateModal}
          />
          <Link to="/admin/visa-types">
            <ActionButton
              size="md"
              action="manage"
              showLabel
              label={lang === "ar" ? "إدارة أنواع التأشيرات" : "Manage Visa Types"}
            />
          </Link>
          <ExportTableButtons data={visas} columns={columns} fileName="visas" lang={lang} title={lang === "ar" ? "قائمة التأشيرات" : "Visas List"} />
          </AdminPageActions>
        }
      />

      <EntityFilter
        filters={filters}
        setFilters={setFilters}
        config={filterConfig}
      />

      <LoadingOverlay show={loading} />
      <ErrorOverlay show={Boolean(error)} message={error} />
      <UniversalTable
        columns={columns}
        data={visas}
        lang={lang}
        emptyMessage={lang === "ar" ? "لا توجد تأشيرات" : "No visas found"}
      />
      <PaginationComponent
        total={pagination.total}
        page={pagination.page}
        limit={pagination.limit}
        totalPages={pagination.totalPages}
        onPageChange={(page) => dispatch(setPage(page))}
        onLimitChange={(limit) => dispatch(setLimit(limit))}
      />

      <UniversalFormModal
        show={showModal}
        onHide={closeForm}
        onSave={(data) => handleSave(data, { formMode, currentItem: currentVisa })}
        config={formConfig}
        initialData={currentVisa}
        titleAr={formMode === "edit" ? "تعديل التأشيرة" : "إضافة تأشيرة"}
        titleEn={formMode === "edit" ? "Edit Visa" : "Add Visa"}
        errors={formErrors}
        loading={loadingSave}
      />

      <EntityDetailsModal
        show={showDetails}
        onHide={closeDetails}
        title={lang === "ar" ? "تفاصيل التأشيرة" : "Visa Details"}
        images={currentVisa?.images || []}
        entity={currentVisa}
        fields={detailsFields}
      />

      <ConfirmDialog
        show={deleteModal.show}
        onHide={closeDelete}
        onConfirm={() => handleDelete(deleteModal.id)}
        title={lang === "ar" ? "تأكيد الحذف" : "Confirm Delete"}
        message={lang === "ar" ? `هل أنت متأكد من حذف ${deleteModal.name}؟` : `Are you sure you want to delete ${deleteModal.name}?`}
        confirmText={lang === "ar" ? "نعم، احذف" : "Yes, Delete"}
        cancelText={lang === "ar" ? "إلغاء" : "Cancel"}
        variant="danger"
      />
    </div>
  );
}
