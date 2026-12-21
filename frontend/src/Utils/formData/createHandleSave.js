import { buildFormData } from "./buildFormData";
import { serializeForApi } from "./serialize";
import { extractFieldErrors } from "./extractFieldErrors";

const getConfiguredFieldNames = (formConfig = {}) => {
  const fieldNames = new Set();

  const collect = (fields = []) => {
    fields.forEach((field) => {
      if (field?.name) {
        fieldNames.add(field.name);
      }

      if (field?.fields) {
        field.fields.forEach((subField) => {
          if (field.name && subField?.name) {
            fieldNames.add(`${field.name}.${subField.name}`);
          }
        });
      }
    });
  };

  collect(formConfig.commonFields);

  Object.values(formConfig.conditionalFields || {}).forEach(collect);

  return fieldNames;
};

const getGeneralErrorField = (message, formConfig) => {
  const fieldNames = getConfiguredFieldNames(formConfig);

  if (
    fieldNames.has("pricing.pricingPeriods") &&
    /فترات التسعير|فترة|pricing periods?|period/i.test(message)
  ) {
    return "pricing.pricingPeriods";
  }

  return "_form";
};

const mapBackendErrorsToForm = (errors, formConfig) => {
  const configuredFields = getConfiguredFieldNames(formConfig);
  const mapped = {};
  const unmapped = [];

  Object.entries(errors || {}).forEach(([rawPath, message]) => {
    const path = String(rawPath).replace(/\[(\d+)\]/g, ".$1");
    const formField = path.startsWith("newAttachments.")
      ? "attachments"
      : path.startsWith("newImages.")
        ? "images"
        : path;

    const configuredPath = formField.replace(/\.\d+(?=\.|$)/g, "");
    if (configuredFields.has(formField) || configuredFields.has(configuredPath)) {
      mapped[formField] = mapped[formField]
        ? `${mapped[formField]}\n${message}`
        : message;
    } else {
      unmapped.push(message);
    }
  });

  if (unmapped.length) {
    mapped._form = [...(mapped._form ? [mapped._form] : []), ...unmapped].join(
      "\n",
    );
  }
  return mapped;
};

export const createHandleSave = ({
  dispatch,
  createAction,
  updateAction,
  fetchAction,
  getId,
  formConfig,

  // UI helpers
  toast,
  lang,
  closeModal,
  resetItem,
  resetMode,
  setLoading, // 🔥 جديد
  setFormErrors,

  // إضافات
  extraPayload, // 🔥 جديد
  onSuccess, // 🔥 جديد
  onError, // 🔥 جديد
  useFormData = true,
}) => {
  return async (data, context = {}) => {
    try {
      setLoading?.(true);

      // 🔥 1. بناء payload
      const formState = data?.formState || data;
      const fd = useFormData
        ? buildFormData(data, formConfig)
        : serializeForApi(formState, formConfig);

      // 🔥 2. إضافة بيانات إضافية
      if (extraPayload) {
        const extra =
          typeof extraPayload === "function"
            ? extraPayload(context)
            : extraPayload;

        Object.entries(extra || {}).forEach(([key, val]) => {
          if (useFormData) {
            fd.append(key, val);
          } else {
            fd[key] = val;
          }
        });
      }

      const mode = context.formMode;
      const currentItem = context.currentItem;

      let result;

      // 🔥 3. Create / Update
      if (mode === "edit") {
        result = await dispatch(
          updateAction({
            id: getId(currentItem),
            payload: fd,
            data: fd,
          }),
        ).unwrap();

        toast.success(
          lang === "ar" ? "تم التحديث بنجاح" : "Updated successfully",
        );
      } else {
        result = await dispatch(createAction(fd)).unwrap();

        toast.success(
          lang === "ar" ? "تمت الإضافة بنجاح" : "Created successfully",
        );
      }

      // 🔥 4. UI reset
      closeModal?.();
      resetItem?.();
      resetMode?.();
      if (fetchAction) {
        dispatch(fetchAction());
      }

      // 🔥 5. hook إضافي
      onSuccess?.(result);

      return result;
    } catch (err) {
      const message =
        (typeof err === "string" ? err : "") ||
        err?.message ||
        err?.payload?.message ||
        err?.data?.message ||
        err?.response?.data?.message ||
        (lang === "en" ? "An error occurred" : "حدث خطأ");

      let backendErrors = extractFieldErrors(err, { fallbackMessage: message, lang });
      backendErrors = mapBackendErrorsToForm(backendErrors, formConfig);
      const generalMessage = backendErrors._form;
      const generalErrorField = getGeneralErrorField(
        `${message || ""} ${generalMessage || ""}`,
        formConfig,
      );

      if (generalMessage && generalErrorField !== "_form") {
        backendErrors = {
          ...backendErrors,
          [generalErrorField]: generalMessage,
        };
        delete backendErrors._form;
      }

      setFormErrors?.(backendErrors);
      onError?.(err);

      //   toast.error(message);
    } finally {
      setLoading?.(false);
    }
  };
};
