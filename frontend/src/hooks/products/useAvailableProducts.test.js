import { StrictMode } from "react";
import { act, renderHook } from "@testing-library/react";

import {
  apiGetAvailablePackageProducts,
  apiGetPublicAvailableProducts,
  apiSearchPublicAccommodations,
} from "../../services/api/admin/availability";
import useAvailableProducts from "./useAvailableProducts";

jest.mock("../../services/api/admin/availability", () => ({
  apiGetAvailablePackageProducts: jest.fn(),
  apiGetPublicAvailableProducts: jest.fn(),
  apiSearchPublicAccommodations: jest.fn(),
}));

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

beforeEach(() => {
  jest.useFakeTimers();
  apiGetAvailablePackageProducts.mockReset();
  apiGetPublicAvailableProducts.mockReset();
  apiSearchPublicAccommodations.mockReset();
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

test("debounces and deduplicates identical availability queries", async () => {
  const request = deferred();
  apiGetAvailablePackageProducts.mockReturnValue(request.promise);
  const { result } = renderHook(() => useAvailableProducts());
  const query = {
    startDate: "2026-09-01",
    endDate: "2026-09-10",
    pilgrimsCount: 2,
  };

  act(() => {
    result.current.fetchProductsByDate(query);
    result.current.fetchProductsByDate(query);
    jest.advanceTimersByTime(250);
  });

  expect(apiGetAvailablePackageProducts).toHaveBeenCalledTimes(1);
  await act(async () => {
    request.resolve({ data: { data: { hotels: [] } } });
  });

  act(() => result.current.fetchProductsByDate(query));
  jest.advanceTimersByTime(300);
  expect(apiGetAvailablePackageProducts).toHaveBeenCalledTimes(1);
});

test("an older response cannot replace results from a newer query", async () => {
  const first = deferred();
  const second = deferred();
  apiGetAvailablePackageProducts
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);

  const { result } = renderHook(() => useAvailableProducts());

  act(() => {
    result.current.fetchProductsByDate({
      startDate: "2026-09-01",
      endDate: "2026-09-10",
      pilgrimsCount: 1,
    });
    jest.advanceTimersByTime(250);
  });

  const firstSignal = apiGetAvailablePackageProducts.mock.calls[0][1].signal;

  act(() => {
    result.current.fetchProductsByDate({
      startDate: "2026-09-01",
      endDate: "2026-09-10",
      pilgrimsCount: 3,
    });
    jest.advanceTimersByTime(250);
  });

  expect(firstSignal.aborted).toBe(true);

  await act(async () => {
    second.resolve({ data: { data: { hotels: [{ _id: "new" }] } } });
  });
  expect(result.current.availableProducts.hotels[0]._id).toBe("new");

  await act(async () => {
    first.resolve({ data: { data: { hotels: [{ _id: "old" }] } } });
  });
  expect(result.current.availableProducts.hotels[0]._id).toBe("new");
});

test("browse requests complete under React Strict Mode without a stuck loading state", async () => {
  apiGetAvailablePackageProducts.mockResolvedValue({
    data: { data: { transports: [{ _id: "transport-1" }] } },
  });
  const wrapper = ({ children }) => <StrictMode>{children}</StrictMode>;
  const { result } = renderHook(() => useAvailableProducts(), { wrapper });

  act(() => {
    result.current.fetchProductsByDate({
      category: "transports",
      mode: "browse",
      pilgrimsCount: 1,
    });
    jest.advanceTimersByTime(250);
  });

  await act(async () => Promise.resolve());

  expect(result.current.loadingProducts).toBe(false);
  expect(result.current.availableProducts.transports).toHaveLength(1);
});

test("public catalog uses the guest endpoint and never calls the protected products endpoint", async () => {
  apiGetPublicAvailableProducts.mockResolvedValue({
    data: {
      data: { extraServices: [{ _id: "extra-1", nameEn: "Airport service" }] },
    },
  });
  const { result } = renderHook(() => useAvailableProducts());

  act(() => {
    result.current.fetchProductsByDate({
      category: "extraServices",
      mode: "browse",
      pilgrimsCount: 1,
      publicOnly: true,
    });
    jest.advanceTimersByTime(250);
  });
  await act(async () => Promise.resolve());

  expect(apiGetPublicAvailableProducts).toHaveBeenCalledWith(
    expect.objectContaining({ category: "extraServices", mode: "browse" }),
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(apiGetAvailablePackageProducts).not.toHaveBeenCalled();
  expect(result.current.availableProducts.extraServices).toEqual([
    expect.objectContaining({ _id: "extra-1" }),
  ]);
});

test("timed out browse request clears loading and exposes a retryable error", async () => {
  apiGetAvailablePackageProducts.mockRejectedValue(
    Object.assign(new Error("timeout of 20000ms exceeded"), {
      code: "ECONNABORTED",
    }),
  );
  const { result } = renderHook(() => useAvailableProducts());

  act(() => {
    result.current.fetchProductsByDate({
      category: "extraServices",
      mode: "browse",
    });
    jest.advanceTimersByTime(250);
  });
  await act(async () => Promise.resolve());

  expect(result.current.loadingProducts).toBe(false);
  expect(result.current.productsError).toContain("انتهت مهلة تحميل الخدمات");
});

test("room types use the public accommodation search contract", async () => {
  apiSearchPublicAccommodations.mockResolvedValue({
    data: { data: [{ _id: "room-1" }], pagination: { page: 1, total: 1 } },
  });
  const { result } = renderHook(() => useAvailableProducts());

  act(() => {
    result.current.fetchProductsByDate({
      category: "roomTypes",
      mode: "availability",
      startDate: "2026-10-01",
      endDate: "2026-10-06",
      adults: 2,
      children: 1,
      roomsCount: 2,
      city: "جدة",
      search: "Deluxe", country: "SA", minPrice: 100, maxPrice: 500, stars: "4", hotelType: "hotel", bedType: "king", mealPlan: "breakfast", facilities: "wifi", sort: "price_asc", page: 2, limit: 10,
    });
    jest.advanceTimersByTime(250);
  });
  await act(async () => Promise.resolve());

  expect(apiGetAvailablePackageProducts).not.toHaveBeenCalled();
  expect(apiSearchPublicAccommodations).toHaveBeenCalledWith(
    expect.objectContaining({
      checkIn: "2026-10-01",
      checkOut: "2026-10-06",
      adults: 2,
      children: 1,
      roomsCount: 2,
      city: "جدة",
      search: "Deluxe", country: "SA", minPrice: 100, maxPrice: 500, stars: "4", hotelType: "hotel", bedType: "king", mealPlan: "breakfast", facilities: "wifi", sort: "price_asc", page: 2, limit: 10,
    }),
    expect.any(Object),
  );
  expect(result.current.availableProducts.roomTypes).toHaveLength(1);
});

test("serializes multi-select accommodation filters and keeps dynamic options", async () => {
  const filterOptions = {
    stars: [{ value: "3" }, { value: "5" }],
    area: [{ value: "العزيزية" }],
  };
  apiSearchPublicAccommodations.mockResolvedValue({
    data: {
      data: [{ _id: "room-1" }],
      pagination: { page: 1, total: 1 },
      filterOptions,
    },
  });
  const { result } = renderHook(() => useAvailableProducts());

  act(() => {
    result.current.fetchProductsByDate({
      category: "roomTypes",
      mode: "browse",
      stars: ["3", "5"],
      hotelType: ["hotel", "villa"],
      bedType: ["king", "queen"],
      mealPlan: ["breakfast", "all_inclusive"],
      facilities: ["wifi", "pool"],
      distanceFromHaram: ["500|m", "1|km"],
      area: ["العزيزية", "الششة"],
    });
    jest.advanceTimersByTime(250);
  });
  await act(async () => Promise.resolve());

  expect(apiSearchPublicAccommodations).toHaveBeenCalledWith(
    expect.objectContaining({
      stars: '["3","5"]',
      hotelType: '["hotel","villa"]',
      bedType: '["king","queen"]',
      mealPlan: '["breakfast","all_inclusive"]',
      facilities: '["wifi","pool"]',
      distanceFromHaram: '["500|m","1|km"]',
      area: '["العزيزية","الششة"]',
    }),
    expect.any(Object),
  );
  expect(result.current.accommodationFilterOptions).toEqual(filterOptions);
});

test("preserves TripDeparture-backed ziyarat results from the public catalog API", async () => {
  apiGetAvailablePackageProducts.mockResolvedValue({
    data: {
      data: {
        ziyarats: [
          {
            _id: "departure-1",
            departureId: "departure-1",
            tripId: "trip-1",
            type: "trip",
            category: "ziyarats",
          },
        ],
      },
    },
  });
  const { result } = renderHook(() => useAvailableProducts());

  act(() => {
    result.current.fetchProductsByDate({
      category: "ziyarats",
      mode: "availability",
      startDate: "2027-01-01",
      endDate: "2027-02-01",
      pilgrimsCount: 2,
    });
    jest.advanceTimersByTime(250);
  });
  await act(async () => Promise.resolve());

  expect(result.current.availableProducts.ziyarats).toEqual([
    expect.objectContaining({
      departureId: "departure-1",
      tripId: "trip-1",
      category: "ziyarats",
    }),
  ]);
});
