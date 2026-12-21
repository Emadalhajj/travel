import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import PublicServiceCatalogPage from "./PublicServiceCatalogPage";
import { apiCreateDraftBooking, apiGetDraftBookingById, apiUpdateDraftCart, apiResumeDraftBooking, apiAcceptDraftPriceChange } from "../../../services/api/public/bookingApi";

const mockDispatch = jest.fn();
const mockFetch = jest.fn();
let mockCurrentUser = { _id: "user-1" };
let mockLanguage = "en";
let mockTrips = [];
let mockRooms = [];
const mockProducts = [{ _id: "product-1", nameAr: "خدمة", nameEn: "Service one" }];
jest.mock("react-redux", () => ({ useDispatch: () => mockDispatch, useSelector: (selector) => selector({ auth: { currentUser: mockCurrentUser } }) }));
jest.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: mockLanguage }, t: (key, fallback) => fallback || key }) }));
jest.mock("../../../redux/public/bookingSlice", () => {
  const actions = (type) => Object.assign(jest.fn(), {
    pending: (requestId, arg) => ({ type: `${type}/pending`, meta: { requestId, arg } }),
    fulfilled: (payload, requestId, arg) => ({ type: `${type}/fulfilled`, payload, meta: { requestId, arg } }),
    rejected: (error, requestId, arg) => ({ type: `${type}/rejected`, error, meta: { requestId, arg } }),
  });
  return { updatePublicDraftBooking: actions("publicBooking/updatePublicDraftBooking"), fetchPublicDraftBookingById: actions("publicBooking/fetchPublicDraftBookingById"), resumePublicDraftBooking: (draftId) => ({ type: "mock/resume", draftId }), selectPublicBookingSubmitError: () => null, selectPublicBookingSubmitLoading: () => false, selectPublicDraftBooking: () => null, resetPublicBooking: () => ({}), ensurePublicDraftBooking: () => ({}) };
});
jest.mock("../../../services/api/public/bookingApi", () => ({ apiCreateDraftBooking: jest.fn(), apiGetDraftBookingById: jest.fn(), apiUpdateDraftCart: jest.fn(), apiResumeDraftBooking: jest.fn(), apiAcceptDraftPriceChange: jest.fn() }));
jest.mock("../../../hooks/products/useAvailableProducts", () => () => ({ availableProducts: { extraServices: mockProducts, visas: mockProducts, trips: mockTrips, roomTypes: mockRooms }, accommodationFilterOptions: {}, loadingProducts: false, productsError: null, productsPagination: {}, fetchProductsByDate: mockFetch }));
jest.mock("../../../Components/layout/PublicPageLayout", () => ({ children }) => <div>{children}</div>);
jest.mock("../../../Components/layout/PageHeader", () => () => null);
jest.mock("../../../Components/shared/accommodation/AccommodationResults", () => ({ rooms = [], onSelect }) => <div>{rooms.map((room) => <button key={room._id} onClick={() => onSelect(room)}>{room.nameEn}</button>)}</div>);
jest.mock("../../../Components/common/feedback/LoadingOverlay", () => () => null);
jest.mock("../../../Components/common/feedback/ErrorOverlay", () => ({ show, message }) => show ? <div role="alert">{message}</div> : null);
jest.mock("../../../Components/common/EntityFilter", () => ({ filters, setFilters }) => <div><input aria-label="quantity" value={filters.travelersCount || ""} onChange={(event) => setFilters({ ...filters, travelersCount: event.target.value })} /><input aria-label="start" value={filters.startDate || ""} onChange={(event) => setFilters({ ...filters, startDate: event.target.value })} /><input aria-label="end" value={filters.endDate || ""} onChange={(event) => setFilters({ ...filters, endDate: event.target.value })} /></div>);
jest.mock("../../../Components/shared/products/ProductCategoryPanel", () => ({ category, products, selectedItems, onAddItem }) => <div>{category.key === "trips" ? products.map((product) => <button key={product._id} onClick={() => onAddItem(product)}>{product.nameEn}</button>) : <button onClick={() => onAddItem(products[0])}>Add service</button>}<span>Selected: {selectedItems.length}</span></div>);

const draft = (version, items = [], total = 0, count = 1) => ({ _id: "draft-1", __v: version, serviceType: "EXTRA_SERVICE", data: { selectedProducts: items, searchCriteria: { travelersCount: count } }, pricing: { version: 2, currency: "SAR", lines: items.map((item) => ({ sourceType: "EXTRA_SERVICE", sourceId: item.productId, chargeType: "PER_TRAVELER", quantity: count, unitPrice: 100, subtotal: total, total })), subtotal: total, total }, priceChangeConsent: items.length ? { previousPricing: { total: 0, currency: "SAR", lines: [] }, pricingFingerprint: "fingerprint", acceptedAt: null } : null });
const Location = () => <div data-testid="location">{useLocation().search}</div>;

test("cart page presents mixed server prices and confirms a versioned hotel removal", async () => {
  const extra = { type: "extraService", productId: "product-1", nameEn: "Service one" };
  const current = { ...draft(7, [extra], 100), hotel: { roomTypeId: "room-1", roomTypeNameEn: "Room one", checkIn: "2035-01-01", checkOut: "2035-01-02" }, trip: { departureId: "departure-1", nameEn: "Manual trip" },
    pricing: { version: 2, currency: null, currencyTotals: [{ currency: "SAR", subtotal: 100, total: 115, taxAmount: 15 }, { currency: "USD", subtotal: 20, total: 20, taxAmount: 0 }], lines: [{ sourceType: "ROOM_TYPE", sourceId: "room-1", quantity: 1, unitPrice: 100, total: 115, currency: "SAR", tax: { amount: 15 } }, { sourceType: "TRIP_DEPARTURE", sourceId: "departure-1", quantity: 1, unitPrice: 20, total: 20, currency: "USD", tax: { amount: 0 } }, { sourceType: "EXTRA_SERVICE", sourceId: "product-1", quantity: 1, unitPrice: 0, total: 0, currency: "SAR" }] },
    paymentCurrencyQuote: { paymentCurrency: "SAR", totalMinorUnits: "19000", acceptedAt: "2035-01-01", validUntil: "2099-01-01", conversions: [{ fromCurrency: "USD", toCurrency: "SAR", sourceTotal: 20, convertedMinorUnits: "7500", rate: "3.75" }] } };
  apiGetDraftBookingById.mockResolvedValue({ data: current });
  apiUpdateDraftCart.mockResolvedValue({ data: { ...current, __v: 8, hotel: null } });
  render(<MemoryRouter initialEntries={["/cart?draftId=draft-1"]}><PublicServiceCatalogPage serviceType="extras" cartOnly /></MemoryRouter>);
  expect(await screen.findByText("Room one")).toBeTruthy();
  expect(screen.getByText("Manual trip")).toBeTruthy();
  expect(screen.getByText("Service one")).toBeTruthy();
  expect(screen.queryByLabelText("Service search and filters")).toBeNull();
  expect(screen.getByText(/190.00 SAR/)).toBeTruthy();
  expect(screen.getByText(/20 USD.*75.00 SAR/)).toBeTruthy();
  const hotel = screen.getByText("Room one").closest("article");
  expect(within(hotel).getByText("115 SAR")).toBeTruthy();
  fireEvent.click(within(hotel).getByRole("button", { name: "Remove service" }));
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 7, removeComponents: ["ROOM_TYPE"] })));
});

