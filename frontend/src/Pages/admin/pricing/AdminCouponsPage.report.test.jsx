import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import AdminCouponsPage from "./AdminCouponsPage";
import { apiGetCouponBookings } from "../../../services/api/admin/couponApi";

jest.mock("react-redux", () => ({ useDispatch: () => jest.fn(), useSelector: (selector) => selector() }));
jest.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: "en" } }) }));
jest.mock("../../../redux/pricing/couponSlice", () => ({ fetchCoupons: () => ({}), selectCoupons: () => [{ _id: "coupon-1", code: "SAVE", value: 10 }], selectCouponError: () => null, selectCouponLoading: () => false, selectCouponMutationLoading: () => false }));
jest.mock("../../../services/api/admin/lookups", () => ({ apiGetAdminLookup: async () => [] }));
jest.mock("../../../services/api/admin/couponApi", () => ({ apiGetCouponBookings: jest.fn() }));
jest.mock("../../../hooks/admin/useAdminEntityCrudState", () => () => ({ deleteModal: {}, openDetails: jest.fn(), openEdit: jest.fn(), openClone: jest.fn() }));
jest.mock("../../../Components/common/buttons/ActionButton", () => ({ action, label, onClick }) => <button onClick={onClick}>{label || action}</button>);
jest.mock("../../../Components/common/tables/UniversalTable", () => ({ columns, data }) => <div>{data.map((row) => <div key={row._id}>{columns.map((column, index) => <span key={index}>{column.render ? column.render(row) : row[column.accessor]}</span>)}</div>)}</div>);
jest.mock("../../../Components/common/buttons/ExportTableButtons", () => ({ data }) => <div>Export rows: {data.length}</div>);
jest.mock("../../../Components/admin/reports/SimpleBarChart", () => ({ data }) => <div>{data.map((row) => <span key={row.label}>{row.label}: {row.value}</span>)}</div>);
jest.mock("../../../Components/common/ConfirmModal", () => () => null);
jest.mock("../../../Components/common/cards/EntityDetailsModal", () => () => null);
jest.mock("../../../Components/forms/UniversalFormModal", () => () => null);
jest.mock("../../../Components/common/feedback/ErrorOverlay", () => () => null);
jest.mock("../../../Components/common/feedback/LoadingOverlay", () => () => null);
jest.mock("../../../Components/layout/PageHeader", () => () => null);

test("coupon report displays only actual booking statistics", async () => {
  apiGetCouponBookings.mockResolvedValue({ data: { data: { total: 1, limit: 20, totals: [{ _id: "SAR", total: 100, discount: 10 }], statuses: [{ _id: "confirmed", count: 1 }], items: [{ _id: "booking-1", bookingNumber: "B-1", customer: { name: "Customer" }, bookingStatus: "confirmed", pricing: { total: 100, couponDiscountAmount: 10, currency: "SAR" } }] } } });
  render(<AdminCouponsPage />);
  fireEvent.click(screen.getByRole("button", { name: "Booking report" }));
  expect(await screen.findByText("B-1")).toBeTruthy();
  expect(screen.getByText(/Bookings: 1/)).toBeTruthy();
  expect(screen.getByText(/Discounts 10/)).toBeTruthy();
  expect(screen.getByText("Export rows: 1")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Booking status"), { target: { value: "confirmed" } });
  await waitFor(() => expect(apiGetCouponBookings).toHaveBeenLastCalledWith("coupon-1", expect.objectContaining({ status: "confirmed" })));
  expect(screen.getByText("Bookings for this coupon by status")).toBeTruthy();
  expect(screen.getByText("Confirmed: 1")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Visual example" })).toBeNull();
});
