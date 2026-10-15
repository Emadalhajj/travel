import { useCallback, useEffect, useState } from "react";
import { Alert, Form } from "react-bootstrap";
import { useDispatch, useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "react-toastify";

import PageHeader from "../../../Components/layout/PageHeader";
import AdminPageActions from "../../../Components/layout/AdminPageActions";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import OfficialLetterContentEditor, {
  createLetterBlock,
  sanitizeOfficialLetterContentBlocks,
} from "../../../Components/officialLetters/OfficialLetterContentEditor";
import OfficialLetterVoidDialog from "../../../Components/officialLetters/OfficialLetterVoidDialog";
import useAuthorization from "../../../hooks/auth/useAuthorization";
import {
  clearSelectedOfficialLetter,
  createOfficialLetter,
  fetchOfficialLetter,
  issueOfficialLetter,
  updateOfficialLetter,
  voidOfficialLetter,
} from "../../../redux/officialLetters/officialLetterSlice";
import {
  apiDownloadOfficialLetter,
  apiPreviewOfficialLetter,
  downloadPdfBlob,
  getBlobApiErrorMessage,
  getBlobFilename,
  openPdfBlob,
  printPdfBlob,
} from "../../../services/api/admin/officialLetters";

const RECIPIENT_FORMAT_FIELDS = [
  "organization",
  "organizationSuffix",
  "personIdentity",
  "personSuffix",
];
const initialFieldFormatting = (source = {}) => ({
  alignment: "start",
  ...source,
});
const initialRecipientFormatting = () =>
  Object.fromEntries(
    RECIPIENT_FORMAT_FIELDS.map((field) => [field, initialFieldFormatting()]),
  );
const RecipientFormattingControls = ({
  value = {},
  onChange,
  disabled,
  isArabic,
}) => {
  const set = (patch) => onChange({ ...value, ...patch });
  const toggle = (key) => set({ [key]: value[key] !== true });
  return (
    <div className="d-flex flex-wrap align-items-center gap-1 mt-2">
      <Form.Select
        size="sm"
        className="w-auto"
        aria-label={isArabic ? "محاذاة الحقل" : "Field alignment"}
        value={value.alignment || "start"}
        disabled={disabled}
        onChange={(event) => set({ alignment: event.target.value })}
      >
        <option value="start">{isArabic ? "بداية" : "Start"}</option>
        <option value="center">{isArabic ? "وسط" : "Center"}</option>
        <option value="end">{isArabic ? "نهاية" : "End"}</option>
      </Form.Select>
      {[
        ["bold", "B"],
        ["italic", "I"],
        ["underline", "U"],
      ].map(([key, label]) => (
        <button
          key={key}
          type="button"
          className={`btn btn-sm ${value[key] ? "btn-primary" : "btn-outline-secondary"}`}
          aria-pressed={value[key] === true}
          disabled={disabled}
          onClick={() => toggle(key)}
        >
          {label}
        </button>
      ))}
      <Form.Select
        size="sm"
        className="w-auto"
        aria-label={isArabic ? "حجم خط الحقل" : "Field font size"}
        value={value.fontSize || ""}
        disabled={disabled}
        onChange={(event) =>
          set({
            fontSize: event.target.value
              ? Number(event.target.value)
              : undefined,
          })
        }
      >
        <option value="">
          {isArabic ? "الحجم الافتراضي" : "Default size"}
        </option>
        {[8, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48].map((size) => (
          <option key={size} value={size}>
            {size}
          </option>
        ))}
      </Form.Select>
      <Form.Control
        type="color"
        className="form-control-color"
        title={isArabic ? "لون الحقل" : "Field color"}
        value={value.color || "#111827"}
        disabled={disabled}
        onChange={(event) => set({ color: event.target.value.toUpperCase() })}
      />
    </div>
  );
};

const initialDraft = () => ({
  language: "ar",
  letterDate: new Date().toISOString().slice(0, 10),
  recipient: {
    organization: "",
    organizationSuffix: "",
    title: "",
    name: "",
    position: "",
    personSuffix: "",
    attentionTo: "",
  },
  recipientFormatting: initialRecipientFormatting(),
  subject: "",
  subjectFormatting: initialFieldFormatting(),
  signatoryName: "",
  signatoryNameFormatting: initialFieldFormatting(),
  signatoryTitle: "",
  signatoryTitleFormatting: initialFieldFormatting(),
  contentBlocks: [createLetterBlock("paragraph")],
  notes: "",
  includeStamp: true,
  includeSignature: true,
});
const editablePayload = (source) => ({
  language: source.language,
  letterDate: String(source.letterDate || "").slice(0, 10),
  recipient: {
    organization: source.recipient?.organization || "",
    organizationSuffix: source.recipient?.organizationSuffix || "",
    title: source.recipient?.title || "",
    name: source.recipient?.name || "",
    position: source.recipient?.position || "",
    personSuffix: source.recipient?.personSuffix || "",
    attentionTo: source.recipient?.attentionTo || "",
  },
  recipientFormatting: Object.fromEntries(
    RECIPIENT_FORMAT_FIELDS.map((field) => [
      field,
      initialFieldFormatting(
        source.recipientFormatting?.[field] ||
          (field === "personIdentity"
            ? source.recipientFormatting?.title ||
              source.recipientFormatting?.name ||
              source.recipientFormatting?.position
            : undefined),
      ),
    ]),
  ),
  subject: source.subject || "",
  subjectFormatting: initialFieldFormatting(source.subjectFormatting),
  signatoryName: source.signatoryName || "",
  signatoryNameFormatting: initialFieldFormatting(
    source.signatoryNameFormatting,
  ),
  signatoryTitle: source.signatoryTitle || "",
  signatoryTitleFormatting: initialFieldFormatting(
    source.signatoryTitleFormatting,
  ),
  contentBlocks: source.contentBlocks || [],
  notes: source.notes || "",
  includeStamp: source.includeStamp !== false,
  includeSignature: source.includeSignature !== false,
});
export const buildOfficialLetterDraftPayload = (draft, isSuperAdmin) => {
  const common = {
    language: draft.language,
    letterDate: draft.letterDate,
    recipient: draft.recipient,
    recipientFormatting: draft.recipientFormatting,
    subject: draft.subject,
    subjectFormatting: draft.subjectFormatting,
    signatoryName: draft.signatoryName,
    signatoryNameFormatting: draft.signatoryNameFormatting,
    signatoryTitle: draft.signatoryTitle,
    signatoryTitleFormatting: draft.signatoryTitleFormatting,
    contentBlocks: sanitizeOfficialLetterContentBlocks(draft.contentBlocks),
    notes: draft.notes,
  };
  const { includeStamp, includeSignature } = draft;
  return isSuperAdmin ? { ...common, includeStamp, includeSignature } : common;
};
const text = (isArabic, ar, en) => (isArabic ? ar : en);

export default function OfficialLetterEditorPage() {
  const { id } = useParams();
  const creating = !id;
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  const isArabic = i18n.language === "ar";
  const { isSuperAdmin } = useAuthorization();
  const { selected, detailLoading, mutationLoading, error } = useSelector(
    (state) => state.officialLetters,
  );
  const [draft, setDraft] = useState(initialDraft);
  const [dirty, setDirty] = useState(false);
  const [formErrors, setFormErrors] = useState({});
  const [previewLoading, setPreviewLoading] = useState(false);
  const [downloadLoading, setDownloadLoading] = useState(false);
  const [printLoading, setPrintLoading] = useState(false);
  const [confirmIssue, setConfirmIssue] = useState(false);
  const [showVoid, setShowVoid] = useState(false);
  const readOnly = !creating && selected?.status !== "DRAFT";
  useEffect(() => {
    if (id) dispatch(fetchOfficialLetter(id));
    return () => {
      dispatch(clearSelectedOfficialLetter());
    };
  }, [dispatch, id]);
  useEffect(() => {
    if (selected && id) {
      setDraft(editablePayload(selected));
      setDirty(false);
    }
  }, [selected, id]);
  const updateDraft = useCallback((updater) => {
    setDraft((current) =>
      typeof updater === "function" ? updater(current) : updater,
    );
    setDirty(true);
  }, []);
  const validate = () => {
    const errors = {};
    if (!draft.subject.trim())
      errors.subject = text(isArabic, "الموضوع مطلوب", "Subject is required");
    setFormErrors(errors);
    return !Object.keys(errors).length;
  };
  const save = async ({ quiet = false } = {}) => {
    if (!validate()) throw new Error("validation");
    if (!creating && !dirty) return selected;
    try {
      const payload = buildOfficialLetterDraftPayload(draft, isSuperAdmin);
      const action = creating
        ? createOfficialLetter(payload)
        : updateOfficialLetter({ id, data: payload });
      const response = await dispatch(action).unwrap();
      const letter = response.data;
      setDirty(false);
      setFormErrors({});
      if (!quiet)
        toast.success(
          text(
            isArabic,
            creating ? "تم إنشاء المسودة" : "تم حفظ المسودة",
            creating ? "Draft created" : "Draft saved",
          ),
        );
      if (creating)
        navigate(`/admin/official-letters/${letter.id || letter._id}`, {
          replace: true,
        });
      return letter;
    } catch (err) {
      if (err?.errors) setFormErrors(err.errors);
      if (err?.message) toast.error(err.message);
      if (!creating && err?.httpStatus === 409)
        dispatch(fetchOfficialLetter(id));
      throw err;
    }
  };
  const ensureSaved = async () =>
    dirty || creating ? save({ quiet: true }) : selected;
  const preview = async () => {
    setPreviewLoading(true);
    try {
      const letter = await ensureSaved();
      const response = await apiPreviewOfficialLetter(letter.id || letter._id);
      openPdfBlob(response.data);
    } catch (err) {
      if (err?.message !== "validation")
        toast.error(
          await getBlobApiErrorMessage(
            err,
            text(isArabic, "تعذرت المعاينة", "Preview failed"),
          ),
        );
    } finally {
      setPreviewLoading(false);
    }
  };
  const issue = async () => {
    try {
      const letter = await ensureSaved();
      const response = await dispatch(
        issueOfficialLetter(letter.id || letter._id),
      ).unwrap();
      setConfirmIssue(false);
      setDirty(false);
      toast.success(text(isArabic, "تم إصدار الخطاب", "Letter issued"));
      if (response.data?.id) dispatch(fetchOfficialLetter(response.data.id));
    } catch (err) {
      toast.error(
        err?.message || text(isArabic, "تعذر إصدار الخطاب", "Issue failed"),
      );
    }
  };
  const voidLetter = async (voidReason) => {
    try {
      await dispatch(voidOfficialLetter({ id, voidReason })).unwrap();
      setShowVoid(false);
      toast.success(text(isArabic, "تم إبطال الخطاب", "Letter voided"));
      dispatch(fetchOfficialLetter(id));
    } catch (err) {
      toast.error(
        err?.message || text(isArabic, "تعذر إبطال الخطاب", "Void failed"),
      );
    }
  };
  const download = async () => {
    setDownloadLoading(true);
    try {
      const response = await apiDownloadOfficialLetter(id);
      downloadPdfBlob({
        blob: response.data,
        filename: getBlobFilename(
          response,
          `${selected?.letterNumber || "official-letter"}.pdf`,
        ),
      });
    } catch (err) {
      toast.error(
        await getBlobApiErrorMessage(
          err,
          text(isArabic, "تعذر تحميل الملف", "Download failed"),
        ),
      );
    } finally {
      setDownloadLoading(false);
    }
  };
  const print = async () => {
    setPrintLoading(true);
    try {
      const letter = readOnly ? selected : await ensureSaved();
      const response = readOnly
        ? await apiDownloadOfficialLetter(letter.id || letter._id)
        : await apiPreviewOfficialLetter(letter.id || letter._id);
      await printPdfBlob(response.data);
    } catch (err) {
      if (err?.message !== "validation")
        toast.error(
          await getBlobApiErrorMessage(
            err,
            text(isArabic, "تعذرت الطباعة", "Print failed"),
          ),
        );
    } finally {
      setPrintLoading(false);
    }
  };
  const setRecipient = (field, value) =>
    updateDraft((current) => ({
      ...current,
      recipient: { ...current.recipient, [field]: value },
    }));
  const setRecipientFormatting = (field, value) =>
    updateDraft((current) => ({
      ...current,
      recipientFormatting: {
        ...current.recipientFormatting,
        [field]: value,
      },
    }));
  const title = creating
    ? text(isArabic, "إنشاء خطاب رسمي", "New Official Letter")
    : text(isArabic, "الخطاب الرسمي", "Official Letter");
  const lifecycle = selected?.status;
  const actions = (
    <AdminPageActions>
      <ActionButton
        action="back"
        showLabel
        label={text(isArabic, "عودة", "Back")}
        onClick={() => navigate("/admin/official-letters")}
      />
      {!readOnly && (
        <>
          <ActionButton
            action="save"
            showLabel
            label={text(isArabic, "حفظ المسودة", "Save Draft")}
            onClick={() => save()}
            loading={mutationLoading}
          />
          <ActionButton
            action="view"
            showLabel
            label={text(isArabic, "معاينة PDF", "Preview PDF")}
            onClick={preview}
            loading={previewLoading}
          />
        </>
      )}
      <ActionButton
        action="print"
        showLabel
        label={text(isArabic, "طباعة", "Print")}
        onClick={print}
        loading={printLoading}
      />
      {isSuperAdmin && !readOnly && !creating && (
        <ActionButton
          action="complete"
          showLabel
          label={text(isArabic, "إصدار", "Issue")}
          onClick={() => setConfirmIssue(true)}
          disabled={mutationLoading}
        />
      )}
      {["ISSUED", "VOID"].includes(lifecycle) && (
        <ActionButton
          action="download"
          showLabel
          label={text(isArabic, "تحميل PDF", "Download PDF")}
          onClick={download}
          loading={downloadLoading}
        />
      )}
      {isSuperAdmin && lifecycle === "ISSUED" && (
        <ActionButton
          action="delete"
          showLabel
          label={text(isArabic, "إبطال", "Void")}
          onClick={() => setShowVoid(true)}
        />
      )}
    </AdminPageActions>
  );
  return (
    <div className="container-fluid py-3">
      <PageHeader
        titleAr={title}
        titleEn={title}
        subtitleAr="مساحة تحرير الخطابات الرسمية"
        subtitleEn="Official correspondence workspace"
        actions={actions}
      />

      <LoadingOverlay show={detailLoading} />

      <ErrorOverlay
        show={Boolean(error)}
        message={typeof error === "string" ? error : error?.message}
      />

      {!creating && selected && (
        <div className="d-flex flex-wrap gap-3 align-items-center mb-3">
          <StatusBadge
            value={String(selected.status).toLowerCase()}
            label={
              {
                DRAFT: text(isArabic, "مسودة", "Draft"),

                ISSUED: text(isArabic, "صادر", "Issued"),

                VOID: text(isArabic, "باطل", "Void"),
              }[selected.status]
            }
            tone={
              { DRAFT: "neutral", ISSUED: "success", VOID: "danger" }[
                selected.status
              ]
            }
            isArabic={isArabic}
          />

          <strong>
            {selected.letterNumber ||
              text(isArabic, "مسودة غير مرقمة", "Unnumbered draft")}
          </strong>

          {selected.issuedAt && (
            <span>
              {new Date(selected.issuedAt).toLocaleString(
                isArabic ? "ar-SA" : "en-GB",
              )}
            </span>
          )}

          {selected.archivedAt && (
            <span className="badge bg-secondary">
              {text(isArabic, "مؤرشف", "Archived")}
            </span>
          )}
        </div>
      )}

      {readOnly && (
        <Alert variant="info">
          {text(
            isArabic,

            "هذا الخطاب نهائي للقراءة فقط. يتطلب التصحيح إبطال الخطاب وإنشاء خطاب جديد.",

            "This letter is final and read-only. Corrections require VOID and a new letter.",
          )}
        </Alert>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,3fr)_minmax(0,7fr)] gap-5">
        <div className="w-full min-w-0">
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm md:p-6">
            <h2 className="mb-5 text-lg font-semibold text-slate-800">
              {text(isArabic, "بيانات الخطاب", "Letter metadata")}
            </h2>

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <Form.Group className="min-w-0">
                <Form.Label>
                  {text(isArabic, "لغة الخطاب", "Letter language")}
                </Form.Label>

                <Form.Select
                  value={draft.language}
                  disabled={readOnly}
                  onChange={(event) =>
                    updateDraft({ ...draft, language: event.target.value })
                  }
                >
                  <option value="ar">العربية</option>

                  <option value="en">English</option>
                </Form.Select>
              </Form.Group>

              <Form.Group className="min-w-0">
                <Form.Label>
                  {text(isArabic, "تاريخ الخطاب", "Letter date")}
                </Form.Label>

                <Form.Control
                  type="date"
                  value={draft.letterDate}
                  disabled={readOnly}
                  onChange={(event) =>
                    updateDraft({ ...draft, letterDate: event.target.value })
                  }
                />
              </Form.Group>

              <Form.Group className="min-w-0">
                <div className="flex h-full min-w-0 flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4 shadow-sm [&_.form-control]:min-w-0 [&_.form-label]:mb-0 [&_.form-label]:font-semibold [&_button]:max-w-full [&_select]:max-w-full">
                  <Form.Label>
                    {text(isArabic, "الجهة", "Organization")}
                  </Form.Label>

                  <Form.Control
                    value={draft.recipient.organization}
                    maxLength={200}
                    disabled={readOnly}
                    onChange={(event) =>
                      setRecipient("organization", event.target.value)
                    }
                  />

                  <RecipientFormattingControls
                    value={draft.recipientFormatting.organization}
                    onChange={(value) =>
                      setRecipientFormatting("organization", value)
                    }
                    disabled={readOnly}
                    isArabic={isArabic}
                  />
                </div>
              </Form.Group>

              <Form.Group className="min-w-0">
                <div className="flex h-full min-w-0 flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4 shadow-sm [&_.form-control]:min-w-0 [&_.form-label]:mb-0 [&_.form-label]:font-semibold [&_button]:max-w-full [&_select]:max-w-full">
                  <Form.Label>
                    {text(isArabic, "مخاطبة الجهة", "Organization suffix")}
                  </Form.Label>

                  <Form.Control
                    placeholder={text(isArabic, "المحترمين", "Esteemed")}
                    value={draft.recipient.organizationSuffix}
                    maxLength={200}
                    disabled={readOnly}
                    style={{ textAlign: "left" }}
                    onChange={(event) =>
                      setRecipient("organizationSuffix", event.target.value)
                    }
                  />

                  <RecipientFormattingControls
                    value={draft.recipientFormatting.organizationSuffix}
                    onChange={(value) =>
                      setRecipientFormatting("organizationSuffix", value)
                    }
                    disabled={readOnly}
                    isArabic={isArabic}
                  />
                </div>
              </Form.Group>

              <Form.Group className="min-w-0 xl:col-span-2">
                <div className="flex h-full min-w-0 flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4 shadow-sm [&_.form-control]:min-w-0 [&_.form-label]:mb-0 [&_.form-label]:font-semibold [&_button]:max-w-full [&_select]:max-w-full">
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <div>
                      <Form.Label>
                        {text(isArabic, "الصفة", "Title")}
                      </Form.Label>
                      <Form.Control
                        placeholder={text(isArabic, "الأستاذ", "Engineer")}
                        value={draft.recipient.title}
                        maxLength={200}
                        disabled={readOnly}
                        onChange={(event) =>
                          setRecipient("title", event.target.value)
                        }
                      />
                    </div>
                    <div>
                      <Form.Label>{text(isArabic, "الاسم", "Name")}</Form.Label>
                      <Form.Control
                        value={draft.recipient.name}
                        maxLength={200}
                        disabled={readOnly}
                        onChange={(event) =>
                          setRecipient("name", event.target.value)
                        }
                      />
                    </div>
                    <div>
                      <Form.Label>
                        {text(isArabic, "الوظيفة", "Position")}
                      </Form.Label>
                      <Form.Control
                        value={draft.recipient.position}
                        maxLength={200}
                        disabled={readOnly}
                        onChange={(event) =>
                          setRecipient("position", event.target.value)
                        }
                      />
                    </div>
                  </div>
                  <Form.Label>
                    {text(
                      isArabic,
                      "خصائص الصفة والاسم والوظيفة",
                      "Title, name and position formatting",
                    )}
                  </Form.Label>
                  <RecipientFormattingControls
                    value={draft.recipientFormatting.personIdentity}
                    onChange={(value) =>
                      setRecipientFormatting("personIdentity", value)
                    }
                    disabled={readOnly}
                    isArabic={isArabic}
                  />
                </div>
              </Form.Group>

              <Form.Group className="min-w-0">
                <div className="flex h-full min-w-0 flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4 shadow-sm [&_.form-control]:min-w-0 [&_.form-label]:mb-0 [&_.form-label]:font-semibold [&_button]:max-w-full [&_select]:max-w-full">
                  <Form.Label>
                    {text(isArabic, "المخاطبة ", "Person suffix")}
                  </Form.Label>

                  <Form.Control
                    placeholder={text(isArabic, "المحترم", "Respected")}
                    value={draft.recipient.personSuffix}
                    maxLength={200}
                    disabled={readOnly}
                    onChange={(event) =>
                      setRecipient("personSuffix", event.target.value)
                    }
                  />

                  <RecipientFormattingControls
                    value={draft.recipientFormatting.personSuffix}
                    onChange={(value) =>
                      setRecipientFormatting("personSuffix", value)
                    }
                    disabled={readOnly}
                    isArabic={isArabic}
                  />
                </div>
              </Form.Group>

              <Form.Group className="min-w-0 xl:col-span-2"></Form.Group>

              <Form.Group className="min-w-0 xl:col-span-2">
                <Form.Label>{text(isArabic, "الموضوع", "Subject")}</Form.Label>

                <Form.Control
                  value={draft.subject}
                  maxLength={300}
                  disabled={readOnly}
                  isInvalid={Boolean(formErrors.subject)}
                  onChange={(event) =>
                    updateDraft({ ...draft, subject: event.target.value })
                  }
                />

                <Form.Control.Feedback type="invalid">
                  {formErrors.subject}
                </Form.Control.Feedback>
                <RecipientFormattingControls
                  value={draft.subjectFormatting}
                  onChange={(subjectFormatting) =>
                    updateDraft((current) => ({
                      ...current,
                      subjectFormatting,
                    }))
                  }
                  disabled={readOnly}
                  isArabic={isArabic}
                />
              </Form.Group>

              <Form.Group className="min-w-0">
                <Form.Label>
                  {text(isArabic, "اسم الموقّع", "Signatory name")}
                </Form.Label>

                <Form.Control
                  value={draft.signatoryName}
                  maxLength={200}
                  disabled={readOnly}
                  onChange={(event) =>
                    updateDraft({ ...draft, signatoryName: event.target.value })
                  }
                />
                <RecipientFormattingControls
                  value={draft.signatoryNameFormatting}
                  onChange={(signatoryNameFormatting) =>
                    updateDraft((current) => ({
                      ...current,
                      signatoryNameFormatting,
                    }))
                  }
                  disabled={readOnly}
                  isArabic={isArabic}
                />
              </Form.Group>

              <Form.Group className="min-w-0">
                <Form.Label>
                  {text(isArabic, "صفة الموقّع", "Signatory title")}
                </Form.Label>

                <Form.Control
                  value={draft.signatoryTitle}
                  maxLength={200}
                  disabled={readOnly}
                  onChange={(event) =>
                    updateDraft({
                      ...draft,

                      signatoryTitle: event.target.value,
                    })
                  }
                />
                <RecipientFormattingControls
                  value={draft.signatoryTitleFormatting}
                  onChange={(signatoryTitleFormatting) =>
                    updateDraft((current) => ({
                      ...current,
                      signatoryTitleFormatting,
                    }))
                  }
                  disabled={readOnly}
                  isArabic={isArabic}
                />
              </Form.Group>

              <Form.Group className="min-w-0 xl:col-span-2">
                <Form.Label>{text(isArabic, "ملاحظات", "Notes")}</Form.Label>

                <Form.Control
                  as="textarea"
                  rows={3}
                  value={draft.notes}
                  maxLength={2000}
                  disabled={readOnly}
                  onChange={(event) =>
                    updateDraft({ ...draft, notes: event.target.value })
                  }
                />
              </Form.Group>

              {isSuperAdmin ? (
                <>
                  <Form.Check
                    type="switch"
                    label={text(isArabic, "تضمين الختم", "Include stamp")}
                    checked={draft.includeStamp}
                    disabled={readOnly}
                    onChange={(event) =>
                      updateDraft({
                        ...draft,

                        includeStamp: event.target.checked,
                      })
                    }
                  />

                  <Form.Check
                    type="switch"
                    label={text(isArabic, "تضمين التوقيع", "Include signature")}
                    checked={draft.includeSignature}
                    disabled={readOnly}
                    onChange={(event) =>
                      updateDraft({
                        ...draft,

                        includeSignature: event.target.checked,
                      })
                    }
                  />
                </>
              ) : (
                <Alert variant="secondary" className="mb-0">
                  {text(
                    isArabic,

                    "سيتم تطبيق الختم والتوقيع عند الإصدار وفق إعدادات هوية المستند.",

                    "Stamp and signature are applied at issuance according to Document Branding settings.",
                  )}
                </Alert>
              )}
            </div>
          </section>
        </div>

        <div className="w-full min-w-0">
          {formErrors.contentBlocks && (
            <Alert variant="danger">{formErrors.contentBlocks}</Alert>
          )}

          <div className="w-full min-w-0 rounded-xl border border-slate-200 bg-white p-3 shadow-sm md:p-5 [&_.table-responsive]:overflow-x-auto [&_table]:min-w-[900px] [&_table_td]:min-w-[210px] [&_table_th]:min-w-[210px] [&_table_td]:align-top [&_table_th]:align-top [&_table_input]:min-w-0 [&_table_textarea]:min-w-0 [&_table_select]:min-w-0">
            <OfficialLetterContentEditor
              blocks={draft.contentBlocks}
              onChange={(contentBlocks) =>
                updateDraft({ ...draft, contentBlocks })
              }
              disabled={readOnly}
              isArabic={isArabic}
              documentLanguage={draft.language}
            />
          </div>
        </div>
      </div>

      <ConfirmDialog
        show={confirmIssue}
        onHide={() => setConfirmIssue(false)}
        onConfirm={issue}
        loading={mutationLoading}
        variant="warning"
        title={text(isArabic, "إصدار الخطاب الرسمي", "Issue official letter")}
        message={text(
          isArabic,

          "سيُخصص رقم رسمي ويُنشأ PDF نهائي غير قابل للتعديل. يتطلب التصحيح إبطال الخطاب وإنشاء خطاب جديد.",

          "An official number and immutable final PDF will be created. Corrections require VOID and a new letter.",
        )}
        confirmText={text(isArabic, "حفظ وإصدار", "Save and Issue")}
      />

      <OfficialLetterVoidDialog
        show={showVoid}
        onHide={() => setShowVoid(false)}
        onConfirm={voidLetter}
        loading={mutationLoading}
        isArabic={isArabic}
      />
    </div>
  );
}
