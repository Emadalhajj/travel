import { get } from "./objectPath";
import { getFieldPath } from "./fieldPath";
import { isArabicText, isEnglishText } from "../../../Utils/validation/textLanguage";

const isEmpty = (value) =>
  value === undefined ||
  value === null ||
  value === "" ||
  (Array.isArray(value) && value.length === 0);

const resolveFieldLanguage = (field = {}) => {
  if (field.language === "ar" || field.language === "en") return field.language;

  const name = String(field.path || field.name || "");
  if (/(?:^|\.)(?:[^.]*Ar|ar)$/.test(name)) return "ar";
  if (/(?:^|\.)(?:[^.]*En|en)$/.test(name)) return "en";
  return "";
};

export const validateFormField = (field, value, isArabic, formState = {}) => {
  if (field.required && isEmpty(value)) {
    return isArabic ? "هذا الحقل مطلوب" : "This field is required";
  }

  if (isEmpty(value)) return "";

  if (field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value))) {
    return isArabic ? "أدخل بريدًا إلكترونيًا صحيحًا" : "Enter a valid email address";
  }

  if (field.min !== undefined && Number(value) < Number(field.min)) {
    return isArabic
      ? `يجب ألا تقل القيمة عن ${field.min}`
      : `Value must be at least ${field.min}`;
  }

  if (field.max !== undefined && Number(value) > Number(field.max)) {
    return isArabic
      ? `يجب ألا تزيد القيمة عن ${field.max}`
      : `Value must not exceed ${field.max}`;
  }

  if (field.minLength && String(value).length < field.minLength) {
    return isArabic
      ? `يجب ألا يقل النص عن ${field.minLength} أحرف`
      : `Must be at least ${field.minLength} characters`;
  }

  const fieldLanguage = resolveFieldLanguage(field);

  if (fieldLanguage === "ar" && !isArabicText(value)) {
    return isArabic
      ? "يرجى إدخال النص باللغة العربية"
      : "Please enter this text in Arabic";
  }

  if (fieldLanguage === "en" && !isEnglishText(value)) {
    return isArabic
      ? "يرجى إدخال النص باللغة الإنجليزية"
      : "Please enter this text in English";
  }

  if (typeof field.validate === "function") {
    const result = field.validate(value, formState, isArabic);
    if (result !== true && result) return String(result);
  }

  return "";
};

export const validateFormFields = (fields, formState, isArabic) =>
  fields.reduce((errors, field) => {
    if (!field?.name || field.type === "hidden" || field.type === "section") return errors;
    const path = getFieldPath(field);
    const message = validateFormField(field, get(formState, path), isArabic, formState);
    if (message) errors[path] = message;
    if (field.type === "array" && Array.isArray(get(formState, path))) {
      get(formState, path).forEach((item, index) => {
        (field.fields || []).filter((subField) => (subField.language || subField.validateInArray) && (!subField.condition || (Array.isArray(subField.condition.value) ? subField.condition.value.includes(item?.[subField.condition.field]) : item?.[subField.condition.field] === subField.condition.value))).forEach((subField) => {
          const subPath = `${path}.${index}.${subField.name}`;
          const subMessage = validateFormField(subField, item?.[subField.name], isArabic, subField.validateInArray ? item : formState);
          if (subMessage) errors[subPath] = subMessage;
        });
      });
    }
    return errors;
  }, {});
