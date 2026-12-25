import { act, fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import bookingReducer from "../../../redux/public/bookingSlice";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import PublicServiceCatalogPage from "./PublicServiceCatalogPage";
import { apiCreateDraftBooking, apiGetDraftBookingById, apiUpdateDraftBooking, apiUpdateDraftCart, apiResumeDraftBooking, apiAcceptDraftPriceChange } from "../../../services/api/public/bookingApi";

const mockDispatch = jest.fn();
const mockFetch = jest.fn();
let mockCurrentUser = { _id: "user-1" };
let mockAuthBootstrapStatus = "resolved";
let mockLanguage = "en";
let mockTrips = [];
let mockRooms = [];
let mockVisits = [];
const mockProducts = [{ _id: "product-1", nameAr: "خدمة", nameEn: "Service one" }];
const render = (element) => {
  const store = configureStore({
    reducer: {
      publicBooking: bookingReducer,
      auth: (state = { currentUser: mockCurrentUser, bootstrapStatus: mockAuthBootstrapStatus }, action) =>
        action.type === "test/switchAccount" ? { ...state, currentUser: action.payload } : state,
    },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(() => (next) => (action) => {
      mockDispatch(action);
      return next(action);
    }),
  });
  const view = rtlRender(<Provider store={store}>{element}</Provider>);
  const rerender = (next) => {
    act(() => store.dispatch({ type: "test/switchAccount", payload: mockCurrentUser }));
    view.rerender(<Provider store={store}>{next}</Provider>);
  };
  return { ...view, rerender, store };
};
jest.mock("react-i18next", () => ({ ...jest.requireActual("react-i18next"), useTranslation: () => ({ i18n: { language: mockLanguage }, t: (key, fallback) => fallback || key }) }));
jest.mock("../../../services/api/public/bookingApi", () => ({ apiCreateDraftBooking: jest.fn(), apiGetDraftBookingById: jest.fn(), apiUpdateDraftBooking: jest.fn(), apiUpdateDraftCart: jest.fn(), apiResumeDraftBooking: jest.fn(), apiAcceptDraftPriceChange: jest.fn() }));
jest.mock("../../../hooks/products/useAvailableProducts", () => () => ({ availableProducts: { extraServices: mockProducts, visas: mockProducts, trips: mockTrips, roomTypes: mockRooms, ziyarats: mockVisits, transports: mockProducts }, accommodationFilterOptions: {}, loadingProducts: false, productsError: null, productsPagination: {}, fetchProductsByDate: mockFetch }));
jest.mock("../../../Components/layout/PublicPageLayout", () => ({ children }) => <div>{children}</div>);
jest.mock("../../../Components/layout/PageHeader", () => () => null);
jest.mock("../../../Components/shared/accommodation/AccommodationResults", () => ({ rooms = [], onSelect }) => <div>{rooms.map((room) => <button key={room._id} onClick={() => onSelect(room)}>{room.nameEn}</button>)}</div>);
jest.mock("../../../Components/common/feedback/LoadingOverlay", () => () => null);
jest.mock("../../../Components/common/feedback/ErrorOverlay", () => ({ show, message }) => show ? <div role="alert">{message}</div> : null);
jest.mock("../../../Components/common/EntityFilter", () => ({ filters, setFilters }) => <div><input aria-label="quantity" value={filters.travelersCount || ""} onChange={(event) => setFilters({ ...filters, travelersCount: event.target.value })} /><input aria-label="start" value={filters.startDate || ""} onChange={(event) => setFilters({ ...filters, startDate: event.target.value })} /><input aria-label="end" value={filters.endDate || ""} onChange={(event) => setFilters({ ...filters, endDate: event.target.value })} /></div>);
jest.mock("../../../Components/shared/products/ProductCategoryPanel", () => ({ category, products, selectedItems, onAddItem }) => <div>{!products.length ? <span>No available products</span> : category.key === "trips" ? products.map((product) => <button key={product._id} onClick={() => onAddItem(product)}>{product.nameEn}</button>) : <button onClick={() => onAddItem(products[0])}>Add service</button>}<span>Selected: {selectedItems.length}</span></div>);

const draft = (version, items = [], total = 0, count = 1) => ({ _id: "draft-1", __v: version, serviceType: "EXTRA_SERVICE", data: { selectedProducts: items, searchCriteria: { travelersCount: count } }, pricing: { version: 2, currency: "SAR", lines: items.map((item) => ({ sourceType: "EXTRA_SERVICE", sourceId: item.productId, chargeType: "PER_TRAVELER", quantity: count, unitPrice: 100, subtotal: total, total })), subtotal: total, total }, priceChangeConsent: items.length ? { previousPricing: { total: 0, currency: "SAR", lines: [] }, pricingFingerprint: "fingerprint", acceptedAt: null } : null });

// The unified-cart page, guest merging and item editing were removed. Their UI
// tests no longer describe a supported workflow. Draft ownership and stale
// response coverage remains in bookingSlice.test.js; saved selection identity
// and conflicts remain in productSelection.test.js; server pricing and price
// consent remain covered by DraftBookingCard.test.jsx and backend pricing tests.

test("a rejected direct visa booking cannot continue or modify legacy selections", async () => {
  const legacy = JSON.stringify({ items: [{ type: "VISA", productId: "old" }], criteria: {} });
  sessionStorage.setItem("travel.guest-cart.user-1", legacy);
  apiCreateDraftBooking.mockResolvedValue({ data: draft(0) });
  apiUpdateDraftBooking.mockRejectedValue({ response: { data: { code: "DRAFT_UNSUPPORTED_COMBINATION" } } });
  render(<MemoryRouter><PublicServiceCatalogPage serviceType="visas" /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  expect(await screen.findByText(/does not currently support/i)).toBeTruthy();
  expect(sessionStorage.getItem("travel.guest-cart.user-1")).toBe(legacy);
  expect(apiUpdateDraftBooking).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 0 }));
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
});

