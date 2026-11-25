jest.mock("../api", () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

import api from "../api";
import {
  apiGetEligiblePublicPaymentConfigurations,
  apiGetPublicPaymentConfigurations,
} from "./paymentConfiguration";

beforeEach(() => {
  jest.clearAllMocks();
  api.get.mockResolvedValue({ data: { success: true, data: [] } });
});

test("uses the protected eligibility route for an authenticated payment query", async () => {
  await apiGetEligiblePublicPaymentConfigurations({
    sectionCode: "VISAS",
    currency: "SAR",
    amount: 1500,
  });

  expect(api.get).toHaveBeenCalledWith(
    "/public/payments/configurations/eligible?sectionCode=VISAS&currency=SAR&amount=1500",
  );
});

test("keeps the generic route separate for a guest payment query", async () => {
  await apiGetPublicPaymentConfigurations({
    sectionCode: "VISAS",
    currency: "SAR",
    amount: 1500,
  });

  expect(api.get).toHaveBeenCalledWith(
    "/public/payments/configurations?sectionCode=VISAS&currency=SAR&amount=1500",
  );
});
