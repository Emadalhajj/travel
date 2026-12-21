import { useState } from "react";
import { useTranslation } from "react-i18next";

import ActionButton from "../../common/buttons/ActionButton";

export default function PublicFiltersDrawer({ title, children }) {
  const { i18n } = useTranslation();
  const isArabic = i18n.language === "ar";
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="min-w-0" dir={isArabic ? "rtl" : "ltr"}>
      <div className="mb-4 lg:hidden">
        <ActionButton
          action="toggle"
          label={title}
          showLabel
          fullWidth
          expanded={isOpen}
          onClick={() => setIsOpen((open) => !open)}
        />
      </div>

      {isOpen && (
        <button
          type="button"
          aria-label={isArabic ? "إغلاق الفلاتر" : "Close filters"}
          onClick={() => setIsOpen(false)}
          className="fixed inset-0 z-40 bg-slate-950/40 lg:hidden"
        />
      )}

      <aside
        role={isOpen ? "dialog" : undefined}
        aria-modal={isOpen ? "true" : undefined}
        aria-label={title}
        className={[
          "fixed inset-y-0 start-0 z-50 w-[min(90vw,24rem)] overflow-y-auto",
          "border-e border-line bg-surface p-app-4 shadow-app-lg",
          "transition-transform duration-200",
          "lg:sticky lg:top-24 lg:block lg:max-h-[calc(100vh-7rem)] lg:w-auto",
          "lg:translate-x-0 lg:rtl:translate-x-0 lg:rounded-app-lg lg:border lg:shadow-app",
          isOpen
            ? "block translate-x-0"
            : "hidden -translate-x-full rtl:translate-x-full",
        ].join(" ")}
      >
        <div className="mb-app-4 flex items-center justify-between gap-app-2">
          <h2 className="m-0 text-lg font-semibold text-content">{title}</h2>
          <div className="lg:hidden">
            <ActionButton
              action="close"
              showLabel
              label={isArabic ? "إغلاق" : "Close"}
              onClick={() => setIsOpen(false)}
            />
          </div>
        </div>
        {children}
      </aside>
    </div>
  );
}
