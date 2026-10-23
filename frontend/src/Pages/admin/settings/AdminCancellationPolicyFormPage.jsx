import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import UniversalFormPage from "../../../Components/forms/UniversalFormPage";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import {
  cloneCancellationPolicy,
  createCancellationPolicy,
  getCancellationPolicy,
} from "../../../services/api/admin/cancellationPolicies";
import { apiGetAdminLookup } from "../../../services/api/admin/lookups";
import {
  buildCancellationPolicyPayload,
  cancellationPolicyToFormData,
  createCancellationPolicyFormConfig,
} from "./cancellationPolicyFormConfig";

const titles = {
  create: ["إضافة سياسة مالية", "Add financial policy"],
  clone: ["نسخ سياسة مستقلة", "Copy independent policy"],
  "edit-as-new-version": ["تعديل السياسة كإصدار جديد", "Edit policy as new version"],
  newVersion: ["إنشاء إصدار جديد", "Create new version"],
};

const VERSION_FIELDS = ["version", "effectiveFrom", "effectiveTo", "isActive", "nameAr", "nameEn",
  "anchor", "timezone", "windows", "noShow", "fulfillmentStarted", "beforeFulfillmentStep",
  "atOrAfterFulfillmentStep", "deductions", "supplierCancellation"];

export const buildPolicyFormRequest = (mode, values) => {
  const payload = buildCancellationPolicyPayload(values);
  if (mode === "create" || mode === "clone") return payload;
  return Object.fromEntries(VERSION_FIELDS.filter((key) => Object.prototype.hasOwnProperty.call(payload, key))
    .map((key) => [key, payload[key]]));
};

export default function AdminCancellationPolicyFormPage({ mode = "create" }) {
  const { policyId } = useParams();
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  const isArabic = i18n.language === "ar";
  const [initialData, setInitialData] = useState(mode === "create"
    ? { isActive: true, timezone: "Asia/Riyadh", windows: [] }
    : null);
  const [loading, setLoading] = useState(mode !== "create");
  const [lookupLoading, setLookupLoading] = useState(true);
  const [productLookups, setProductLookups] = useState({});
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState("");
  const config = useMemo(() => createCancellationPolicyFormConfig(mode, productLookups), [mode, productLookups]);

  useEffect(() => {
    let active = true;
    const normalize = (rows) => rows.map((row) => ({
      value: String(row.value || row._id),
      labelAr: row.labelAr || row.nameAr || row.labelEn || row.nameEn || String(row.value || row._id),
      labelEn: row.labelEn || row.nameEn || row.labelAr || row.nameAr || String(row.value || row._id),
    }));
    Promise.all([
      apiGetAdminLookup("roomType"), apiGetAdminLookup("tripDeparture"),
      apiGetAdminLookup("visa"), apiGetAdminLookup("extraService"),
    ]).then(([rooms, departures, visas, extras]) => active && setProductLookups({
      ACCOMMODATION: normalize(rooms), TRIP: normalize(departures), ZIYARAT: normalize(departures),
      VISA: normalize(visas), EXTRA_SERVICE: normalize(extras),
    })).catch((requestError) => active && setError(requestError.response?.data?.message || requestError.message))
      .finally(() => active && setLookupLoading(false));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (mode === "create") return;
    let active = true;
    setLoading(true);
    getCancellationPolicy(policyId)
      .then((response) => active && setInitialData(cancellationPolicyToFormData(response.data, mode)))
      .catch((requestError) => active && setError(requestError.response?.data?.message || requestError.message))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [mode, policyId]);

  const save = async (values) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true); setError("");
    try {
      const payload = buildPolicyFormRequest(mode, values);
      if (mode === "create" || mode === "clone") await createCancellationPolicy(payload);
      else await cloneCancellationPolicy(policyId, payload);
      toast.success(isArabic ? "تم حفظ السياسة بنجاح" : "Policy saved successfully");
      navigate("/admin/settings/cancellation-policies");
    } catch (requestError) {
      const message = requestError.response?.data?.message || requestError.message;
      setError(message); toast.error(message);
    } finally { savingRef.current = false; setSaving(false); }
  };

  const [titleAr, titleEn] = titles[mode] || titles.create;
  return <>
    <LoadingOverlay show={loading || lookupLoading} />
    <ErrorOverlay show={Boolean(error)} message={error} />
    {initialData && !lookupLoading && <UniversalFormPage
      titleAr={titleAr}
      titleEn={titleEn}
      config={config}
      initialData={initialData}
      onSave={save}
      loading={saving}
      onCancel={() => navigate("/admin/settings/cancellation-policies")}
    />}
  </>;
}
