/*
DefaultField.jsx

وظيفته:

كل input عادي.
*/
import { Form } from "react-bootstrap";
import CalendarField from "../../common/CalendarField";
import CustomSelect from "../../ui/CustomSelecte";

import { set } from "../utils/objectPath";
import { cn } from "../../../lib/utils";

const CONTROL_BASE_CLASS =
  "!h-input !min-h-[var(--height-input)] !w-full !rounded-app !border-line !bg-surface !py-app-2 !text-sm !leading-body !text-content !shadow-none placeholder:!text-content-subtle hover:!border-line-strong focus:!border-primary focus:!shadow-none focus:!ring-2 focus:!ring-focus/20 disabled:!cursor-not-allowed disabled:!border-line disabled:!bg-surface-muted disabled:!text-disabled-content read-only:!border-line read-only:!bg-surface-muted read-only:!text-content-muted";

const TEXTAREA_CLASS =
  "!h-auto !min-h-24 resize-y";

const SELECT_CLASS =
  "cursor-pointer disabled:!cursor-not-allowed";

function resolvePlaceholder(field, isArabic) {
  return field.placeholder || (isArabic ? field.placeholderAr : field.placeholderEn) || undefined;
}

function getInputDirection(field, isArabic) {
  if (field.dir) return field.dir;

  return ["email", "number", "password"].includes(field.type)
    ? "ltr"
    : isArabic
      ? "rtl"
      : "ltr";
}

export default function DefaultField(props) {

  const {
    field,
    formState,
    setFormState,
    fieldErrors,
    helpers,
    isArabic,
    describedBy,
  } = props;

  const {
    getFieldValue,
    getFieldStatePath,
  } = helpers;

  const fieldPath = getFieldStatePath(field);

  const value =
    getFieldValue(field);

  const error =
    fieldErrors?.[
      getFieldStatePath(field)
    ];

  const placeholder = resolvePlaceholder(field, isArabic);
  const direction = getInputDirection(field, isArabic);
  const forceLtrAlignment = direction === "ltr" && isArabic;
  const controlClassName = cn(
    CONTROL_BASE_CLASS,
    field.type !== "select" && "!px-app-3",
    error && "!border-danger focus:!border-danger focus:!ring-danger/20",
    forceLtrAlignment && "!text-left",
  );

 const applyValue = (rawValue, checked = false) => {
  let newValue = rawValue;

  if (field.type === "checkbox") {
    newValue = checked;
  }

  if (field.type === "number") {
    newValue = rawValue === "" ? "" : Number(rawValue);
  }

  setFormState((prev) => {
    let updated = set(
      prev,
      getFieldStatePath(field),
      newValue,
    );

    /*
    يسمح للـConfig بتنظيف أو اشتقاق حقول مرتبطة عند
    تغيير قيمة حقل محدد، دون وضع Business Logic داخل
    UniversalForm.
    */
    if (typeof field.onValueChange === "function") {
      const transformed = field.onValueChange({
        value: newValue,
        previous: prev,
        next: updated,
      });

      if (
        transformed &&
        typeof transformed === "object"
      ) {
        updated = transformed;
      }
    }

    return updated;
  });

  helpers.validateField(field, newValue);
};

 const handleChange = (e) => {
  applyValue(e.target.value, e.target.checked);
 };

  if (["date", "datetime-local"].includes(field.type)) {
    return (
      <CalendarField
        id={getFieldStatePath(field)}
        value={value ?? ""}
        onChange={applyValue}
        min={typeof field.min === "function" ? field.min(formState) : field.min}
        max={typeof field.max === "function" ? field.max(formState) : field.max}
        required={field.required}
        disabled={Boolean(field.disabled || field.readOnly)}
        portalWithinModal={field.portalWithinModal !== false}
        error={error}
        isArabic={isArabic}
        showMessage={false}
        includeTime={field.type === "datetime-local"}
        ariaDescribedBy={describedBy}
      />
    );
  }

  // ================= SELECT =================

  const resolvedOptions =
  typeof field.options === "function"
    ? field.options(formState)
    : field.options || [];

  if (field.type === "select") {

    const selectPlaceholder = placeholder || (isArabic ? "اختر..." : "Select...");

    return (
      <>

        <CustomSelect
          value={value ?? ""}
          id={fieldPath}
          name={fieldPath}
          onChange={(newValue) => applyValue(String(newValue ?? ""))}
          className={cn(controlClassName, SELECT_CLASS)}
          disabled={Boolean(field.disabled)}
          ariaLabel={isArabic ? field.labelAr || field.labelEn : field.labelEn || field.labelAr}
          ariaDescribedBy={describedBy}
          ariaRequired={field.required}
          hasError={Boolean(error)}
          placeholder={selectPlaceholder}
          showAllOption={false}
          options={[{ value: "", labelAr: selectPlaceholder, labelEn: selectPlaceholder }, ...(resolvedOptions || [])]}
        />

      </>
    );
  }

  // ================= TEXTAREA =================
  if (field.type === "textarea") {

    return (
      <>

        <Form.Control
          as="textarea"
          rows={field.rows || 4}
          value={value ?? ""}
          id={fieldPath}
          name={fieldPath}
          onChange={handleChange}
          isInvalid={!!error}
          className={cn(controlClassName, TEXTAREA_CLASS)}
          readOnly={Boolean(field.readOnly)}
          disabled={Boolean(field.disabled)}
          aria-describedby={describedBy}
          aria-invalid={Boolean(error) || undefined}
          placeholder={placeholder}
          dir={direction}
        />

      </>
    );
  }

  // ================= CHECKBOX =================
  if (field.type === "checkbox") {

    return (
      <Form.Check
        type="checkbox"
        label={
          isArabic
            ? field.labelAr
            : field.labelEn
        }
        checked={!!value}
        id={fieldPath}
        name={fieldPath}
        onChange={handleChange}
        isInvalid={!!error}
        aria-describedby={describedBy}
      />
    );
  }

  // ================= DEFAULT INPUT =================
  return (
    <>

      <Form.Control
        type={
          field.type || "text"
        }
        value={value ?? ""}
        id={fieldPath}
        name={fieldPath}
        onChange={handleChange}
        isInvalid={!!error}
        className={controlClassName}
        readOnly={Boolean(field.readOnly)}
        disabled={Boolean(field.disabled)}
        min={field.min}
        aria-describedby={describedBy}
        aria-invalid={Boolean(error) || undefined}
        placeholder={placeholder}
        dir={direction}
      />

    </>
  );
}
