import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import {
  createNewTransport,
  fetchTransports,
  updateExistingTransport,
  deleteTransportById,
  selectTransportItems,
  selectTransportListLoading,
  selectTransportError,
} from "../../../redux/transports/transportSlice";

import { toast } from "react-toastify";
import { formatImagePath } from "../../../Utils/imageUtils";
import { buildQuery } from "../../../Utils/buildQuery";
import { normalizeForForm } from "../../../Utils/formData/normalize";
import { createHandleSave } from "../../../Utils/formData/createHandleSave";
import { createHandleDelete } from "../../../Utils/formData/createHandleDelete";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import {
  TRANSPORT_TYPE_OPTIONS,
  transportFormConfig,
} from "../../../Components/common/ModalForms/transport/transportFormConfig";
import EntityDetailsModal from "../../../Components/common/cards/EntityDetailsModal";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import PageHeader from "../../../Components/layout/PageHeader";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import EntityFilter from "../../../Components/common/EntityFilter";
import UniversalCardsContainer from "../../../Components/common/cards/UniversalCardsContainer";
import useAdminEntityCrudState from "../../../hooks/admin/useAdminEntityCrudState";
import AdminPageActions from "../../../Components/layout/AdminPageActions";

const INITIAL_FILTERS = {
  search: "",
  vehicleType: "",
  isActive: "",
};

const ACTIVE_STATUS_OPTIONS = [
  { value: "true", labelAr: "نشط", labelEn: "Active" },
  { value: "false", labelAr: "غير نشط", labelEn: "Inactive" },
];

const prepareTransportClone = (transport, normalized) => ({
  ...normalized,
  _id: null,
  nameAr: `${transport.nameAr || ""} (نسخة)`,
  nameEn: `${transport.nameEn || transport.nameAr || ""} (Copy)`,
});

const applyLegacySpecFallbacks = (transport, normalized) => {
  const specs = { ...(normalized.specs || {}) };

  if (transport.vehicleType === "car" && specs.carModel == null) {
    specs.carModel = specs.vanModel;
  }
  if (transport.vehicleType === "ship" && specs.shipModel == null) {
    specs.shipModel = specs.aircraftModel ?? specs.vanModel;
  }
  if (transport.vehicleType === "train" && specs.trainModel == null) {
    specs.trainModel = specs.aircraftModel;
  }
  if (transport.vehicleType === "other" && specs.model == null) {
    specs.model = specs.veicleName;
  }

  return { ...normalized, specs };
};

