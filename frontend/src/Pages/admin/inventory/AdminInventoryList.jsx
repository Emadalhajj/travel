import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import { toast } from "react-toastify";
import { useTranslation } from "react-i18next";

import {
  upsertInventoryPeriod,
  updateInventory,
  deleteInventoryPeriod,
  setPage,
  setLimit,
  fetchInventoryPeriods,
  selectInventoryItems,
  selectInventoryPagination,
  selectInventoryListLoading,
  selectInventoryError,
} from "../../../redux/inventory/inventorySlice";
import {
  INVENTORY_TYPE_OPTIONS,
  inventoryFormConfig,
  getProductOptionLabel,
} from "../../../Components/common/ModalForms/inventory/inventoryFormConfig";
import { buildQuery } from "../../../Utils/buildQuery";
import { normalizeForForm } from "../../../Utils/formData/normalize";
import { extractFieldErrors } from "../../../Utils/formData/extractFieldErrors";
import { handleApiError } from "../../../Utils/handleApiError";
import { formatDate } from "../../../Utils/dateUtils";
import useAdminEntityCrudState from "../../../hooks/admin/useAdminEntityCrudState";
import PageHeader from "../../../Components/layout/PageHeader";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import EntityFilter from "../../../Components/common/EntityFilter";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import PaginationComponent from "../../../Components/common/Pagination";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import AdminPageActions from "../../../Components/layout/AdminPageActions";
import useAdminLookups from "../../../hooks/admin/useAdminLookups";
import { apiGetInventory } from "../../../services/api/admin/inventory";

const INITIAL_INVENTORY = {
  inventoryType: "roomType",
  itemId: "",
  date: "",
  startDate: "",
  endDate: "",
  total: 1,
  blocked: 0,
  notes: "",
  isActive: true,
};
const INITIAL_FILTERS = { search: "", inventoryType: "", startDate: "", endDate: "" };
const prepareInventoryForForm = (item, formConfig) => ({
  ...normalizeForForm(item, formConfig),
  itemId: item?.itemId?._id || item?.itemId?.id || item?.itemId || "",
  date:
    item?.inventoryType === "tripDeparture"
      ? item?.date || item?.startDate || ""
      : "",
});

