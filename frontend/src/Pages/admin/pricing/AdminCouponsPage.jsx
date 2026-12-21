import { useCallback, useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import EntityDetailsModal from "../../../Components/common/cards/EntityDetailsModal";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import ExportTableButtons from "../../../Components/common/buttons/ExportTableButtons";
import SimpleBarChart from "../../../Components/admin/reports/SimpleBarChart";
import PageHeader from "../../../Components/layout/PageHeader";
import UniversalFormModal from "../../../Components/forms/UniversalFormModal";
import { apiGetAdminLookup } from "../../../services/api/admin/lookups";
import { apiGetCouponBookings } from "../../../services/api/admin/couponApi";
import useAdminEntityCrudState from "../../../hooks/admin/useAdminEntityCrudState";
import { couponFormConfig } from "../../../Components/common/ModalForms/pricing/couponFormConfig";
import { normalizeForForm } from "../../../Utils/formData/normalize";
import { handleApiError } from "../../../Utils/handleApiError";
import { extractFieldErrors } from "../../../Utils/formData/extractFieldErrors";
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
  const [lookups, setLookups] = useState({});
  const [reportCoupon, setReportCoupon] = useState(null);
  const [report, setReport] = useState(null);
  const [reportError, setReportError] = useState("");
  const [reportLoading, setReportLoading] = useState(false);
  const [reportSearch, setReportSearch] = useState("");
  const [reportStatus, setReportStatus] = useState("");
  const [reportPage, setReportPage] = useState(1);
  useEffect(() => {
    if (!reportCoupon) return undefined;
    let active = true;
    setReportLoading(true);
    setReport(null);
    setReportError("");
    apiGetCouponBookings(reportCoupon._id, { search: reportSearch, status: reportStatus, page: reportPage, limit: 20 })
      .then(({ data }) => { if (active) setReport(data.data); })
      .catch(() => { if (active) setReportError(isArabic ? "تعذر تحميل تقرير الحجوزات" : "Unable to load booking report"); })
      .finally(() => { if (active) setReportLoading(false); });
    return () => { active = false; };
  }, [reportCoupon, reportSearch, reportStatus, reportPage, isArabic]);
  useEffect(() => {
    let active = true;
    const loadAll = async (type) => {
      const all = [];
      let page;
      do {
        page = await apiGetAdminLookup(type, { limit: 100, offset: all.length, couponTargets: true });
        all.push(...page);
      } while (page.length === 100);
      return [type, all];
    };
    Promise.all(["roomType", "tripDeparture", "vehicleRental", "extraService", "visa", "umrahProgram"].map(loadAll))
      .then((entries) => { if (active) setLookups(Object.fromEntries(entries)); })
      .catch(() => { if (active) toast.error(isArabic ? "تعذر تحميل المنتجات المؤهلة" : "Unable to load eligible products"); });
    return () => { active = false; };
  }, [isArabic]);
  const productOptions = useMemo(
    () =>
      [
        ["roomType", ["ACCOMMODATION"]],
        ["tripDeparture", ["TRIP", "FLIGHT"]],
        ["vehicleRental", ["VEHICLE_RENTAL"]],
        ["extraService", ["EXTRA_SERVICE"]],
        ["visa", ["VISA"]],
        ["umrahProgram", ["PROGRAM"]],
      ].flatMap(([type, serviceTypes]) =>
        (lookups[type] || [])
          .filter((item) => item.couponEligible)
          .map((item) => ({
            value: String(item._id),
            serviceTypes,
            labelAr: `${item.labelAr || item.nameAr || item.nameEn || item._id}${item.hotel ? ` (${item.hotel.nameAr || item.hotel.nameEn || ""})` : ""}`,
            labelEn: `${item.labelEn || item.nameEn || item.nameAr || item._id}${item.hotel ? ` (${item.hotel.nameEn || item.hotel.nameAr || ""})` : ""}`,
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
    formErrors,
    setFormErrors,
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
      const errors = extractFieldErrors(saveError, { lang: isArabic ? "ar" : "en" });
      setFormErrors(Object.keys(errors).length ? errors : { _form: isArabic ? "تعذر حفظ الكوبون" : "Unable to save coupon" });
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
          <ActionButton action="view" label={isArabic ? "تقرير الحجوزات" : "Booking report"} onClick={() => { setReportCoupon(row); setReportSearch(""); setReportStatus(""); setReportPage(1); }} />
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
      {reportCoupon && <section className="mt-4 rounded-xl border bg-white p-4" dir={isArabic ? "rtl" : "ltr"}>
        <div className="d-flex justify-content-between align-items-center gap-2 flex-wrap">
          <h2>{isArabic ? "حجوزات الكوبون" : "Coupon bookings"}: {reportCoupon.code}</h2>
          <button type="button" className="btn btn-outline-secondary" onClick={() => setReportCoupon(null)}>{isArabic ? "إغلاق" : "Close"}</button>
        </div>
        <div className="d-flex flex-wrap gap-2 my-3">
          <input className="form-control w-auto" aria-label={isArabic ? "بحث الحجوزات" : "Search bookings"} placeholder={isArabic ? "رقم الحجز أو العميل" : "Booking number or customer"} value={reportSearch} onChange={(event) => { setReportSearch(event.target.value); setReportPage(1); }} />
          <select className="form-select w-auto" aria-label={isArabic ? "حالة الحجز" : "Booking status"} value={reportStatus} onChange={(event) => { setReportStatus(event.target.value); setReportPage(1); }}>
            <option value="">{isArabic ? "كل الحالات" : "All statuses"}</option>
            <option value="confirmed">{isArabic ? "مؤكد" : "Confirmed"}</option><option value="completed">{isArabic ? "مكتمل" : "Completed"}</option><option value="cancelled">{isArabic ? "ملغى بعد التأكيد" : "Cancelled after confirmation"}</option>
          </select>
        </div>
        {reportLoading && <p>{isArabic ? "جارٍ تحميل التقرير..." : "Loading report..."}</p>}
        {reportError && <p role="alert">{reportError}</p>}
        {report && <>
          <p>{isArabic ? "عدد الحجوزات" : "Bookings"}: {report.total}</p>
          {(report.totals || []).map((total) => <p key={total._id || "unknown"}>{total._id || "—"}: {isArabic ? "القيمة" : "Value"} {total.total} · {isArabic ? "الخصومات" : "Discounts"} {total.discount}</p>)}
          <h3>{isArabic ? "حجوزات هذا الكوبون حسب الحالة" : "Bookings for this coupon by status"}</h3>
          <SimpleBarChart variant="donut" data={(report.statuses || []).map((row) => ({ label: row._id === "confirmed" ? (isArabic ? "مؤكد" : "Confirmed") : row._id === "completed" ? (isArabic ? "مكتمل" : "Completed") : (isArabic ? "ملغى بعد التأكيد" : "Cancelled after confirmation"), value: row.count }))} emptyLabel={isArabic ? "لا توجد حجوزات لهذا الكوبون" : "No bookings for this coupon"} />
          <p className="mt-3">{isArabic ? "التصدير للصفحة الحالية" : "Export current page"}</p>
          <ExportTableButtons data={report.items.map((row) => ({ number: row.bookingNumber, customer: row.customer?.name || row.customer?.email || "—", date: row.createdAt ? new Date(row.createdAt).toLocaleDateString(isArabic ? "ar" : "en") : "—", status: row.bookingStatus, total: `${row.pricing?.total ?? 0} ${row.pricing?.currency || ""}`, discount: `${row.pricing?.couponDiscountAmount ?? 0} ${row.pricing?.currency || ""}`, agent: row.salesAttribution?.salesAgent?.displayName || "—" }))} columns={[{ header: isArabic ? "رقم الحجز" : "Booking", accessor: "number" }, { header: isArabic ? "العميل" : "Customer", accessor: "customer" }, { header: isArabic ? "التاريخ" : "Date", accessor: "date" }, { header: isArabic ? "الحالة" : "Status", accessor: "status" }, { header: isArabic ? "المبلغ" : "Total", accessor: "total" }, { header: isArabic ? "الخصم" : "Discount", accessor: "discount" }, { header: isArabic ? "وكيل المبيعات" : "Sales agent", accessor: "agent" }]} lang={isArabic ? "ar" : "en"} fileName="coupon-bookings" />
          <UniversalTable columns={[{ header: isArabic ? "رقم الحجز" : "Booking", accessor: "bookingNumber" }, { header: isArabic ? "العميل" : "Customer", render: (row) => row.customer?.name || row.customer?.email || "—" }, { header: isArabic ? "التاريخ" : "Date", render: (row) => row.createdAt ? new Date(row.createdAt).toLocaleDateString(isArabic ? "ar" : "en") : "—" }, { header: isArabic ? "الحالة" : "Status", accessor: "bookingStatus" }, { header: isArabic ? "المبلغ" : "Total", render: (row) => `${row.pricing?.total ?? 0} ${row.pricing?.currency || ""}` }, { header: isArabic ? "الخصم" : "Discount", render: (row) => `${row.pricing?.couponDiscountAmount ?? 0} ${row.pricing?.currency || ""}` }, { header: isArabic ? "وكيل المبيعات" : "Sales agent", render: (row) => row.salesAttribution?.salesAgent?.displayName || "—" }]} data={report.items} lang={isArabic ? "ar" : "en"} />
          <div className="d-flex gap-2 align-items-center"><button type="button" className="btn btn-outline-secondary" disabled={reportPage <= 1} onClick={() => setReportPage(reportPage - 1)}>{isArabic ? "السابق" : "Previous"}</button><span>{reportPage}</span><button type="button" className="btn btn-outline-secondary" disabled={reportPage * report.limit >= report.total} onClick={() => setReportPage(reportPage + 1)}>{isArabic ? "التالي" : "Next"}</button></div>
        </>}
      </section>}
      <UniversalFormModal
        show={showModal}
        onHide={closeForm}
        onSave={save}
        config={config}
        initialData={currentCoupon}
        errors={formErrors}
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
