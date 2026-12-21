import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import {
  fetchRoomByHotelId,
  createRoomType,
  updateRoomType,
  deleteRoomType,
  toggleRoomTypeActiveStatus,
  setPage,
  setLimit,
  selectRoomTypeItems,
  selectRoomTypePagination,
  selectRoomTypeListLoading,
  selectRoomTypeError,
} from "../../../redux/hotels/roomtypeSlice";

import { toast } from "react-toastify";
import { useTranslation } from "react-i18next";

import { formatImagePath } from "../../../Utils/imageUtils";
import { normalizeForForm } from "../../../Utils/formData/normalize";
import { createHandleSave } from "../../../Utils/formData/createHandleSave";
import { createHandleDelete } from "../../../Utils/formData/createHandleDelete";

import PageHeader from "../../../Components/layout/PageHeader";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import EntityFilter from "../../../Components/common/EntityFilter";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import EntityDetailsModal from "../../../Components/common/cards/EntityDetailsModal";
import UniversalCardsContainer from "../../../Components/common/cards/UniversalCardsContainer";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import PaginationComponent from "../../../Components/common/Pagination";

import {
  BED_TYPE_OPTIONS,
  roomTypeFormConfig,
} from "../../../Components/common/ModalForms/hotel/roomTypeFormConfig";
import AdminPageActions from "../../../Components/layout/AdminPageActions";
import useAdminLookups from "../../../hooks/admin/useAdminLookups";
import useAdminEntityCrudState from "../../../hooks/admin/useAdminEntityCrudState";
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
  nameAr: `${roomType.nameAr || ""} (نسخة)`,
  nameEn: `${roomType.nameEn || roomType.nameAr || ""} (Copy)`,
});

