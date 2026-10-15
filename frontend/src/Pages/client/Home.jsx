import {
  ArrowUpRight,
  BriefcaseBusiness,
  PackageOpen,
  Sparkles,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";

import PageHeader from "../../Components/layout/PageHeader";
import PublicPageLayout from "../../Components/layout/PublicPageLayout";
import PublicSectionCard from "../../Components/layout/PublicSectionCard";

const BOOKING_OPTIONS = [
  {
    id: "ready-programs",
    path: "/programs",
    icon: PackageOpen,
    iconClassName: "bg-emerald-50 text-emerald-700",
    titleAr: "استعراض البرامج الجاهزة",
    titleEn: "Browse Ready-Made Packages",
    descriptionAr:
      "اختر من البرامج التي تم إعدادها مسبقًا بواسطة الإدارة، مع خدمات وفنادق ونقل محددة.",
    descriptionEn:
      "Choose from programs prepared in advance, with selected services, accommodation, and transport.",
    actionAr: "عرض البرامج",
    actionEn: "Browse Programs",
  },
  {
    id: "custom-package",
    path: "/custom-package-builder",
    icon: Sparkles,
    iconClassName: "bg-sky-50 text-sky-700",
    titleAr: "إنشاء برنامج مخصص",
    titleEn: "Build a Custom Package",
    descriptionAr:
      "صمّم برنامجك بنفسك باختيار الفنادق، النقل، التأشيرات، الرحلات والخدمات الإضافية.",
    descriptionEn:
      "Create your own package by choosing accommodation, transport, visas, trips, and additional services.",
    actionAr: "ابدأ التصميم",
    actionEn: "Start Building",
  },
  {
    id: "individual-services",
    path: "/services",
    icon: BriefcaseBusiness,
    iconClassName: "bg-amber-50 text-amber-700",
    titleAr: "حجز خدمة منفردة",
    titleEn: "Book an Individual Service",
    descriptionAr:
      "احجز خدمة مستقلة مثل الرحلات الجوية، السكن، النقل، التأشيرات، الزيارات أو الخدمات الإضافية.",
    descriptionEn:
      "Book one service on its own, such as flights, accommodation, transport, visas, visits, or extras.",
    actionAr: "استعراض الخدمات",
    actionEn: "Browse Services",
  },
];

export default function Home() {
  const { i18n } = useTranslation();
  const isArabic = i18n.language === "ar";

  return (
    <PublicPageLayout>
      <PageHeader
        center
        titleAr="منصة حجز برامج العمرة"
        titleEn="Umrah Program Booking Platform"
        subtitleAr="اختر طريقة الحجز المناسبة لك، من البرامج الجاهزة أو تصميم برنامج مخصص أو حجز خدمة بشكل منفصل."
        subtitleEn="Choose the booking option that suits you: a ready-made package, a custom package, or an individual service."
        className="mx-auto mb-8 max-w-3xl"
      />

      <nav
        aria-label={isArabic ? "خيارات الحجز" : "Booking options"}
        className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3"
      >
        {BOOKING_OPTIONS.map((option) => {
          const Icon = option.icon;

          return (
            <Link
              key={option.id}
              to={option.path}
              className="group block rounded-2xl text-start no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              <PublicSectionCard className="flex h-full flex-col transition duration-200 group-hover:-translate-y-0.5 group-hover:border-emerald-200 group-hover:shadow-md">
                <span
                  className={`mb-5 inline-flex h-12 w-12 items-center justify-center rounded-xl ${option.iconClassName}`}
                >
                  <Icon size={24} aria-hidden="true" />
                </span>

                <h2 className="text-xl font-bold text-slate-900">
                  {isArabic ? option.titleAr : option.titleEn}
                </h2>

                <p className="mt-3 flex-1 text-sm leading-6 text-slate-600">
                  {isArabic ? option.descriptionAr : option.descriptionEn}
                </p>

                <span className="mt-6 inline-flex items-center gap-2 font-bold text-primary">
                  {isArabic ? option.actionAr : option.actionEn}
                  <ArrowUpRight size={17} aria-hidden="true" />
                </span>
              </PublicSectionCard>
            </Link>
          );
        })}
      </nav>
    </PublicPageLayout>
  );
}
