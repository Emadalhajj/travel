import { extractFieldErrors } from "./extractFieldErrors";
import { handleApiError } from "../handleApiError";

describe("extractFieldErrors", () => {
  test("API error handler honors requested language and preserves structured codes", () => {
    const error = { response: { data: { code: "INVALID", errors: { nameAr: { messageAr: "الاسم مطلوب", messageEn: "Name is required" } } } } };
    expect(handleApiError(error, (value) => value, "en", { structured: true })).toMatchObject({ code: "INVALID", errors: { nameAr: "Name is required" } });
    expect(handleApiError(error, (value) => value, "ar")).toEqual({ nameAr: "الاسم مطلوب" });
  });
  test("keeps nested paths and chooses the requested language", () => {
    const error = { field: "pricing.pricingPeriods[1].price", message: "fallback", errors: { "pricing.pricingPeriods[1].price": { messageAr: "الفترة 2 — السعر مطلوب", messageEn: "Period 2 — Price is required" } } };
    expect(extractFieldErrors(error, { lang: "ar" })).toEqual({ "pricing.pricingPeriods.1.price": "الفترة 2 — السعر مطلوب" });
    expect(extractFieldErrors(error, { lang: "en" })).toEqual({ "pricing.pricingPeriods.1.price": "Period 2 — Price is required" });
  });
  it("normalizes nested array paths from API error maps", () => {
    expect(
      extractFieldErrors({
        response: {
          data: {
            errors: {
              "items[0].name": "Name is required",
              "pricing.periods[2].price": { message: "Invalid price" },
            },
          },
        },
      }),
    ).toEqual({
      "items.0.name": "Name is required",
      "pricing.periods.2.price": "Invalid price",
    });
  });

  it("maps an explicit API field and message", () => {
    expect(
      extractFieldErrors({
        payload: { field: "segments[1].arrivalAt", message: "Invalid arrival" },
      }),
    ).toEqual({ "segments.1.arrivalAt": "Invalid arrival" });
  });

  it("collects array and indexed errors under the form error", () => {
    expect(
      extractFieldErrors({
        errors: [{ message: "First error" }, { messageEn: "Second error" }],
      }),
    ).toEqual({ _form: "First error\nSecond error" });

    expect(
      extractFieldErrors({
        0: { messageAr: "الخطأ الأول" },
        1: "الخطأ الثاني",
      }),
    ).toEqual({ _form: "الخطأ الأول\nالخطأ الثاني" });
  });

  it("uses API messages and explicit fallback messages for _form", () => {
    expect(extractFieldErrors({ data: { message: "Unable to save" } })).toEqual(
      {
        _form: "Unable to save",
      },
    );
    expect(extractFieldErrors({}, { fallbackMessage: "Fallback" })).toEqual({
      _form: "Fallback",
    });
    expect(extractFieldErrors(null)).toEqual({});
  });

  it("preserves plain data-string errors from rejected thunks", () => {
    expect(
      extractFieldErrors(
        { data: 'قيمة الحقل "data" غير صحيحة' },
        { fallbackMessage: "حدث خطأ" },
      ),
    ).toEqual({ _form: 'قيمة الحقل "data" غير صحيحة' });
  });

  it("does not embed pricing-specific routing in the generic extractor", () => {
    expect(extractFieldErrors("Pricing period is invalid")).toEqual({
      _form: "Pricing period is invalid",
    });
  });
});
