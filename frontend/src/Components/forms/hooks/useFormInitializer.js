/*
useFormInitializer.js

وظيفته:

تهيئة النموذج عند الفتح.
*/
import { useEffect, useRef } from "react";
import {
  get,
  set,
} from "../utils/objectPath";
import { getFieldPath } from "../utils/fieldPath";

export default function useFormInitializer({
  show,
  config,
  initialData,
  setFormState,
  setImageState,
}) {
  const configRef = useRef(config);
  const initialDataRef = useRef(initialData);
  configRef.current = config;
  initialDataRef.current = initialData;

  useEffect(() => {
    if (!show) return;

    const currentConfig = configRef.current;
    const currentInitialData = initialDataRef.current;

    const conditionalFields =
      Object.values(
        currentConfig.conditionalFields ||
          {},
      ).flat();

    let initial = {
      specs:
        currentInitialData?.specs || {},
      attachments:
        currentInitialData?.attachments ||
        [],
      deleteAttachments: [],
    };

    const fields = [
      ...(currentConfig.commonFields ||
        []),
      ...conditionalFields,
    ].filter(Boolean);

    fields.forEach((field) => {
      // Image fields are managed consistently by ImageUploader/imageState,
      // regardless of whether the API field is named images or profileImage.
      if (field.type === "file" || field.type === "section") return;

      const path = getFieldPath(field);

      if (!path) return;

      const initialValue = get(
        currentInitialData,
        path,
      );
      // A computed initial value may intentionally be absent for a new
      // record.  In that case it must not suppress the field default (notably
      // unchecked boolean options such as pricingPolicy.discount.enabled).
      const computedInitialValue =
        typeof field.initialValue === "function"
          ? field.initialValue(currentInitialData)
          : undefined;
      const configuredDefault = computedInitialValue ?? field.defaultValue;
      const configuredValue = initialValue ?? configuredDefault ?? "";

      const value = field.type === "array"
        ? (Array.isArray(configuredValue) ? configuredValue : [])
        : configuredValue;

      initial = set(
        initial,
        path,
        value,
      );
    });

    // Some fields derive persisted sibling values from an initial selection.
    // This runs after defaults are installed, so create and edit forms behave
    // the same without placing initialization logic in individual pages.
    fields.forEach((field) => {
      if (typeof field.onInitialValue !== "function") return;

      const path = getFieldPath(field);
      if (!path) return;

      const transformed = field.onInitialValue({
        value: get(initial, path),
        initialData: currentInitialData,
        next: initial,
      });
      if (transformed && typeof transformed === "object") {
        initial = transformed;
      }
    });

    setFormState(initial);
    setImageState?.({});
  }, [
    show,
    setFormState,
    setImageState,
  ]);
}
