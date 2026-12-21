import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AccommodationResults, { groupRoomsByHotel, groupNightlyRates } from "./AccommodationResults";

const mockFetchHotels = jest.fn();
jest.mock("../../../services/api/public/hotelMap", () => ({ apiGetPublicHotelMap: (...args) => mockFetchHotels(...args) }));

jest.mock("./HotelMap", () => ({
  __esModule: true,
  getGoogleMapsUrl: (point) => point && Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng)) && Math.abs(Number(point.lat)) <= 90 && Math.abs(Number(point.lng)) <= 180 ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${Number(point.lat)},${Number(point.lng)}`)}` : null,
  default: function MockHotelMap({ hotels, onDetails, onSelectHotel, selectedHotelId }) { return (
    <div data-testid="hotel-map">
      <span data-testid="map-selected">{selectedHotelId}</span>
      {hotels.map((hotel) => (
        <button key={hotel.id} type="button" onClick={() => onSelectHotel ? onSelectHotel(hotel) : onDetails(hotel)}>
          {hotel.nameAr}
        </button>
      ))}
    </div>
  ); },
}));

const rooms = [
  { _id: "r1", productId: "r1", nameAr: "ديلوكس", nameEn: "Deluxe", hotelId: "h1", hotel: { _id: "h1", nameAr: "فندق مكة", nameEn: "Makkah Hotel", stars: 5, images: ["/uploads/hotels/makkah.jpg"], facilities: ["Wi-Fi", "Pool"] }, images: ["/uploads/room-types/deluxe.jpg"], amenities: ["مكتب"], capacity: { maxAdults: 2, maxChildren: 1 }, price: 300, currency: "SAR", availableCount: 2 },
  { _id: "r2", productId: "r2", nameAr: "عائلية", nameEn: "Family", hotelId: "h1", hotel: { _id: "h1", nameAr: "فندق مكة", nameEn: "Makkah Hotel", stars: 5 }, totalOccupancy: 4, price: 500, currency: "SAR", availableCount: 1 },
];

test("groups multiple sellable room types beneath one hotel", () => {
  const grouped = groupRoomsByHotel(rooms);
  expect(grouped).toHaveLength(1);
  expect(grouped[0].rooms).toHaveLength(2);
});

test("displays backend stay quote, nightly rules, discount and tax without recalculating", () => {
  const quoted = { ...rooms[0], stayPricing: { currency: "SAR", total: 1494, productDiscountAmount: 160, taxAmount: 54, lines: [{ breakdown: { nights: 4, roomsCount: 1, nightlyRates: [
    { date: "2030-10-02", rate: 300, source: "base" },
    { date: "2030-10-03", rate: 300, source: "base" },
    { date: "2030-10-04", rate: 500, source: "period", periodType: "weekend" },
    { date: "2030-10-05", rate: 500, source: "period", periodType: "seasonal" },
  ] } }] } };
  render(<MemoryRouter><AccommodationResults rooms={[quoted]} isArabic={false} /></MemoryRouter>);
  expect(screen.getByText(/2030-10-02 → 2030-10-03/)).toBeTruthy();
  expect(screen.getByText(/2 nights · 300 SAR \/ night — Base rate/)).toBeTruthy();
  expect(screen.getByText(/1 night · 500 SAR \/ night — Weekend/)).toBeTruthy();
  expect(screen.getByText(/1 night · 500 SAR \/ night — Special period/)).toBeTruthy();
  expect(screen.getByText(/Nights: 4.*Rooms: 1/)).toBeTruthy();
  expect(screen.getByText("Room discount: 160 SAR")).toBeTruthy();
  expect(screen.getByText("Tax: 54 SAR")).toBeTruthy();
  expect(screen.getByText("Total: 1494 SAR")).toBeTruthy();

  fireEvent.click(screen.getAllByRole("button", { name: "View details" })[1]);
  const details = within(screen.getByRole("dialog"));
  expect(details.getByText("Stay details")).toBeTruthy();
  const ratePeriodField = details.getByText("Rates by period").closest(".rounded-app");
  expect(ratePeriodField).toBeTruthy();
  const ratePeriodTexts = Array.from(ratePeriodField.querySelectorAll("p")).map((period) => period.textContent);
  expect(ratePeriodTexts).toEqual(expect.arrayContaining([
    expect.stringContaining("2030-10-02 → 2030-10-03 · 2 nights · 300 SAR / night — Base rate"),
    expect.stringContaining("2030-10-04 → 2030-10-04 · 1 night · 500 SAR / night — Weekend"),
    expect.stringContaining("2030-10-05 → 2030-10-05 · 1 night · 500 SAR / night — Special period"),
  ]));
  expect(details.getByText("160 SAR")).toBeTruthy();
  expect(details.getByText("54 SAR")).toBeTruthy();
});