export default function AdminHotelRooms() {
  const { hotelId } = useParams(); // ← يأخذ من URL: /admin/hotel/123/rooms
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";

  const rooms = useSelector(selectRoomTypeItems);
  const pagination = useSelector(selectRoomTypePagination);
  const loading = useSelector(selectRoomTypeListLoading);
  const error = useSelector(selectRoomTypeError);

  const { lookups, loadHotel } = useAdminLookups();
  const [createdRoomForInventory, setCreatedRoomForInventory] = useState(null);
  const populatedHotel = rooms.find(
    (room) => typeof room.hotel === "object",
  )?.hotel;
  const hotels = useMemo(
    () =>
      populatedHotel
        ? [populatedHotel]
        : lookups[`hotel:${hotelId}`] || EMPTY_LOOKUP,
    [hotelId, lookups, populatedHotel],
  );

  const [filters, setFilters] = useState(INITIAL_FILTERS);

  const formConfig = useMemo(() => roomTypeFormConfig(hotels), [hotels]);

  const prepareRoomTypeForForm = useCallback(
    (room) => ({
      ...normalizeForForm(room, formConfig),
      hotel: typeof room.hotel === "object" ? room.hotel?._id : room.hotel,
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
    prepareForForm: prepareRoomTypeForForm,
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
        placeholder: lang === "ar" ? "اختر نوع السرير" : "Select Bed Type",
        options: BED_TYPE_OPTIONS,
      },
      sort: {
        type: "select",
        col: 3,
        showAllOption: false,
        placeholder: lang === "ar" ? "ترتيب" : "Sort",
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

  useEffect(() => {
    if (!hotelId) return;

    dispatch(fetchRoomByHotelId({ id: hotelId, params: filters }));
  }, [hotelId, dispatch, filters]);

  useEffect(() => {
    if (
      hotelId &&
      !populatedHotel &&
      !loading &&
      !lookups[`hotel:${hotelId}`]
    ) {
      loadHotel(hotelId);
    }
  }, [hotelId, populatedHotel, loading, loadHotel, lookups]);

  const openCreateModal = () => openCreateBase({ hotel: hotelId });
  const openInventoryForRoom = (room) => {
    navigate("/admin/inventory", {
      state: {
        inventoryPrefill: {
          roomTypeId: room._id,
          hotelId,
          roomName: lang === "ar" ? room.nameAr : room.nameEn,
        },
      },
    });
  };

  const handleSave = createHandleSave({
    dispatch,
    createAction: createRoomType,
    updateAction: updateRoomType,
    fetchAction: () => fetchRoomByHotelId({ id: hotelId, params: filters }),
    getId: (item) => item._id,
    formConfig,
    toast,
    lang,
    closeModal: closeForm,
    resetItem: resetForm,
    setLoading: setLoadingSave,
    setFormErrors,
    onSuccess: (room) => {
      if (formMode !== "edit") setCreatedRoomForInventory(room);
    },
  });

  const handleDelete = createHandleDelete({
    dispatch,
    deleteAction: deleteRoomType,
    refreshAction: () => fetchRoomByHotelId({ id: hotelId, params: filters }),
    toast,
    lang,
    closeDelete,
  });

  const hotel =
    rooms?.[0]?.hotel || hotels.find((item) => item._id === hotelId) || null;

  const filteredRooms = useMemo(() => {
    const searchValue = filters.search?.trim().toLowerCase() || "";

    return rooms
      .filter((room) => {
        const matchSearch = searchValue
          ? [room.nameAr, room.nameEn, room.descriptionAr, room.descriptionEn]
              .filter(Boolean)
              .some((field) => field.toLowerCase().includes(searchValue))
          : true;

        const matchBedType = filters.bedType
          ? room.bedType === filters.bedType
          : true;

        const matchActive = filters.isActive
          ? String(room.isActive) === filters.isActive
          : true;

        return matchSearch && matchBedType && matchActive;
      })
      .sort((a, b) => {
        if (!filters.sort) return 0;
        const [field, order] = filters.sort.split("_");
        const aValue =
          field === "pricing.basePrice" ? a.pricing?.basePrice : a[field];
        const bValue =
          field === "pricing.basePrice" ? b.pricing?.basePrice : b[field];

        if (aValue == null || bValue == null) return 0;
        if (order === "asc")
          return aValue > bValue ? 1 : aValue < bValue ? -1 : 0;
        return aValue < bValue ? 1 : aValue > bValue ? -1 : 0;
      });
  }, [rooms, filters]);

  const totalFilteredRooms = filteredRooms.length;
  const totalFilteredPages = Math.max(
    1,
    Math.ceil(totalFilteredRooms / pagination.limit),
  );

  const currentRooms = useMemo(() => {
    const start = (pagination.page - 1) * pagination.limit;
    return filteredRooms.slice(start, start + pagination.limit);
  }, [filteredRooms, pagination.page, pagination.limit]);

  const detailsFields = useMemo(() => {
    if (!currentRoomType) return [];

    const room = currentRoomType;
    const unavailable = lang === "ar" ? "غير متوفر" : "Not available";

    return [
      {
        label: lang === "ar" ? "الاسم (عربي)" : "Name (Arabic)",
        value: room.nameAr || unavailable,
      },
      {
        label: lang === "ar" ? "الاسم (إنجليزي)" : "Name (English)",
        value: room.nameEn || unavailable,
      },
      {
        label: lang === "ar" ? "الوصف" : "Description",
        value:
          (lang === "ar" ? room.descriptionAr : room.descriptionEn) ||
          unavailable,
        col: "col-12",
      },
      {
        label: lang === "ar" ? "السعر الأساسي" : "Base Price",
        value:
          room.pricing?.basePrice != null
            ? `${room.pricing.basePrice} ${room.pricing.currency || "SAR"}`
            : unavailable,
      },
      {
        label: lang === "ar" ? "سعر نهاية الأسبوع" : "Weekend Price",
        value:
          room.pricing?.weekendPrice != null
            ? `${room.pricing.weekendPrice} ${room.pricing.currency || "SAR"}`
            : unavailable,
      },
      {
        label: lang === "ar" ? "نسبة الخصم" : "Discount",
        value:
          room.pricing?.discountPercent != null
            ? `${room.pricing.discountPercent}%`
            : unavailable,
      },
      {
        label: lang === "ar" ? "السعة" : "Capacity",
        value: `${room?.capacity?.maxAdults || 0} بالغين + ${room?.capacity?.maxChildren || 0} أطفال`,
      },
      {
        label: lang === "ar" ? "إجمالي السعة" : "Total Occupancy",
        value:
          room.totalOccupancy ?? room.capacity?.maxOccupancy ?? unavailable,
      },
      {
        label: lang === "ar" ? "نوع السرير" : "Bed Type",
        value: room.bedType || unavailable,
      },
      {
        label: lang === "ar" ? "المساحة" : "Size",
        value: room.size != null ? `${room.size} m²` : unavailable,
      },
      {
        label: lang === "ar" ? "إجمالي الغرف" : "Total Rooms",
        value: room.totalRooms ?? unavailable,
      },
      {
        label: lang === "ar" ? "المرافق" : "Amenities",
        value:
          Array.isArray(room.amenities) && room.amenities.length
            ? room.amenities
                .map((amenity) =>
                  typeof amenity === "object"
                    ? amenity?.[lang === "ar" ? "nameAr" : "nameEn"] ||
                      amenity?.nameAr ||
                      amenity?.nameEn ||
                      ""
                    : amenity,
                )
                .filter(Boolean)
                .join(lang === "ar" ? "، " : " • ")
            : unavailable,
      },
      {
        label: lang === "ar" ? "خطة الوجبات" : "Meal Plan",
        value: room.mealPlan || unavailable,
      },
      {
        label: lang === "ar" ? "الحالة" : "Status",
        value: room?.isActive
          ? lang === "ar"
            ? "نشط"
            : "Active"
          : lang === "ar"
            ? "غير نشط"
            : "Inactive",
      },
      {
        label: lang === "ar" ? "الفندق" : "Hotel",
        value:
          (lang === "ar" ? room.hotel?.nameAr : room.hotel?.nameEn) ||
          unavailable,
      },
      {
        label: lang === "ar" ? "تاريخ الإنشاء" : "Created At",
        value: room?.createdAt
          ? new Date(room.createdAt).toLocaleDateString("en-GB")
          : unavailable,
      },
      {
        label: lang === "ar" ? "تم الإنشاء بواسطة" : "Created By",
        value: room?.createdBy
          ? lang === "ar"
            ? room.createdBy.nameAr
            : room.createdBy.nameEn
          : unavailable,
      },
      {
        label: lang === "ar" ? "تاريخ التحديث" : "Updated At",
        value: room?.updatedAt
          ? new Date(room.updatedAt).toLocaleDateString("en-GB")
          : unavailable,
      },
      {
        label: lang === "ar" ? "تم التحديث بواسطة" : "Updated By",
        value: room?.updatedBy
          ? lang === "ar"
            ? room.updatedBy.nameAr
            : room.updatedBy.nameEn
          : unavailable,
      },
    ];
  }, [currentRoomType, lang]);

  return (
    <div className="container-fluid py-2">
      <PageHeader
        titleAr="أنواع الغرف"
        titleEn="Room Types"
        subtitleAr={
          hotel
            ? `إدارة أنواع الغرف في فندق ${hotel.nameAr}`
            : "إدارة أنواع الغرف"
        }
        subtitleEn={
          hotel
            ? `Manage Room Types in ${hotel.nameEn} Hotel`
            : "Manage Room Types"
        }
        actions={
          <AdminPageActions>
            <ActionButton
              size="md"
              action="add"
              label={lang === "ar" ? "إضافة نوع غرفة" : "Add Room Type"}
              onClick={openCreateModal}
            />
            <ActionButton
              size="md"
              action="back"
              label={lang === "ar" ? "العودة للفنادق" : "Back to Hotels"}
              onClick={() => navigate("/admin/hotels")}
            />
          </AdminPageActions>
        }
      />

      <LoadingOverlay show={loading} />
      <ErrorOverlay show={Boolean(error)} message={error} />

      {createdRoomForInventory && (
        <div
          className="mb-3 d-flex flex-wrap align-items-center justify-content-between gap-2 rounded border border-info bg-info-subtle p-3"
          role="status"
        >
          <span>
            {lang === "ar"
              ? "تم حفظ الغرفة. أضف مخزون الفترة لتظهر في التوفر العام."
              : "Room saved. Add period inventory before it can appear in public availability."}
          </span>
          <ActionButton
            action="add"
            showLabel
            label={lang === "ar" ? "إضافة مخزون الغرفة" : "Add room inventory"}
            onClick={() => openInventoryForRoom(createdRoomForInventory)}
          />
        </div>
      )}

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
        titleAr={
          formMode === "edit"
            ? lang === "ar"
              ? "تعديل نوع الغرفة"
              : "Edit Room Type"
            : lang === "ar"
              ? "إضافة نوع غرفة جديد"
              : "Add New Room Type"
        }
        titleEn={formMode === "edit" ? "Edit Room Type" : "Add New Room Type"}
        errors={formErrors}
        loading={loadingSave}
      />

      <EntityDetailsModal
        show={showDetails}
        onHide={closeDetails}
        title={
          currentRoomType
            ? lang === "ar"
              ? currentRoomType.nameAr
              : currentRoomType.nameEn
            : ""
        }
        images={currentRoomType?.images || []}
        fields={detailsFields}
      />

      <UniversalCardsContainer
        items={currentRooms}
        lang={lang}
        emptyMessageAr="لا توجد غرف مضافة لهذا الفندق"
        emptyMessageEn="No rooms added for this hotel"
        getImage={(room) =>
          room.images?.[0] ? formatImagePath(room.images[0]) : null
        }
        getTitle={(room) => (lang === "ar" ? room.nameAr : room.nameEn)}
        getSubtitle={(room) =>
          lang === "ar" ? room.descriptionAr : room.descriptionEn
        }
        metaStyle="tiles"
        getMeta={(room) => [
          {
            key: "hotel",
            label: `${lang === "ar" ? "الفندق" : "Hotel"}: ${(lang === "ar" ? room.hotel?.nameAr || hotel?.nameAr : room.hotel?.nameEn || hotel?.nameEn) || "-"}`,
          },
          {
            key: "room-type",
            label: `${lang === "ar" ? "نوع السرير" : "Bed type"}: ${BED_TYPE_OPTIONS.find((option) => option.value === room.bedType)?.[lang === "ar" ? "labelAr" : "labelEn"] || room.bedType || "-"}`,
          },
          {
            key: "size",
            label: `${lang === "ar" ? "المساحة" : "Size"}: ${room.size ? `${room.size} ${lang === "ar" ? "م²" : "m²"}` : "-"}`,
          },
          {
            key: "capacity",
            label: ` ${lang === "ar" ?  " البالغون" : "Adults "} : ${room.capacity?.maxAdults || 0} | ${lang === "ar" ? "الأطفال" : "Children"} : ${room.capacity?.maxChildren || 0}`,
          },
          {
            key: "rooms",
            label: `${lang === "ar" ? "عدد الغرف" : "Rooms"}: ${room.totalRooms || 0}`,
          },
          {
            key: "price",
            label: `${lang === "ar" ? "السعر" : "Price"}: ${room.pricing?.basePrice ?? "-"} ${room.pricing?.currency || "SAR"}`,
          },
        ]}
        getDiscountPercent={(room) => room.pricing?.discountPercent || 0}
        getSecondaryAction={(room) => (
          <ActionButton
            action="add"
            showLabel
            label={lang === "ar" ? "المخزون" : "Inventory"}
            onClick={() => openInventoryForRoom(room)}
          />
        )}
        showViewLabel={false}
        onView={openDetails}
        onEdit={openEditModal}
        onDelete={(room) =>
          openDelete(room, lang === "ar" ? room.nameAr : room.nameEn)
        }
        onDuplicate={openCloneModal}
        onToggleStatus={(room) =>
          dispatch(toggleRoomTypeActiveStatus(room._id))
        }
      />
      <PaginationComponent
        total={totalFilteredRooms}
        page={pagination.page}
        limit={pagination.limit}
        totalPages={totalFilteredPages}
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
              ? "هل أنت متأكد من حذف:"
              : "Are you sure you want to delete:"}{" "}
            <strong>{deleteModal.name}</strong>؟
            <br />
            <small className="text-danger">
              {lang === "ar"
                ? "هذا الإجراء لا يمكن التراجع عنه!"
                : "This action cannot be undone!"}
            </small>
          </span>
        }
        confirmText={lang === "ar" ? "نعم، احذف" : "Yes, Delete"}
        cancelText={lang === "ar" ? "إلغاء" : "Cancel"}
        variant="danger"
      />
    </div>
  );
}
