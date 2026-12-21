// Never enable the experimental cart in production, regardless of environment flags.
export const visaCartTestEnabled = () =>
  process.env.NODE_ENV === "test" && process.env.VISA_CART_TEST_ENABLED === "true";

// Production rollout is opt-in and limited to explicitly listed account IDs.
export const visaCartNewAdmissionEnabled = (userId) => {
  if (process.env.NODE_ENV !== "production" || process.env.VISA_CART_NEW_ENABLED !== "true") return false;
  const id = String(userId || "").toLowerCase();
  if (!/^[a-f0-9]{24}$/.test(id)) return false;
  return String(process.env.VISA_CART_ALLOWED_USER_IDS || "").split(",").map((value) => value.trim().toLowerCase()).filter((value) => /^[a-f0-9]{24}$/.test(value)).includes(id);
};

export const visaCartAdmissionMatches = (draft) => {
  const items = draft?.data?.selectedProducts || draft?.data?.selectedProductsList || [];
  if (!draft?.visaCartAdmission || !Array.isArray(items)) return false;
  const visas = items.filter((item) => ["visa", "visas"].includes(String(item?.category || item?.type || item?.productType || "").replace(/[^a-z]/gi, "").toLowerCase()));
  return visas.length === 1 && String(visas[0].visaId || visas[0].refId || visas[0].productId || visas[0]._id || "") === String(draft.visaCartAdmission);
};
