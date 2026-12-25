import {
  compactTravelProduct,
  formatTravelRoute,
  getProductPrice,
  getCartItemsFromDraft,
  getSavedCartRows,
  getProductSelectionId,
  readCartSelections,
} from "./productSelection";

test("legacy selections are retained once and inconsistent quantities are marked as conflicts", () => {
  const item = { type: "extraService", productId: "extra", quantity: 1 };
  expect(readCartSelections({ data: { selectedProductsList: [item] } })).toEqual({ items: [item], conflict: false });
  expect(readCartSelections({ data: { selectedProducts: [item], selectedProductsList: [{ ...item }] } })).toEqual({ items: [item], conflict: false });
  expect(readCartSelections({ data: { selectedProducts: [item], selectedProductsList: [{ ...item, quantity: 2 }] } }).conflict).toBe(true);
});

test("flight cart conversion retains supported saved products and rejects conflicting snapshots", () => {
  const draft = { hotel: { roomTypeId: "room" }, data: { selectedProducts: [{ type: "room", productId: "room" }, { type: "extraService", productId: "extra" }] } };
  expect(getCartItemsFromDraft(draft)).toEqual([{ type: "EXTRA_SERVICE", productId: "extra" }, { type: "ROOM_TYPE", productId: "room" }]);
  expect(() => getCartItemsFromDraft({ ...draft, data: { ...draft.data, selectedProductsList: [{ type: "extraService", productId: "other" }] } })).toThrow("DRAFT_UNSUPPORTED_COMBINATION");
});

test("saved cart rows retain product identities across supported types", () => {
  const draft = { hotel: { roomTypeId: "room", roomTypeNameEn: "Room" }, trip: { departureId: "departure", nameEn: "Trip" } };
  const rows = getSavedCartRows(draft, [{ type: "VISA", productId: "visa", nameEn: "Visa" }], [{ productId: "extra", nameEn: "Extra" }], false);
  expect(rows.map(({ type, id }) => [type, id])).toEqual([["ROOM_TYPE", "room"], ["TRIP_DEPARTURE", "departure"], ["VISA", "visa"], ["EXTRA_SERVICE", "extra"]]);
});

test("uses final pricing before catalog base pricing and preserves saved prices", () => {
  expect(getProductPrice({ price: 100, basePrice: 100, pricing: { finalPrice: 75 } })).toBe(75);
  expect(getProductPrice({ price: 100, pricing: { totalPrice: 0 } })).toBe(0);
  expect(getProductPrice({ priceAtTime: 80, pricing: { finalPrice: 75 } })).toBe(80);
  expect(getProductPrice({ price: 100, discountPrice: 0 })).toBe(100);
});

test("TripDeparture identity takes priority over legacy product identifiers", () => {
  expect(getProductSelectionId({
    departureId: "departure-1",
    productId: "legacy-product",
    _id: "legacy-id",
  })).toBe("departure-1");
});

test("travel selection is compact and does not retain raw provider payload", () => {
  const item = compactTravelProduct({
    category: "flights",
    raw: {
      _id: "departure-1",
      departureId: "departure-1",
      tripId: "trip-1",
      tripType: "AIR",
      originAirport: "RUH",
      destinationAirport: "JED",
      pricing: { finalPrice: 450, currency: "SAR" },
      providerPayload: { secret: "not-for-draft" },
    },
  });

  expect(item).toMatchObject({
    departureId: "departure-1",
    tripId: "trip-1",
    priceAtTime: 450,
  });
  expect(item.raw).toBeUndefined();
  expect(item.providerPayload).toBeUndefined();
  expect(formatTravelRoute(item)).toBe("RUH → JED");
});
