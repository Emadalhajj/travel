import { useCallback, useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import {
  fetchHotels,
  createHotel,
  updateHotel,
  deleteHotel,
  setPaginationLimit,
  setPaginationPage,
  selectHotelItems,
  selectHotelPagination,
  selectHotelListLoading,
  selectHotelError,
} from "../../../redux/hotels/hotelSlice";

import { toast } from "react-toastify";

import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { formatImagePath } from "../../../Utils/imageUtils";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import EntityDetailsModal from "../../../Components/common/cards/EntityDetailsModal";
import PageHeader from "../../../Components/layout/PageHeader";
import EntityFilter from "../../../Components/common/EntityFilter";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import { hotelFormConfig } from "../../../Components/common/ModalForms/hotel/hotelFormConfig";

import UniversalCardsContainer from "../../../Components/common/cards/UniversalCardsContainer";
import { getGoogleMapsUrl } from "../../../Components/shared/accommodation/HotelMap";
import { normalizeForForm } from "../../../Utils/formData/normalize";
import { createHandleSave } from "../../../Utils/formData/createHandleSave";
import { createHandleDelete } from "../../../Utils/formData/createHandleDelete";
import PaginationComponent from "../../../Components/common/Pagination";
import { buildQuery } from "../../../Utils/buildQuery";
import useAdminEntityCrudState from "../../../hooks/admin/useAdminEntityCrudState";
import AdminPageActions from "../../../Components/layout/AdminPageActions";

const INITIAL_FILTERS = {
  hotelType: "",
  country: "",
  city: "",
  search: "",
  isActive: "",
};

const HOTEL_TYPE_OPTIONS = [
  { value: "hotel", labelAr: "فندق", labelEn: "Hotel" },
  { value: "resort", labelAr: "منتجع", labelEn: "Resort" },
  { value: "apartment", labelAr: "شقق", labelEn: "Apartment" },
  { value: "hostel", labelAr: "هوستل", labelEn: "Hostel" },
  { value: "villa", labelAr: "فيلا", labelEn: "Villa" },
];

const ACTIVE_STATUS_OPTIONS = [
  { value: "true", labelAr: "نشط", labelEn: "Active" },
  { value: "false", labelAr: "غير نشط", labelEn: "Inactive" },
];

const prepareHotelClone = (hotel, normalized) => ({
  ...normalized,
  _id: null,
  nameAr: `${hotel.nameAr} (نسخة)`,
  nameEn: `${hotel.nameEn} (Copy)`,
});

export default function AdminHotelList() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";

  const hotels = useSelector(selectHotelItems);
  const pagination = useSelector(selectHotelPagination);
  const loading = useSelector(selectHotelListLoading);
  const error = useSelector(selectHotelError);

  const [filters, setFilters] = useState(INITIAL_FILTERS);

  const formConfig = useMemo(() => hotelFormConfig(), []);
  const prepareForForm = useCallback(
    (hotel) => normalizeForForm(hotel, formConfig),
    [formConfig],
  );

  const {
    showModal,
    showDetails,
    currentItem: currentHotel,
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
    prepareForForm,
    prepareClone: prepareHotelClone,
  });

  const listQuery = useMemo(
    () =>
      buildQuery(filters, { page: pagination.page, limit: pagination.limit }),
    [filters, pagination.page, pagination.limit],
  );
  const filterConfig = useMemo(() => {
    const countriesMap = new Map();
    const citiesMap = new Map();

    hotels.forEach((hotel) => {
      const countryEn = hotel.location?.country?.en;
      const countryAr = hotel.location?.country?.ar;

      const cityEn = hotel.location?.city?.en;
      const cityAr = hotel.location?.city?.ar;

      if (countryEn && countryAr) {
        countriesMap.set(countryEn, countryAr);
      }

      if (cityEn && cityAr) {
        citiesMap.set(cityEn, cityAr);
      }
    });

    return {
      search: {
        type: "text",
        col: 3,
        placeholder:
          lang === "ar" ? "ابحث باسم الفندق" : "Search by hotel name",
      },

      hotelType: {
        type: "select",
        col: 2,
        placeholder: lang === "ar" ? "اختر النوع" : "Select Type",

        options: HOTEL_TYPE_OPTIONS,
      },

      country: {
        type: "select",
        col: 2,
        placeholder: lang === "ar" ? "اختر الدولة" : "Select Country",

        options: Array.from(countriesMap).map(([en, ar]) => ({
          value: en,
          labelAr: ar,
          labelEn: en,
        })),
      },

      city: {
        type: "select",
        col: 2,
        placeholder: lang === "ar" ? "اختر المدينة" : "Select City",

        options: Array.from(citiesMap).map(([en, ar]) => ({
          value: en,
          labelAr: ar,
          labelEn: en,
        })),
      },

      isActive: {
        type: "select",
        col: 2,
        placeholder: lang === "ar" ? "الحالة" : "Status",

        options: ACTIVE_STATUS_OPTIONS,
      },
    };
  }, [hotels, lang]);

  const detailsFields = useMemo(() => {
    if (!currentHotel) {
      return [];
    }

    const isArabic = lang === "ar";
    const cancellationDays = currentHotel.policies?.cancellationDays;
    const cancellationPolicy =
      cancellationDays === 0
        ? isArabic
          ? "إلغاء مجاني"
          : "Free Cancellation"
        : typeof cancellationDays === "number"
          ? `${cancellationDays} ${
              isArabic ? "أيام قبل الوصول" : "days before arrival"
            }`
          : isArabic
            ? "غير محددة"
            : "Not specified";

    return [
      {
        label: isArabic ? "الاسم" : "Name",
        value: isArabic ? currentHotel.nameAr : currentHotel.nameEn,
      },
      {
        label: isArabic ? "الوصف" : "Description",
        value: isArabic
          ? currentHotel.descriptionAr
          : currentHotel.descriptionEn,
      },
      {
        label: isArabic ? "العنوان" : "Address",
        value: isArabic
          ? currentHotel.location?.address?.ar
          : currentHotel.location?.address?.en,
      },
      {
        label: isArabic ? "البريد الإلكتروني" : "Email",
        value: currentHotel.contact?.email || "",
      },
      {
        label: isArabic ? "رقم الهاتف" : "Phone Number",
        value: currentHotel.contact?.phone || "",
      },
      {
        label: isArabic ? "سياسة الإلغاء" : "Cancellation Policy",
        value: cancellationPolicy,
      },
      {
        label: isArabic ? "النوع" : "Type",
        value: currentHotel.hotelType?.toUpperCase() || "",
      },
      {
        label: isArabic ? "عدد النجوم" : "Stars",
        value: currentHotel.stars || "",
      },
      {
        label: isArabic ? "الدولة" : "Country",
        value: isArabic
          ? currentHotel.location?.country?.ar
          : currentHotel.location?.country?.en,
      },
      {
        label: isArabic ? "المدينة" : "City",
        value: isArabic
          ? currentHotel.location?.city?.ar
          : currentHotel.location?.city?.en,
      },
      {
        label: isArabic ? "المرافق" : "Facilities",
        value: Array.isArray(currentHotel.facilities)
          ? currentHotel.facilities
              .map((facility) =>
                typeof facility === "object"
                  ? facility?.[isArabic ? "nameAr" : "nameEn"] ||
                    facility?.nameAr ||
                    facility?.nameEn ||
                    ""
                  : facility,
              )
              .filter(Boolean)
              .join(isArabic ? "، " : " • ")
          : currentHotel.facilities || "",
      },
      {
        label: isArabic ? "أنواع الغرف" : "Room Types",
        value: Array.isArray(currentHotel.roomTypes)
          ? currentHotel.roomTypes
              .map((roomType) => (isArabic ? roomType.nameAr : roomType.nameEn))
              .filter(Boolean)
              .join(", ")
          : "",
      },
      {
        label: isArabic ? "تاريخ الإنشاء" : "Created At",
        value: currentHotel.createdAt
          ? new Date(currentHotel.createdAt).toLocaleDateString(lang)
          : "",
      },
      {
        label: isArabic ? "المرفقات" : "Attachments",
        value: currentHotel.attachments,
        type: "attachments",
        col: "col-md-12",
      },
    ];
  }, [currentHotel, lang]);

  useEffect(() => {
    dispatch(fetchHotels(listQuery));
  }, [dispatch, listQuery]);

  const handleSave = createHandleSave({
    dispatch,
    createAction: createHotel,
    updateAction: updateHotel,
    fetchAction: () => fetchHotels(listQuery),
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
    deleteAction: deleteHotel,
    refreshAction: () => fetchHotels(listQuery),
    toast,
    lang,
    closeDelete,
    successMessageAr: "تم الحذف بنجاح",
    successMessageEn: "Deleted successfully",
  });

  return (
    <div className="container-fluid">
      <PageHeader
        titleAr="إدارة الفنادق"
        titleEn="Hotels Management"
        subtitleAr="إدارة كاملة للفنادق، المرافق، أنواع الغرف والسياسات"
        subtitleEn="Full management of hotels, facilities, room types and policies"
        actions={
          <AdminPageActions>
            <ActionButton
              size="md"
              action="add"
              label={lang === "ar" ? "إضافة سكن جديد" : "Add New Accommodation"}
              onClick={openCreateModal}
            />
            <Link to="/admin/room-types">
              <ActionButton
                size="md"
                action="manage"
                label={
                  lang === "ar" ? "إدارة أنواع الغرف" : "Manage Room Types"
                }
              />
            </Link>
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
          handleSave(data, { formMode, currentItem: currentHotel })
        }
        config={formConfig}
        initialData={currentHotel}
        titleAr={formMode === "edit" ? "تعديل الفندق" : "إضافة فندق جديد"}
        titleEn={formMode === "edit" ? "Edit Hotel" : "Add New Hotel"}
        errors={formErrors}
        loading={loadingSave}
      />
      <EntityDetailsModal
        show={showDetails}
        onHide={closeDetails}
        title={
          currentHotel
            ? lang === "ar"
              ? currentHotel.nameAr
              : currentHotel.nameEn
            : ""
        }
        images={currentHotel?.images || []}
        fields={detailsFields}
      />

      <UniversalCardsContainer
        items={hotels}
        lang={lang}
        emptyMessageAr="لا توجد فنادق مضافة بعد"
        emptyMessageEn="No hotels added yet"
        getImage={(hotel) =>
          hotel.images?.[0] ? formatImagePath(hotel.images[0]) : null
        }
        getTitle={(hotel) => (lang === "ar" ? hotel.nameAr : hotel.nameEn)}
        getSubtitle={(hotel) =>
          lang === "ar" ? hotel.descriptionAr : hotel.descriptionEn
        }
        getBadges={(hotel) =>
          [
            hotel.hotelType && {
              key: "type",
              label: hotel.hotelType.toUpperCase(),
            },

            hotel.stars && {
              key: "stars",
              label: `${hotel.stars} ★`,
            },
          ].filter(Boolean)
        }
        getMeta={(hotel) =>
          [
            {
              key: "country",
              label:
                lang === "ar"
                  ? hotel.location?.country?.ar
                  : hotel.location?.country?.en,
            },

            {
              key: "city",
              label:
                lang === "ar"
                  ? hotel.location?.city?.ar
                  : hotel.location?.city?.en,
            },
          ].filter((item) => item.label)
        }
        getIsActive={(hotel) => hotel.isActive ?? true}
        showViewLabel={false}
        onView={openDetails}
        onMap={(hotel) => getGoogleMapsUrl(hotel.location?.coordinates)}
        mapLabel={lang === "ar" ? "الموقع " : "location"}
        onEdit={openEditModal}
        onDelete={(hotel) =>
          openDelete(hotel, lang === "ar" ? hotel.nameAr : hotel.nameEn)
        }
        onDuplicate={openCloneModal}
        onNavigate={(hotel) => navigate(`/admin/hotel/${hotel._id}/rooms`)}
        clickable
      />
      <PaginationComponent
        total={pagination.total}
        page={pagination.page}
        limit={pagination.limit}
        totalPages={pagination.totalPages}
        onPageChange={(newPage) => dispatch(setPaginationPage(newPage))}
        onLimitChange={(newLimit) => {
          dispatch(setPaginationLimit(newLimit));
          dispatch(setPaginationPage(1));
        }}
      />

      <ConfirmDialog
        show={deleteModal.show}
        onHide={closeDelete}
        onConfirm={() => handleDelete(deleteModal.id)}
        title={lang === "ar" ? "حذف الفندق؟" : "Delete Hotel?"}
        message={
          <span>
            {lang === "ar"
              ? "هل أنت متأكد من حذف الفندق:"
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