test("cart page guest items share the product list and removal requires confirmation", () => {
  mockCurrentUser = null;
  sessionStorage.setItem("travel.guest-cart", JSON.stringify({ items: [{ type: "VISA", productId: "visa-1", nameEn: "Tourist visa" }, { type: "FLIGHT_OFFER", offerId: "offer-1", nameEn: "Flight" }], criteria: { travelersCount: 1 } }));
  render(<MemoryRouter initialEntries={["/cart"]}><PublicServiceCatalogPage serviceType="extras" cartOnly /></MemoryRouter>);
  const list = screen.getByRole("region", { name: "Selected products" });
  expect(within(list).getByText("Tourist visa")).toBeTruthy();
  expect(within(list).getByText(/Flight/)).toBeTruthy();
  expect(within(list).queryByRole("region", { name: "Selections awaiting confirmation" })).toBeNull();
  expect(within(list).getAllByText(/Awaiting confirmation/)).toHaveLength(2);
  fireEvent.click(within(list).getAllByRole("button", { name: "Remove guest service" })[0]);
  expect(JSON.parse(sessionStorage.getItem("travel.guest-cart")).items).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Remove selection" }));
  expect(JSON.parse(sessionStorage.getItem("travel.guest-cart")).items).toHaveLength(1);
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
});

test("cart does not attribute a different product's quote to a saved item", async () => {
  const current = draft(3, [{ type: "extraService", productId: "product-1" }], 100);
  current.pricing.lines[0].sourceId = "another-product";
  apiGetDraftBookingById.mockResolvedValue({ data: current });
  render(<MemoryRouter initialEntries={["/cart?draftId=draft-1"]}><PublicServiceCatalogPage serviceType="extras" cartOnly /></MemoryRouter>);
  const article = (await screen.findByText("Service one")).closest("article");
  expect(within(article).queryByText("100 SAR")).toBeNull();
  expect(within(article).getAllByText("—").length).toBeGreaterThan(0);
});

test("cart page shows restoration errors and blocks checkout", async () => {
  apiResumeDraftBooking.mockRejectedValue({ response: { data: { message: "Inventory unavailable" } } });
  render(<MemoryRouter initialEntries={["/cart?draftId=draft-1"]}><PublicServiceCatalogPage serviceType="extras" cartOnly /></MemoryRouter>);
  expect(await screen.findByText("Inventory unavailable")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Continue booking" }).disabled).toBe(true);
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
});

test("cart page sends changed traveler count using the saved draft version", async () => {
  const current = draft(4, [{ type: "extraService", productId: "product-1" }], 100);
  apiGetDraftBookingById.mockResolvedValue({ data: current });
  apiUpdateDraftCart.mockImplementation(async (_id, payload) => ({ data: draft(5, payload.items, 200, payload.travelersCount) }));
  render(<MemoryRouter initialEntries={["/cart?draftId=draft-1"]}><PublicServiceCatalogPage serviceType="extras" cartOnly /></MemoryRouter>);
  await screen.findByText("Service one");
  fireEvent.change(screen.getByLabelText("Travelers"), { target: { value: "2" } });
  expect(screen.getByRole("button", { name: "Continue booking" }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Save and recheck price" }));
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 4, travelersCount: 2 })));
});

test("cart automatically merges a signed-in guest extra once without a merge button", async () => {
  const guest = { items: [{ type: "EXTRA_SERVICE", productId: "product-1", nameEn: "Service one" }], criteria: { travelersCount: 1, startDate: "", endDate: "" } };
  sessionStorage.setItem("travel.guest-cart.user-1", JSON.stringify(guest));
  apiCreateDraftBooking.mockResolvedValue({ data: draft(0) });
  apiUpdateDraftCart.mockResolvedValue({ data: draft(1, [{ type: "extraService", productId: "product-1" }], 100) });
  render(<MemoryRouter initialEntries={["/cart"]}><PublicServiceCatalogPage serviceType="extras" cartOnly /></MemoryRouter>);
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 0, items: [{ type: "EXTRA_SERVICE", productId: "product-1" }] })));
  await waitFor(() => expect(sessionStorage.getItem("travel.guest-cart.user-1")).toBeNull());
  expect(apiUpdateDraftCart).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "Merge guest cart" })).toBeNull();
});

test("closed visa admission retains the temporary selection without creating a draft", async () => {
  const guest = { items: [{ type: "VISA", productId: "visa-1", nameEn: "Visa" }], criteria: { travelersCount: 1, startDate: "", endDate: "" } };
  sessionStorage.setItem("travel.guest-cart.user-1", JSON.stringify(guest));
  render(<MemoryRouter initialEntries={["/cart"]}><PublicServiceCatalogPage serviceType="extras" cartOnly /></MemoryRouter>);
  expect(await screen.findByText(/visa admission to the draft is currently unavailable/i)).toBeTruthy();
  expect(JSON.parse(sessionStorage.getItem("travel.guest-cart.user-1"))).toEqual(guest);
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
});

