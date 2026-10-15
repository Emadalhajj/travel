import { useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "react-toastify";

import PageHeader from "../../../Components/layout/PageHeader";
import AdminPageActions from "../../../Components/layout/AdminPageActions";
import ActionButton from "../../../Components/common/buttons/ActionButton";
import EntityFilter from "../../../Components/common/EntityFilter";
import UniversalTable from "../../../Components/common/tables/UniversalTable";
import Pagination from "../../../Components/common/Pagination";
import ConfirmDialog from "../../../Components/common/ConfirmModal";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import StatusBadge from "../../../Components/shared/common/StatusBadge";
import useAuthorization from "../../../hooks/auth/useAuthorization";
import { buildQuery } from "../../../Utils/buildQuery";
import {
  archiveOfficialLetter,
  createOfficialLetter,
  deleteOfficialLetter,
  fetchOfficialLetters,
  setLimit,
  setPage,
  unarchiveOfficialLetter,
} from "../../../redux/officialLetters/officialLetterSlice";
import {
  apiDownloadOfficialLetter,
  apiPreviewOfficialLetter,
  downloadPdfBlob,
  getBlobFilename,
  printPdfBlob,
} from "../../../services/api/admin/officialLetters";

const INITIAL_FILTERS = {
  search: "",
  status: "",
  language: "",
  archived: "",
  dateFrom: "",
  dateTo: "",
  sort: "-createdAt",
};
const localized = (isArabic, ar, en) => (isArabic ? ar : en);
const formatDate = (value, language) =>
  value
    ? new Intl.DateTimeFormat(
        language === "ar" ? "ar-SA-u-ca-gregory" : "en-GB",
        { dateStyle: "medium" },
      ).format(new Date(value))
    : "—";
const currentRiyadhDate = (now = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .formatToParts(now)
    .reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const copyBlocks = (blocks = []) => JSON.parse(JSON.stringify(blocks));
export const buildOfficialLetterClonePayload = (
  letter,
  isSuperAdmin,
  now = new Date(),
) => {
  const payload = {
    language: letter.language,
    letterDate: currentRiyadhDate(now),
    recipient: {
      organization: letter.recipient?.organization || "",
      organizationSuffix: letter.recipient?.organizationSuffix || "",
      name: letter.recipient?.name || "",
      title: letter.recipient?.title || "",
      position: letter.recipient?.position || "",
      personSuffix: letter.recipient?.personSuffix || "",
      attentionTo: letter.recipient?.attentionTo || "",
    },
    recipientFormatting: copyBlocks([letter.recipientFormatting || {}])[0],
    subject: letter.subject || "",
    subjectFormatting: copyBlocks([letter.subjectFormatting || {}])[0],
    signatoryName: letter.signatoryName || "",
    signatoryNameFormatting: copyBlocks([
      letter.signatoryNameFormatting || {},
    ])[0],
    signatoryTitle: letter.signatoryTitle || "",
    signatoryTitleFormatting: copyBlocks([
      letter.signatoryTitleFormatting || {},
    ])[0],
    contentBlocks: copyBlocks(letter.contentBlocks),
    notes: letter.notes || "",
  };
  return isSuperAdmin
    ? {
        ...payload,
        includeStamp: letter.includeStamp !== false,
        includeSignature: letter.includeSignature !== false,
      }
    : payload;
};

export default function AdminOfficialLettersPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  const isArabic = i18n.language === "ar";
  const { isSuperAdmin } = useAuthorization();
  const { items, pagination, loading, mutationLoading, error } = useSelector(
    (state) => state.officialLetters,
  );
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [operation, setOperation] = useState(null);
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const timeout = window.setTimeout(
      () => setDebouncedSearch(filters.search),
      300,
    );
    return () => window.clearTimeout(timeout);
  }, [filters.search]);
  const { status, language, archived, dateFrom, dateTo, sort } = filters;
  const query = useMemo(
    () =>
      buildQuery(
        {
          search: debouncedSearch,
          status,
          language,
          archived,
          dateFrom,
          dateTo,
          sort,
        },
        { page: pagination.page, limit: pagination.limit },
      ),
    [
      debouncedSearch,
      status,
      language,
      archived,
      dateFrom,
      dateTo,
      sort,
      pagination.page,
      pagination.limit,
    ],
  );
  useEffect(() => {
    dispatch(fetchOfficialLetters(query));
  }, [dispatch, query]);
  const updateFilters = (updater) => {
    dispatch(setPage(1));
    setFilters(updater);
  };
  const filterConfig = useMemo(
    () => ({
      search: {
        type: "text",
        col: 3,
        placeholder: localized(
          isArabic,
          "ابحث بالرقم أو المستلم أو الموضوع",
          "Search number, recipient or subject",
        ),
      },
      status: {
        type: "select",
        col: 2,
        options: [
          { value: "DRAFT", labelAr: "مسودة", labelEn: "Draft" },
          { value: "ISSUED", labelAr: "صادر", labelEn: "Issued" },
          { value: "VOID", labelAr: "باطل", labelEn: "Void" },
        ],
      },
      language: {
        type: "select",
        col: 2,
        placeholder: localized(isArabic, "لغة الخطاب", "Letter language"),
        options: [
          { value: "ar", labelAr: "العربية", labelEn: "Arabic" },
          { value: "en", labelAr: "الإنجليزية", labelEn: "English" },
        ],
      },
      archived: {
        type: "select",
        col: 2,
        placeholder: localized(isArabic, "الأرشفة", "Archive state"),
        options: [
          { value: "false", labelAr: "غير مؤرشف", labelEn: "Not archived" },
          { value: "true", labelAr: "مؤرشف", labelEn: "Archived" },
        ],
      },
      dateFrom: {
        type: "date",
        col: 2,
        placeholder: localized(isArabic, "من تاريخ", "From date"),
      },
      dateTo: {
        type: "date",
        col: 2,
        placeholder: localized(isArabic, "إلى تاريخ", "To date"),
      },
      sort: {
        type: "select",
        col: 2,
        showAllOption: false,
        options: [
          { value: "-createdAt", labelAr: "الأحدث", labelEn: "Newest" },
          { value: "createdAt", labelAr: "الأقدم", labelEn: "Oldest" },
          {
            value: "-letterDate",
            labelAr: "تاريخ الخطاب تنازلي",
            labelEn: "Letter date descending",
          },
          {
            value: "letterDate",
            labelAr: "تاريخ الخطاب تصاعدي",
            labelEn: "Letter date ascending",
          },
        ],
      },
    }),
    [isArabic],
  );
  const confirmOperation = async () => {
    if (!operation) return;
    try {
      if (operation.type === "delete")
        await dispatch(deleteOfficialLetter(operation.id)).unwrap();
      else if (operation.type === "archive")
        await dispatch(archiveOfficialLetter(operation.id)).unwrap();
      else await dispatch(unarchiveOfficialLetter(operation.id)).unwrap();
      toast.success(
        localized(isArabic, "تم تنفيذ العملية بنجاح", "Operation completed"),
      );
      setOperation(null);
      dispatch(fetchOfficialLetters(query));
    } catch (err) {
      toast.error(
        err?.message ||
          localized(isArabic, "تعذر تنفيذ العملية", "Operation failed"),
      );
    }
  };
  const resolvePdf = (row) =>
    row.status === "DRAFT"
      ? apiPreviewOfficialLetter(row.id || row._id)
      : apiDownloadOfficialLetter(row.id || row._id);
  const printLetter = async (row) => {
    try {
      const response = await resolvePdf(row);
      await printPdfBlob(response.data);
    } catch (err) {
      toast.error(
        err?.message || localized(isArabic, "تعذرت الطباعة", "Print failed"),
      );
    }
  };
  const downloadLetter = async (row) => {
    try {
      const response = await resolvePdf(row);
      downloadPdfBlob({
        blob: response.data,
        filename: getBlobFilename(
          response,
          `${row.letterNumber || "official-letter-draft"}.pdf`,
        ),
      });
    } catch (err) {
      toast.error(
        err?.message || localized(isArabic, "تعذر التحميل", "Download failed"),
      );
    }
  };
  const cloneLetter = async (row) => {
    try {
      const response = await dispatch(
        createOfficialLetter(
          buildOfficialLetterClonePayload(row, isSuperAdmin),
        ),
      ).unwrap();
      const clone = response.data;
      toast.success(
        localized(isArabic, "تم إنشاء مسودة جديدة", "New draft created"),
      );
      navigate(`/admin/official-letters/${clone.id || clone._id}`);
    } catch (err) {
      toast.error(
        err?.message || localized(isArabic, "تعذر نسخ الخطاب", "Clone failed"),
      );
    }
  };
  const columns = [
    {
      header: localized(isArabic, "الرقم", "Number"),
      render: (row) =>
        row.letterNumber || localized(isArabic, "مسودة", "Draft"),
    },
    {
      header: localized(isArabic, "التاريخ", "Date"),
      render: (row) => formatDate(row.letterDate, isArabic ? "ar" : "en"),
    },
    {
      header: localized(isArabic, "المستلم", "Recipient"),
      wrap: true,
      render: (row) =>
        row.recipient?.organization || row.recipient?.name || "—",
    },
    {
      header: localized(isArabic, "الموضوع", "Subject"),
      wrap: true,
      accessor: "subject",
    },
    {
      header: localized(isArabic, "اللغة", "Language"),
      render: (row) =>
        row.language === "ar"
          ? localized(isArabic, "العربية", "Arabic")
          : localized(isArabic, "الإنجليزية", "English"),
    },
    {
      header: localized(isArabic, "الحالة", "Status"),
      render: (row) => (
        <StatusBadge
          value={String(row.status || "").toLowerCase()}
          label={
            {
              DRAFT: localized(isArabic, "مسودة", "Draft"),
              ISSUED: localized(isArabic, "صادر", "Issued"),
              VOID: localized(isArabic, "باطل", "Void"),
            }[row.status]
          }
          tone={
            { DRAFT: "neutral", ISSUED: "success", VOID: "danger" }[row.status]
          }
          isArabic={isArabic}
        />
      ),
    },
    {
      header: localized(isArabic, "الأرشفة", "Archive"),
      render: (row) =>
        row.archivedAt ? localized(isArabic, "مؤرشف", "Archived") : "—",
    },
    {
      header: localized(isArabic, "الإجراءات", "Actions"),
      render: (row) => (
        <div className="d-flex flex-wrap justify-content-center gap-1">
          <ActionButton
            action={row.status === "DRAFT" ? "edit" : "view"}
            onClick={() =>
              navigate(`/admin/official-letters/${row.id || row._id}`)
            }
          />
          <ActionButton action="print" onClick={() => printLetter(row)} />
          <ActionButton action="download" onClick={() => downloadLetter(row)} />
          <ActionButton action="clone" onClick={() => cloneLetter(row)} />
          {row.status === "DRAFT" && (
            <ActionButton
              action="delete"
              onClick={() =>
                setOperation({ type: "delete", id: row.id || row._id })
              }
            />
          )}
          {isSuperAdmin && ["ISSUED", "VOID"].includes(row.status) && (
            <ActionButton
              action={row.archivedAt ? "retry" : "complete"}
              showLabel
              label={
                row.archivedAt
                  ? localized(isArabic, "إلغاء الأرشفة", "Unarchive")
                  : localized(isArabic, "أرشفة", "Archive")
              }
              onClick={() =>
                setOperation({
                  type: row.archivedAt ? "unarchive" : "archive",
                  id: row.id || row._id,
                })
              }
            />
          )}
        </div>
      ),
    },
  ];
  return (
    <div className="container-fluid py-2">
      <PageHeader
        titleAr="إدارة الخطابات الرسمية"
        titleEn="Official Correspondence"
        subtitleAr="إنشاء وإصدار وحفظ الخطابات الرسمية"
        subtitleEn="Create, issue and retain official letters"
        actions={
          <AdminPageActions>
            <ActionButton
              action="add"
              showLabel
              label={localized(isArabic, "إنشاء خطاب", "New Letter")}
              onClick={() => navigate("/admin/official-letters/new")}
            />
          </AdminPageActions>
        }
      />
      <LoadingOverlay show={loading} />
      <ErrorOverlay
        show={Boolean(error)}
        message={typeof error === "string" ? error : error?.message}
      />
      <EntityFilter
        filters={filters}
        setFilters={updateFilters}
        config={filterConfig}
        initialFilters={INITIAL_FILTERS}
      />
      <UniversalTable
        columns={columns}
        data={items}
        lang={isArabic ? "ar" : "en"}
        emptyMessage={localized(
          isArabic,
          "لا توجد خطابات رسمية",
          "No official letters found",
        )}
      />
      <Pagination
        total={pagination.total}
        page={pagination.page}
        limit={pagination.limit}
        totalPages={pagination.totalPages}
        onPageChange={(page) => dispatch(setPage(page))}
        onLimitChange={(limit) => dispatch(setLimit(limit))}
      />
      <ConfirmDialog
        show={Boolean(operation)}
        onHide={() => setOperation(null)}
        onConfirm={confirmOperation}
        loading={mutationLoading}
        variant={operation?.type === "delete" ? "delete" : "archive"}
        title={localized(isArabic, "تأكيد العملية", "Confirm operation")}
        message={
          operation?.type === "delete"
            ? localized(
                isArabic,
                "سيتم حذف المسودة نهائيًا.",
                "The draft will be permanently deleted.",
              )
            : localized(
                isArabic,
                "سيتم تغيير حالة الأرشفة فقط دون تغيير حالة الخطاب.",
                "Only archive metadata changes; the letter lifecycle status remains unchanged.",
              )
        }
      />
    </div>
  );
}
