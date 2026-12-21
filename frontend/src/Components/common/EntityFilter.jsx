// import React from "react";
// import { Row, Col, Form } from "react-bootstrap";
// import { useTranslation } from "react-i18next";

// import CustomSelect from "../ui/CustomSelecte";
// import CalendarField from "./CalendarField";
// import ActionButton from "./buttons/ActionButton";

// const FILTER_NAMES = {
//   ar: {
//     bedType: "نوع السرير",
//     configurationType: "نوع الإعداد",
//     country: "الدولة",
//     city: "المدينة",
//     currency: "العملة",
//     environment: "البيئة",
//     hotelType: "نوع الفندق",
//     inventoryType: "نوع المخزون",
//     isActive: "الحالة",
//     isPublic: "الظهور",
//     paymentMethodCode: "طريقة الدفع",
//     provider: "المزود",
//     scope: "النطاق",
//     sectionCode: "القسم",
//     sort: "الترتيب",
//     source: "المصدر",
//     status: "الحالة",
//     subtype: "النوع الفرعي",
//     type: "النوع",
//   },
//   en: {
//     bedType: "Bed Type",
//     configurationType: "Configuration Type",
//     country: "Country",
//     city: "City",
//     currency: "Currency",
//     environment: "Environment",
//     hotelType: "Hotel Type",
//     inventoryType: "Inventory Type",
//     isActive: "Status",
//     isPublic: "Visibility",
//     paymentMethodCode: "Payment Method",
//     provider: "Provider",
//     scope: "Scope",
//     sectionCode: "Section",
//     sort: "Sort",
//     source: "Source",
//     status: "Status",
//     subtype: "Subtype",
//     type: "Type",
//   },
// };

// export const resolveFilterPlaceholder = ({ key, field, lang }) =>
//   field.placeholder ||
//   FILTER_NAMES[lang === "ar" ? "ar" : "en"]?.[key] ||
//   (lang === "ar" ? "اختر..." : "Select...");

// export default function EntityFilter({
//   filters = {},
//   setFilters,
//   config = {},
//   initialFilters,
//   onSearch,
//   onReset,
//   showSearchButton = false,
//   layout = "horizontal", // NEW: opt-in sidebar layout; no change to existing callers.
//   className = "",
// }) {
//   const { i18n } = useTranslation();
//   const lang = i18n.language || "ar";
//   const isArabic = lang === "ar";
//   const vertical = layout === "vertical";

//   const updateFilter = (key, value) => {
//     setFilters((current) => ({ ...current, [key]: value }));
//   };

//   const handleReset = () => {
//     if (initialFilters) {
//       setFilters(initialFilters);
//     } else {
//       setFilters((current) => {
//         const resetState = { ...current };
//         Object.keys(config).forEach((key) => {
//           resetState[key] = "";
//         });
//         return resetState;
//       });
//     }
//     onReset?.();
//   };

//   return (
//     <div
//       className={["mb-4 rounded bg-light p-3 shadow-sm", className]
//         .filter(Boolean)
//         .join(" ")}
//     >
//       <Row className="g-3 align-items-end">
//         {!config.search?.hidden && config.search?.type !== "label" && (
//           <Col xs={12} md={vertical ? 12 : config.search?.col || 2}>
//             {vertical && config.search?.label && (
//               <Form.Label className="mb-1 text-sm fw-semibold">
//                 {config.search.label}
//               </Form.Label>
//             )}
//             <Form.Control
//               type="search"
//               className="entity-filter-control"
//               placeholder={
//                 config.search?.placeholder ||
//                 (isArabic ? "ابحث..." : "Search...")
//               }
//               value={filters.search ?? ""}
//               onChange={(event) => updateFilter("search", event.target.value)}
//               aria-label={
//                 config.search?.placeholder || (isArabic ? "بحث" : "Search")
//               }
//             />
//           </Col>
//         )}

//         {!config.search?.hidden && config.search?.type === "label" && (
//           <Col xs={12} md={vertical ? 12 : config.search?.col || 3}>
//             <Form.Label className="mb-0">
//               <strong>{config.search.label}</strong>
//             </Form.Label>
//           </Col>
//         )}