test("automatic merge does not erase guest items changed during the save", async () => {
  const guest = { items: [{ type: "EXTRA_SERVICE", productId: "product-1" }], criteria: { travelersCount: 1, startDate: "", endDate: "" } };
  sessionStorage.setItem("travel.guest-cart.user-1", JSON.stringify(guest));
  apiCreateDraftBooking.mockResolvedValue({ data: draft(0) });
  let finish;
  apiUpdateDraftCart.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  render(<MemoryRouter initialEntries={["/cart"]}><PublicServiceCatalogPage serviceType="extras" cartOnly /></MemoryRouter>);
  await waitFor(() => expect(finish).toBeDefined());
  const changed = { ...guest, items: [...guest.items, { type: "EXTRA_SERVICE", productId: "new" }] };
  sessionStorage.setItem("travel.guest-cart.user-1", JSON.stringify(changed));
  finish({ data: draft(1, [{ type: "extraService", productId: "product-1" }], 100) });
  expect(await screen.findByText(/temporary cart changed while saving/i)).toBeTruthy();
  expect(JSON.parse(sessionStorage.getItem("travel.guest-cart.user-1"))).toEqual(changed);
});

test("pending guest selections are restored automatically after the prior selection is saved", async () => {
  const pending = { items: [{ type: "EXTRA_SERVICE", productId: "product-1" }], criteria: { travelersCount: 1, startDate: "", endDate: "" } };
  sessionStorage.setItem("travel.guest-cart.user-1.pending.1", JSON.stringify(pending));
  apiCreateDraftBooking.mockResolvedValue({ data: draft(0) });
  apiUpdateDraftCart.mockResolvedValue({ data: draft(1, [{ type: "extraService", productId: "product-1" }], 100) });
  render(<MemoryRouter initialEntries={["/cart"]}><PublicServiceCatalogPage serviceType="extras" cartOnly /></MemoryRouter>);
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(sessionStorage.getItem("travel.guest-cart.user-1.pending.1")).toBeNull());
  await waitFor(() => expect(sessionStorage.getItem("travel.guest-cart.user-1")).toBeNull());
});

test("signed-in visa selection is retained in the account cart while admission is closed", async () => {
  render(<MemoryRouter><PublicServiceCatalogPage serviceType="visas" /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  await waitFor(() => expect(JSON.parse(sessionStorage.getItem("travel.guest-cart.user-1")).items).toEqual([{ type: "VISA", productId: "product-1", nameAr: "خدمة", nameEn: "Service one" }]));
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
});

test("a second pending visa is visible without silently claiming it can be booked", async () => {
  mockCurrentUser = null;
  sessionStorage.setItem("travel.guest-cart", JSON.stringify({ items: [{ type: "VISA", productId: "other", nameEn: "Other visa" }], criteria: { travelersCount: 1 } }));
  render(<MemoryRouter><PublicServiceCatalogPage serviceType="visas" /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  await waitFor(() => expect(JSON.parse(sessionStorage.getItem("travel.guest-cart")).items).toHaveLength(2));
  expect(screen.getByText(/booking currently supports one visa only/i)).toBeTruthy();
});

test("guest saves a visa locally without creating a protected draft", () => {
  mockCurrentUser = null;
  render(<MemoryRouter><PublicServiceCatalogPage serviceType="visas" /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  expect(JSON.parse(sessionStorage.getItem("travel.guest-cart")).items).toEqual([{ type: "VISA", productId: "product-1", nameAr: "خدمة", nameEn: "Service one" }]);
  expect(screen.getByText(/merging it into a booking is not yet available/i)).toBeTruthy();
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
});

test("visa selection preserves an incompatible guest flight", () => {
  mockCurrentUser = null;
  const cart = { items: [{ type: "FLIGHT_OFFER", offerId: "offer-1" }], criteria: { travelersCount: 1 } };
  sessionStorage.setItem("travel.guest-cart", JSON.stringify(cart));
  render(<MemoryRouter><PublicServiceCatalogPage serviceType="visas" /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  expect(screen.getByText(/visa cannot be combined with an external flight/i)).toBeTruthy();
  expect(JSON.parse(sessionStorage.getItem("travel.guest-cart"))).toEqual(cart);
});

test("pending trip recovery is isolated between users", async () => {
  sessionStorage.setItem("travel.extra-cart.user-1.pending", "draft-1");
  apiGetDraftBookingById.mockResolvedValue({ data: { ...draft(1), serviceType: "TRIP" } });
  const view = render(<MemoryRouter initialEntries={["/services/trips"]}><PublicServiceCatalogPage serviceType="trips" /></MemoryRouter>);
  await waitFor(() => expect(apiResumeDraftBooking).toHaveBeenCalledWith("draft-1"));
  mockCurrentUser = { _id: "user-2" };
  apiResumeDraftBooking.mockClear();
  view.rerender(<MemoryRouter initialEntries={["/services/trips"]}><PublicServiceCatalogPage serviceType="trips" /></MemoryRouter>);
  await waitFor(() => expect(sessionStorage.getItem("travel.extra-cart.user-2")).toBeNull());
  expect(apiResumeDraftBooking).not.toHaveBeenCalledWith("draft-1");
});
const renderPage = (path = "/services/extras") => render(<MemoryRouter initialEntries={[path]}><Location /><Routes><Route path="/services/extras" element={<PublicServiceCatalogPage serviceType="extras" />} /><Route path="/cart" element={<PublicServiceCatalogPage serviceType="extras" cartOnly />} /><Route path="/booking/draft/:draftId/details" element={<div>Review page</div>} /></Routes></MemoryRouter>);
const renderCart = () => render(<MemoryRouter initialEntries={["/cart"]}><Location /><Routes><Route path="/cart" element={<PublicServiceCatalogPage serviceType="extras" cartOnly />} /><Route path="/booking/draft/:draftId/details" element={<div>Review page</div>} /></Routes></MemoryRouter>);
const openCart = async () => { fireEvent.click(screen.getByRole("button", { name: "View and manage cart" })); await screen.findByRole("region", { name: "Selected products" }); };
const confirmFirstRemoval = () => { fireEvent.click(screen.getAllByRole("button", { name: "Remove service" })[0]); fireEvent.click(screen.getByRole("button", { name: "Remove" })); };

beforeEach(() => { sessionStorage.clear(); jest.clearAllMocks(); mockCurrentUser = { _id: "user-1" }; mockLanguage = "en"; mockTrips = []; mockRooms = []; apiResumeDraftBooking.mockResolvedValue({}); mockDispatch.mockImplementation((action) => action.type === "mock/resume" ? { unwrap: async () => { await apiResumeDraftBooking(action.draftId); return apiGetDraftBookingById(action.draftId); } } : action); });

test("opens a saved guest cart without losing the current cart", () => {
  const first = { items: [{ type: "EXTRA_SERVICE", productId: "one", nameEn: "First selection" }], criteria: {} };
  const second = { items: [{ type: "EXTRA_SERVICE", productId: "two", nameEn: "Second selection" }], criteria: {} };
  sessionStorage.setItem("travel.guest-cart.user-1", JSON.stringify(first));
  sessionStorage.setItem("travel.guest-cart.user-1.pending.1", JSON.stringify(second));
  apiCreateDraftBooking.mockImplementation(() => new Promise(() => {}));
  renderCart();
  fireEvent.click(screen.getByRole("button", { name: "Open saved cart 1" }));
  expect(screen.getByText("Second selection")).toBeTruthy();
  expect(JSON.parse(sessionStorage.getItem("travel.guest-cart.user-1"))).toEqual(second);
  expect(JSON.parse(sessionStorage.getItem("travel.guest-cart.user-1.pending.2"))).toEqual(first);
});

test("removes a conflicting guest hotel only after confirmation without changing the draft", async () => {
  const guest = { items: [{ type: "ROOM_TYPE", productId: "room-1", nameEn: "Guest room", hotel: { roomTypeId: "room-1" } }, { type: "EXTRA_SERVICE", productId: "product-1", nameEn: "Service one" }], criteria: {} };
  sessionStorage.setItem("travel.guest-cart.user-1", JSON.stringify(guest));
  apiCreateDraftBooking.mockImplementation(() => new Promise(() => {}));
  renderCart();
  fireEvent.click(screen.getAllByRole("button", { name: "Remove guest service" })[0]);
  expect(JSON.parse(sessionStorage.getItem("travel.guest-cart.user-1")).items).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Remove selection" }));
  await waitFor(() => expect(JSON.parse(sessionStorage.getItem("travel.guest-cart.user-1")).items.map((item) => item.productId)).toEqual(["product-1"]));
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
});

test("guest selections survive remount and can be removed without a protected request", async () => {
  mockCurrentUser = null;
  const view = renderPage();
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  expect(await screen.findByText("Selected: 1")).toBeTruthy();
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
  view.unmount();
  renderCart();
  expect(screen.getByText("Service one")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove guest service" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove selection" }));
  expect(screen.getByText("Your cart is empty.")).toBeTruthy();
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
});

test("guest cart merges automatically with owned draft without duplicate extras", async () => {
  sessionStorage.setItem("travel.guest-cart.user-1", JSON.stringify({ items: [{ productId: "product-1", nameEn: "Service one" }, { productId: "product-2", nameEn: "Service two" }], criteria: { travelersCount: 1, startDate: "", endDate: "" } }));
  sessionStorage.setItem("travel.extra-cart.user-1", "draft-1");
  apiGetDraftBookingById.mockResolvedValue({ data: draft(4, [{ type: "extraService", productId: "product-1" }]) });
  apiUpdateDraftCart.mockResolvedValue({ data: draft(5, [{ type: "extraService", productId: "product-1" }, { type: "extraService", productId: "product-2" }]) });
  renderCart();
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 4, items: [{ type: "EXTRA_SERVICE", productId: "product-1" }, { type: "EXTRA_SERVICE", productId: "product-2" }] })));
  await waitFor(() => expect(sessionStorage.getItem("travel.guest-cart.user-1")).toBeNull());
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
});