test("groups only consecutive nights with the same price, period and currency", () => {
  const rates = [
    { date: "2030-12-31", rate: 100, source: "period", periodType: "seasonal", currency: "SAR" },
    { date: "2031-01-01", rate: 100, source: "period", periodType: "seasonal", currency: "SAR" },
    { date: "2031-01-02", rate: 100, source: "period", periodType: "weekend", currency: "SAR" },
    { date: "2031-01-03", rate: 100, source: "period", periodType: "weekend", currency: "USD" },
    { date: "2031-01-04", rate: 120, source: "period", periodType: "weekend", currency: "USD" },
    { date: "2031-01-06", rate: 120, source: "period", periodType: "weekend", currency: "USD" },
  ];
  const groups = groupNightlyRates(rates, "SAR");
  expect(groups.map(({ start, end, nights }) => ({ start, end, nights }))).toEqual([
    { start: "2030-12-31", end: "2031-01-01", nights: 2 },
    { start: "2031-01-02", end: "2031-01-02", nights: 1 },
    { start: "2031-01-03", end: "2031-01-03", nights: 1 },
    { start: "2031-01-04", end: "2031-01-04", nights: 1 },
    { start: "2031-01-06", end: "2031-01-06", nights: 1 },
  ]);
});

test("shows compact Arabic pricing and keeps room features in details", () => {
  const room = { ...rooms[0], bedType: "KING", mealPlan: "BREAKFAST", size: 42, descriptionAr: "وصف الغرفة", availableCount: 3, stayPricing: { currency: "SAR", total: 600, taxAmount: 0, lines: [{ breakdown: { nights: 2, roomsCount: 1, nightlyRates: [{ date: "2030-10-02", rate: 300, source: "base" }, { date: "2030-10-03", rate: 300, source: "base" }] } }] } };
  const { container } = render(<MemoryRouter><AccommodationResults rooms={[room]} isArabic optionLabels={{ bedType: { KING: "سرير كبير" }, mealPlan: { BREAKFAST: "إفطار" } }} /></MemoryRouter>);
  expect(container.firstChild.getAttribute("dir")).toBe("rtl");
  expect(screen.getByText(/2 ليالٍ · 300 SAR \/ ليلة — سعر عادي/)).toBeTruthy();
  const cardDetails = within(screen.getByTestId("room-card-details"));
  const detailTexts = Array.from(screen.getByTestId("room-card-details").children).map((detail) => detail.textContent);
  expect(detailTexts).toEqual(expect.arrayContaining([
    expect.stringContaining("البالغون: 2"),
    expect.stringContaining("الأطفال: 1"),
    expect.stringContaining("نوع السرير: سرير كبير"),
    expect.stringContaining("الوجبات: إفطار"),
    expect.stringContaining("المتاح: 3"),
  ]));
  expect(detailTexts.some((text) => text.includes("المساحة"))).toBe(false);
  expect(screen.queryByText("وصف الغرفة")).toBeNull();
  expect(screen.getByText("سرير كبير")).toBeTruthy();
  fireEvent.click(screen.getAllByRole("button", { name: "عرض التفاصيل" })[1]);
  const details = within(screen.getByRole("dialog"));
  expect(details.getByText("وصف الغرفة")).toBeTruthy();
  expect(details.getByText("سرير كبير")).toBeTruthy();
  expect(details.getByText("إفطار")).toBeTruthy();
  expect(details.getByText("42 م²")).toBeTruthy();
});

