import { useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { PackageOpen } from "lucide-react";
import {
  clearPublicProgramError,
  fetchPublicPrograms,
} from "../../../redux/public/programSlice";
import ProgramCard from "../../../Components/shared/programs/ProgramCard";
import ErrorOverlay from "../../../Components/common/feedback/ErrorOverlay";
import LoadingOverlay from "../../../Components/common/feedback/LoadingOverlay";
import PageHeader from "../../../Components/layout/PageHeader";
import PublicPageLayout from "../../../Components/layout/PublicPageLayout";
import PublicButton from "../../../Components/shared/buttons/PublicButton";
import EmptyState from "../../../Components/shared/common/EmptyState";
import EntityFilter from "../../../Components/common/EntityFilter";
import PublicFiltersDrawer from "../../../Components/shared/filters/PublicFiltersDrawer";

// import {
//   fetchPublicPrograms,
//   clearPublicProgramError,
// } from "../../redux/slices/public/programSlice";

/*
=========================================================
PublicProgramListPage
=========================================================

أول صفحة عامة للعميل.

المهام:
1- جلب البرامج العامة من API
2- عرض البرامج المتاحة للعميل
3- دعم عربي / انجليزي
4- الانتقال إلى صفحة تفاصيل البرنامج
=========================================================
*/

export default function PublicProgramListPage() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();

  const isArabic = i18n.language === "ar";
  const [filters, setFilters] = useState({ search: "" });
  const filterConfig = useMemo(
    () => ({
      search: {
        label: isArabic ? "ابحث عن برنامج" : "Search programs",
        placeholder: isArabic ? "ابحث عن برنامج" : "Search programs",
      },
    }),
    [isArabic],
  );

  const {
    programs = [],
    loading,
    error,
  } = useSelector((state) => state.publicPrograms || {});
  useEffect(() => {
    dispatch(fetchPublicPrograms());

    return () => {
      dispatch(clearPublicProgramError());
    };
  }, [dispatch]);

  const filteredPrograms = useMemo(() => {
    const search = filters.search.trim().toLocaleLowerCase();
    if (!search) return programs;

    return programs.filter((program) =>
      [
        program.nameAr,
        program.nameEn,
        program.name?.ar,
        program.name?.en,
        program.shortDescriptionAr,
        program.shortDescriptionEn,
        program.descriptionAr,
        program.descriptionEn,
        program.serviceLevel,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLocaleLowerCase().includes(search)),
    );
  }, [filters.search, programs]);

  return (
    <PublicPageLayout>
        {/* Header */}
        <PageHeader
          eyebrowAr="برامج العمرة"
          eyebrowEn="Umrah Programs"
          titleAr="برامج العمرة"
          titleEn="Umrah Programs"
          subtitleAr="اختر البرنامج المناسب لك أو قم ببناء برنامج مخصص."
          subtitleEn="Choose a ready-made package or build your own custom package."
          actions={
            <PublicButton onClick={() => navigate("/custom-package")}>
              {t("buildCustomPackage", "بناء برنامج مخصص")}
            </PublicButton>
          }
        />

        {loading && <LoadingOverlay show overlay={false} size="sm" />}

        <ErrorOverlay show={!loading && Boolean(error)} message={error} />

        {!loading && !error && (
          <div
            className="grid gap-6 lg:grid-cols-[minmax(16rem,20rem)_minmax(0,1fr)]"
            dir={isArabic ? "rtl" : "ltr"}
          >
            <PublicFiltersDrawer
              title={isArabic ? "البحث والفلاتر" : "Search and filters"}
            >
              <EntityFilter
                filters={filters}
                setFilters={setFilters}
                config={filterConfig}
                initialFilters={{ search: "" }}
                layout="vertical"
                className="!mb-0 !rounded-none !bg-transparent !p-0 !shadow-none"
              />
            </PublicFiltersDrawer>

            <div className="min-w-0">
              {filteredPrograms.length === 0 ? (
                <EmptyState
                  icon={PackageOpen}
                  title={t("noProgramsFound", "لا توجد برامج متاحة حاليًا")}
                  description={t(
                    "noProgramsFoundDesc",
                    "سيتم عرض البرامج هنا عند توفرها",
                  )}
                />
              ) : (
                <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
                  {filteredPrograms.map((program) => (
                    <ProgramCard
                      key={program._id}
                      program={program}
                      isArabic={isArabic}
                      t={t}
                      onViewDetails={() => navigate(`/programs/${program._id}`)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
    </PublicPageLayout>
  );
}