test("saved cart removes a hotel with the current version without dropping extras", async () => {
  sessionStorage.setItem("travel.extra-cart.user-1", "draft-1");
  const saved = { ...draft(4, [{ type: "extraService", productId: "product-1" }]), hotel: { roomTypeId: "room-1", roomTypeNameEn: "Room" }, trip: { departureId: "trip-1", source: "MANUAL" } };
  apiGetDraftBookingById.mockResolvedValue({ data: saved });
  apiUpdateDraftCart.mockResolvedValue({ data: { ...saved, __v: 5, hotel: null } });
  renderCart();
  const hotel = (await screen.findByText("Room")).closest("article");
  fireEvent.click(within(hotel).getByRole("button", { name: "Remove service" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 4, removeComponents: ["ROOM_TYPE"], items: [{ type: "EXTRA_SERVICE", productId: "product-1" }] })));
  await waitFor(() => expect(screen.queryByText("Room")).toBeNull());
  expect(screen.getByText("Trip")).toBeTruthy();
});

(process.env.REACT_APP_VISA_CART_TEST_ENABLED === "true" ? test : test.skip)("test-gated visa merge retains a matching saved visa without duplication", async () => {
  sessionStorage.setItem("travel.guest-cart.user-1", JSON.stringify({ items: [{ type: "VISA", productId: "visa-1" }, { type: "EXTRA_SERVICE", productId: "product-1" }], criteria: { travelersCount: 1 } }));
  sessionStorage.setItem("travel.extra-cart.user-1", "draft-1");
  const saved = { ...draft(4, [{ type: "visa", productId: "visa-1" }]), hotel: { roomTypeId: "room-1" }, trip: { departureId: "trip-1", source: "MANUAL" } };
  apiGetDraftBookingById.mockResolvedValue({ data: saved });
  apiUpdateDraftCart.mockResolvedValue({ data: saved });
  renderCart();
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 4, items: [{ type: "EXTRA_SERVICE", productId: "product-1" }, { type: "VISA", productId: "visa-1" }] })));
  await waitFor(() => expect(sessionStorage.getItem("travel.guest-cart.user-1")).toBeNull());
});

(process.env.REACT_APP_VISA_CART_TEST_ENABLED === "true" ? test : test.skip)("test-gated new visa automatically enters the draft", async () => {
  const guest = { items: [{ type: "VISA", productId: "visa-1", nameEn: "Visa" }], criteria: { travelersCount: 1, startDate: "", endDate: "" } };
  sessionStorage.setItem("travel.guest-cart.user-1", JSON.stringify(guest));
  apiCreateDraftBooking.mockResolvedValue({ data: draft(0) });
  apiUpdateDraftCart.mockResolvedValue({ data: draft(1, [{ type: "visa", productId: "visa-1" }], 50) });
  renderCart();
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 0, items: [{ type: "VISA", productId: "visa-1" }] })));
  await waitFor(() => expect(sessionStorage.getItem("travel.guest-cart.user-1")).toBeNull());
});

