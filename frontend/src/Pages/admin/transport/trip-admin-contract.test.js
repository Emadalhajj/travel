import { readFileSync } from "node:fs";
import path from "node:path";
import { tripFormConfig } from "../../../Components/common/ModalForms/transport/tripFormConfig";
import { tripDepartureFormConfig } from "../../../Components/common/ModalForms/transport/tripDepartureFormConfig";
import { normalizeForForm } from "../../../Utils/formData/normalize";
import {
  formatTripRoute,
  buildTripSegments,
  getTripSubtypeOptions,
  TRIP_TYPE_OPTIONS,
} from "../../../constants/trips/trip.constants";

describe("unified admin trips contract", () => {
  it("exposes only AIR, LAND and SEA without legacy package/tripType", () => {
    const config = tripFormConfig([]);
    expect(TRIP_TYPE_OPTIONS.map(({ value }) => value)).toEqual(["AIR", "LAND", "SEA"]);
    expect(config.conditionKey).toBe("type");
    expect(config.commonFields.some(({ name }) => name === "tripType")).toBe(false);
    expect(JSON.stringify(config)).not.toContain('"package"');
  });

  it("resolves subtype options from the selected trip type", () => {
    expect(getTripSubtypeOptions("AIR").map(({ value }) => value)).toEqual(["FLIGHT"]);
    expect(getTripSubtypeOptions("LAND").map(({ value }) => value)).toContain("TRANSPORT");
    expect(getTripSubtypeOptions("SEA").map(({ value }) => value)).toContain("CRUISE");
  });

  it("formats missing legacy or unpopulated trips without crashing", () => {
    expect(formatTripRoute(null)).toBe("-");
    expect(formatTripRoute(undefined)).toBe("-");
    expect(formatTripRoute({ type: "AIR" })).toBe("-");
  });

  it("uses shared array fields for land stops and sea ports", () => {
    const config = tripFormConfig([]);
    expect(config.conditionalFields.LAND.find(({ name }) => name === "transportId").required).toBe(true);
    expect(config.conditionalFields.LAND.find(({ name }) => name === "routeStops").type).toBe("array");
    expect(config.conditionalFields.SEA.find(({ name }) => name === "ports").type).toBe("array");
  });

  it("shows only vehicles compatible with the trip type while defining a trip", () => {
    const config = tripFormConfig([
      { _id: "plane-1", vehicleType: "plane", nameAr: "طائرة", nameEn: "Aircraft", capacity: 350 },
      { _id: "bus-1", vehicleType: "bus", nameAr: "باص", nameEn: "Bus", capacity: 50 },
      { _id: "ship-1", vehicleType: "ship", nameAr: "سفينة", nameEn: "Ship", capacity: 500 },
    ]);
    const optionsFor = (type) => config.conditionalFields[type]
      .find(({ name }) => name === "transportId")
      .options
      .map(({ value }) => value);

    expect(optionsFor("AIR")).toEqual(["plane-1"]);
    expect(optionsFor("LAND")).toEqual(["bus-1"]);
    expect(optionsFor("SEA")).toEqual(["ship-1"]);
  });

  it("builds immutable departure segment routes from the parent trip", () => {
    expect(buildTripSegments({
      type: "LAND",
      transportId: { _id: "transport-1" },
      routeStops: [{ location: "تعز" }, { location: "عدن" }, { location: "مكة" }],
    })).toMatchObject([
      { from: "تعز", to: "عدن", transportId: "transport-1" },
      { from: "عدن", to: "مكة", transportId: "transport-1" },
    ]);

    const segmentsField = tripDepartureFormConfig([]).commonFields.find(({ name }) => name === "segments");
    expect(segmentsField.structureLocked).toBe(true);
    expect(segmentsField.fields.filter(({ name }) => ["from", "to"].includes(name)).every(({ readOnly }) => readOnly)).toBe(true);

    expect(buildTripSegments({
      type: "AIR",
      transportId: { _id: "plane-1" },
      originAirport: "ADE",
      destinationAirport: "JED",
    })).toMatchObject([{ transportId: "plane-1" }]);
  });

  it("preserves existing land route stops while normalizing edit data", () => {
    const config = tripFormConfig([]);
    const trip = {
      type: "LAND",
      routeStops: [
        { location: "تعز", notes: "" },
        { location: "عدن", notes: "توقف" },
      ],
    };

    // This contract protects the data shape consumed by UniversalForm during edit.
    expect(normalizeForForm(trip, config).routeStops).toEqual(trip.routeStops);
  });

  it("keeps lifecycle status out of the departure form", () => {
    const names = tripDepartureFormConfig([]).commonFields.map(({ name }) => name);
    expect(names).not.toContain("status");
    expect(names).not.toContain("tripId");
    expect(names).not.toContain("source");
    expect(names).not.toContain("isActive");
    expect(names).not.toContain("providerId");
    expect(names).not.toContain("externalId");
    expect(names).not.toContain("providerSnapshot");
    expect(names).toContain("capacity.totalSeats");
    expect(names).toContain("segments");
  });

  it("separates external flight search from the trip create payload", () => {
    const config = tripFormConfig([]);
    const originAirport = config.conditionalFields.AIR.find(({ name }) => name === "originAirport");
    const nameAr = config.commonFields.find(({ name }) => name === "nameAr");
    const source = config.conditionalFields.AIR.find(({ name }) => name === "source");

    expect(source.defaultValue).toBe("MANUAL");
    expect(originAirport.visibleWhen({ source: "MANUAL" })).toBe(true);
    expect(originAirport.visibleWhen({ source: "API" })).toBe(false);
    expect(nameAr.visibleWhen({ type: "AIR", source: "API" })).toBe(false);
    expect(config.commonFields.map(({ name }) => name)).not.toEqual(
      expect.arrayContaining(["adults", "children", "infants", "returnDate"]),
    );
  });

  it("uses shared pricing policy fields instead of a second trip discount input", () => {
    const config = tripFormConfig([]);
    const names = config.commonFields.map(({ name }) => name);
    expect(names).toContain("pricingPolicy.tax.calculationMethod");
    expect(names).toContain("pricingPolicy.discount.enabled");
    expect(names).toContain("pricingPolicy.couponEligible");
    expect(names).not.toContain("pricing.discountPrice");
    expect(
      config.commonFields
        .filter(({ name }) => name?.startsWith("pricingPolicy."))
        .every((field) => field.visibleWhen({ type: "AIR", source: "API" }) === false),
    ).toBe(true);
  });

  it("shows only compatible vehicles while scheduling an air trip", () => {
    const config = tripDepartureFormConfig([
      { _id: "plane-1", vehicleType: "plane", nameAr: "طائرة", nameEn: "Aircraft", capacity: 350 },
      { _id: "bus-1", vehicleType: "bus", nameAr: "باص", nameEn: "Bus", capacity: 50 },
    ], "AIR");
    const transportField = config.commonFields
      .find(({ name }) => name === "segments")
      .fields.find(({ name }) => name === "transportId");

    expect(transportField.options.map(({ value }) => value)).toEqual(["plane-1"]);
  });

  it("excludes planes and ships while scheduling a land trip", () => {
    const config = tripDepartureFormConfig([
      { _id: "bus-1", vehicleType: "bus", nameAr: "باص", nameEn: "Bus", capacity: 50 },
      { _id: "plane-1", vehicleType: "plane", nameAr: "طائرة", nameEn: "Aircraft", capacity: 350 },
      { _id: "ship-1", vehicleType: "ship", nameAr: "سفينة", nameEn: "Ship", capacity: 500 },
    ], "LAND");
    const transportField = config.commonFields
      .find(({ name }) => name === "segments")
      .fields.find(({ name }) => name === "transportId");

    expect(transportField.options.map(({ value }) => value)).toEqual(["bus-1"]);
  });

  it("allows connected-flight segments only for air departures", () => {
    const airSegments = tripDepartureFormConfig([], "AIR").commonFields
      .find(({ name }) => name === "segments");
    const landSegments = tripDepartureFormConfig([], "LAND").commonFields
      .find(({ name }) => name === "segments");

    expect(airSegments.structureLocked).toBe(false);
    expect(airSegments.fields.find(({ name }) => name === "from").readOnly).toBe(false);
    expect(airSegments.fields.find(({ name }) => name === "to").readOnly).toBe(false);
    expect(landSegments.structureLocked).toBe(true);
  });

  it("uses dedicated lifecycle endpoints and unwraps mutations", () => {
    const tripApi = readFileSync(path.resolve(__dirname, "../../../services/api/admin/trips.js"), "utf8");
    const api = readFileSync(path.resolve(__dirname, "../../../services/api/admin/tripDepartures.js"), "utf8");
    const page = readFileSync(path.resolve(__dirname, "./AdminTripDeparturesPage.jsx"), "utf8");
    expect(api).toMatch(/\/\$\{id\}\/schedule/);
    expect(api).toMatch(/\/\$\{id\}\/cancel/);
    expect(api).toMatch(/\/\$\{id\}\/complete/);
    expect(page).toContain(".unwrap()");
    expect(page).toContain("getTripById(tripId)");
    expect(tripApi).toContain('const base = "/admin/trips"');
    expect(api).toContain('const base = "/admin/trip-departures"');
    expect(page).toContain('formMode === "edit" ? {} : { tripId }');
    expect(page).toContain("new Date(row.departureAt).getTime() <= Date.now()");
    expect(page).toContain("formatTripRoute(parentTrip)");
    expect(page).toContain("parentTrip?.pricing?.basePrice");
    expect(page).not.toContain("window.confirm");
  });

  it("keeps pagination state-owned and fetches lists through effects", () => {
    const tripsPage = readFileSync(path.resolve(__dirname, "./TransportTrips.jsx"), "utf8");
    const departuresPage = readFileSync(path.resolve(__dirname, "./AdminTripDeparturesPage.jsx"), "utf8");

    expect(tripsPage).toContain("dispatch(setPage(1));");
    expect(tripsPage).toContain("setFilters(nextFilters);");
    expect(departuresPage).toContain("dispatch(setPage(1));");
    expect(departuresPage).toContain("setFilters(nextFilters);");
    expect(departuresPage).toContain("onPageChange={(page) => dispatch(setPage(page))}");
    expect(departuresPage).toContain("onLimitChange={(limit) => dispatch(setLimit(limit))}");
    expect(departuresPage).not.toContain("onPageChange={(page) => dispatch(fetchTripDepartures");
  });
});
