jest.mock("../api", () => ({ get: jest.fn() }));

import api from "../api";
import { apiGetPublicHotelMap } from "./hotelMap";

test("gets the public hotel map without attaching an auth token", async () => {
  api.get.mockResolvedValue({ data: { success: true, data: [] } });

  await expect(apiGetPublicHotelMap()).resolves.toEqual({ success: true, data: [] });
  expect(api.get).toHaveBeenCalledWith("/hotels/public/map", { skipAuth: true });
});