//         {Object.entries(config).map(([key, field]) => {
//           if (key === "search") return null;
//           const placeholder = resolveFilterPlaceholder({ key, field, lang });
//           return (
//             <Col xs={12} md={vertical ? 12 : field.col || 2} key={key}>
//               {vertical && field.label && (
//                 <Form.Label className="mb-1 text-sm fw-semibold">
//                   {field.label}
//                 </Form.Label>
//               )}
//               {field.type === "date" ? (
//                 <CalendarField
//                   id={key}
//                   value={filters[key] ?? ""}
//                   onChange={(value) => updateFilter(key, value)}
//                   min={field.min}
//                   max={field.max}
//                   isArabic={isArabic}
//                   showMessage={false}
//                   className="entity-filter-control"
//                 />
//               ) : field.type === "select" ? (
//                 <CustomSelect
//                   id={`filter-${key}`}
//                   ariaLabel={placeholder}
//                   value={filters[key] ?? ""}
//                   onChange={(value) => {
//                     if (field.customOnChange) {
//                       field.customOnChange(value, setFilters, filters);
//                       return;
//                     }
//                     updateFilter(key, value);
//                   }}
//                   options={field.options || []}
//                   placeholder={placeholder}
//                   showAllOption={field.showAllOption !== false}
//                   className="entity-filter-control"
//                 />
//               ) : (
//                 <Form.Control
//                   type={field.type || "text"}
//                   className="entity-filter-control"
//                   placeholder={field.placeholder || ""}
//                   value={filters[key] ?? ""}
//                   onChange={(event) => updateFilter(key, event.target.value)}
//                   aria-label={placeholder}
//                 />
//               )}
//             </Col>
//           );
//         })}

//         <Col
//           xs={12}
//           md={vertical ? 12 : "auto"}
//           className="d-flex flex-wrap align-items-end gap-2"
//         >
//           {showSearchButton && (
//             <ActionButton
//               action="apply"
//               onClick={() => onSearch?.(filters)}
//               showLabel
//             />
//           )}
//           <ActionButton action="reset" onClick={handleReset} showLabel />
//         </Col>
//       </Row>
//     </div>
//   );
// } ---------------------------------

// src/components/common/EntityFilter.jsx

import React from "react";
import { Form } from "react-bootstrap";
import { useTranslation } from "react-i18next";

import CustomSelect from "../ui/CustomSelecte";
import CalendarField from "./CalendarField";
import ActionButton from "./buttons/ActionButton";

const FILTER_NAMES = {
  ar: {
    bedType: "نوع السرير",
    configurationType: "نوع الإعداد",
    country: "الدولة",
    city: "المدينة",
    currency: "العملة",
    environment: "البيئة",
    hotelType: "نوع الفندق",
    inventoryType: "نوع المخزون",
    isActive: "الحالة",
    isPublic: "الظهور",
    paymentMethodCode: "طريقة الدفع",
    provider: "المزود",
    scope: "النطاق",
    sectionCode: "القسم",
    sort: "الترتيب",
    source: "المصدر",
    status: "الحالة",
    subtype: "النوع الفرعي",
    type: "النوع",
  },

  en: {
    bedType: "Bed Type",
    configurationType: "Configuration Type",
    country: "Country",
    city: "City",
    currency: "Currency",
    environment: "Environment",
    hotelType: "Hotel Type",
    inventoryType: "Inventory Type",
    isActive: "Status",
    isPublic: "Visibility",
    paymentMethodCode: "Payment Method",
    provider: "Provider",
    scope: "Scope",
    sectionCode: "Section",
    sort: "Sort",
    source: "Source",
    status: "Status",
    subtype: "Subtype",
    type: "Type",
  },
};

export const resolveFilterPlaceholder = ({ key, field, lang }) =>
  field.placeholder ||
  FILTER_NAMES[lang === "ar" ? "ar" : "en"]?.[key] ||
  (lang === "ar" ? "اختر..." : "Select...");

