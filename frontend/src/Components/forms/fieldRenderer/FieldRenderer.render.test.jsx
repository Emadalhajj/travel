import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import FieldRenderer from "./FieldRenderer";

let mockRenderCount = 0;

jest.mock("./DefaultField", () => function MockDefaultField({ field, describedBy }) {
  mockRenderCount += 1;
  return <input id={field.name} aria-label="field" aria-describedby={describedBy} />;
});

jest.mock("../../shared/accommodation/HotelMap", () => function MockHotelMap({
  selectedCoordinates,
  onPick,
}) {
  return (
    <button
      type="button"
      aria-label="hotel-map"
      data-lat={selectedCoordinates?.lat}
      data-lng={selectedCoordinates?.lng}
      onClick={() => onPick({ lat: 24.7136, lng: 46.6753 })}
    />
  );
});

const field = {
  name: "firstName",
  type: "text",
  labelAr: "الاسم",
  labelEn: "Name",
};
const stableProps = {
  field,
  isArabic: true,
  setFormState: jest.fn(),
  helpers: {},
  imageState: {},
  initialData: {},
};

beforeEach(() => {
  mockRenderCount = 0;
});

beforeAll(() => {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  global.ResizeObserver = ResizeObserverMock;
  window.ResizeObserver = ResizeObserverMock;
});

test("a simple field row only renders when its own value changes", () => {
  const { rerender } = render(
    <FieldRenderer
      {...stableProps}
      formState={{ firstName: "Ahmed", unrelated: "one" }}
      fieldErrors={{}}
    />,
  );
  expect(mockRenderCount).toBe(1);

  rerender(
    <FieldRenderer
      {...stableProps}
      formState={{ firstName: "Ahmed", unrelated: "two" }}
      fieldErrors={{ unrelated: "error" }}
    />,
  );
  expect(mockRenderCount).toBe(1);

  rerender(
    <FieldRenderer
      {...stableProps}
      formState={{ firstName: "Ali", unrelated: "two" }}
      fieldErrors={{}}
    />,
  );
  expect(mockRenderCount).toBe(2);
});

test("the memo comparator follows an explicit field path", () => {
  const nestedField = { ...field, path: "profile.firstName" };
  const { rerender } = render(
    <FieldRenderer
      {...stableProps}
      field={nestedField}
      formState={{ profile: { firstName: "Ahmed" }, unrelated: "one" }}
      fieldErrors={{}}
    />,
  );
  expect(mockRenderCount).toBe(1);

  rerender(
    <FieldRenderer
      {...stableProps}
      field={nestedField}
      formState={{ profile: { firstName: "Ahmed" }, unrelated: "two" }}
      fieldErrors={{}}
    />,
  );
  expect(mockRenderCount).toBe(1);

  rerender(
    <FieldRenderer
      {...stableProps}
      field={nestedField}
      formState={{ profile: { firstName: "Ali" }, unrelated: "two" }}
      fieldErrors={{}}
    />,
  );
  expect(mockRenderCount).toBe(2);
});

test("renders localized help once, links it to the field, and exposes it by keyboard", async () => {
  const helpField = {
    ...field,
    helpTextAr: "يظهر هذا الشرح بالعربية.",
    helpTextEn: "This help is shown in English.",
  };

  render(
    <FieldRenderer
      {...stableProps}
      field={helpField}
      formState={{ firstName: "Ahmed" }}
      fieldErrors={{}}
    />,
  );

  const help = screen.getByText("يظهر هذا الشرح بالعربية.");
  expect(help).not.toBeNull();
  expect(screen.getByLabelText("field").getAttribute("aria-describedby")).toBe(help.parentElement.id);

  const helpButton = screen.getByRole("button", { name: "مساعدة حول الاسم" });
  await act(async () => {
    helpButton.focus();
  });
  expect((await screen.findByRole("tooltip")).textContent).toContain("يظهر هذا الشرح بالعربية.");

  await userEvent.click(helpButton);
  expect((await screen.findByRole("tooltip")).textContent).toContain("يظهر هذا الشرح بالعربية.");
});

test("does not render help affordances when the current language has no help text", () => {
  render(
    <FieldRenderer
      {...stableProps}
      field={{ ...field, helpTextAr: "", helpTextEn: "" }}
      formState={{ firstName: "Ahmed" }}
      fieldErrors={{}}
    />,
  );

  expect(screen.queryByRole("button", { name: /مساعدة حول|help with/i })).toBeNull();
  expect(screen.getByLabelText("field").getAttribute("aria-describedby")).toBeNull();
});

test("uses the current English help text and accessible label", () => {
  render(
    <FieldRenderer
      {...stableProps}
      isArabic={false}
      field={{ ...field, helpTextAr: "شرح عربي", helpTextEn: "English help text" }}
      formState={{ firstName: "Ahmed" }}
      fieldErrors={{}}
    />,
  );

  expect(screen.getByText("English help text")).not.toBeNull();
  expect(screen.queryByText("شرح عربي")).toBeNull();
  expect(screen.getByRole("button", { name: "Help with Name" })).not.toBeNull();
});

test("hotel-map updates only the configured nested coordinate paths", async () => {
  let state = {
    location: { coordinates: { lat: 21.3891, lng: 39.8262 } },
    nameAr: "فندق الاختبار",
  };
  const setFormState = jest.fn((updater) => {
    state = updater(state);
  });
  const mapField = {
    name: "location.coordinates.map",
    coordinatesPath: "location.coordinates",
    type: "hotel-map",
    labelAr: "تحديد الموقع على الخريطة",
    labelEn: "Select location on map",
  };

  const { rerender } = render(
    <FieldRenderer
      {...stableProps}
      field={mapField}
      formState={state}
      setFormState={setFormState}
      fieldErrors={{}}
      helpers={{ getFieldStatePath: (field) => field.name }}
    />,
  );

  expect(screen.getByLabelText("hotel-map").dataset.lat).toBe("21.3891");
  await userEvent.click(screen.getByLabelText("hotel-map"));

  expect(state).toEqual({
    location: { coordinates: { lat: 24.7136, lng: 46.6753 } },
    nameAr: "فندق الاختبار",
  });

  rerender(
    <FieldRenderer
      {...stableProps}
      field={mapField}
      formState={state}
      setFormState={setFormState}
      fieldErrors={{}}
      helpers={{ getFieldStatePath: (field) => field.name }}
    />,
  );
  expect(screen.getByLabelText("hotel-map").dataset.lng).toBe("46.6753");
});
