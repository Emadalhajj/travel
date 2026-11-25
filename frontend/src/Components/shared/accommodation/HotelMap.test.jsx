import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";

const mockMap = {
  invalidateSize: jest.fn(),
  fitBounds: jest.fn(),
  setView: jest.fn(),
};

jest.mock("leaflet", () => ({
  __esModule: true,
  default: { icon: jest.fn(() => ({})) },
}));
jest.mock("react-leaflet", () => ({
  MapContainer: ({ children }) => (
    <div data-testid="leaflet-map">{children}</div>
  ),
  TileLayer: () => null,
  Marker: ({ children, position }) => (
    <div data-testid="leaflet-marker" data-position={JSON.stringify(position)}>
      {children}
    </div>
  ),
  Popup: ({ children }) => <div>{children}</div>,
  useMap: () => mockMap,
  useMapEvents: jest.fn(),
}));

import HotelMap, {
  extractGoogleMapCoordinates,
  getGoogleMapsUrl,
  parseCoordinates,
} from "./HotelMap";

const originalFetch = global.fetch;
let fullscreenElement = null;
let originalRequestFullscreen;
let originalExitFullscreen;

beforeEach(() => {
  fullscreenElement = null;
  originalRequestFullscreen = Element.prototype.requestFullscreen;
  originalExitFullscreen = document.exitFullscreen;
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    get: () => fullscreenElement,
  });
  Element.prototype.requestFullscreen = jest.fn(function requestFullscreen() {
    fullscreenElement = this;
    document.dispatchEvent(new Event("fullscreenchange"));
    return Promise.resolve();
  });
  document.exitFullscreen = jest.fn(() => {
    fullscreenElement = null;
    document.dispatchEvent(new Event("fullscreenchange"));
    return Promise.resolve();
  });
});

afterEach(() => {
  if (originalRequestFullscreen === undefined)
    delete Element.prototype.requestFullscreen;
  else Element.prototype.requestFullscreen = originalRequestFullscreen;
  if (originalExitFullscreen === undefined) delete document.exitFullscreen;
  else document.exitFullscreen = originalExitFullscreen;
  delete document.fullscreenElement;

  global.fetch = originalFetch;
  jest.clearAllMocks();
});

test("validates coordinates and accepts Google place coordinates before camera center", () => {
  expect(parseCoordinates("21.4225, 39.8262")).toEqual({
    lat: 21.4225,
    lng: 39.8262,
  });
  expect(parseCoordinates("91, 39")).toBeNull();
  expect(
    extractGoogleMapCoordinates(
      "https://www.google.com/maps/@21.4225,39.8262,15z",
    ),
  ).toEqual({ lat: 21.4225, lng: 39.8262 });
  expect(
    extractGoogleMapCoordinates(
      "https://www.google.com/maps/place/Test/@21.1,39.1,15z/data=!3d21.4225!4d39.8262",
    ),
  ).toEqual({ lat: 21.4225, lng: 39.8262 });
  expect(
    extractGoogleMapCoordinates(
      "https://www.google.com/maps/place/Jabal+Omar+Marriott+Hotel,+Makkah/@21.4232245,39.8190541,17z/data=!8m2!3d21.4232245!4d39.8190541",
    ),
  ).toEqual({ lat: 21.4232245, lng: 39.8190541 });
  expect(
    extractGoogleMapCoordinates(
      "https://www.google.com/maps/search/?api=1&query=21.4225%2C39.8262",
    ),
  ).toEqual({ lat: 21.4225, lng: 39.8262 });
  expect(
    extractGoogleMapCoordinates(
      "https://google.evil.com/maps/@21.4225,39.8262",
    ),
  ).toBeNull();
  expect(
    extractGoogleMapCoordinates("https://maps.app.goo.gl/example"),
  ).toBeNull();
});

test("search inside a parent form does not submit the hotel form", () => {
  const onPick = jest.fn();
  const onSubmit = jest.fn((event) => event.preventDefault());
  render(
    <form onSubmit={onSubmit}>
      <HotelMap onPick={onPick} isArabic />
    </form>,
  );
  const input = screen.getByRole("textbox", { name: "البحث عن موقع الفندق" });
  fireEvent.change(input, { target: { value: "21.4225,39.8262" } });
  fireEvent.keyDown(input, { key: "Enter", code: "Enter" });
  expect(onPick).toHaveBeenCalledWith({ lat: 21.4225, lng: 39.8262 });
  expect(onSubmit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "بحث" }));
  expect(onSubmit).not.toHaveBeenCalled();
});

test("guides users away from short links and allows fullscreen exit with Escape", async () => {
  const onPick = jest.fn();
  render(<HotelMap onPick={onPick} isArabic />);
  const input = screen.getByRole("textbox", { name: "البحث عن موقع الفندق" });
  fireEvent.change(input, {
    target: { value: "https://maps.app.goo.gl/example" },
  });
  fireEvent.click(screen.getByRole("button", { name: "بحث" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "الرابط المختصر",
  );

  fireEvent.click(screen.getByRole("button", { name: "ملء الشاشة" }));
  expect(screen.getByRole("button", { name: "إنهاء ملء الشاشة" })).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "ملء الشاشة" })).toBeTruthy(),
  );
});

test("fullscreen keeps the search input inside the modal instead of portaling it to body", async () => {
  render(
    <div role="dialog" aria-label="Edit hotel">
      <HotelMap onPick={jest.fn()} />
    </div>,
  );
  fireEvent.click(screen.getByRole("button", { name: "ملء الشاشة" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "إنهاء ملء الشاشة" }),
    ).toBeTruthy(),
  );
  const dialog = screen.getByRole("dialog", { name: "Edit hotel" });
  expect(
    dialog.contains(
      screen.getByRole("textbox", { name: "البحث عن موقع الفندق" }),
    ),
  ).toBe(true);
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: "البحث عن موقع الفندق" }),
    ),
  );
  fireEvent.change(
    screen.getByRole("textbox", { name: "البحث عن موقع الفندق" }),
    { target: { value: "Makkah" } },
  );
  expect(
    screen.getByRole("textbox", { name: "البحث عن موقع الفندق" }).value,
  ).toBe("Makkah");
});