test("renders localized hotel rooms and selects only the room product", () => {
  const onSelect = jest.fn();
  render(<MemoryRouter><AccommodationResults rooms={rooms} onSelect={onSelect} isArabic /></MemoryRouter>);
  expect(screen.getAllByText("فندق مكة").length).toBeGreaterThan(0);
  expect(screen.getByText("ديلوكس")).toBeTruthy();
  expect(screen.getByText("عائلية")).toBeTruthy();
  expect(screen.queryByText("واي فاي")).toBeNull();
  expect(screen.queryByText("مسبح")).toBeNull();
  expect(screen.getByAltText("فندق مكة").getAttribute("src")).toContain("/uploads/hotels/makkah.jpg");
  fireEvent.click(screen.getAllByRole("button", { name: "اختيار الغرفة" })[0]);
  expect(onSelect).toHaveBeenCalledWith(rooms[0]);
});

test("shows amenities only in details and highlights only the opened hotel", () => {
  render(<MemoryRouter><AccommodationResults rooms={rooms} isArabic /></MemoryRouter>);
  const hotelCard = screen.getAllByText("فندق مكة")[0].closest("article");
  expect(hotelCard.className).toContain("border-emerald-200");
  fireEvent.click(screen.getAllByRole("button", { name: "عرض التفاصيل" })[0]);
  expect(screen.getByText("واي فاي • مسبح")).toBeTruthy();
  fireEvent.click(screen.getAllByRole("button", { name: "إخفاء الغرف" })[0]);
  expect(hotelCard.className).not.toContain("border-emerald-200");
});

test("selected room and opened hotel use the same card highlight", () => {
  const { rerender } = render(<MemoryRouter><AccommodationResults rooms={rooms} selectedItems={[]} isArabic /></MemoryRouter>);
  expect(screen.getByText("ديلوكس").closest("article").className).not.toContain("border-emerald-200");
  rerender(<MemoryRouter><AccommodationResults rooms={rooms} selectedItems={[rooms[0]]} isArabic /></MemoryRouter>);
  expect(screen.getByText("ديلوكس").closest("article").className).toContain("border-emerald-200");
});

test("places the selected hotel's rooms directly after its responsive hotel row", () => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
  const hotelRooms = Array.from({ length: 4 }, (_value, index) => ({
    _id: `room-${index + 1}`,
    productId: `room-${index + 1}`,
    nameAr: `غرفة ${index + 1}`,
    hotelId: `hotel-${index + 1}`,
    hotel: { _id: `hotel-${index + 1}`, nameAr: `فندق ${index + 1}` },
    capacity: { maxAdults: 2, maxChildren: 0 },
    price: 200,
    currency: "SAR",
    availableCount: 1,
  }));
  render(<MemoryRouter><AccommodationResults rooms={hotelRooms} isArabic /></MemoryRouter>);

  expect(within(screen.getByTestId("hotel-row-0")).getByText("غرفة 1")).toBeTruthy();
  fireEvent.click(screen.getAllByRole("button", { name: "عرض الغرف والأسعار" })[2]);

  expect(within(screen.getByTestId("hotel-row-1")).getByText("غرفة 4")).toBeTruthy();
  expect(within(screen.getByTestId("hotel-row-0")).queryByText("غرفة 1")).toBeNull();
});

test("renders English labels in LTR mode", () => {
  render(<MemoryRouter><AccommodationResults rooms={[rooms[0]]} isArabic={false} /></MemoryRouter>);
  expect(screen.getAllByText("Makkah Hotel").length).toBeGreaterThan(0);
  expect(screen.getByText("Deluxe")).toBeTruthy();
});

