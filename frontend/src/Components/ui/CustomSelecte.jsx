import React, {
  useState,
  useRef,
  useEffect,
  useId,
  useLayoutEffect,
} from "react";
import { createPortal } from "react-dom";
import i18n from "../../i18n";
import { cn } from "../../lib/utils";

export default function CustomSelect({
  options = [],
  value = "",
  onChange,
  placeholder = "اختر...",
  className = "",
  disabled = false,
  showAllOption = true,
  id,
  name,
  ariaLabel,
  ariaDescribedBy,
  ariaRequired,
  hasError = false,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [focusedOptionIndex, setFocusedOptionIndex] = useState(-1);
  const dropdownRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const optionRefs = useRef([]);
  const [menuPosition, setMenuPosition] = useState(null);
  const generatedId = useId();
  const lang = i18n.language || "ar";
  const isArabic = lang === "ar";
  const triggerId = id || `custom-select-${generatedId}`;
  const listboxId = `${triggerId}-listbox`;

  const visibleOptions = showAllOption
    ? options.filter((option) => option.value !== "")
    : options;
  const isSelectedValue = (optionValue) =>
    String(optionValue) === String(value ?? "");
  const selectedOption = visibleOptions.find(
    (option) => option.value !== "" && isSelectedValue(option.value),
  );
  const menuOptions = showAllOption
    ? [{ value: "", labelAr: "الكل", labelEn: "All" }, ...visibleOptions]
    : visibleOptions;

  const getOptionLabel = (option) => {
    if (!option) return "";
    if (lang === "ar")
      return option.labelAr || option.labelEn || option.label || "";
    return option.labelEn || option.labelAr || option.label || "";
  };

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target) &&
        !menuRef.current?.contains(event.target)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (disabled) {
      setIsOpen(false);
    }
  }, [disabled]);

  useLayoutEffect(() => {
    if (!isOpen || !triggerRef.current) return undefined;

    const updateMenuPosition = () => {
      const rect = triggerRef.current.getBoundingClientRect();
      const availableBelow = window.innerHeight - rect.bottom - 8;
      const availableAbove = rect.top - 8;
      const openAbove = availableBelow < 160 && availableAbove > availableBelow;
      const maxHeight = Math.max(
        120,
        Math.min(320, openAbove ? availableAbove : availableBelow),
      );

      setMenuPosition({
        left: rect.left,
        top: openAbove ? undefined : rect.bottom + 8,
        bottom: openAbove ? window.innerHeight - rect.top + 8 : undefined,
        width: rect.width,
        maxHeight,
        transformOrigin: openAbove ? "bottom" : "top",
        zIndex: triggerRef.current.closest(".modal")
          ? "var(--z-tooltip)"
          : "var(--z-dropdown)",
      });
    };

    updateMenuPosition();
    window.addEventListener("resize", updateMenuPosition);
    window.addEventListener("scroll", updateMenuPosition, true);

    return () => {
      window.removeEventListener("resize", updateMenuPosition);
      window.removeEventListener("scroll", updateMenuPosition, true);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && focusedOptionIndex >= 0) {
      optionRefs.current[focusedOptionIndex]?.focus();
    }
  }, [focusedOptionIndex, isOpen]);

  const closeAndRestoreFocus = () => {
    setIsOpen(false);
    setFocusedOptionIndex(-1);
    triggerRef.current?.focus();
  };

  const selectOption = (optionValue, restoreFocus = false) => {
    onChange(optionValue);
    setIsOpen(false);
    setFocusedOptionIndex(-1);

    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  };

  const openFromKeyboard = (index) => {
    if (disabled) return;

    setFocusedOptionIndex(index);
    setIsOpen(true);
  };

  const moveFocus = (currentIndex, nextIndex) => {
    const normalizedIndex = Math.min(
      Math.max(nextIndex, 0),
      menuOptions.length - 1,
    );
    setFocusedOptionIndex(normalizedIndex);
  };

  const selectedMenuIndex = Math.max(
    menuOptions.findIndex((option) => isSelectedValue(option.value)),
    0,
  );

  const handleTriggerKeyDown = (event) => {
    if (disabled) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      openFromKeyboard(selectedMenuIndex);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      openFromKeyboard(menuOptions.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openFromKeyboard(selectedMenuIndex);
    } else if (event.key === "Escape") {
      closeAndRestoreFocus();
    }
  };

  const handleOptionKeyDown = (event, option, index) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(index, index + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(index, index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveFocus(index, 0);
    } else if (event.key === "End") {
      event.preventDefault();
      moveFocus(index, menuOptions.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectOption(option.value, true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeAndRestoreFocus();
    } else if (event.key === "Tab") {
      setIsOpen(false);
      setFocusedOptionIndex(-1);
    }
  };

  return (
    <div
      className="relative w-full"
      ref={dropdownRef}
      dir={isArabic ? "rtl" : "ltr"}
    >
      <button
        ref={triggerRef}
        id={triggerId}
        name={name}
        value={value ?? ""}
        type="button"
        role="combobox"
        aria-label={ariaLabel || placeholder}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-activedescendant={
          isOpen && focusedOptionIndex >= 0
            ? `${listboxId}-option-${focusedOptionIndex}`
            : undefined
        }
        aria-describedby={ariaDescribedBy}
        aria-invalid={hasError || undefined}
        aria-required={ariaRequired || undefined}
        aria-disabled={disabled || undefined}
        dir={isArabic ? "rtl" : "ltr"}
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          setFocusedOptionIndex(-1);
          setIsOpen((open) => !open);
        }}
        onKeyDown={handleTriggerKeyDown}
        className={cn(
          "custom-select-trigger flex !h-input !min-h-[var(--height-input)] w-full items-center justify-between !rounded-app !border-line !bg-surface !text-start text-sm leading-body !text-content !shadow-none transition-colors duration-base hover:!border-line-strong focus-visible:!border-primary focus-visible:!outline-none focus-visible:!ring-2 focus-visible:!ring-focus/20 disabled:!cursor-not-allowed disabled:!border-line disabled:!bg-surface-muted disabled:!text-disabled-content",
          !selectedOption && "text-content-muted",
          className,
        )}
      >
        <span className="truncate">
          {selectedOption ? getOptionLabel(selectedOption) : placeholder}
        </span>

        <span
          aria-hidden="true"
          className={cn(
            "ms-app-2 shrink-0 text-content-subtle transition-transform duration-base",
            isOpen && "rotate-180",
          )}
        >
          ▼
        </span>
      </button>

      {/* تُعرض القائمة في document.body لتفادي قصّها داخل Modal.Body أو الحاويات القابلة للتمرير. */}
      {isOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            id={listboxId}
            ref={menuRef}
            role="listbox"
            aria-labelledby={triggerId}
          className="custom-select-menu select-menu-enter fixed overflow-y-auto overscroll-contain rounded-app border border-line bg-surface shadow-app-lg"
            style={menuPosition || { visibility: "hidden" }}
          >
            {menuOptions.map((option, index) => (
              <div
                key={String(option.value)}
                id={`${listboxId}-option-${index}`}
                ref={(element) => {
                  optionRefs.current[index] = element;
                }}
                role="option"
                aria-selected={isSelectedValue(option.value)}
                tabIndex={-1}
                onClick={() => selectOption(option.value)}
                onKeyDown={(event) => handleOptionKeyDown(event, option, index)}
                className={cn(
                "custom-select-option flex min-h-10 cursor-pointer items-center rounded-app-sm py-app-2 text-sm leading-body outline-none transition-colors duration-fast hover:bg-surface-muted focus:bg-surface-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus",
                  isSelectedValue(option.value)
                    ? "bg-surface-muted font-semibold text-content"
                    : "text-content",
                )}
              >
                {getOptionLabel(option)}
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
