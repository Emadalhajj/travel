import {
  getVisaCountryCode,
  visaFormConfig,
} from "./visaFormConfig";
import { buildFormData } from "../../../../Utils/formData/buildFormData";

const countries = [
  { code: "SA", nameAr: "المملكة العربية السعودية", nameEn: "Saudi Arabia" },
  { code: "AE", nameAr: "الإمارات العربية المتحدة", nameEn: "United Arab Emirates" },
];

describe("visa country selection", () => {
  it("uses one required country selector with Saudi Arabia as the create default", () => {
    const fields = visaFormConfig([], countries).commonFields;
    const countryField = fields.find((field) => field.name === "countryCode");

    expect(countryField).toMatchObject({
      type: "select",
      required: true,
      defaultValue: "SA",
    });
    expect(countryField.visibleWhen).toBeUndefined();
    expect(countryField.options).toEqual([
      { value: "SA", labelAr: "المملكة العربية السعودية", labelEn: "Saudi Arabia" },
      { value: "AE", labelAr: "الإمارات العربية المتحدة", labelEn: "United Arab Emirates" },
    ]);
    expect(fields.some((field) => field.name === "country.ar")).toBe(false);
    expect(fields.some((field) => field.name === "country.en")).toBe(false);
  });

  it("fills bilingual country names from a changed selection and supports legacy visas", () => {
    const countryField = visaFormConfig([], countries).commonFields.find(
      (field) => field.name === "countryCode",
    );
    const next = countryField.onValueChange({
      value: "AE",
      previous: { countryCode: "SA" },
      next: { countryCode: "AE" },
    });

    expect(next.country).toEqual({
      ar: "الإمارات العربية المتحدة",
      en: "United Arab Emirates",
    });
    expect(getVisaCountryCode({ countryCode: "AE" }, countries)).toBe("AE");
    expect(
      getVisaCountryCode(
        { country: { ar: "المملكة العربية السعودية", en: "Saudi Arabia" } },
        countries,
      ),
    ).toBe("SA");
  });

  it("adds the default country's bilingual object to the JSON FormData payload", () => {
    const config = visaFormConfig([], countries);
    const countryField = config.commonFields.find(
      (field) => field.name === "countryCode",
    );
    const initialized = countryField.onInitialValue({
      value: "SA",
      initialData: null,
      next: { countryCode: "SA" },
    });
    const formData = buildFormData({ formState: initialized }, config);

    expect(JSON.parse(formData.get("data"))).toMatchObject({
      countryCode: "SA",
      country: { ar: "المملكة العربية السعودية", en: "Saudi Arabia" },
    });
  });

  it("keeps a saved country's bilingual names while preparing an edit", () => {
    const config = visaFormConfig([], countries);
    const countryField = config.commonFields.find(
      (field) => field.name === "countryCode",
    );
    const existing = {
      countryCode: "AE",
      country: { ar: "اسم محفوظ", en: "Saved name" },
    };

    expect(countryField.onInitialValue({
      value: "AE",
      initialData: existing,
      next: existing,
    })).toBe(existing);
  });
});