test("guest external flight offer merges through the unified cart contract", async () => {
  const expected = {
    route: { origin: "JED", destination: "CAI" },
    pricing: { total: 420, currency: "SAR" },
    passengers: { adults: 1, children: 0, infants: 0, total: 1 },
  };
  sessionStorage.setItem(
    "travel.guest-cart.user-1",
    JSON.stringify({
      items: [{
        type: "FLIGHT_OFFER",
        offerId: "off_guest_1",
        expected,
        route: "JED → CAI",
        nameEn: "Example Air",
      }],
      criteria: { travelersCount: 1, startDate: "", endDate: "" },
    }),
  );
  apiCreateDraftBooking.mockResolvedValue({ data: draft(0) });
  apiUpdateDraftCart.mockResolvedValue({
    data: {
      ...draft(1),
      serviceType: "FLIGHT",
      trip: { source: "API", external: { offerId: "off_guest_1" } },
    },
  });
  renderCart();

  await waitFor(() =>
    expect(apiUpdateDraftCart).toHaveBeenCalledWith(
      "draft-1",
      expect.objectContaining({
        items: [{
          type: "FLIGHT_OFFER",
          offerId: "off_guest_1",
          expected,
        }],
        travelersCount: 1,
      }),
    ),
  );
  await waitFor(() =>
    expect(sessionStorage.getItem("travel.guest-cart.user-1")).toBeNull(),
  );
});

test("guest continuation requests sign-in without creating a draft", async () => {
  mockCurrentUser = null;
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sign in to continue" }));
  expect(screen.getByTestId("location").textContent).toContain("returnTo=");
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
});

test("different guest and saved cart criteria block merging without losing items", async () => {
  sessionStorage.setItem("travel.guest-cart.user-1", JSON.stringify({ items: [{ productId: "product-2", nameEn: "Service two" }], criteria: { travelersCount: 2 } }));
  sessionStorage.setItem("travel.extra-cart.user-1", "draft-1");
  apiGetDraftBookingById.mockResolvedValue({ data: draft(4, [{ type: "extraService", productId: "product-1" }]) });
  renderCart();
  expect(await screen.findByText("Cart dates or traveler counts differ; review them before merging.")).toBeTruthy();
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
  expect(sessionStorage.getItem("travel.guest-cart.user-1")).not.toBeNull();
});

test("restores and merges a guest hotel, manual trip and extra into one draft", async () => {
  const hotel = { roomTypeId: "room-1", checkIn: "2030-10-01", checkOut: "2030-10-03", roomsCount: 1, adults: 1, children: 0 };
  sessionStorage.setItem("travel.guest-cart.user-1", JSON.stringify({ items: [{ type: "ROOM_TYPE", productId: "room-1", nameEn: "Room", hotel }, { type: "TRIP_DEPARTURE", productId: "departure-1", tripId: "trip-1", nameEn: "Trip" }, { type: "EXTRA_SERVICE", productId: "product-1", nameEn: "Service one" }], criteria: { travelersCount: 1, startDate: "", endDate: "" } }));
  apiCreateDraftBooking.mockResolvedValue({ data: draft(0) });
  apiUpdateDraftCart.mockResolvedValue({ data: draft(1, [{ type: "extraService", productId: "product-1" }]) });
  renderCart();
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 0, items: [{ type: "EXTRA_SERVICE", productId: "product-1" }, { type: "ROOM_TYPE", productId: "room-1", hotel }, { type: "TRIP_DEPARTURE", productId: "departure-1", tripId: "trip-1" }] })));
  await waitFor(() => expect(sessionStorage.getItem("travel.guest-cart.user-1")).toBeNull());
});

test("guest adds a manual trip and restores it without calling protected draft APIs", async () => {
  mockCurrentUser = null;
  mockTrips = [{ _id: "departure-1", tripId: "trip-1", source: "MANUAL", nameEn: "Manual trip" }];
  const view = render(<MemoryRouter initialEntries={["/services/trips"]}><PublicServiceCatalogPage serviceType="trips" /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText("start"), { target: { value: "2030-10-01" } });
  fireEvent.change(screen.getByLabelText("end"), { target: { value: "2030-10-03" } });
  fireEvent.click(screen.getByRole("button", { name: "Manual trip" }));
  await waitFor(() => expect(JSON.parse(sessionStorage.getItem("travel.guest-cart")).items).toHaveLength(1));
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
  view.unmount();
  renderCart();
  expect(screen.getByText(/Trip: Manual trip/)).toBeTruthy();
  expect(JSON.parse(sessionStorage.getItem("travel.guest-cart")).items).toHaveLength(1);
});

test("waits for authentication restoration before resuming a direct draft", async () => {
  mockCurrentUser = null;
  apiGetDraftBookingById.mockResolvedValue({ data: draft(3) });
  const view = renderPage("/services/extras?draftId=draft-1");
  expect(apiResumeDraftBooking).not.toHaveBeenCalled();
  mockCurrentUser = { _id: "user-1" };
  view.rerender(<MemoryRouter initialEntries={["/services/extras?draftId=draft-1"]}><Location /><Routes><Route path="/services/extras" element={<PublicServiceCatalogPage serviceType="extras" />} /></Routes></MemoryRouter>);
  await waitFor(() => expect(apiResumeDraftBooking).toHaveBeenCalledWith("draft-1"));
});

