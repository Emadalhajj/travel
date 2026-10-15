import { useCallback, useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import {
  fetchRoomTypes,
  createRoomType,
  updateRoomType,
  deleteRoomType,
  setPage,
  setLimit,
  selectRoomTypeItems,
  selectRoomTypePagination,
  selectRoomTypeListLoading,
  selectRoomTypeError,
} from "../../../redux/hotels/roomtypeSlice";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import { toast } from "react-toastify";
import { useTranslation } from "react-i18next";
import TruncatedText from "../../../Components/common/TruncatedText";
import { buildQuery } from "../../../Utils/buildQuery";
import { normalizeForForm } from "../../../Utils/formData/normalize";
import { createHandleSave } from "../../../Utils/formData/createHandleSave";
import { createHandleDelete } from "../../../Utils/formData/createHandleDelete";
import PageHeader from "../../../Components/layout/PageHeader";
import ExportTableButtons from "../../../Components/common/buttons/ExportTableButtons";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import { Link } from "react-router-dom";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import EntityFilter from "../../../Components/common/EntityFilter";
import PaginationComponent from "../../../Components/common/Pagination";
import EntityDetailsModal from "../../../Components/common/cards/EntityDetailsModal";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import ImagePreviewCell from "../../../Components/common/tables/ImagePreviewCell";
import {
  BED_TYPE_OPTIONS,
  roomTypeFormConfig,
} from "../../../Components/common/ModalForms/hotel/roomTypeFormConfig";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import AdminPageActions from "../../../Components/layout/AdminPageActions";
import useAdminEntityCrudState from "../../../hooks/admin/useAdminEntityCrudState";
import useAdminLookups from "../../../hooks/admin/useAdminLookups";
import { PRODUCT_SORT_OPTIONS } from "../../../constants/filters/productSortOptions";

const EMPTY_LOOKUP = [];

const INITIAL_FILTERS = {
  search: "",
  bedType: "",
  isActive: "",
  sort: "",
};

const ACTIVE_STATUS_OPTIONS = [
  { value: "true", labelAr: "نشط", labelEn: "Active" },
  { value: "false", labelAr: "غير نشط", labelEn: "Inactive" },
];

const prepareRoomTypeClone = (roomType, normalized) => ({
  ...normalized,
  _id: null,
  nameAr: `${roomType.nameAr} (نسخة)`,
  nameEn: `${roomType.nameEn} (Copy)`,
});

export default function AdminRoomTypeList() {
  const dispatch = useDispatch();
  const roomTypesList = useSelector(selectRoomTypeItems);
  const pagination = useSelector(selectRoomTypePagination);
  const loading = useSelector(selectRoomTypeListLoading);
  const error = useSelector(selectRoomTypeError);
  const { lookups, loadLookup } = useAdminLookups();
  const hotels = lookups.hotels || EMPTY_LOOKUP;

  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";


  const [filters, setFilters] = useState(INITIAL_FILTERS);

  const formConfig = useMemo(() => roomTypeFormConfig(hotels), [hotels]);
  const prepareRoomType = useCallback(
    (roomType) => ({
      ...normalizeForForm(roomType, formConfig),
      hotel:
        typeof roomType.hotel === "object"
          ? roomType.hotel?._id
          : roomType.hotel,
    }),
    [formConfig],
  );
  const {
    showModal,
    showDetails,
    currentItem: currentRoomType,
    formMode,
    formErrors,
    loadingSave,
    deleteModal,
    openCreate: openCreateBase,
    openEdit: openEditBase,
    openClone: openCloneBase,
    openDetails,
    openDelete,
    closeForm,
    closeDetails,
    closeDelete,
    resetForm,
    setFormErrors,
    setLoadingSave,
  } = useAdminEntityCrudState({
    prepareForForm: prepareRoomType,
    prepareClone: prepareRoomTypeClone,
  });

  const filterConfig = useMemo(
    () => ({
      search: {
        type: "text",
        col: 3,
        placeholder:
          lang === "ar" ? "ابحث باسم نوع الغرفة" : "Search room types",
      },
      bedType: {
        type: "select",
        col: 3,
        placeholder:
          lang === "ar" ? "ابحث بنوع السرير" : "Search by Bed Type",
        options: BED_TYPE_OPTIONS,
      },
      sort: {
        type: "select",
        col: 3,
        showAllOption: false,
        placeholder: lang === "ar" ? "ترتيب حسب السعر" : "Sort by price",
        options: [
          { value: "", labelAr: "الافتراضي", labelEn: "Default" },
          ...PRODUCT_SORT_OPTIONS,
        ],
      },
      isActive: {
        type: "select",
        col: 2,
        placeholder: lang === "ar" ? "الحالة" : "Status",
        options: ACTIVE_STATUS_OPTIONS,
      },
    }),
    [lang],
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
    dispatch(fetchRoomTypes(listQuery));
  }, [dispatch, listQuery]);
  const openCreateModal = async () => {
    await loadLookup("hotels");
    openCreateBase();
  };
  const openEditModal = async (item) => {
    await loadLookup("hotels");
    openEditBase(item);
  };
  const openCloneModal = async (item) => {
    await loadLookup("hotels");
    openCloneBase(item);
  };
  const handleSave = createHandleSave({
    dispatch,
    createAction: createRoomType,
    updateAction: updateRoomType,
    fetchAction: () => fetchRoomTypes(listQuery),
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
    deleteAction: deleteRoomType,
    refreshAction: () => fetchRoomTypes(listQuery),
    toast,
    lang,
    closeDelete,
  });
  const columns = [
    {
      header: lang === "ar" ? "الرقم" : "no",
      align: "center",
      width: "50",
      render: (_, index) => (
        <span className="fw-bold text-muted">
          {(pagination.page - 1) * pagination.limit + index + 1}
        </span>
      ),
    },
    {
      header: lang === "ar" ? "الصور" : "Images",
      align: "center",
      exportImageAccessor: "images",
      pdfWidth: 52,
      render: (row) => <ImagePreviewCell images={row.images} />,
    },
    {
      header: lang === "ar" ? "الاسم" : "Name",
      align: "center",
      accessor: ["nameAr", "nameEn"], // ← مصفوفة: [عربي, إنجليزي]
      width: "200px",
    },
    {
      header: lang === "ar" ? "الوصف" : "Description",
      accessor: ["descriptionAr", "descriptionEn"],
      width: "300px", // ← عرض ثابت للعمود
      hidden: true,

      render: (row, idx, lang) => (
        <TruncatedText
          text={lang === "ar" ? row.descriptionAr : row.descriptionEn}
          maxLines={3}
          maxWidth="100%" // ← يملأ العمود
        />
      ),
    },
    {
      header: lang === "ar" ? "الفندق" : "hotel",
      accessor: ["hotel.nameAr", "hotel.nameEn"],
    },
    {
      header: lang === "ar" ? "نوع الغرفة" : "room Type",
      accessor: "bedType",
    },
    {
      header: lang === "ar" ? "السعر" : "Price",
      align: "center",
      width: "250px",
      render: (row) => {
        const pricing = row.pricing || {};
        const basePrice = pricing.basePrice || 0;
        const currency = pricing.currency || "SAR";
        const periods = pricing.pricingPeriods || [];

        return (
          <div className="text-center">
            <div className="fw-bold text-success">
              <small className="text-muted gap-2">
                {lang === "ar" ? " الأساسي : " : "Base : "}
              </small>
              {basePrice} {currency}{" "}
            </div>

            {periods.length > 0 && (
              <div className="small">
                <span className="mb-1 inline-flex rounded-full bg-blue-100 px-2 py-1 text-xs font-bold text-blue-700">
                  {lang === "ar"
                    ? ` ${periods.length} فترة خاصة `
                    : `${periods.length} special periods`}
                </span>
                <div className="text-sm text-slate-500">
                  {periods.map((p, i) => (
                    <span key={i}>
                      {i > 0 && " • "}
                      {lang === "ar" ? p.nameAr : p.nameEn}: {p.price}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      },
    },
    {
      header: lang === "ar" ? "الحالة" : "Status",
      render: (row) => (
        <StatusBadge
          type="user"
          value={row.isActive ? "active" : "inactive"}
          isArabic={lang === "ar"}
        />
      ),
    },
    {
      header: lang === "ar" ? "الإجراءات" : "Actions",
      align: "center",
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
              openDelete(row, lang === "ar" ? row.nameAr : row.nameEn)
            }
          />
        </div>
      ),
    },
  ];

  const detailsFields = useMemo(() => {
    const unavailable = lang === "ar" ? "غير متوفر" : "Not available";
    const noAmenities = lang === "ar" ? "لا توجد مرافق" : "No amenities";
    const unknown = lang === "ar" ? "غير معروف" : "Unknown";
    const notCalculated = lang === "ar" ? "غير محسوب" : "Not calculated";
    const dateLocale = lang === "ar" ? "ar-SA" : "en-US";

    if (!currentRoomType) return [];

    return [
      {
        label: lang === "ar" ? "الاسم بالعربية" : "Arabic Name",
        value: currentRoomType.nameAr || unavailable,
      },
      {
        label: lang === "ar" ? "الاسم بالإنجليزية" : "English Name",
        value: currentRoomType.nameEn || unavailable,
      },
      {
        label: lang === "ar" ? "الوصف بالعربية" : "Arabic Description",
        value: currentRoomType.descriptionAr || unavailable,
      },
      {
        label: lang === "ar" ? "الوصف بالإنجليزية" : "English Description",
        value: currentRoomType.descriptionEn || unavailable,
      },
      {
        label: lang === "ar" ? "الحد الأقصى للبالغين" : "Max Adults",
        value: currentRoomType.capacity?.maxAdults ?? unavailable,
      },
      {
        label: lang === "ar" ? "الحد الأقصى للأطفال" : "Max Children",
        value: currentRoomType.capacity?.maxChildren ?? unavailable,
      },
      {
        label: lang === "ar" ? "إجمالي السعة" : "Total Occupancy",
        value: currentRoomType.totalOccupancy ?? unavailable,
      },
      {
        label: lang === "ar" ? "المساحة (م²)" : "Size (m²)",
        value: currentRoomType.size ?? unavailable,
      },
      {
        label: lang === "ar" ? "نوع السرير" : "Bed Type",
        value: currentRoomType.bedType ?? unavailable,
      },
      {
        label: lang === "ar" ? "إجمالي الغرف" : "Total Rooms",
        value: currentRoomType.totalRooms ?? unavailable,
      },
      {
        label: lang === "ar" ? "المرافق" : "Amenities",
        value: currentRoomType.amenities?.length
          ? currentRoomType.amenities.join("، ")
          : noAmenities,
      },
      {
        label: lang === "ar" ? "السعر الأساسي" : "Base Price",
        value:
          currentRoomType.pricing?.basePrice != null
            ? `${currentRoomType.pricing.basePrice} ${
                currentRoomType.pricing.currency || "SAR"
              }`
            : unavailable,
      },
      {
        label: lang === "ar" ? "العملة" : "Currency",
        value: currentRoomType.pricing?.currency ?? "SAR",
      },
      {
        label: lang === "ar" ? "نسبة الخصم (%)" : "Discount (%)",
        value:
          currentRoomType.pricing?.discountPercent != null
            ? `${currentRoomType.pricing.discountPercent}%`
            : "0%",
      },
      {
        label: lang === "ar" ? "السعر النهائي" : "Final Price",
        value:
          currentRoomType.pricing?.finalPrice != null
            ? `${currentRoomType.pricing.finalPrice} ${
                currentRoomType.pricing.currency || "SAR"
              }`
            : notCalculated,
      },
      ...(currentRoomType.pricing?.pricingPeriods?.length
        ? currentRoomType.pricing.pricingPeriods.map((period, index) => ({
            label:
              lang === "ar"
                ? `فترة تسعير ${index + 1}: ${period.nameAr}`
                : `Pricing Period ${index + 1}: ${period.nameEn}`,
            value: `${period.price} ${
              currentRoomType.pricing.currency || "SAR"
            } (${period.periodType})`,
          }))
        : []),
      {
        label: lang === "ar" ? "خطة الوجبات" : "Meal Plan",
        value:
          lang === "ar"
            ? {
                room_only: "غرفة فقط",
                breakfast: "إفطار فقط",
                half_board: "نصف إقامة",
                full_board: "إقامة كاملة",
                all_inclusive: "شامل الكل",
              }[currentRoomType.mealPlan] || unavailable
            : currentRoomType.mealPlan || unavailable,
      },
      {
        label: lang === "ar" ? "الحالة" : "Status",
        value:
          lang === "ar"
            ? currentRoomType.isActive
              ? "نشط"
              : "غير نشط"
            : currentRoomType.isActive
              ? "Active"
              : "Inactive",
      },
      {
        label: lang === "ar" ? "تاريخ الإنشاء" : "Created At",
        value: currentRoomType.createdAt
          ? new Date(currentRoomType.createdAt).toLocaleString(dateLocale)
          : unavailable,
      },
      {
        label: lang === "ar" ? "تاريخ التحديث" : "Updated At",
        value: currentRoomType.updatedAt
          ? new Date(currentRoomType.updatedAt).toLocaleString(dateLocale)
          : unavailable,
      },
      {
        label: lang === "ar" ? "تم الإنشاء بواسطة" : "Created By",
        value:
          currentRoomType.createdBy?.name ||
          currentRoomType.createdBy?.email ||
          unknown,
      },
      {
        label: lang === "ar" ? "آخر تعديل بواسطة" : "Last Modified By",
        value:
          currentRoomType.updatedBy?.name ||
          currentRoomType.updatedBy?.email ||
          unknown,
      },
    ];
  }, [currentRoomType, lang]);

  return (
    <div className="container-fluid py-2">
      <PageHeader
        titleAr="إدارة أنواع الغرف"
        titleEn="Room Types Management"
        subtitleAr="إدارة لانواع الغرف، المرافق، أنواع الغرف والسياسات"
        subtitleEn="Full management of Room Type , facilities, room types and policies"
        actions={
          <AdminPageActions>
            <ActionButton
              size="md"
              action="add"
              label={lang === "ar" ? "إضافة نوع غرفة" : "Add Room Type"}
              onClick={openCreateModal}
            />
            <Link to="/admin/hotels">
              <ActionButton
                size="md"
                action="manage"
                label={lang === "ar" ? "إدارة الفنادق" : "Manage Hotels"}
              />
            </Link>
            <ExportTableButtons
              data={roomTypesList}
              columns={columns}
              lang={lang}
              fileName="RoomType List"
              title={lang === "ar" ? "قائمة الغرف" : "RoomType List"}
            />
          </AdminPageActions>
        }
      />
      <LoadingOverlay show={loading} />
      <ErrorOverlay show={Boolean(error)} message={error} />

      <EntityFilter
        filters={filters}
        setFilters={setFilters}
        config={filterConfig}
      />
      <UniversalFormModal
        show={showModal}
        onHide={closeForm}
        onSave={(data) =>
          handleSave(data, {
            formMode,
            currentItem: currentRoomType,
          })
        }
        config={formConfig}
        initialData={currentRoomType}
        titleAr={formMode === "edit" ? "تعديل نوع الغرفة" : "إضافة نوع غرفة جديد"}
        titleEn={formMode === "edit" ? "Edit Room Type" : "Add Room Type"}
        errors={formErrors}
        loading={loadingSave}
      />

      <EntityDetailsModal
        show={showDetails}
        onHide={closeDetails}
        title={lang === "ar" ? "تفاصيل نوع الغرفة" : "Room Type Details"}
        images={currentRoomType?.images || []}
        fields={detailsFields}
      />

      <UniversalTable
        columns={columns}
        data={roomTypesList}
        lang={lang}
        emptyMessage={lang === "ar" ? "لا توجد بيانات" : "No data found"}
      />
      <PaginationComponent
        total={pagination.total}
        page={pagination.page}
        limit={pagination.limit}
        totalPages={pagination.totalPages}
        onPageChange={(newPage) => dispatch(setPage(newPage))}
        onLimitChange={(newLimit) => dispatch(setLimit(newLimit))}
      />

      <ConfirmDialog
        show={deleteModal.show}
        onHide={closeDelete}
        onConfirm={() => handleDelete(deleteModal.id)}
        title={lang === "ar" ? "حذف نوع الغرفة؟" : "Delete Room Type?"}
        message={
          <span>
            {lang === "ar"
              ? `هل أنت متأكد من حذف نوع الغرفة: `
              : `Are you sure you want to delete the room type: `}
            <strong>{deleteModal.name}</strong>
            <br />
            <small className="text-danger">
              {lang === "ar"
                ? "لا يمكن استرجاعه بعد الحذف!"
                : "This action cannot be undone!"}
            </small>
          </span>
        }
        confirmText={lang === "ar" ? "نعم، احذف" : "Yes, Delete"}
        cancelText={lang === "ar" ? "إلغاء" : "Cancel"}
        variant="delete"
      />
    </div>
  );
}
