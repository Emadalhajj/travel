const toErrorMessage = (value) => {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map(toErrorMessage).filter(Boolean).join("\n");
  }
  if (typeof value === "object") {
    return value.message || value.messageAr || value.messageEn || "";
  }
  return String(value);
};

const normalizeErrorPath = (path) =>
  String(path || "").replace(/\[(\d+)\]/g, ".$1");

export const extractFieldErrors = (error, { fallbackMessage = "" } = {}) => {
  if (
    error &&
    typeof error === "object" &&
    typeof error.data === "string" &&
    !error.response &&
    !error.payload
  ) {
    return { _form: error.data };
  }

  const rawErrors =
    error?.errors ||
    error?.payload?.errors ||
    error?.data?.errors ||
    error?.response?.data?.errors;

  const rawMessage =
    fallbackMessage ||
    (typeof error === "string" ? error : "") ||
    error?.message ||
    error?.payload?.message ||
    error?.data?.message ||
    error?.response?.data?.message;

  const rawField =
    error?.field ||
    error?.payload?.field ||
    error?.data?.field ||
    error?.response?.data?.field;

  if (rawField && rawMessage) {
    return { [normalizeErrorPath(rawField)]: rawMessage };
  }

  if (Array.isArray(rawErrors)) {
    const message = rawErrors.map(toErrorMessage).filter(Boolean).join("\n");
    return message || rawMessage ? { _form: message || rawMessage } : {};
  }

  if (rawErrors && typeof rawErrors === "object") {
    return Object.fromEntries(
      Object.entries(rawErrors).map(([key, value]) => [
        normalizeErrorPath(key),
        toErrorMessage(value),
      ]),
    );
  }

  if (
    rawMessage &&
    error &&
    typeof error === "object" &&
    ("message" in error ||
      "payload" in error ||
      "data" in error ||
      "response" in error)
  ) {
    return { _form: rawMessage };
  }

  if (error && typeof error === "object" && !Array.isArray(error)) {
    const entries = Object.entries(error).filter(([, value]) => value);
    const isIndexedErrorObject =
      entries.length > 0 && entries.every(([key]) => /^\d+$/.test(key));

    if (isIndexedErrorObject) {
      const message = entries
        .map(([, value]) => toErrorMessage(value))
        .join("\n");
      return message || rawMessage ? { _form: message || rawMessage } : {};
    }

    if (entries.length > 0 && !("message" in error)) {
      return Object.fromEntries(
        entries.map(([key, value]) => [
          normalizeErrorPath(key),
          toErrorMessage(value),
        ]),
      );
    }
  }

  return rawMessage ? { _form: rawMessage } : {};
};
