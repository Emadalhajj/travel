import { act, renderHook } from "@testing-library/react";
import useAdminLookups, { resetAdminLookupCacheForTests } from "./useAdminLookups";
import { apiGetAdminLookup } from "../../services/api/admin/lookups";

jest.mock("../../services/api/admin/lookups", () => ({
  apiGetAdminLookup: jest.fn(),
  apiGetHotelLookupById: jest.fn(),
}));

describe("useAdminLookups", () => {
  beforeEach(() => {
    resetAdminLookupCacheForTests();
    jest.clearAllMocks();
  });

  it("deduplicates concurrent requests and reuses the fresh lookup", async () => {
    const rows = [{ _id: "1", nameAr: "فندق", nameEn: "Hotel" }];
    apiGetAdminLookup.mockResolvedValue(rows);
    const { result } = renderHook(() => useAdminLookups());

    await act(async () => {
      await Promise.all([
        result.current.loadLookup("hotels"),
        result.current.loadLookup("hotels"),
      ]);
    });
    await act(async () => {
      await result.current.loadLookup("hotels");
    });

    expect(apiGetAdminLookup).toHaveBeenCalledTimes(1);
    expect(result.current.lookups.hotels).toEqual(rows);
  });

  it("refreshes an operational lookup when explicitly requested", async () => {
    apiGetAdminLookup
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ _id: "plane-1", vehicleType: "plane" }]);
    const { result } = renderHook(() => useAdminLookups());
    const params = { tripType: "AIR" };

    await act(async () => {
      await result.current.loadLookup("transport", params);
      await result.current.loadLookup("transport", params, { force: true });
    });

    expect(apiGetAdminLookup).toHaveBeenCalledTimes(2);
    expect(apiGetAdminLookup).toHaveBeenLastCalledWith("transport", params);
    expect(result.current.lookups.transport).toEqual([
      { _id: "plane-1", vehicleType: "plane" },
    ]);
  });
});
