import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ProductCard from "./ProductCard";

const category = { key: "flights", labelAr: "الرحلات الجوية", labelEn: "Flights" };
const product = {
  _id: "departure-1",
  departureId: "departure-1",
  tripId: "trip-1",
  tripType: "AIR",
  nameAr: "رحلة جوية",
  originAirport: "RUH",
  destinationAirport: "JED",
  departureAt: "2030-10-02T08:00:00.000Z",
  pricing: { finalPrice: 450, currency: "SAR" },
  inventory: { available: 2 },
};

test("travel card disables selection when inventory is below traveler count", () => {
  const onAddItem = jest.fn();
  render(
    <ProductCard
      product={product}
      category={category}
      travelersCount={3}
      onAddItem={onAddItem}
      lang="ar"
      mode="custom"
    />,
  );

  const button = screen.getByRole("button", { name: /المتاح 2 فقط/ });
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(onAddItem).not.toHaveBeenCalled();
  expect(screen.getByText("RUH → JED")).toBeTruthy();
});

test("card displays and selects the same final price instead of base price", () => {
  const onAddItem = jest.fn();
  render(<MemoryRouter><ProductCard product={{ ...product, price: 500 }} category={category} onAddItem={onAddItem} lang="en" mode="public" /></MemoryRouter>);
  expect(screen.getByText(/450/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Add to selected services/i }));
  expect(onAddItem).toHaveBeenCalledWith(expect.objectContaining({ priceAtTime: 450 }));
});

test("public cards can label direct booking without changing the selection action", () => {
  const onAddItem = jest.fn();
  render(<MemoryRouter><ProductCard product={product} category={category} onAddItem={onAddItem} addLabel="Book now" lang="en" mode="public" /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Book now" }));
  expect(onAddItem).toHaveBeenCalledWith(expect.objectContaining({ productId: "departure-1" }));
});