export default function EntityFilter({
  filters = {},
  setFilters,
  config = {},

  // الحالة الأصلية للفلاتر عند Reset
  initialFilters,

  // اختياري: عند وجود زر Apply
  onSearch,

  // اختياري: تنفيذ إضافي بعد Reset
  onReset,

  // إظهار زر "تطبيق الفلاتر"
  showSearchButton = false,
  searchButtonLoading = false,
  searchButtonLabel,

  className = "",
  layout = "horizontal",
}) {
  const { i18n } = useTranslation();
  const [expandedFilters, setExpandedFilters] = React.useState({});

  const lang = i18n.language || "ar";
  const isArabic = lang === "ar";

  /* =========================
   * UPDATE FILTER
   * ========================= */

  const updateFilter = (key, value) => {
    setFilters((current) => ({
      ...current,
      [key]: value,
    }));
  };

  /* =========================
   * RESET FILTERS
   * ========================= */

  const handleReset = () => {
    if (initialFilters) {
      setFilters(initialFilters);
    } else {
      /*
       * Fallback للصفحات القديمة التي لا ترسل initialFilters.
       *
       * نحافظ على أي state غير موجود في config
       * بدل حذفه بالكامل.
       */
      setFilters((current) => {
        const resetState = {
          ...current,
        };

        Object.keys(config).forEach((key) => {
          resetState[key] =
            config[key]?.type === "checkboxes" ? [] : "";
        });

        return resetState;
      });
    }

    return onReset?.();
  };

  /* =========================
   * APPLY FILTERS
   * ========================= */

  const handleSearch = () => onSearch?.(filters);

  /* =========================
   * RENDER
   * ========================= */

  return (
    <div
      role="search"
      aria-label={isArabic ? "فلاتر البحث" : "Search filters"}
      dir={isArabic ? "rtl" : "ltr"}
      className={[
        "mb-app-4 rounded-app bg-surface p-app-4 shadow-app",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div
        className={
          layout === "vertical"
            ? "flex flex-col items-stretch gap-app-3 overflow-visible"
            : "flex flex-wrap items-end gap-app-3 overflow-x-auto pb-app-1 md:flex-nowrap"
        }
      >
        {/* =========================
            GENERAL SEARCH
           ========================= */}

        {!config.search?.hidden && config.search?.type !== "label" && (
          <div
            className={
              layout === "vertical"
                ? "w-full min-w-0"
                : "min-w-48 shrink grow basis-0"
            }
          >
            {layout === "vertical" && config.search?.label && (
              <Form.Label
                htmlFor="filter-search"
                className="mb-1 text-sm font-semibold text-content"
              >
                {config.search.label}
              </Form.Label>
            )}
            <Form.Control
              id="filter-search"
              type="search"
              className="entity-filter-control"
              placeholder={
                config.search?.placeholder ||
                (isArabic ? "ابحث..." : "Search...")
              }
              value={filters.search ?? ""}
              onChange={(event) => updateFilter("search", event.target.value)}
              disabled={Boolean(config.search?.disabled)}
              aria-label={
                config.search?.placeholder || (isArabic ? "بحث" : "Search")
              }
            />
          </div>
        )}

        {/* =========================
            SEARCH LABEL
           ========================= */}

        {!config.search?.hidden && config.search?.type === "label" && (
          <div
            className={
              layout === "vertical"
                ? "w-full min-w-0"
                : "min-w-48 shrink grow basis-0"
            }
          >
            <Form.Label className="mb-0 text-sm font-semibold leading-body text-content">
              <strong>{config.search.label}</strong>
            </Form.Label>
          </div>
        )}

        {/* =========================
            DYNAMIC FILTERS
           ========================= */}

        {Object.entries(config).map(([key, field]) => {
          // Search تم عرضه بالأعلى
          if (key === "search") {
            return null;
          }

          const fieldPlaceholder = resolveFilterPlaceholder({
            key,
            field,
            lang,
          });

          return (
            <div
              className={
                layout === "vertical"
                  ? "w-full min-w-0"
                  : "min-w-48 shrink grow basis-0"
              }
              key={key}
            >
              {layout === "vertical" && field.label && (
                <Form.Label
                  htmlFor={field.type === "date" ? key : `filter-${key}`}
                  className="mb-1 text-sm font-semibold text-content"
                >
                  {field.label}
                </Form.Label>
              )}
              {/* DATE */}
              {field.type === "date" ? (
                <CalendarField
                  id={key}
                  value={filters[key] ?? ""}
                  onChange={(value) => updateFilter(key, value)}
                  min={field.min}
                  max={field.max}
                  required={field.required}
                  isArabic={isArabic}
                  showMessage={false}
                  className="entity-filter-control"
                  placeholder={
                    field.placeholder ||
                    (isArabic ? "اختر التاريخ" : "Choose date")
                  }
                />
              ) : field.type === "select" ? (
                /* SELECT */
                <CustomSelect
                  id={`filter-${key}`}
                  ariaLabel={fieldPlaceholder}
                  value={filters[key] ?? ""}
                  onChange={(newValue) => {
                    if (field.customOnChange) {
                      field.customOnChange(newValue, setFilters, filters);

                      return;
                    }

                    updateFilter(key, newValue);
                  }}
                  options={field.options || []}
                  placeholder={fieldPlaceholder}
                  showAllOption={field.showAllOption !== false}
                  disabled={Boolean(field.disabled)}
                  ariaRequired={field.required}
                  className="entity-filter-control"
                />
              ) : field.type === "checkboxes" ? (
                <div className="flex flex-col gap-2">
                  {(field.options || [])
                    .slice(0, expandedFilters[key] ? undefined : 4)
                    .map((option, index) => {
                      const value = option.value ?? option.key;
                      const selectedValues = Array.isArray(filters[key])
                        ? filters[key]
                        : [];
                      const id =
                        index === 0
                          ? `filter-${key}`
                          : `filter-${key}-${index}`;

                      return (
                        <Form.Check
                          key={String(value)}
                          id={id}
                          type="checkbox"
                          label={option.label}
                          checked={selectedValues.includes(value)}
                          disabled={Boolean(field.disabled)}
                          onChange={(event) =>
                            updateFilter(
                              key,
                              event.target.checked
                                ? [...new Set([...selectedValues, value])]
                                : selectedValues.filter(
                                    (selected) => selected !== value,
                                  ),
                            )
                          }
                        />
                      );
                    })}
                  {(field.options || []).length > 4 && (
                    <button
                      type="button"
                      className="self-start border-0 bg-transparent p-0 text-sm font-semibold text-primary"
                      aria-expanded={Boolean(expandedFilters[key])}
                      onClick={() =>
                        setExpandedFilters((current) => ({
                          ...current,
                          [key]: !current[key],
                        }))
                      }
                    >
                      {expandedFilters[key]
                        ? isArabic
                          ? "عرض أقل"
                          : "Show less"
                        : isArabic
                          ? "عرض المزيد"
                          : "Show more"}
                    </button>
                  )}
                </div>
              ) : (
                /* TEXT / NUMBER / OTHER */
                <Form.Control
                  id={`filter-${key}`}
                  type={field.type || "text"}
                  className="entity-filter-control"
                  placeholder={field.placeholder || ""}
                  value={filters[key] ?? ""}
                  onChange={(event) => updateFilter(key, event.target.value)}
                  disabled={Boolean(field.disabled)}
                  required={field.required}
                  min={field.min}
                  max={field.max}
                  aria-label={fieldPlaceholder}
                />
              )}
            </div>
          );
        })}

        {/* =========================
            ACTIONS
           ========================= */}

        <div className="flex shrink-0 flex-nowrap items-end gap-app-2 whitespace-nowrap">
          {showSearchButton && (
            <ActionButton
              action="apply"
              onClick={handleSearch}
              showLabel
              label={searchButtonLabel}
              loading={searchButtonLoading}
            />
          )}

          <ActionButton action="reset" onClick={handleReset} showLabel />
        </div>
      </div>
    </div>
  );
}