test("resume failure blocks cart edits and review", async () => {
  apiResumeDraftBooking.mockRejectedValue({ response: { data: { code: "INVENTORY_UNAVAILABLE_ON_DATE", message: "Inventory unavailable" } } });
  renderPage("/services/extras?draftId=draft-1");
  expect(await screen.findByText("Inventory unavailable")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  expect(apiGetDraftBookingById).not.toHaveBeenCalled();
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
});

test("adds, edits and removes backend-priced items with draft version", async () => {
  apiCreateDraftBooking.mockResolvedValue({ data: draft(0) });
  apiUpdateDraftCart.mockImplementation(async (_id, payload) => ({ data: draft(payload.expectedVersion + 1, payload.items, payload.items.length ? payload.travelersCount * 100 : 0, payload.travelersCount) }));
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 0, items: [{ type: "EXTRA_SERVICE", productId: "product-1" }] })));
  expect(await screen.findByText("Selected: 1")).toBeTruthy();
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "publicBooking/updatePublicDraftBooking/fulfilled", payload: expect.objectContaining({ data: expect.objectContaining({ __v: 1 }) }) }));
  expect(screen.getByTestId("location").textContent).toContain("draftId=draft-1");
  expect(sessionStorage.getItem("travel.extra-cart.user-1")).toBe("draft-1");
  fireEvent.change(screen.getByLabelText("quantity"), { target: { value: "2" } });
  expect(screen.getByRole("button", { name: "Continue to review" }).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Save quantity and dates" }));
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenLastCalledWith("draft-1", expect.objectContaining({ expectedVersion: 1, travelersCount: 2 })));
  await waitFor(() => expect(screen.getByRole("button", { name: "Continue to review" }).disabled).toBe(false));
  apiGetDraftBookingById.mockResolvedValue({ data: draft(2, [{ type: "extraService", productId: "product-1" }], 200, 2) });
  await openCart();
  await screen.findByText("Service one");
  confirmFirstRemoval();
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenLastCalledWith("draft-1", expect.objectContaining({ expectedVersion: 2, items: [] })));
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "publicBooking/updatePublicDraftBooking/fulfilled", payload: expect.objectContaining({ data: expect.objectContaining({ __v: 3 }) }) }));
  expect(await screen.findByText("Your cart is empty.")).toBeTruthy();
});

test("restores cart and refreshes after version conflict without implicit consent", async () => {
  const item = { type: "extraService", productId: "product-1" };
  sessionStorage.setItem("travel.extra-cart.user-1", "draft-1");
  apiGetDraftBookingById.mockResolvedValue({ data: draft(4, [item], 100) });
  apiUpdateDraftCart.mockRejectedValue({ response: { data: { code: "DRAFT_CONCURRENT_UPDATE" } } });
  renderPage();
  expect(await screen.findByText("Selected: 1")).toBeTruthy();
  expect(apiResumeDraftBooking).toHaveBeenCalledWith("draft-1");
  expect(apiAcceptDraftPriceChange).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("quantity"), { target: { value: "2" } });
  fireEvent.click(screen.getByRole("button", { name: "Save quantity and dates" }));
  expect(await screen.findByText(/cart changed elsewhere/i)).toBeTruthy();
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "publicBooking/fetchPublicDraftBookingById/fulfilled", payload: expect.objectContaining({ data: expect.objectContaining({ __v: 4 }) }) }));
  expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 4 }));
  expect(screen.getByLabelText("quantity").value).toBe("2");
  expect(apiUpdateDraftCart).toHaveBeenCalledTimes(1);
  expect(apiAcceptDraftPriceChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Accept the new price" }));
  await waitFor(() => expect(apiAcceptDraftPriceChange).toHaveBeenCalledWith({ draftId: "draft-1", pricingFingerprint: "fingerprint" }));
  await waitFor(() => expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "publicBooking/updatePublicDraftBooking/fulfilled", payload: expect.objectContaining({ data: expect.objectContaining({ __v: 4 }) }) })));
});

test("manual trip cart update synchronizes the backend response", async () => {
  mockTrips = [{ _id: "departure-1", tripId: "trip-1", nameEn: "Manual trip", source: "MANUAL" }];
  sessionStorage.setItem("travel.extra-cart.user-1", "draft-1");
  apiGetDraftBookingById.mockResolvedValue({ data: draft(3, [{ type: "extraService", productId: "product-2" }], 100) });
  apiUpdateDraftCart.mockResolvedValue({ data: { ...draft(4, [{ type: "extraService", productId: "product-2" }], 250), trip: { departureId: "departure-1", tripId: "trip-1", source: "MANUAL" } } });
  render(<MemoryRouter initialEntries={["/services/trips?draftId=draft-1"]}><Location /><Routes><Route path="/services/trips" element={<PublicServiceCatalogPage serviceType="trips" />} /><Route path="/booking/draft/:draftId/details" element={<div>Review page</div>} /></Routes></MemoryRouter>);
  await waitFor(() => expect(apiGetDraftBookingById).toHaveBeenCalledWith("draft-1"));
  fireEvent.change(screen.getByLabelText("start"), { target: { value: "2035-01-01" } });
  fireEvent.change(screen.getByLabelText("end"), { target: { value: "2035-01-03" } });
  fireEvent.click(await screen.findByRole("button", { name: "Manual trip" }));
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalled());
  await screen.findByText("Saved cart");
  fireEvent.click(screen.getByRole("button", { name: /Continue booking/i }));
  expect(await screen.findByText("Review page")).toBeTruthy();
  expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 3, items: expect.arrayContaining([{ type: "EXTRA_SERVICE", productId: "product-2" }, { type: "TRIP_DEPARTURE", productId: "departure-1", tripId: "trip-1" }]) }));
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "publicBooking/updatePublicDraftBooking/fulfilled", payload: expect.objectContaining({ data: expect.objectContaining({ __v: 4 }) }) }));
});

test("hotel cart update synchronizes the backend response", async () => {
  mockRooms = [{ _id: "room-1", nameEn: "Room one" }];
  sessionStorage.setItem("travel.extra-cart.user-1", "draft-1");
  apiGetDraftBookingById.mockResolvedValue({ data: draft(3, [{ type: "extraService", productId: "product-2" }], 100) });
  apiUpdateDraftCart.mockResolvedValue({ data: { ...draft(4, [{ type: "extraService", productId: "product-2" }], 250), hotel: { roomTypeId: "room-1" } } });
  render(<MemoryRouter initialEntries={["/services/hotels?draftId=draft-1"]}><Location /><Routes><Route path="/services/hotels" element={<PublicServiceCatalogPage serviceType="hotels" />} /><Route path="/booking/draft/:draftId/details" element={<div>Review page</div>} /></Routes></MemoryRouter>);
  await waitFor(() => expect(apiGetDraftBookingById).toHaveBeenCalledWith("draft-1"));
  await waitFor(() => expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "mock/resume" })));
  fireEvent.change(screen.getByLabelText("start"), { target: { value: "2035-01-01" } });
  fireEvent.change(screen.getByLabelText("end"), { target: { value: "2035-01-03" } });
  fireEvent.click(await screen.findByRole("button", { name: "Room one" }));
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalled());
  await screen.findByText("Saved cart");
  fireEvent.click(screen.getByRole("button", { name: /Continue booking/i }));
  expect(await screen.findByText("Review page")).toBeTruthy();
  expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 3, items: expect.arrayContaining([expect.objectContaining({ type: "ROOM_TYPE", productId: "room-1" }), { type: "EXTRA_SERVICE", productId: "product-2" }]) }));
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "publicBooking/updatePublicDraftBooking/fulfilled", payload: expect.objectContaining({ data: expect.objectContaining({ __v: 4 }) }) }));
});

