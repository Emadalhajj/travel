import { getAdminDisplayLabel } from "./adminDisplayLabels";

test.each([
  ["booking_created", true, "إنشاء الحجز"],
  ["whatsapp", true, "واتساب"],
  ["pending_verification", true, "بانتظار التحقق"],
  ["BANK_TRANSFER", true, "تحويل بنكي"],
  ["AGENT", true, "وكيل"],
  ["credit_collection_debit", true, "تحصيل مديونية"],
  ["CREDIT", true, "دفع آجل"],
  ["booking_created", false, "Booking created"],
  ["BANK_TRANSFER", false, "Bank transfer"],
])("localizes %s for Arabic=%s", (value, isArabic, expected) => {
  expect(getAdminDisplayLabel(value, isArabic)).toBe(expected);
});

test("uses ledger-direction wording instead of payment-method wording", () => {
  expect(getAdminDisplayLabel("CREDIT", true, "—", "direction")).toBe(
    "إضافة إلى الرصيد",
  );
});

test("uses the requested fallback for missing values and preserves unknown data", () => {
  expect(getAdminDisplayLabel("", true, "غير متوفر")).toBe("غير متوفر");
  expect(getAdminDisplayLabel("NEW_STATUS", true)).toBe("NEW STATUS");
});
