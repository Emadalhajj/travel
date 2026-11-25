import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AccommodationResults, { groupRoomsByHotel } from "./AccommodationResults";

jest.mock("../../../services/api/public/hotelMap", () => ({
  apiGetPublicHotelMap: jest.fn(),
}));

jest.mock("./HotelMap", () => function MockHotelMap({ hotels, onDetails }) {
  return (
    <div data-testid="hotel-map">
      {hotels.map((hotel) => (
        <button key={hotel.id} type="button" onClick={() => onDetails(hotel)}>
          {hotel.nameAr}
        </button>
      ))}
    </div>
  );
});

import { apiGetPublicHotelMap } from "../../../services/api/public/hotelMap";

const rooms = [
  { _id: "r1", productId: "r1", nameAr: "ديلوكس", nameEn: "Deluxe", hotelId: "h1", hotel: { _id: "h1", nameAr: "فندق مكة", nameEn: "Makkah Hotel", stars: 5, images: ["/uploads/hotels/makkah.jpg"], facilities: ["Wi-Fi", "Pool"] }, images: ["/uploads/room-types/deluxe.jpg"], amenities: ["مكتب"], capacity: { maxAdults: 2, maxChildren: 1 }, price: 300, currency: "SAR", availableCount: 2 },
  { _id: "r2", productId: "r2", nameAr: "عائلية", nameEn: "Family", hotelId: "h1", hotel: { _id: "h1", nameAr: "فندق مكة", nameEn: "Makkah Hotel", stars: 5 }, totalOccupancy: 4, price: 500, currency: "SAR", availableCount: 1 },
];

test("groups multiple sellable room types beneath one hotel", () => {
  const grouped = groupRoomsByHotel(rooms);
  expect(grouped).toHaveLength(1);
  expect(grouped[0].rooms).toHaveLength(2);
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

test("switches to all public map hotels without replacing availability cards or selections", async () => {
  apiGetPublicHotelMap.mockResolvedValue({
    data: [{
      id: "map-hotel-1",
      nameAr: "فندق الخريطة",
      nameEn: "Map Hotel",
      descriptionAr: "وصف مختصر",
      stars: 4,
      image: "/uploads/hotels/map.jpg",
      coordinates: { lat: 21.4, lng: 39.8 },
    }],
  });

  render(<MemoryRouter><AccommodationResults rooms={rooms} selectedItems={[rooms[0]]} isArabic /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "عرض الفنادق على الخريطة" }));

  await waitFor(() => expect(screen.getByTestId("hotel-map")).toBeTruthy());
  expect(apiGetPublicHotelMap).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "فندق الخريطة" }));
  expect(await screen.findByText("وصف مختصر")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "عرض بطاقات الفنادق" }));
  expect(screen.getAllByText("فندق مكة").length).toBeGreaterThan(0);
  expect(screen.getAllByRole("button", { name: "إزالة الغرفة" }).length).toBeGreaterThan(0);
});