test("Escape in fullscreen does not close the parent modal", async () => {
  function ModalHarness() {
    const [open, setOpen] = useState(true);
    useEffect(() => {
      const onEscape = (event) => {
        if (event.key === "Escape") setOpen(false);
      };
      document.addEventListener("keydown", onEscape);
      return () => document.removeEventListener("keydown", onEscape);
    }, []);
    return open ? (
      <div data-testid="parent-modal">
        <HotelMap onPick={jest.fn()} />
      </div>
    ) : (
      <div>Closed</div>
    );
  }
  render(<ModalHarness />);
  fireEvent.click(screen.getByRole("button", { name: "ملء الشاشة" }));
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "ملء الشاشة" })).toBeTruthy(),
  );
  expect(screen.getByTestId("parent-modal")).toBeTruthy();
});

test("explicit Nominatim search shows selectable results", async () => {
  const onPick = jest.fn();
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => [
      { display_name: "Makkah", lat: "21.4225", lon: "39.8262" },
    ],
  });
  render(<HotelMap onPick={onPick} isArabic={false} />);
  const input = screen.getByRole("textbox", { name: "Search hotel location" });
  fireEvent.change(input, { target: { value: "Makkah" } });
  expect(global.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  const result = await screen.findByRole("option", { name: "Makkah" });
  expect(global.fetch).toHaveBeenCalledWith(
    expect.stringContaining("nominatim.openstreetmap.org/search"),
    expect.objectContaining({ signal: expect.any(Object) }),
  );
  fireEvent.click(result);
  expect(onPick).toHaveBeenCalledWith({ lat: 21.4225, lng: 39.8262 });
});

test("typing in the search field does not recenter the map", () => {
  render(
    <HotelMap
      onPick={jest.fn()}
      selectedCoordinates={{ lat: 21.4225, lng: 39.8262 }}
    />,
  );
  const before = mockMap.fitBounds.mock.calls.length;
  const input = screen.getByRole("textbox", { name: "البحث عن موقع الفندق" });
  fireEvent.change(input, { target: { value: "Makkah" } });
  expect(mockMap.fitBounds).toHaveBeenCalledTimes(before);
});

test("renders every eligible public hotel and excludes invalid coordinates", () => {
  render(
    <HotelMap
      hotels={[
        { id: "a", nameEn: "Hotel A", coordinates: { lat: 21.4, lng: 39.8 } },
        { id: "b", nameEn: "Hotel B", coordinates: { lat: 21.5, lng: 39.9 } },
        { id: "c", nameEn: "Invalid", coordinates: { lat: 91, lng: 39.8 } },
      ]}
      isArabic={false}
    />,
  );
  const markers = screen.getAllByTestId("leaflet-marker");
  expect(markers).toHaveLength(2);
  expect(markers.map((item) => JSON.parse(item.dataset.position))).toEqual([
    [21.4, 39.8],
    [21.5, 39.9],
  ]);
  expect(mockMap.fitBounds).toHaveBeenCalledWith(
    [
      [21.4, 39.8],
      [21.5, 39.9],
    ],
    expect.any(Object),
  );
});

test("creates a Google Maps link from exact saved coordinates, not the camera center", () => {
  const point = { lat: 21.4232245, lng: 39.8190541 };
  const url = getGoogleMapsUrl(point);
  expect(url).toBe(
    "https://www.google.com/maps/search/?api=1&query=21.4232245%2C39.8190541",
  );
  expect(getGoogleMapsUrl({ lat: 100, lng: 39 })).toBeNull();
  render(<HotelMap selectedCoordinates={point} onPick={jest.fn()} isArabic />);
  const link = screen.getByRole("link", { name: "فتح في خرائط Google" });
  expect(link.getAttribute("href")).toBe(url);
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toContain("noopener");
});

test("public hotel markers expose individual Google Maps links", () => {
  render(
    <HotelMap
      isArabic={false}
      hotels={[
        { id: "a", nameEn: "Hotel A", coordinates: { lat: 21.4, lng: 39.8 } },
        { id: "b", nameEn: "Hotel B", coordinates: { lat: 21.5, lng: 39.9 } },
      ]}
    />,
  );
  const links = screen.getAllByRole("link", { name: "Open in Google Maps" });
  expect(links).toHaveLength(2);
  expect(links[0].getAttribute("href")).toContain("query=21.4%2C39.8");
  expect(links[1].getAttribute("href")).toContain("query=21.5%2C39.9");
});

test("copies the saved location link when native sharing is unavailable", async () => {
  const shareDescriptor = Object.getOwnPropertyDescriptor(navigator, "share");
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    "clipboard",
  );
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "share", {
    configurable: true,
    value: undefined,
  });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  try {
    render(
      <HotelMap
        onPick={jest.fn()}
        selectedCoordinates={{ lat: 21.4232245, lng: 39.8190541 }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "مشاركة الموقع" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        "https://www.google.com/maps/search/?api=1&query=21.4232245%2C39.8190541",
      ),
    );
    expect(screen.getByRole("status").textContent).toContain(
      "تم نسخ رابط الموقع",
    );
  } finally {
    if (shareDescriptor)
      Object.defineProperty(navigator, "share", shareDescriptor);
    else delete navigator.share;
    if (clipboardDescriptor)
      Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
    else delete navigator.clipboard;
  }
});
