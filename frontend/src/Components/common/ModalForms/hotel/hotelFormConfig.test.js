import { hotelFormConfig } from "./hotelFormConfig";

test("hotel form includes Arabic and English area fields", () => {
  const fields = hotelFormConfig().commonFields;

  expect(fields).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: "location.area",
        labelEn: "Area / Neighborhood (Arabic)",
      }),
      expect.objectContaining({
        name: "location.areaEn",
        labelEn: "Area / Neighborhood (English)",
      }),
    ]),
  );
});
