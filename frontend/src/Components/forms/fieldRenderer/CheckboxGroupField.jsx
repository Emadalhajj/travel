/*
CheckboxGroupField.jsx

وظيفته:

checkbox متعدد.
*/
import { Form, Row, Col } from "react-bootstrap";
import { useState } from "react";

import { set } from "../utils/objectPath";
import { validateFormField } from "../utils/formValidation";

const customAmenityKey = (item) =>
  typeof item === "string"
    ? item.trim().toLocaleLowerCase()
    : `${item?.nameAr || ""}|${item?.nameEn || ""}`.trim().toLocaleLowerCase();

export default function CheckboxGroupField(props) {
  const [customAr, setCustomAr] = useState("");
  const [customEn, setCustomEn] = useState("");
  const [search, setSearch] = useState("");

  const { field, setFormState, isArabic, helpers, fieldErrors } = props;

  if (!field) {
    return null;
  }

  const options = (typeof field.options === "function" ? field.options(props.formState) : field.options || [])
    .filter((option) => !field.searchable || [option.labelAr, option.labelEn].some((label) => String(label || "").toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));

  const fieldPath = helpers.getFieldStatePath(field);

  const currentValue = helpers.getFieldValue(field);

  const hasError = Boolean(fieldErrors?.[fieldPath]);

  const usesArrayValue = field.valueMode === "array";

  const selectedValues = Array.isArray(currentValue) ? currentValue : [];

  const selectedObject =
    !usesArrayValue &&
    currentValue &&
    typeof currentValue === "object" &&
    !Array.isArray(currentValue)
      ? currentValue
      : {};
  const customItems = selectedValues.filter(
    (item) => item && typeof item === "object" && !Array.isArray(item),
  );
  const customArError = validateFormField({ name: "nameAr" }, customAr, isArabic);
  const customEnError = validateFormField({ name: "nameEn" }, customEn, isArabic);

  const addCustomAmenity = () => {
    const nameAr = customAr.trim();
    const nameEn = customEn.trim();
    if (!nameAr || !nameEn || customArError || customEnError) return;
    const nextItem = { nameAr, nameEn };
    const key = customAmenityKey(nextItem);
    if (
      selectedValues.some((item) => {
        const itemKey = customAmenityKey(item);
        return (
          itemKey === key ||
          itemKey === nameAr.toLocaleLowerCase() ||
          itemKey === nameEn.toLocaleLowerCase()
        );
      })
    )
      return;
    setFormState((prev) => set(prev, fieldPath, [...selectedValues, nextItem]));
    setCustomAr("");
    setCustomEn("");
    helpers.clearFieldError(field);
  };

  return (
    <div
      className={`border rounded p-3 bg-light ${
        hasError ? "border-danger" : ""
      }`}
    >
      {field.searchable && <Form.Control className="mb-3" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={isArabic ? "ابحث عن منتج" : "Search products"} />}
      <Row className="g-2">
        {options.map((opt) => {
          const optionValue = opt.value ?? opt.key;

          return (
            <Col md={4} sm={6} xs={12} key={optionValue}>
              <Form.Check
                label={isArabic ? opt.labelAr : opt.labelEn}
                checked={
                  usesArrayValue
                    ? selectedValues.includes(optionValue)
                    : !!selectedObject[optionValue]
                }
                onChange={(e) => {
                  const checked = e.target.checked;

                  const nextValue = usesArrayValue
                    ? checked
                      ? [...new Set([...selectedValues, optionValue])]
                      : selectedValues.filter((value) => value !== optionValue)
                    : {
                        ...selectedObject,
                        [optionValue]: checked,
                      };

                  setFormState((prev) => set(prev, fieldPath, nextValue));

                  helpers.clearFieldError(field);
                }}
              />
            </Col>
          );
        })}
      </Row>

      {field.allowCustomLocalized && usesArrayValue && (
        <div className="mt-3 border-top pt-3" dir={isArabic ? "rtl" : "ltr"}>
          <p className="mb-2 text-sm fw-semibold">
            {isArabic ? "إضافة مرفق آخر" : "Add another amenity"}
          </p>
          <Row className="g-2 align-items-end">
            <Col md={4}>
              <Form.Control
                value={customAr}
                onChange={(event) => setCustomAr(event.target.value)}
                placeholder={
                  isArabic ? "اسم المرفق بالعربية" : "Amenity name in Arabic"
                }
                dir="rtl"
                isInvalid={Boolean(customArError)}
                aria-invalid={Boolean(customArError)}
              />
              {customArError && <div role="alert" className="mt-app-1 text-sm leading-body text-danger">{customArError}</div>}
            </Col>
            <Col md={4}>
              <Form.Control
                value={customEn}
                onChange={(event) => setCustomEn(event.target.value)}
                placeholder={
                  isArabic
                    ? "اسم المرفق بالإنجليزية"
                    : "Amenity name in English"
                }
                dir="ltr"
                isInvalid={Boolean(customEnError)}
                aria-invalid={Boolean(customEnError)}
              />
              {customEnError && <div role="alert" className="mt-app-1 text-sm leading-body text-danger">{customEnError}</div>}
            </Col>
            <Col md={4}>
              <button
                type="button"
                className="btn btn-outline-primary w-100"
                disabled={!customAr.trim() || !customEn.trim() || Boolean(customArError || customEnError)}
                onClick={addCustomAmenity}
              >
                {isArabic ? "إضافة المرفق" : "Add amenity"}
              </button>
            </Col>
          </Row>
          {customItems.length > 0 && (
            <div className="mt-3 d-flex flex-wrap gap-2">
              {customItems.map((item) => (
                <span
                  key={customAmenityKey(item)}
                  className="badge rounded-pill bg-primary d-inline-flex align-items-center gap-2"
                >
                  {isArabic ? item.nameAr : item.nameEn}
                  <button
                    type="button"
                    className="border-0 bg-transparent p-0 text-white"
                    aria-label={
                      isArabic ? `حذف ${item.nameAr}` : `Remove ${item.nameEn}`
                    }
                    onClick={() =>
                      setFormState((prev) =>
                        set(
                          prev,
                          fieldPath,
                          selectedValues.filter((value) => value !== item),
                        ),
                      )
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