test("guest visa booking leaves existing pending visa untouched and requests sign-in", async () => {
  mockCurrentUser = null;
  const legacy = JSON.stringify({ items: [{ type: "VISA", productId: "other", nameEn: "Other visa" }], criteria: { travelersCount: 1 } });
  sessionStorage.setItem("travel.guest-cart", legacy);
  render(<MemoryRouter initialEntries={["/services/visas"]}><Routes><Route path="/services/visas" element={<PublicServiceCatalogPage serviceType="visas" />} /><Route path="/authpage" element={<div>Sign in page</div>} /></Routes></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  expect(await screen.findByText("Sign in page")).toBeTruthy();
  expect(sessionStorage.getItem("travel.guest-cart")).toBe(legacy);
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
});

test("guest visa booking requests sign-in without creating a protected draft", () => {
  mockCurrentUser = null;
  render(<MemoryRouter initialEntries={["/services/visas"]}><Routes><Route path="/services/visas" element={<PublicServiceCatalogPage serviceType="visas" />} /><Route path="/authpage" element={<div>Sign in page</div>} /></Routes></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  expect(screen.getByText("Sign in page")).toBeTruthy();
  expect(sessionStorage.getItem("travel.guest-cart")).toBeNull();
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
});

test("guest visa selection preserves a legacy flight without combining it", () => {
  mockCurrentUser = null;
  const cart = { items: [{ type: "FLIGHT_OFFER", offerId: "offer-1" }], criteria: { travelersCount: 1 } };
  sessionStorage.setItem("travel.guest-cart", JSON.stringify(cart));
  render(<MemoryRouter><PublicServiceCatalogPage serviceType="visas" /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  expect(JSON.parse(sessionStorage.getItem("travel.guest-cart"))).toEqual(cart);
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
});

test("legacy pending trip data remains isolated between users without automatic recovery", async () => {
  sessionStorage.setItem("travel.extra-cart.user-1.pending", "draft-1");
  apiGetDraftBookingById.mockResolvedValue({ data: { ...draft(1), serviceType: "TRIP" } });
  const view = render(<MemoryRouter initialEntries={["/services/trips"]}><PublicServiceCatalogPage serviceType="trips" /></MemoryRouter>);
  expect(apiResumeDraftBooking).not.toHaveBeenCalled();
  mockCurrentUser = { _id: "user-2" };
  apiResumeDraftBooking.mockClear();
  view.rerender(<MemoryRouter initialEntries={["/services/trips"]}><PublicServiceCatalogPage serviceType="trips" /></MemoryRouter>);
  await waitFor(() => expect(sessionStorage.getItem("travel.extra-cart.user-2")).toBeNull());
  expect(sessionStorage.getItem("travel.extra-cart.user-1.pending")).toBe("draft-1");
  expect(apiResumeDraftBooking).not.toHaveBeenCalledWith("draft-1");
});

test("late direct draft update cannot publish another owner's draft or change legacy storage", async () => {
  sessionStorage.setItem("travel.extra-cart.user-1.pending", "draft-1");
  apiCreateDraftBooking.mockResolvedValue({ data: draft(0) });
  let resolveUpdate;
  apiUpdateDraftBooking.mockReturnValue(new Promise((resolve) => { resolveUpdate = resolve; }));
  const page = <MemoryRouter initialEntries={["/services/extras"]}><Routes><Route path="/services/extras" element={<PublicServiceCatalogPage serviceType="extras" />} /><Route path="/booking/draft/:draftId/details" element={<div>Review page</div>} /></Routes></MemoryRouter>;
  const view = render(page);
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  await waitFor(() => expect(resolveUpdate).toBeDefined());
  mockCurrentUser = { _id: "user-2" };
  view.rerender(page);
  await act(async () => resolveUpdate({ data: draft(1) }));
  expect(sessionStorage.getItem("travel.extra-cart.user-1.pending")).toBe("draft-1");
  expect(sessionStorage.getItem("travel.extra-cart.user-1")).toBeNull();
  expect(sessionStorage.getItem("travel.extra-cart.user-2")).toBeNull();
  expect(screen.queryByText("Review page")).toBeNull();
});
const renderPage = () => render(<MemoryRouter initialEntries={["/services/extras"]}><Routes><Route path="/services/extras" element={<PublicServiceCatalogPage serviceType="extras" />} /><Route path="/booking/draft/:draftId/details" element={<div>Review page</div>} /></Routes></MemoryRouter>);

beforeEach(() => { sessionStorage.clear(); jest.clearAllMocks(); mockCurrentUser = { _id: "user-1" }; mockAuthBootstrapStatus = "resolved"; mockLanguage = "en"; mockTrips = []; mockRooms = []; mockVisits = []; apiResumeDraftBooking.mockResolvedValue({}); });

test("direct booking waits for authentication restoration before starting a draft", () => {
  mockAuthBootstrapStatus = "loading";
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  expect(screen.getByText(/wait for sign-in status/i)).toBeTruthy();
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
  expect(apiUpdateDraftBooking).not.toHaveBeenCalled();
});

test.each([["extras", "EXTRA_SERVICE"], ["visas", "VISA"]])("direct %s booking creates an independent versioned draft", async (serviceType, expectedType) => {
  apiCreateDraftBooking.mockResolvedValue({ data: draft(0) });
  apiUpdateDraftBooking.mockImplementation(async (_id, data) => ({ data: { ...draft(1), ...data, _id: "draft-1", __v: 1 } }));
  render(<MemoryRouter initialEntries={[`/services/${serviceType}`]}><Routes><Route path={`/services/${serviceType}`} element={<PublicServiceCatalogPage serviceType={serviceType} />} /><Route path="/booking/draft/:draftId/details" element={<div>Review page</div>} /></Routes></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  await waitFor(() => expect(apiUpdateDraftBooking).toHaveBeenCalledWith("draft-1", expect.objectContaining({ bookingContext: "SERVICE", serviceType: expectedType, expectedVersion: 0, data: expect.objectContaining({ selectedProducts: [expect.objectContaining({ productId: "product-1" })] }) })));
  fireEvent.click(await screen.findByRole("button", { name: "Continue booking" }));
  expect(await screen.findByText("Review page")).toBeTruthy();
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
});

test.each([["hotels", "ACCOMMODATION"], ["trips", "TRIP"]])("direct %s booking sends the selected service and version", async (serviceType, expectedType) => {
  mockRooms = [{ _id: "room-1", nameEn: "Room one" }];
  mockTrips = [{ _id: "departure-1", tripId: "trip-1", nameEn: "Manual trip", source: "MANUAL" }];
  apiCreateDraftBooking.mockResolvedValue({ data: draft(0) });
  apiUpdateDraftBooking.mockImplementation(async (_id, data) => ({ data: { ...draft(1), ...data, _id: "draft-1", __v: 1 } }));
  render(<MemoryRouter initialEntries={[`/services/${serviceType}`]}><Routes><Route path={`/services/${serviceType}`} element={<PublicServiceCatalogPage serviceType={serviceType} />} /><Route path="/booking/draft/:draftId/details" element={<div>Review page</div>} /></Routes></MemoryRouter>);
  fireEvent.change(screen.getByLabelText("start"), { target: { value: "2035-01-01" } });
  fireEvent.change(screen.getByLabelText("end"), { target: { value: "2035-01-03" } });
  fireEvent.click(screen.getByRole("button", { name: serviceType === "hotels" ? "Room one" : "Manual trip" }));
  await waitFor(() => expect(apiUpdateDraftBooking).toHaveBeenCalledWith("draft-1", expect.objectContaining({ serviceType: expectedType, expectedVersion: 0, ...(serviceType === "hotels" ? { hotel: expect.objectContaining({ roomTypeId: "room-1" }) } : { trip: expect.objectContaining({ tripId: "trip-1", departureId: "departure-1" }) }) })));
  fireEvent.click(await screen.findByRole("button", { name: "Continue booking" }));
  expect(await screen.findByText("Review page")).toBeTruthy();
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
});

test("direct booking does not update or navigate after the account changes during draft creation", async () => {
  let resolveDraft;
  apiCreateDraftBooking.mockReturnValue(new Promise((resolve) => { resolveDraft = resolve; }));
  const view = render(<MemoryRouter initialEntries={["/services/extras"]}><PublicServiceCatalogPage serviceType="extras" /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  await waitFor(() => expect(resolveDraft).toBeDefined());
  act(() => view.store.dispatch({ type: "test/switchAccount", payload: { _id: "user-2" } }));
  await act(async () => resolveDraft({ data: draft(0) }));
  expect(apiUpdateDraftBooking).not.toHaveBeenCalled();
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
});

test("guest direct booking requests sign-in without changing legacy selections", () => {
  mockCurrentUser = null;
  const legacy = JSON.stringify({ items: [{ type: "VISA", productId: "legacy" }] });
  sessionStorage.setItem("travel.guest-cart", legacy);
  render(<MemoryRouter initialEntries={["/services/extras"]}><Routes><Route path="/services/extras" element={<PublicServiceCatalogPage serviceType="extras" />} /><Route path="/authpage" element={<div>Sign in page</div>} /></Routes></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  expect(screen.getByText("Sign in page")).toBeTruthy();
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
  expect(sessionStorage.getItem("travel.guest-cart")).toBe(legacy);
});

test("direct ziyarat booking passes its departure to the existing draft contract", async () => {
  mockVisits = [{ _id: "visit-departure", tripId: "visit-trip", source: "MANUAL", nameEn: "Visit" }];
  apiCreateDraftBooking.mockResolvedValue({ data: draft(0) });
  apiUpdateDraftBooking.mockImplementation(async (_id, data) => ({ data: { ...draft(1), ...data, _id: "draft-1", __v: 1 } }));
  render(<MemoryRouter initialEntries={["/services/ziyarats"]}><Routes><Route path="/services/ziyarats" element={<PublicServiceCatalogPage serviceType="ziyarats" />} /><Route path="/booking/draft/:draftId/details" element={<div>Review page</div>} /></Routes></MemoryRouter>);
  fireEvent.change(screen.getByLabelText("start"), { target: { value: "2035-01-01" } });
  fireEvent.change(screen.getByLabelText("end"), { target: { value: "2035-01-03" } });
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  await waitFor(() => expect(apiUpdateDraftBooking).toHaveBeenCalledWith("draft-1", expect.objectContaining({ serviceType: "ZIYARAT", expectedVersion: 0, trip: expect.objectContaining({ tripId: "visit-trip", departureId: "visit-departure" }) })));
  fireEvent.click(await screen.findByRole("button", { name: "Continue booking" }));
  expect(await screen.findByText("Review page")).toBeTruthy();
});

test("non-sellable transport resources are not offered for booking", () => {
  render(<MemoryRouter><PublicServiceCatalogPage serviceType="transports" /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText("start"), { target: { value: "2035-01-01" } });
  fireEvent.change(screen.getByLabelText("end"), { target: { value: "2035-01-03" } });
  expect(screen.getByText("No available products")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Add service" })).toBeNull();
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
});

test.each([
  ["DRAFT_PAYMENT_IN_PROGRESS", /payment is in progress/i],
  ["PRICE_CHANGED", /price changed/i],
  ["DRAFT_CONCURRENT_UPDATE", /changed elsewhere/i],
])("direct booking preserves %s without treating it as consent", async (code, message) => {
  apiCreateDraftBooking.mockResolvedValue({ data: draft(7) });
  apiUpdateDraftBooking.mockRejectedValue({ response: { data: { code } } });
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(apiUpdateDraftBooking).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 7 }));
  expect(screen.queryByText("Review page")).toBeNull();
  expect(apiAcceptDraftPriceChange).not.toHaveBeenCalled();
});
test("direct booking leaves a stored legacy draft untouched and does not submit a client price", async () => {
  sessionStorage.setItem("travel.extra-cart.user-1", "legacy-draft");
  apiCreateDraftBooking.mockResolvedValue({ data: draft(0) });
  apiUpdateDraftBooking.mockImplementation(async (_id, data) => ({ data: { ...draft(1), ...data, _id: "draft-1", __v: 1 } }));
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  fireEvent.click(await screen.findByRole("button", { name: "Continue booking" }));
  expect(await screen.findByText("Review page")).toBeTruthy();
  expect(apiGetDraftBookingById).not.toHaveBeenCalledWith("legacy-draft");
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
  expect(sessionStorage.getItem("travel.extra-cart.user-1")).toBe("legacy-draft");
  const payload = apiUpdateDraftBooking.mock.calls[0][1];
  expect(payload.expectedVersion).toBe(0);
  expect(payload.pricing).toBeUndefined();
  expect(payload.data.selectedProducts).toEqual([expect.objectContaining({ productId: "product-1" })]);
  expect(payload.data.selectedProducts[0].unitPrice).toBeUndefined();
  expect(apiAcceptDraftPriceChange).not.toHaveBeenCalled();
});

test("the side summary uses the backend quote and requires reselection after criteria change", async () => {
  apiCreateDraftBooking.mockResolvedValue({ data: draft(0) });
  apiUpdateDraftBooking.mockImplementation(async (_id, data) => ({ data: { ...draft(1), ...data, _id: "draft-1", __v: 1, pricing: { version: 2, currency: "SAR", subtotal: 100, adminDiscountAmount: 10, couponDiscountAmount: 0, taxAmount: 15, total: 105, lines: [{ sourceType: "EXTRA_SERVICE", sourceId: "product-1", unitPrice: 100, quantity: 1, subtotal: 100, currency: "SAR" }] } } }));
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  const button = await screen.findByRole("button", { name: "Continue booking" });
  expect(button.disabled).toBe(false);
  expect(screen.getByText("Product and admin discount")).toBeTruthy();
  expect(screen.getByText("Tax")).toBeTruthy();
  expect(screen.getByText(/105\.00/)).toBeTruthy();
  expect(screen.queryByText("Review page")).toBeNull();
  fireEvent.change(screen.getByLabelText("quantity"), { target: { value: "2" } });
  expect(button.disabled).toBe(true);
  expect(screen.getByText(/select the service again/i)).toBeTruthy();
});
