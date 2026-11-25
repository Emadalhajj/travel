import {
  INVENTORY_TYPE_OPTIONS,
  inventoryFormConfig,
} from "./inventoryFormConfig";

const field = (config, name, type) => config.commonFields.find(
  (item) => item.name === name && (!type || item.type === type),
);

test("Inventory UI uses TripDeparture instead of the legacy Trip type", () => {
  expect(INVENTORY_TYPE_OPTIONS.some(({ value }) => value === "tripDeparture")).toBe(true);
  expect(INVENTORY_TYPE_OPTIONS.some(({ value }) => value === "trip")).toBe(false);
});

test("changing inventory type clears incompatible item and derived values", () => {
  const config = inventoryFormConfig();
  const inventoryType = field(config, "inventoryType");
  const previous = { inventoryType: "roomType", itemId: "room-1", date: "old", total: 7 };
  const next = { ...previous, inventoryType: "tripDeparture" };

  expect(inventoryType.onValueChange({
    value: "tripDeparture",
    previous,
    next,
  })).toEqual({
    inventoryType: "tripDeparture",
    itemId: "",
    date: "",
    total: "",
  });

  expect(inventoryType.onValueChange({
    value: "roomType",
    previous: { inventoryType: "tripDeparture", itemId: "departure-1", total: 30 },
    next: { inventoryType: "roomType", itemId: "departure-1", total: 30 },
  })).toEqual({
    inventoryType: "roomType",
    itemId: "",
    date: "",
    total: 1,
  });
});

test("TripDeparture lookup supplies the item options and derived read-only values", () => {
  const departure = {
    value: "departure-1",
    labelAr: "مغادرة 1",
    labelEn: "Departure 1",
    date: "2027-01-02T10:00:00.000Z",
    total: 30,
  };
  const config = inventoryFormConfig({
    trips: [{ _id: "trip-1", nameEn: "Wrong source" }],
    tripDepartures: [departure],
  });
  const itemId = field(config, "itemId");
  const state = { inventoryType: "tripDeparture", itemId: "" };

  expect(itemId.options(state)).toEqual([departure]);
  expect(itemId.onValueChange({
    value: departure.value,
    previous: state,
    next: { ...state, itemId: departure.value },
  })).toEqual({
    inventoryType: "tripDeparture",
    itemId: departure.value,
    date: departure.date,
    total: departure.total,
  });
});

test("period and TripDeparture fields are mutually exclusive", () => {
  const config = inventoryFormConfig();
  const periodState = { inventoryType: "roomType" };
  const singleState = { inventoryType: "tripDeparture" };

  expect(field(config, "startDate").visibleWhen(periodState)).toBe(true);
  expect(field(config, "endDate").visibleWhen(periodState)).toBe(true);
  expect(field(config, "startDate").visibleWhen(singleState)).toBe(false);
  expect(field(config, "endDate").visibleWhen(singleState)).toBe(false);
  expect(field(config, "date", "computed").visibleWhen(singleState)).toBe(true);
  expect(field(config, "total", "computed").visibleWhen(singleState)).toBe(true);
  expect(field(config, "total", "number").visibleWhen(singleState)).toBe(false);
  expect(field(config, "blocked").visibleWhen).toBeUndefined();
  expect(field(config, "notes").visibleWhen).toBeUndefined();
});

test("period end date must be after the start date", () => {
  const endDate = field(inventoryFormConfig(), "endDate");
  expect(endDate.min({ startDate: "2031-06-10" })).toBe("2031-06-11");
  expect(endDate.min({ startDate: "" })).toBeUndefined();
});
