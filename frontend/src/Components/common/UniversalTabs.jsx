import { useId, useRef } from "react";
import { NavLink } from "react-router-dom";

const baseListClass =
  "flex w-full min-w-0 items-center gap-1 overflow-x-auto whitespace-nowrap overscroll-x-contain";

const getTabClass = ({ variant, active }) => {
  const shared =
    "inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-4 py-2 text-sm font-semibold no-underline outline-none transition-colors focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2";

  if (variant === "pills") {
    return `${shared} rounded-full ${active ? "border-transparent bg-primary-soft text-primary" : "border-transparent text-content-muted hover:bg-surface-muted hover:text-content"}`;
  }

  return `${shared} ${active ? "border-primary text-primary" : "border-transparent text-content-muted hover:border-line-strong hover:text-content"}`;
};

export default function UniversalTabs({
  items = [],
  value,
  onChange,
  variant = "underline",
  ariaLabel,
  dir = "ltr",
  id,
}) {
  const generatedId = useId();
  const tabsId = id || generatedId;
  const tabRefs = useRef([]);
  const isNavigation = items.some((item) => item.to);

  const focusRelativeTab = (event, currentIndex) => {
    if (isNavigation) return;

    const right = event.key === "ArrowRight";
    const direction = right === (dir !== "rtl") ? 1 : -1;
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) {
      return;
    }

    event.preventDefault();
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : (currentIndex + direction + items.length) % items.length;
    tabRefs.current[nextIndex]?.focus();
    const nextItem = items[nextIndex];
    if (nextItem && !nextItem.disabled) onChange?.(nextItem.value);
  };

  return (
    <nav aria-label={ariaLabel} dir={dir} className="w-full min-w-0">
      <div
        role={isNavigation ? undefined : "tablist"}
        aria-label={isNavigation ? undefined : ariaLabel}
        aria-orientation={isNavigation ? undefined : "horizontal"}
        className={`${baseListClass} ${variant === "underline" ? "border-b border-line" : "pb-1"}`}
      >
        {items.map((item, index) => {
          const active = item.value === value;
          const Icon = item.icon;
          const tabId = `${tabsId}-tab-${index}`;
          const content = (
            <>
              {Icon && <Icon size={17} aria-hidden="true" />}
              <span>{item.label}</span>
            </>
          );
          const className = getTabClass({ variant, active });

          if (item.to) {
            return (
              <NavLink
                key={item.value}
                to={item.to}
                className={className}
                aria-current={active ? "page" : undefined}
                aria-label={item.label}
                onClick={() => onChange?.(item.value)}
              >
                {content}
              </NavLink>
            );
          }

          return (
            <button
              key={item.value}
              ref={(element) => {
                tabRefs.current[index] = element;
              }}
              id={tabId}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`${tabsId}-panel`}
              tabIndex={active ? 0 : -1}
              disabled={item.disabled}
              className={className}
              onClick={() => onChange?.(item.value)}
              onKeyDown={(event) => focusRelativeTab(event, index)}
            >
              {content}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