test("restores legacy extras and preserves them on add and remove", async () => {
  const oldItems = [{ type: "extraService", productId: "product-2", nameEn: "Legacy two" }, { type: "extraService", productId: "product-3", nameEn: "Legacy three" }];
  const oldDraft = draft(4, oldItems, 200);
  oldDraft.data.selectedProductsList = oldDraft.data.selectedProducts;
  delete oldDraft.data.selectedProducts;
  apiGetDraftBookingById.mockResolvedValue({ data: oldDraft });
  apiUpdateDraftCart.mockImplementation(async (_id, payload) => ({ data: draft(payload.expectedVersion + 1, payload.items, 300) }));
  renderPage("/services/extras?draftId=draft-1");
  expect(await screen.findByText("Selected: 2")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenLastCalledWith("draft-1", expect.objectContaining({ expectedVersion: 4, items: ["product-2", "product-3", "product-1"].map((productId) => ({ type: "EXTRA_SERVICE", productId })) })));
  expect(await screen.findByText("Selected: 3")).toBeTruthy();
  apiGetDraftBookingById.mockResolvedValue({ data: draft(5, [{ type: "extraService", productId: "product-2", nameEn: "Legacy two" }, { type: "extraService", productId: "product-3", nameEn: "Legacy three" }, { type: "extraService", productId: "product-1" }], 300) });
  await openCart();
  await waitFor(() => expect(screen.getAllByRole("button", { name: "Remove service" })).toHaveLength(3));
  confirmFirstRemoval();
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenLastCalledWith("draft-1", expect.objectContaining({ expectedVersion: 5, items: ["product-3", "product-1"].map((productId) => ({ type: "EXTRA_SERVICE", productId })) })));
  expect(apiAcceptDraftPriceChange).not.toHaveBeenCalled();
});

test("identical current and legacy arrays display each service once", async () => {
  const items = [{ type: "extraService", productId: "product-2", nameEn: "Legacy two" }];
  const saved = draft(4, items, 100);
  saved.data.selectedProductsList = items.map((item) => ({ ...item }));
  apiGetDraftBookingById.mockResolvedValue({ data: saved });
  renderPage("/services/extras?draftId=draft-1");
  expect(await screen.findByText("Selected: 1")).toBeTruthy();
  await openCart();
  await screen.findByText("Legacy two");
  expect(screen.getAllByRole("button", { name: "Remove service" })).toHaveLength(1);
  expect(screen.queryByText(/saved cart data conflicts/i)).toBeNull();
});

test.each([["en", /saved cart data conflicts/i], ["ar", /تتعارض بيانات السلة المحفوظة/]])("%s blocks mutation for conflicting representations", async (language, message) => {
  mockLanguage = language;
  const saved = draft(4, [{ type: "extraService", productId: "product-2" }], 100);
  saved.data.selectedProductsList = [{ type: "extraService", productId: "product-3" }];
  apiGetDraftBookingById.mockResolvedValue({ data: saved });
  renderPage("/services/extras?draftId=draft-1");
  expect(await screen.findByText(message)).toBeTruthy();
  expect(screen.getByText("Selected: 2")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
  expect(apiAcceptDraftPriceChange).not.toHaveBeenCalled();
});

test("blocks differing quantities for the same legacy service", async () => {
  const saved = draft(4, [{ type: "extraService", productId: "product-2", quantity: 1 }], 100);
  saved.data.selectedProductsList = [{ type: "extraService", productId: "product-2", quantity: 2 }];
  apiGetDraftBookingById.mockResolvedValue({ data: saved });
  renderPage("/services/extras?draftId=draft-1");
  expect(await screen.findByText(/saved cart data conflicts/i)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
  await openCart();
  await screen.findByText(/saved cart data conflicts/i);
  expect(screen.getAllByRole("button", { name: "Remove service" })[0].disabled).toBe(true);
});

test.each([
  ["DRAFT_PAYMENT_IN_PROGRESS", /payment is in progress/i],
  ["PRICE_CHANGED", /price changed/i],
])("direct draft link preserves %s without treating it as consent", async (code, message) => {
  const item = { type: "extraService", productId: "product-1" };
  apiGetDraftBookingById.mockResolvedValue({ data: draft(7, [item], 100) });
  apiUpdateDraftCart.mockRejectedValue({ response: { data: { code } } });
  renderPage("/services/extras?draftId=draft-1");
  expect(await screen.findByText("Selected: 1")).toBeTruthy();
  await openCart();
  await screen.findByText("Service one");
  confirmFirstRemoval();
  expect(await screen.findByText(message)).toBeTruthy();
  expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 7 }));
  expect(apiAcceptDraftPriceChange).not.toHaveBeenCalled();
});

test("adds an extra service to a restored trip using the same draft and version", async () => {
  const existing = { ...draft(5, [], 150), serviceType: "TRIP", trip: { departureId: "trip-1", source: "MANUAL" } };
  apiGetDraftBookingById.mockResolvedValue({ data: existing });
  apiUpdateDraftCart.mockResolvedValue({ data: { ...existing, __v: 6, data: { ...existing.data, selectedProducts: [{ type: "extraService", productId: "product-1" }] } } });
  renderPage("/services/extras?draftId=draft-1");
  await waitFor(() => expect(apiGetDraftBookingById).toHaveBeenCalledWith("draft-1"));
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 5, items: [{ type: "EXTRA_SERVICE", productId: "product-1" }] })));
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
});