export default function AdminInventoryList() {
  const dispatch = useDispatch();
  const location = useLocation();
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  // Lookup lists from Redux state
  const roomTypesList = useSelector((state) => state.roomTypes.roomTypesList || []);
 const tripList = useSelector((state) => state.trip.tripList || []);
const transportList = useSelector((state) => state.transport.transportList || []);
const vehicleRentalsList = useSelector((state) => state.vehicleRentals.vehicleRentalsList || []);
const extraServicesList = useSelector((state) => state.extraServices.extraServicesList || []);
const visasList = useSelector((state) => state.visas.list || []);

  const lang = i18n.language || "ar";
  const isArabic = lang === "ar";
  const inventoryList = useSelector(selectInventoryItems);
  const pagination = useSelector(selectInventoryPagination);
  const loading = useSelector(selectInventoryListLoading);
  const error = useSelector(selectInventoryError);
  const { lookups, loadLookup } = useAdminLookups();
  const inventoryPrefillHandledRef = useRef("");
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [activeInventoryType, setActiveInventoryType] = useState(
    INITIAL_INVENTORY.inventoryType,
  );
  const crud = useAdminEntityCrudState();
  const {
    showModal,
    currentItem,
    formMode,
    formErrors,
    loadingSave,
    deleteModal,
    openCreate,
    openEdit,
    openDelete,
    closeForm,
    closeDelete,
    resetForm,
    setFormErrors,
    setLoadingSave,
  } = crud;
  const formConfig = useMemo(
    () =>
      inventoryFormConfig({
        roomTypes: currentItem?.inventoryType === "roomType" && currentItem?.product
          ? [currentItem.product, ...(lookups.roomType || []).filter((room) => String(room._id) !== String(currentItem.product._id))]
          : lookups.roomType || [],
        tripDepartures: lookups.tripDeparture || [],
        transports: lookups.transport || [],
        vehicleRentals: lookups.vehicleRental || [],
        extraServices: lookups.extraService || [],
        visas: lookups.visa || [],
        readOnlyIdentity: formMode === "edit",
      }),
    [formMode, lookups, currentItem],
  );
  const query = useMemo(
    () =>
      buildQuery(filters, { page: pagination.page, limit: pagination.limit }),
    [filters, pagination.page, pagination.limit],
  );
  const refreshInventory = () => fetchInventoryPeriods(query);

  useEffect(() => {
    dispatch(fetchInventoryPeriods(query));
  }, [dispatch, query]);

  useEffect(() => {
    const inventoryTypes = [
      ...new Set(
        inventoryList
          .map((item) => item?.inventoryType)
          .filter(Boolean),
      ),
    ];
    const missingLookups = inventoryTypes.filter((type) => !lookups[type]);

    if (!missingLookups.length) return;

    Promise.all(missingLookups.map((type) => loadLookup(type))).catch((error) => {
      toast.error(handleApiError(error, (message) => message, lang));
    });
  }, [inventoryList, lang, loadLookup, lookups]);

  useEffect(() => {
    const statePrefill = location.state?.inventoryPrefill;
    const queryPrefill = new URLSearchParams(location.search).get("roomTypeId");
    const roomTypeId = statePrefill?.roomTypeId || queryPrefill;
    if (
      !roomTypeId ||
      inventoryPrefillHandledRef.current === String(roomTypeId)
    )
      return;

    inventoryPrefillHandledRef.current = String(roomTypeId);
    const openPrefilledInventory = async () => {
      try {
        await loadLookup("roomType");
        setActiveInventoryType("roomType");
        openCreate({
          ...INITIAL_INVENTORY,
          inventoryType: "roomType",
          itemId: roomTypeId,
        });
        navigate(location.pathname, { replace: true, state: null });
      } catch (error) {
        toast.error(
          isArabic
            ? "تعذر تحميل نوع الغرفة لإضافة المخزون"
            : "Unable to load the room type for inventory",
        );
      }
    };
    openPrefilledInventory();
  }, [
    isArabic,
    loadLookup,
    location.pathname,
    location.search,
    location.state,
    navigate,
    openCreate,
  ]);

  const openCreateWithLookup = async () => {
    await loadLookup(INITIAL_INVENTORY.inventoryType);
    setActiveInventoryType(INITIAL_INVENTORY.inventoryType);
    openCreate(INITIAL_INVENTORY);
  };
  const openEditWithLookup = async (row) => {
    await loadLookup(row.inventoryType);
    setActiveInventoryType(row.inventoryType);
    openEdit({ ...prepareInventoryForForm(row, formConfig), product: typeof row.itemId === "object" ? row.itemId : null });
  };
  const handleInventoryFormChange = useCallback(
    (state) => {
      if (!state?.inventoryType) return;
      setActiveInventoryType(state.inventoryType);
      loadLookup(state.inventoryType).catch((error) => toast.error(handleApiError(error, (message) => message, lang)));
    },
    [loadLookup, lang],
  );

  const handleSave = async (data) => {
    const formState = data?.formState || data;
    try {
      setLoadingSave(true);
      setFormErrors({});

      if (formState.inventoryType === "tripDeparture") {
        const response = await apiGetInventory({
          inventoryType: "tripDeparture",
          itemId: formState.itemId,
          date: formState.date,
          limit: 1,
        });
        const inventory = response.data?.data?.[0];
        if (!inventory?._id) {
          throw new Error(
            isArabic
              ? "لا يوجد سجل مخزون تشغيلي لهذه المغادرة"
              : "No operational inventory record exists for this departure",
          );
        }
        await dispatch(
          updateInventory({
            id: inventory._id,
            data: {
              blocked: formState.blocked,
              notes: formState.notes,
            },
          }),
        ).unwrap();
      } else {
        await dispatch(
          upsertInventoryPeriod({
            inventoryType: formMode === "edit" ? currentItem.inventoryType : formState.inventoryType,
            itemId: formMode === "edit" ? currentItem.itemId : formState.itemId,
            startDate: formState.startDate,
            endDate: formState.endDate,
            total: formState.total,
            blocked: formState.blocked,
            notes: formState.notes,
            isActive: formState.isActive,
            updateOnly: formMode === "edit",
            ...(formMode === "edit" ? { originalStartDate: currentItem.startDate, originalEndDate: currentItem.endDate } : {}),
          }),
        ).unwrap();
      }

      toast.success(
        isArabic ? "تم حفظ المخزون بنجاح" : "Inventory saved successfully",
      );
      closeForm();
      resetForm();
      dispatch(refreshInventory());
    } catch (err) {
      const fieldErrors = extractFieldErrors(err);
      const handledError = handleApiError(err, (value) => value, lang);
      const message =
        Object.values(fieldErrors)[0] ||
        (typeof handledError === "string"
          ? handledError
          : Object.values(handledError || {})[0]) ||
        (isArabic ? "تعذر حفظ المخزون" : "Unable to save inventory");
      setFormErrors(
        Object.keys(fieldErrors).length
          ? fieldErrors
          : extractFieldErrors(err, { fallbackMessage: message }),
      );
      toast.error(message);
    } finally {
      setLoadingSave(false);
    }
  };
  const confirmDelete = async () => {
    try {
      await dispatch(deleteInventoryPeriod(deleteModal.id)).unwrap();
      toast.success(isArabic ? "تم حذف المخزون" : "Inventory deleted");
      closeDelete();
      await dispatch(fetchInventoryPeriods(query)).unwrap();
    } catch (err) {
      toast.error(handleApiError(err, (message) => message, lang));
    }
  };
  const typeLabel = (type) => {
    const option = INVENTORY_TYPE_OPTIONS.find((item) => item.value === type);
    return option ? (isArabic ? option.labelAr : option.labelEn) : type || "-";
  };
  const productLists = {
    roomType: lookups.roomType || roomTypesList,
    trip: lookups.trip || tripList,
    tripDeparture: lookups.tripDeparture || [],
    transport: lookups.transport || transportList,
    vehicleRental: lookups.vehicleRental || vehicleRentalsList,
    extraService: lookups.extraService || extraServicesList,
    visa: lookups.visa || visasList,
  };

  const getProductName = (row) => {
    const id = String(row.itemId?._id || row.itemId?.id || row.itemId || "");
    const items = productLists[row.inventoryType] || [];

    const populatedProduct =
      row.itemId && typeof row.itemId === "object" ? row.itemId : null;
    const populatedLabel = populatedProduct
      ? getProductOptionLabel(populatedProduct, row.inventoryType, isArabic)
      : "";
    if (populatedLabel) return populatedLabel;

    const product = items.find((item) => String(item._id || item.value) === id);

    if (!product) return id || "-";

    return getProductOptionLabel(product, row.inventoryType, isArabic) || id;
  };

  const columns = [
    {
      header: isArabic ? "النوع" : "Type",
      render: (row) => typeLabel(row.inventoryType),
    },
    {
      header: isArabic ? "المنتج" : "Product",
      render: (row) => getProductName(row),
    },
    {
      header: isArabic ? "الفترة" : "Period",
      render: (row) =>
        `${formatDate(row.startDate, { isArabic })} - ${formatDate(row.endDate, { isArabic })}`,
    },
    {
      header: isArabic ? "عدد الأيام" : "Days",
      align: "center",
      render: (row) => row.daysCount ?? 0,
    },
    {
      header: isArabic ? "الإجمالي" : "Total",
      align: "center",
      render: (row) => row.total ?? 0,
    },
    {
      header: isArabic ? "المحجوز" : "Reserved",
      align: "center",
      render: (row) => row.reserved ?? 0,
    },
    {
      header: isArabic ? "الموقوف" : "Blocked",
      align: "center",
      render: (row) => row.blocked ?? 0,
    },
    {
      header: isArabic ? "المتاح" : "Available",
      align: "center",
      render: (row) => (
        <span
          className={
            (row.available ?? 0) > 0
              ? "fw-semibold text-success"
              : "fw-semibold text-danger"
          }
        >
          {row.available ?? 0}
        </span>
      ),
    },
    {
      header: isArabic ? "الحالة" : "Status",
      align: "center",
      render: (row) => (
        <StatusBadge
          value={row.isActive ? "active" : "inactive"}
          type="user"
          isArabic={isArabic}
        />
      ),
    },
    {
      header: isArabic ? "الإجراءات" : "Actions",
      align: "center",
      render: (row) => (
        <div className="d-flex gap-1 justify-content-center">
          <ActionButton action="edit" onClick={() => openEditWithLookup(row)} />
          {row.inventoryType !== "tripDeparture" && (
            <ActionButton
              action="delete"
              onClick={() =>
                openDelete(
                  {
                    inventoryType: row.inventoryType,
                    itemId: row.itemId?._id || row.itemId,
                    startDate: row.startDate,
                    endDate: row.endDate,
                  },
                  getProductName(row),
                )
              }
            />
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="container-fluid py-4">
      <PageHeader
        titleAr="إدارة المخزون"
        titleEn="Inventory Management"
        subtitleAr="إدارة فترات مخزون المنتجات والخدمات مع إبقاء المحجوز والمتاح قيمًا مشتقة"
        subtitleEn="Manage product and service inventory periods while keeping reserved and available quantities derived"
        actions={
          <AdminPageActions>
            <ActionButton
              action="add"
              showLabel
              label={isArabic ? "إضافة مخزون لفترة" : "Add Inventory Period"}
              onClick={openCreateWithLookup}
            />
          </AdminPageActions>
        }
      />
      <EntityFilter
        filters={filters}
        setFilters={(next) => {
          setFilters(next);
          dispatch(setPage(1));
        }}
        config={{
          search: { placeholder: isArabic ? "اسم المنتج أو الفندق" : "Product or hotel name" },
          inventoryType: {
            type: "select",
            col: 3,
            placeholder: isArabic ? "نوع المخزون" : "Inventory Type",
            options: INVENTORY_TYPE_OPTIONS,
          },
          startDate: {
            type: "date",
            col: 3,
            placeholder: isArabic ? "من تاريخ" : "From Date",
          },
          endDate: {
            type: "date",
            col: 3,
            placeholder: isArabic ? "إلى تاريخ" : "To Date",
          },
        }}
      />
      <LoadingOverlay
        show={loading}
        text={isArabic ? "جارٍ تحميل المخزون..." : "Loading inventory..."}
      />
      <ErrorOverlay show={Boolean(error)} message={error?.message || error} />
      <UniversalTable
        columns={columns}
        data={inventoryList}
        lang={lang}
        getRowKey={(row) => row.rowKey}
        emptyMessage={isArabic ? "لا يوجد مخزون" : "No inventory found"}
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
        onSave={handleSave}
        config={formConfig}
        initialData={currentItem || INITIAL_INVENTORY}
        titleAr={
          activeInventoryType === "tripDeparture"
            ? "إدارة مخزون مغادرة الرحلة"
            : formMode === "edit"
              ? "تعديل المخزون"
              : "إضافة مخزون لفترة"
        }
        titleEn={
          activeInventoryType === "tripDeparture"
            ? "Manage Trip Departure Inventory"
            : formMode === "edit"
              ? "Edit Inventory"
              : "Add Inventory Period"
        }
        errors={formErrors}
        loading={loadingSave}
        onFormStateChange={handleInventoryFormChange}
      />
      <ConfirmDialog
        show={deleteModal.show}
        onHide={closeDelete}
        onConfirm={confirmDelete}
        title={isArabic ? "حذف المخزون؟" : "Delete Inventory?"}
        message={
          isArabic
            ? `هل أنت متأكد من حذف مخزون ${deleteModal.name}؟`
            : `Are you sure you want to delete ${deleteModal.name} inventory?`
        }
        confirmText={isArabic ? "نعم، احذف" : "Yes, Delete"}
        cancelText={isArabic ? "إلغاء" : "Cancel"}
        variant="delete"
      />
    </div>
  );
}