test("renders saved localized custom facilities and amenities", () => {
  const customRoom = {
    ...rooms[0],
    hotel: {
      ...rooms[0].hotel,
      facilities: [{ nameAr: "مصلى", nameEn: "Prayer room" }],
    },
    amenities: [{ nameAr: "ركن قراءة", nameEn: "Reading corner" }],
  };
  const { rerender } = render(<MemoryRouter><AccommodationResults rooms={[customRoom]} isArabic /></MemoryRouter>);
  fireEvent.click(screen.getAllByRole("button", { name: "عرض التفاصيل" })[0]);
  expect(screen.getByText("مصلى")).toBeTruthy();
  fireEvent.click(screen.getAllByRole("button", { name: "عرض التفاصيل" })[1]);
  expect(screen.getByText("ركن قراءة")).toBeTruthy();

  rerender(<MemoryRouter><AccommodationResults rooms={[customRoom]} isArabic={false} /></MemoryRouter>);
  fireEvent.click(screen.getAllByRole("button", { name: "View details" })[0]);
  expect(screen.getByText("Prayer room")).toBeTruthy();
  fireEvent.click(screen.getAllByRole("button", { name: "View details" })[1]);
  expect(screen.getByText("Reading corner")).toBeTruthy();
});

test("opens the public hotel map in a separate tab without changing results", () => {
  const selectedRoom = { ...rooms[0], hotel: { ...rooms[0].hotel, location: { coordinates: { lat: 21.4, lng: 39.8 } }, descriptionAr: "وصف مختصر" } };
  const otherRoom = { ...rooms[1], hotelId: "h2", hotel: { _id: "h2", nameAr: "فندق آخر", location: { coordinates: { lat: 21.5, lng: 39.9 } } } };
  const opened = { opener: window };
  const open = jest.spyOn(window, "open").mockReturnValue(opened);
  render(<MemoryRouter><AccommodationResults rooms={[selectedRoom, otherRoom]} selectedItems={[selectedRoom]} isArabic /></MemoryRouter>);
  expect(screen.getAllByRole("link", { name: "عرض على Google Maps" })[0].href).toContain("21.4%2C39.8");
  fireEvent.click(screen.getByRole("button", { name: "عرض الفنادق على الخريطة" }));
  expect(open).toHaveBeenCalledWith("/services/hotels?accommodationMap=1", "_blank");
  expect(opened.opener).toBeNull();
  expect(screen.queryByTestId("hotel-map")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "عرض الغرف والأسعار" }));
  expect(screen.getByText("عائلية")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "عرض الفنادق على الخريطة" }));
  expect(open).toHaveBeenCalledTimes(2);
  expect(screen.getByText("عائلية")).toBeTruthy();
  open.mockRestore();
});

test("map loads all registered hotels and filters invalid coordinates", async () => {
  mockFetchHotels.mockResolvedValue({ data: [{ id: "one", nameAr: "الفندق الأول", coordinates: { lat: 21.4, lng: 39.8 } }, { id: "two", nameAr: "الفندق الثاني", coordinates: { lat: 21.5, lng: 39.9 } }, { id: "invalid", nameAr: "غير صالح", coordinates: { lat: 91, lng: 39 } }] });
  render(<MemoryRouter><AccommodationResults mapOnly isArabic /></MemoryRouter>);
  expect(await screen.findByRole("button", { name: "الفندق الأول" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "الفندق الثاني" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "غير صالح" })).toBeNull();
  expect(mockFetchHotels).toHaveBeenCalled();
});

test("map tab handles missing or invalid coordinates without showing unrelated hotels", async () => {
  mockFetchHotels.mockResolvedValue({ data: [{ id: "invalid", coordinates: { lat: 91, lng: 39 } }] });
  render(<MemoryRouter><AccommodationResults mapOnly isArabic={false} /></MemoryRouter>);
  await waitFor(() => expect(screen.getByText("No hotels with recorded locations")).toBeTruthy());
  expect(screen.queryByTestId("hotel-map")).toBeNull();
});

test("map reports errors when registered hotels cannot be loaded", async () => {
  mockFetchHotels.mockRejectedValue(new Error("network"));
  render(<MemoryRouter><AccommodationResults mapOnly isArabic={false} /></MemoryRouter>);
  expect((await screen.findByRole("alert")).textContent).toContain("Unable to load hotel locations");
});
