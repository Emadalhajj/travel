/*
SearchableSelectField.jsx

وظيفته:

حقول البحث.

يعتمد على react-select
*/
import Select from "react-select";
import { set } from "../utils/objectPath";

export default function SearchableSelectField(props) {
  const {
    field,
    loadingCities,
    getLocationOptions,
    getSelectedLocationOption,
    handleLocationSelectChange,
    isArabic,
    fieldErrors,
    helpers,
    describedBy,
    setFormState,
  } = props;

  const fieldPath = helpers.getFieldStatePath(field);

  const hasError = Boolean(fieldErrors?.[fieldPath]);

  if (field.searchableOptions) {
    const options = (field.options || []).map((option) => ({
      ...option,
      label: isArabic
        ? option.labelAr || option.labelEn || option.label || ""
        : option.labelEn || option.labelAr || option.label || "",
    }));
    const currentValue = helpers.getFieldValue(field);

    return (
      <Select
        inputId={fieldPath}
        instanceId={fieldPath}
        value={options.find((option) => option.value === currentValue) || null}
        options={options}
        onChange={(selected) => {
          const value = selected?.value || "";
          setFormState((current) => set(current, field.name, value));
          helpers.validateField(field, value);
        }}
        onInputChange={(inputValue, action) => {
          if (action.action === "input-change") field.onSearch?.(inputValue);
          return inputValue;
        }}
        onMenuOpen={field.onMenuOpen}
        isLoading={Boolean(field.loading)}
        loadingMessage={() =>
          field.loadingMessage || (isArabic ? "جارٍ التحميل..." : "Loading...")
        }
        noOptionsMessage={() =>
          field.noOptionsMessage || (isArabic ? "لا توجد نتائج" : "No results")
        }
        isDisabled={Boolean(field.disabled)}
        isSearchable
        openMenuOnClick
        filterOption={null}
        isRtl={isArabic}
        placeholder={isArabic ? "ابحث واختر..." : "Search and select..."}
        menuPortalTarget={
          typeof document === "undefined" ? undefined : document.body
        }
        menuPosition="fixed"
        styles={{
          menuPortal: (base) => ({
            ...base,
            zIndex: "var(--z-tooltip)",
          }),
        }}
        aria-invalid={hasError || undefined}
        aria-required={field.required || undefined}
        aria-describedby={describedBy}
      />
    );
  }

  return (
    <Select
      styles={{
        control: (base, state) => ({
          ...base,
          minHeight: "var(--height-input)",
          borderRadius: "var(--radius-app)",
          backgroundColor: "rgb(var(--color-surface))",
          borderColor: hasError
            ? "rgb(var(--color-danger))"
            : state.isFocused
              ? "rgb(var(--color-primary))"
              : "rgb(var(--color-border))",
          boxShadow: state.isFocused
            ? "0 0 0 2px rgb(var(--color-focus) / 0.2)"
            : "none",
          ":hover": {
            borderColor: hasError
              ? "rgb(var(--color-danger))"
              : "rgb(var(--color-border-strong))",
          },
        }),
        placeholder: (base) => ({
          ...base,
          color: "rgb(var(--color-text-subtle))",
        }),
        singleValue: (base) => ({ ...base, color: "rgb(var(--color-text))" }),
        dropdownIndicator: (base) => ({
          ...base,
          color: "rgb(var(--color-text-subtle))",
        }),
        menu: (base) => ({
          ...base,
          marginTop: "var(--space-2)",
          borderRadius: "var(--radius-app)",
          borderColor: "rgb(var(--color-border))",
          boxShadow: "var(--shadow-app-lg)",
          overflow: "hidden",
          animation:
            "select-menu-enter var(--duration-fast) var(--ease-standard)",
        }),
        menuPortal: (base) => ({
          ...base,
          zIndex: "var(--z-tooltip)",
        }),
        menuList: (base) => ({
          ...base,
          maxHeight: 320,
          padding: "var(--space-2)",
        }),
        option: (base, state) => ({
          ...base,
          minHeight: "var(--height-input)",
          padding: "var(--space-2) var(--space-5)",
          borderRadius: "var(--radius-app-sm)",
          color: "rgb(var(--color-text))",
          backgroundColor:
            state.isSelected || state.isFocused
              ? "rgb(var(--color-surface-muted))"
              : "rgb(var(--color-surface))",
        }),
      }}
      inputId={fieldPath}
      instanceId={fieldPath}
      value={getSelectedLocationOption(field)}
      options={getLocationOptions(field)}
      onChange={(selected) => {
        handleLocationSelectChange(selected, field);
        helpers.validateField(field, selected?.value || "");
      }}
      isLoading={field.optionsSource === "cities" && loadingCities}
      isDisabled={Boolean(field.disabled)}
      placeholder={isArabic ? "ابحث واختر..." : "Search..."}
      isSearchable
      isRtl={isArabic}
      menuPortalTarget={
        typeof document === "undefined" ? undefined : document.body
      }
      menuPosition="fixed"
      aria-invalid={hasError || undefined}
      aria-required={field.required || undefined}
      aria-describedby={describedBy}
    />
  );
}