export default function AdminTransportList() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";
  const transportList = useSelector(selectTransportItems);
  const loading = useSelector(selectTransportListLoading);
  const error = useSelector(selectTransportError);

  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const formConfig = useMemo(() => transportFormConfig, []);

  const prepareTransportForForm = useCallback(
    (transport) =>
      applyLegacySpecFallbacks(
        transport,
        normalizeForForm(transport, formConfig),
      ),
    [formConfig],
  );

  const {
    showModal,
    showDetails,
    currentItem: currentTransport,
    formMode,
    formErrors,
    loadingSave,
    deleteModal,
    openCreate: openCreateModal,
    openEdit: openUpdateModal,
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
    prepareForForm: prepareTransportForForm,
    prepareClone: prepareTransportClone,
  });

  const filterConfig = useMemo(
    () => ({
      search: {
        type: "text",
        col: 4,
        placeholder:
          lang === "ar" ? "بحث باسم وسيلة النقل" : "Search transport",
      },
      vehicleType: {
        type: "select",
        col: 4,
        options: TRANSPORT_TYPE_OPTIONS,
      },
      isActive: {
        type: "select",
        col: 4,
        options: ACTIVE_STATUS_OPTIONS,
      },
    }),
    [lang],
  );

  const listQuery = useMemo(() => buildQuery(filters), [filters]);

  useEffect(() => {
    dispatch(fetchTransports(listQuery));
  }, [dispatch, listQuery]);

  const handleSave = createHandleSave({
    dispatch,
    createAction: createNewTransport,
    updateAction: updateExistingTransport,
    fetchAction: () => fetchTransports(listQuery),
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
    deleteAction: deleteTransportById,
    refreshAction: () => fetchTransports(listQuery),
    toast,
    lang,
    closeDelete,
  });

  const unavailable = lang === "ar" ? "غير متوفر" : "Not available";

  const getTransportTypeLabel = (value) => {
    const option = TRANSPORT_TYPE_OPTIONS.find((item) => item.value === value);

    return option
      ? lang === "ar"
        ? option.labelAr
        : option.labelEn
      : value || unavailable;
  };

  const detailsFields = [
    {
      label: lang === "ar" ? "الاسم (عربي)" : "Name (Arabic)",
      value: currentTransport?.nameAr || unavailable,
    },
    {
      label: lang === "ar" ? "الاسم (إنجليزي)" : "Name (English)",
      value: currentTransport?.nameEn || unavailable,
    },
    {
      label: lang === "ar" ? "الوصف (عربي)" : "Description (Arabic)",
      value: currentTransport?.descriptionAr || unavailable,
    },
    {
      label: lang === "ar" ? "الوصف (إنجليزي)" : "Description (English)",
      value: currentTransport?.descriptionEn || unavailable,
    },
    {
      label: lang === "ar" ? "نوع وسيلة النقل" : "Transport Type",
      value: getTransportTypeLabel(currentTransport?.vehicleType),
    },
    {
      label: lang === "ar" ? "السعة" : "Capacity",
      value:
        currentTransport?.capacity != null
          ? lang === "ar"
            ? `${currentTransport.capacity} راكب`
            : `${currentTransport.capacity} passengers`
          : unavailable,
    },
    ...Object.entries(currentTransport?.specs || {})
      .filter(([, value]) => value !== null && value !== undefined && value !== "")
      .map(([name, value]) => {
        const definition = Object.values(formConfig.conditionalFields || {})
          .flat()
          .find((field) => field.name === name && field.isSpec);
        const option = definition?.options?.find(
          (item) => item.value === value || item.key === value,
        );
        const displayValue = option
          ? lang === "ar"
            ? option.labelAr
            : option.labelEn
          : typeof value === "boolean"
            ? value
              ? lang === "ar" ? "نعم" : "Yes"
              : lang === "ar" ? "لا" : "No"
            : String(value);

        return {
          label: definition
            ? lang === "ar"
              ? definition.labelAr
              : definition.labelEn
            : name,
          value: displayValue,
        };
      }),
    {
      label: lang === "ar" ? "السمات العامة" : "General Features",
      value:
        Object.entries(currentTransport?.features || {})
          .filter(([, enabled]) => enabled === true)
          .map(([key]) => {
            const option = formConfig.commonFields
              .find((field) => field.name === "features")
              ?.options?.find((item) => item.key === key);
            return option
              ? lang === "ar"
                ? option.labelAr
                : option.labelEn
              : key;
          })
          .join("، ") || unavailable,
    },
    {
      label: lang === "ar" ? "السمات أو المرافق الإضافية" : "Additional Features or Amenities",
      value:
        currentTransport?.customFeatures
          ?.map((feature) => feature[lang === "ar" ? "nameAr" : "nameEn"])
          .filter(Boolean)
          .join("، ") || unavailable,
    },
    {
      label: lang === "ar" ? "الحالة" : "Status",
      value:
        currentTransport?.isActive === false
          ? lang === "ar" ? "غير نشط" : "Inactive"
          : lang === "ar" ? "نشط" : "Active",
    },
    {
      label:
        lang === "ar" ? "التوفر الدائم" : "Always Available",
      value:
        currentTransport?.isAlwaysAvailable === false
          ? lang === "ar" ? "لا" : "No"
          : lang === "ar" ? "نعم" : "Yes",
    },
  ];

  return (
    <div className="container-fluid py-3">
      <PageHeader
        titleAr="إدارة وسائل النقل"
        titleEn="Transport Management"
        subtitleAr="إدارة كاملة لوسائل النقل، المرافق، أنواع السيارات والسياسات"
        subtitleEn="Full management of transport, facilities, car types and policies"
        actions={
          <AdminPageActions>
            <ActionButton
              action="add"
              onClick={() => openCreateModal()}
              label={lang === "ar" ? "إضافة وسيلة نقل" : "Add Transport"}
              size="md"
            />
            <ActionButton
              action="manage"
              onClick={() => navigate("/admin/trips")}
              label={lang === "ar" ? "إدارة الرحلات" : "Manage Trips"}
              size="md"
            />
            <ActionButton
              action="manage"
              onClick={() => navigate("/admin/vehicle-rentals")}
              label={
                lang === "ar" ? "إدارة تأجير النقل" : "Manage Vehicle Rentals"
              }
              size="md"
            />
          </AdminPageActions>
        }
      />
      <LoadingOverlay
        show={loading}
        text={lang === "ar" ? "جاري التحميل..." : "Loading..."}
      />
      <ErrorOverlay show={!!error} message={error} />
      <EntityFilter
        filters={filters}
        setFilters={setFilters}
        config={filterConfig}
      />

      <UniversalCardsContainer
        items={transportList}
        lang={lang}
        emptyMessageAr="لا توجد وسائل نقل مضافة بعد"
        emptyMessageEn="No transports added yet"
        getImage={(transport) =>
          transport.images?.[0] ? formatImagePath(transport.images[0]) : null
        }
        getTitle={(transport) =>
          lang === "ar" ? transport.nameAr : transport.nameEn
        }
        getSubtitle={(transport) =>
          lang === "ar" ? transport.descriptionAr : transport.descriptionEn
        }
        getBadges={(transport) => [
          {
            label: getTransportTypeLabel(transport.vehicleType),
          },
          ...(transport.capacity != null
            ? [
                {
                  label:
                    lang === "ar"
                      ? `السعة: ${transport.capacity} راكب`
                      : `Capacity: ${transport.capacity} passengers`,
                },
              ]
            : []),
        ]}
        onView={(transport) => {
          openDetails(transport);
        }}
        onDuplicate={openCloneModal}
        onEdit={(transport) => openUpdateModal(transport)}
        onDelete={(transport) =>
          openDelete(
            transport,
            lang === "ar" ? transport.nameAr : transport.nameEn,
          )
        }
        onNavigate={(transport) =>
          navigate(`/admin/transport/${transport._id}/MeansOfTransportation`)
        }
      />

      <UniversalFormModal
        show={showModal}
        onHide={closeForm}
        onSave={(data) =>
          handleSave(data, { formMode, currentItem: currentTransport })
        }
        config={formConfig}
        initialData={currentTransport}
        titleAr={formMode === "edit" ? "تعديل وسيلة النقل" : "إضافة وسيلة نقل"}
        titleEn={formMode === "edit" ? "Edit Transport" : "Add Transport"}
        errors={formErrors}
        loading={loadingSave}
      />
      <EntityDetailsModal
        show={showDetails}
        onHide={closeDetails}
        title={lang === "ar" ? "عرض التفاصيل" : "Transport details show"}
        images={currentTransport?.images || []}
        fields={detailsFields}
        entity={currentTransport}
      />
      <ConfirmDialog
        show={deleteModal.show}
        onHide={closeDelete}
        title={lang === "ar" ? "تأكيد الحذف" : "Confirm Delete"}
        message={
          lang === "ar"
            ? `هل أنت متأكد من حذف ${deleteModal.name}?`
            : `Are you sure you want to delete ${deleteModal.name}?`
        }
        onConfirm={() => handleDelete(deleteModal.id)}
        confirmText={lang === "ar" ? "نعم، احذف" : "Yes, Delete"}
        cancelText={lang === "ar" ? "إلغاء" : "Cancel"}
        variant="danger"
      />
    </div>
  );
}