test("restores a hotel and manual trip together when adding an extra", async () => {
  const existing = { ...draft(5, [], 350), serviceType: "ACCOMMODATION", hotel: { roomTypeId: "room-1" }, trip: { departureId: "trip-1", source: "MANUAL" } };
  apiGetDraftBookingById.mockResolvedValue({ data: existing });
  apiUpdateDraftCart.mockResolvedValue({ data: { ...existing, __v: 6, data: { ...existing.data, selectedProducts: [{ type: "extraService", productId: "product-1" }] } } });
  renderPage("/services/extras?draftId=draft-1");
  await waitFor(() => expect(apiGetDraftBookingById).toHaveBeenCalledWith("draft-1"));
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 5, items: [{ type: "EXTRA_SERVICE", productId: "product-1" }] })));
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
});

test.each([
  ["en", /Restoring cart/i, /one manual trip only/i, /View and manage cart/i],
  ["ar", /جاري استعادة السلة/, /رحلة يدوية واحدة فقط/, /عرض وإدارة السلة/],
])("%s restores an existing trip and offers replacement without mutating it", async (language, loading, restriction, addExtras) => {
  mockLanguage = language;
  mockTrips = [{ _id: "trip-1", nameEn: "Existing trip", source: "MANUAL" }, { _id: "trip-2", nameEn: "Another trip", source: "MANUAL" }];
  const existing = { ...draft(5, [{ type: "extraService", productId: "product-1" }], 275), serviceType: "TRIP", trip: { departureId: "trip-1", nameEn: "Existing trip", source: "MANUAL" } };
  let resolveDraft;
  apiGetDraftBookingById.mockImplementation(() => new Promise((resolve) => { resolveDraft = resolve; }));
  render(<MemoryRouter initialEntries={["/services/trips?draftId=draft-1"]}><Location /><Routes><Route path="/services/trips" element={<PublicServiceCatalogPage serviceType="trips" />} /><Route path="/cart" element={<div>Cart page</div>} /></Routes></MemoryRouter>);
  expect(screen.getByText(loading)).toBeTruthy();
  expect(screen.queryByText(/No services selected yet|لم تختر أي خدمة بعد/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Another trip" })).toBeNull();
  await waitFor(() => expect(resolveDraft).toBeDefined());
  resolveDraft({ data: existing });
  expect(await screen.findByText(restriction)).toBeTruthy();
  expect(await screen.findByRole("button", { name: addExtras })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Another trip" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Existing trip" }));
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(screen.getByTestId("location").textContent).toContain("draftId=draft-1");
  expect(existing.pricing.total).toBe(275);
  expect(existing.data.selectedProducts).toHaveLength(1);
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: addExtras }));
  expect(await screen.findByText("Cart page")).toBeTruthy();
  expect(screen.getByTestId("location").textContent).toContain("draftId=draft-1");
});

test("review navigation keeps the restored draft without accepting its price", async () => {
  apiGetDraftBookingById.mockResolvedValue({ data: draft(5, [{ type: "extraService", productId: "product-1" }], 100) });
  renderPage("/services/extras?draftId=draft-1");
  expect(await screen.findByText("Selected: 1")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Continue to review" }));
  expect(await screen.findByText("Review page")).toBeTruthy();
  expect(apiAcceptDraftPriceChange).not.toHaveBeenCalled();
});

test("restores an accommodation draft and adds an extra without submitting the room as an extra", async () => {
  const room = { type: "room", productId: "room-1" };
  const accommodation = { ...draft(4), serviceType: "ACCOMMODATION", hotel: { roomTypeId: "room-1", nameEn: "Hotel" }, data: { selectedProducts: [room], searchCriteria: { travelersCount: 1 } } };
  apiGetDraftBookingById.mockResolvedValue({ data: accommodation });
  apiUpdateDraftCart.mockResolvedValue({ data: { ...accommodation, __v: 5, data: { ...accommodation.data, selectedProducts: [{ type: "extraService", productId: "product-1" }] } } });
  renderPage("/services/extras?draftId=draft-1");
  await waitFor(() => expect(apiGetDraftBookingById).toHaveBeenCalledWith("draft-1"));
  expect(await screen.findByText("Selected: 0")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Add service" }));
  await waitFor(() => expect(apiUpdateDraftCart).toHaveBeenCalledWith("draft-1", expect.objectContaining({ expectedVersion: 4, items: [{ type: "EXTRA_SERVICE", productId: "product-1" }] })));
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
});

test.each([
  ["en", /one manual trip only.*external trips cannot be added/i],
  ["ar", /رحلة يدوية واحدة فقط.*الرحلات الخارجية غير متاحة للإضافة/],
])("%s trip selection hides external and additional trips without changing the saved cart", async (language, message) => {
  mockLanguage = language;
  mockTrips = [
    { _id: "manual-1", nameEn: "Manual first", source: "MANUAL" },
    { _id: "manual-2", nameEn: "Manual second", source: "MANUAL" },
    { _id: "api-1", nameEn: "External trip", source: "API" },
  ];
  sessionStorage.setItem("travel.extra-cart.user-1", "draft-1");
  const existing = draft(3, [{ type: "extraService", productId: "product-1" }], 100);
  apiGetDraftBookingById.mockResolvedValue({ data: existing });
  render(<MemoryRouter initialEntries={["/services/trips"]}><Location /><Routes><Route path="/services/trips" element={<PublicServiceCatalogPage serviceType="trips" />} /></Routes></MemoryRouter>);
  expect(screen.getByText(message)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "External trip" })).toBeNull();
  fireEvent.change(screen.getByLabelText("start"), { target: { value: "2035-01-01" } });
  fireEvent.change(screen.getByLabelText("end"), { target: { value: "2035-01-03" } });
  fireEvent.click(await screen.findByRole("button", { name: "Manual first" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(sessionStorage.getItem("travel.extra-cart.user-1")).toBe("draft-1");
  expect(existing.pricing.total).toBe(100);
  expect(existing.data.selectedProducts).toEqual([{ type: "extraService", productId: "product-1" }]);
  expect(apiUpdateDraftCart).not.toHaveBeenCalled();
  expect(apiCreateDraftBooking).not.toHaveBeenCalled();
});
