import { useEffect, useState } from "react";
import { Form } from "react-bootstrap";
import { useTranslation } from "react-i18next";
import { QrCode } from "lucide-react";

import PageHeader from "../../../Components/layout/PageHeader";
import PublicSectionCard from "../../../Components/layout/PublicSectionCard";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import {
  apiGetDocumentBranding,
  apiUpdateDocumentBranding,
} from "../../../services/api/admin/documentBranding";
import { clearDocumentBrandingCache } from "../../../Utils/documentPdfBranding";

const initialState = {
  companyNameAr: "",
  companyNameEn: "",
  addressAr: "",
  addressEn: "",
  phone: "",
  whatsapp: "",
  email: "",
  website: "",
  commercialRegistrationNumber: "",
  taxNumber: "",
  logoDataUrl: "",
  stampDataUrl: "",
  signatureDataUrl: "",
  qrValue: "",
  showLogo: true,
  showQr: true,
  showStamp: false,
  showSignature: false,
};

export default function AdminDocumentBrandingPage() {
  const { i18n } = useTranslation();
  const isArabic = (i18n.language || "ar") === "ar";
  const [form, setForm] = useState(initialState);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    apiGetDocumentBranding()
      .then((response) => {
        setForm({ ...initialState, ...(response.data?.data || {}) });
        setLoaded(true);
      })
      .catch((requestError) =>
        setError(requestError.response?.data?.message || requestError.message),
      )
      .finally(() => setLoading(false));
  }, []);

  const setField = (key, value) =>
    setForm((previous) => ({ ...previous, [key]: value }));

  const readImage = (field, event, labelAr, labelEn) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!/image\/(png|jpeg)/.test(file.type) || file.size > 2 * 1024 * 1024) {
      setError(
        isArabic
          ? `${labelAr} يجب أن يكون PNG أو JPEG وألا يتجاوز 2 MB`
          : `${labelEn} must be PNG or JPEG and no larger than 2 MB`,
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setField(field, reader.result);
    reader.readAsDataURL(file);
  };

  const submit = async (event) => {
    event?.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await apiUpdateDocumentBranding(form);
      setForm({ ...initialState, ...(response.data?.data || {}) });
      clearDocumentBrandingCache();
      setMessage(isArabic ? "تم حفظ هوية ملفات PDF" : "PDF branding saved");
    } catch (requestError) {
      setError(requestError.response?.data?.message || requestError.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="relative min-h-[50vh]"
      dir={isArabic ? "rtl" : "ltr"}
      data-testid="document-branding-page"
    >
      <PageHeader
        eyebrowAr="إعدادات المستندات"
        eyebrowEn="Document settings"
        titleAr="هوية ملفات PDF"
        titleEn="PDF Branding"
        subtitleAr="إعداد موحد يطبق تلقائيًا على جميع ملفات PDF."
        subtitleEn="One shared setup applied automatically to every PDF file."
      />
      <LoadingOverlay
        show={loading || saving}
        text={saving ? (isArabic ? "جاري الحفظ..." : "Saving...") : undefined}
      />
      <ErrorOverlay show={Boolean(error)} message={error} />
      {!loading && loaded && (
        <form
          noValidate
          onSubmit={submit}
          className="grid min-w-0 gap-4 sm:gap-6 xl:grid-cols-2"
          data-testid="document-branding-form"
        >
          <PublicSectionCard
            title={isArabic ? "هوية الشركة" : "Company identity"}
            subtitle={
              isArabic
                ? "الاسم والشعار الظاهران أعلى المستند."
                : "Name and logo displayed in the document header."
            }
            className="min-w-0"
          >
            <div className="space-y-4">
              <Form.Group controlId="branding-company-name-ar">
                <Form.Label>
                  {isArabic ? "اسم الشركة بالعربية" : "Arabic company name"}
                </Form.Label>
                <Form.Control
                  value={form.companyNameAr}
                  maxLength={120}
                  onChange={(event) =>
                    setField("companyNameAr", event.target.value)
                  }
                />
              </Form.Group>
              <Form.Group controlId="branding-company-name-en">
                <Form.Label>
                  {isArabic ? "اسم الشركة بالإنجليزية" : "English company name"}
                </Form.Label>
                <Form.Control
                  value={form.companyNameEn}
                  maxLength={120}
                  onChange={(event) =>
                    setField("companyNameEn", event.target.value)
                  }
                />
              </Form.Group>
              <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                <Form.Group controlId="branding-commercial-registration">
                  <Form.Label>
                    {isArabic
                      ? "رقم السجل التجاري"
                      : "Commercial registration number"}
                  </Form.Label>
                  <Form.Control
                    dir="ltr"
                    maxLength={80}
                    value={form.commercialRegistrationNumber}
                    onChange={(event) =>
                      setField("commercialRegistrationNumber", event.target.value)
                    }
                  />
                </Form.Group>
                <Form.Group controlId="branding-tax-number">
                  <Form.Label>
                    {isArabic ? "الرقم الضريبي" : "VAT / Tax number"}
                  </Form.Label>
                  <Form.Control
                    dir="ltr"
                    maxLength={80}
                    value={form.taxNumber}
                    onChange={(event) => setField("taxNumber", event.target.value)}
                  />
                </Form.Group>
              </div>
              <Form.Group controlId="branding-logo">
                <Form.Label>{isArabic ? "الشعار" : "Logo"}</Form.Label>
                <Form.Control
                  type="file"
                  accept="image/png,image/jpeg"
                  onChange={(event) =>
                    readImage("logoDataUrl", event, "الشعار", "Logo")
                  }
                />
              </Form.Group>
              {form.logoDataUrl && (
                <div className="flex min-w-0 flex-col items-start gap-3 rounded-app border border-line bg-surface-muted p-4 sm:flex-row sm:items-center">
                  <img
                    src={form.logoDataUrl}
                    alt={isArabic ? "شعار الشركة" : "Company logo"}
                    className="h-20 w-28 shrink-0 rounded-app object-contain"
                  />
                  <ActionButton
                    action="delete"
                    label={isArabic ? "إزالة الشعار" : "Remove logo"}
                    onClick={() => setField("logoDataUrl", "")}
                  />
                </div>
              )}
              <Form.Check
                type="switch"
                label={isArabic ? "إظهار الشعار في PDF" : "Show logo in PDF"}
                checked={form.showLogo}
                onChange={(event) => setField("showLogo", event.target.checked)}
              />
            </div>
          </PublicSectionCard>

          <PublicSectionCard
            title={isArabic ? "الختم والتوقيع" : "Stamp & signature"}
            subtitle={
              isArabic
                ? "صور خاصة تستخدمها المستندات الرسمية المولدة من الخادم."
                : "Private images used by official server-generated documents."
            }
            className="min-w-0"
          >
            <div className="space-y-4">
              {[
                {
                  field: "stampDataUrl",
                  showField: "showStamp",
                  labelAr: "الختم",
                  labelEn: "Stamp",
                },
                {
                  field: "signatureDataUrl",
                  showField: "showSignature",
                  labelAr: "التوقيع",
                  labelEn: "Signature",
                },
              ].map((image) => (
                <div key={image.field} className="space-y-3">
                  <Form.Group controlId={`branding-${image.field}`}>
                    <Form.Label>
                      {isArabic ? image.labelAr : image.labelEn}
                    </Form.Label>
                    <Form.Control
                      type="file"
                      accept="image/png,image/jpeg"
                      onChange={(event) =>
                        readImage(
                          image.field,
                          event,
                          image.labelAr,
                          image.labelEn,
                        )
                      }
                    />
                  </Form.Group>
                  {form[image.field] && (
                    <div className="flex min-w-0 flex-col items-start gap-3 rounded-app border border-line bg-surface-muted p-4 sm:flex-row sm:items-center">
                      <img
                        src={form[image.field]}
                        alt={isArabic ? image.labelAr : image.labelEn}
                        className="h-20 w-28 shrink-0 rounded-app object-contain"
                      />
                      <ActionButton
                        action="delete"
                        label={
                          isArabic
                            ? `إزالة ${image.labelAr}`
                            : `Remove ${image.labelEn.toLowerCase()}`
                        }
                        onClick={() => setForm((previous) => ({
                          ...previous,
                          [image.field]: "",
                          [image.showField]: false,
                        }))}
                      />
                    </div>
                  )}
                  <Form.Check
                    id={`branding-${image.showField}`}
                    type="switch"
                    label={
                      isArabic
                        ? `إظهار ${image.labelAr} في المستند الرسمي`
                        : `Show ${image.labelEn.toLowerCase()} in official document`
                    }
                    checked={form[image.showField]}
                    onChange={(event) =>
                      setField(image.showField, event.target.checked)
                    }
                  />
                </div>
              ))}
            </div>
          </PublicSectionCard>

          <PublicSectionCard
            title={isArabic ? "العنوان ووسائل التواصل" : "Address & contact"}
            subtitle={
              isArabic
                ? "تظهر هذه البيانات تلقائيًا أسفل كل ملف PDF."
                : "These details appear automatically in every PDF footer."
            }
            className="min-w-0"
          >
            <div className="space-y-4">
              <Form.Group controlId="branding-address-ar">
                <Form.Label>
                  {isArabic ? "العنوان بالعربية" : "Arabic address"}
                </Form.Label>
                <Form.Control
                  as="textarea"
                  rows={2}
                  maxLength={300}
                  value={form.addressAr}
                  onChange={(event) =>
                    setField("addressAr", event.target.value)
                  }
                />
              </Form.Group>
              <Form.Group controlId="branding-address-en">
                <Form.Label>
                  {isArabic ? "العنوان بالإنجليزية" : "English address"}
                </Form.Label>
                <Form.Control
                  as="textarea"
                  rows={2}
                  maxLength={300}
                  value={form.addressEn}
                  onChange={(event) =>
                    setField("addressEn", event.target.value)
                  }
                />
              </Form.Group>
              <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                <Form.Group controlId="branding-phone">
                  <Form.Label>{isArabic ? "رقم الهاتف" : "Phone"}</Form.Label>
                  <Form.Control
                    dir="ltr"
                    maxLength={40}
                    value={form.phone}
                    placeholder="+966..."
                    onChange={(event) => setField("phone", event.target.value)}
                  />
                </Form.Group>
                <Form.Group controlId="branding-whatsapp">
                  <Form.Label>
                    {isArabic ? "رقم واتساب" : "WhatsApp"}
                  </Form.Label>
                  <Form.Control
                    dir="ltr"
                    maxLength={40}
                    value={form.whatsapp}
                    placeholder="+966..."
                    onChange={(event) =>
                      setField("whatsapp", event.target.value)
                    }
                  />
                </Form.Group>
                <Form.Group
                  controlId="branding-email"
                  className="sm:col-span-2"
                >
                  <Form.Label>
                    {isArabic ? "البريد الإلكتروني" : "Email"}
                  </Form.Label>
                  <Form.Control
                    dir="ltr"
                    type="email"
                    maxLength={160}
                    value={form.email}
                    placeholder="info@example.com"
                    onChange={(event) => setField("email", event.target.value)}
                  />
                </Form.Group>
              </div>
              <Form.Group controlId="branding-website">
                <Form.Label>
                  {isArabic ? "الموقع الإلكتروني" : "Website"}
                </Form.Label>
                <Form.Control
                  dir="ltr"
                  type="url"
                  maxLength={300}
                  value={form.website}
                  placeholder="https://example.com"
                  onChange={(event) => setField("website", event.target.value)}
                />
              </Form.Group>
            </div>
          </PublicSectionCard>

          <PublicSectionCard
            title={isArabic ? "رمز QR" : "QR code"}
            subtitle={
              isArabic
                ? "يمكن أن يحتوي رابط الموقع أو رابط التحقق من المستند."
                : "May contain your website or a document verification link."
            }
            className="min-w-0 xl:col-span-2"
          >
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-app border border-line bg-surface-muted p-4 text-content-muted">
                <QrCode
                  size={20}
                  className="mt-0.5 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span className="text-sm leading-6">
                  {isArabic
                    ? "يُنشأ الرمز تلقائيًا داخل PDF."
                    : "The code is generated automatically inside PDF."}
                </span>
              </div>
              <Form.Group controlId="branding-qr-value">
                <Form.Label>{isArabic ? "محتوى QR" : "QR content"}</Form.Label>
                <Form.Control
                  as="textarea"
                  rows={4}
                  maxLength={1000}
                  value={form.qrValue}
                  placeholder="https://example.com"
                  onChange={(event) => setField("qrValue", event.target.value)}
                />
              </Form.Group>
              <Form.Check
                type="switch"
                label={isArabic ? "إظهار QR في PDF" : "Show QR in PDF"}
                checked={form.showQr}
                onChange={(event) => setField("showQr", event.target.checked)}
              />
            </div>
          </PublicSectionCard>

          <div className="flex min-w-0 flex-col gap-3 rounded-app border border-line bg-surface p-4 shadow-app sm:flex-row sm:items-center sm:justify-between xl:col-span-2">
            <span
              className="min-w-0 text-sm font-semibold text-primary"
              role="status"
              aria-live="polite"
            >
              {message}
            </span>
            <ActionButton
              action="save"
              type="submit"
              size="md"
              fullWidth
              disabled={saving}
              label={isArabic ? "حفظ إعدادات PDF" : "Save PDF settings"}
              className="sm:w-auto"
            />
          </div>
        </form>
      )}
    </div>
  );
}
