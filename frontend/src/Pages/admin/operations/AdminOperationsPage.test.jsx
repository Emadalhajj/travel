import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import AdminOperationsPage from "./AdminOperationsPage";
import { apiGetBookingOperations, apiGetAdminDrafts, apiSetDraftAdminDiscount } from "../../../services/api/admin/operations";
import { apiGetReportsOverview } from "../../../services/api/admin/reports";

jest.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: "ar" } }) }));
jest.mock("../../../services/api/public/bookingApi", () => ({}));
jest.mock("../../../services/api/admin/operations", () => ({ apiGetBookingOperations: jest.fn(), apiGetAdminDrafts: jest.fn(), apiSetDraftAdminDiscount: jest.fn() }));
jest.mock("../../../services/api/admin/reports", () => ({ apiGetReportsOverview: jest.fn() }));
jest.mock("../../../Components/layout/PageHeader", () => () => <h1>لوحة العمليات</h1>);
jest.mock("../../../Components/layout/PublicSectionCard", () => ({ children, title }) => <section><h2>{title}</h2>{children}</section>);
jest.mock("../../../Components/common/feedback/LoadingOverlay", () => ({ show }) => show ? <div>loading</div> : null);
jest.mock("../../../Components/common/feedback/ErrorOverlay", () => ({ show, message }) => show ? <div>{message}</div> : null);
jest.mock("../../../Components/common/buttons/ExportTableButtons", () => () => null);
jest.mock("../../../Components/common/Pagination", () => () => null);
jest.mock("../../../Components/admin/reports/ReportKpiCard", () => ({ label, value }) => <div>{label}:{value}</div>);
jest.mock("../../../Components/shared/common/StatusBadge", () => ({ value }) => <span>{value}</span>);
jest.mock("../../../Components/common/buttons/ActionButton", () => ({ action, onClick, label, disabled }) => <button disabled={disabled} onClick={onClick}>{label || action}</button>);
jest.mock("../../../Components/common/tables/UniversalTable", () => ({ data, columns, emptyMessage }) => data.length
  ? data[0]._id ? <div>{data.map((row) => <div key={row._id}>{columns.map((column, index) => <span key={index}>{column.render?.(row)}</span>)}</div>)}</div> : <div>{data.map((item) => `${item.bookingNumber}:${item.attentionRequired}`).join(",")}</div>
  : <div>{emptyMessage}</div>);
jest.mock("../../../Components/forms/UniversalFormModal", () => ({ show, onSave }) => show ? <div><button onClick={() => onSave({ type: "FIXED", value: 25, reason: "approval" })}>save fixed</button><button onClick={() => onSave({ type: "PERCENTAGE", value: 10, reason: "change" })}>save percentage</button><button onClick={() => onSave({ type: "REMOVE", reason: "remove" })}>remove discount</button></div> : null);
jest.mock("../../../Components/common/ConfirmModal", () => ({ show, onConfirm }) => show ? <button onClick={onConfirm}>confirm removal</button> : null);

const overview = {
  data: { data: {
    bookings: { attentionRequired: 1 },
    payments: { failedTransactions: 0, paidPendingBooking: 1 },
    bankTransfers: { pendingReview: 0 },
  } },
};

beforeEach(() => {
  apiGetBookingOperations.mockReset();
  apiGetAdminDrafts.mockReset();
  apiSetDraftAdminDiscount.mockReset();
  apiGetAdminDrafts.mockResolvedValue({ data: { items: [], pages: 1 } });
  apiGetReportsOverview.mockReset();
  apiGetReportsOverview.mockResolvedValue(overview);
});

const renderPage = () => render(<Provider store={configureStore({ reducer: { publicBooking: (state = {}) => state } })}><MemoryRouter><AdminOperationsPage /></MemoryRouter></Provider>);

test("operations page handles loading, empty results and RTL", async () => {
  apiGetBookingOperations.mockResolvedValue({ data: { items: [], pagination: {} } });
  renderPage();
  expect(screen.getByText("loading")).not.toBeNull();
  expect(screen.getByTestId("operations-page").dir).toBe("rtl");
  expect(await screen.findByText("لا توجد حالات تشغيلية ضمن الفلاتر")).not.toBeNull();
});

test("attentionRequired is displayed and filters update backend query after apply", async () => {
  apiGetBookingOperations.mockResolvedValue({
    data: { items: [{ id: "1", bookingNumber: "BK-1", attentionRequired: true }], pagination: {} },
  });
  renderPage();
  expect(await screen.findByText("BK-1:true")).not.toBeNull();
  fireEvent.change(screen.getByLabelText("bookingStatus"), { target: { value: "confirmed" } });
  fireEvent.change(screen.getByLabelText("fulfillmentStatus"), { target: { value: "in_progress" } });
  fireEvent.click(screen.getByText("apply"));
  await waitFor(() => expect(apiGetBookingOperations).toHaveBeenLastCalledWith(expect.objectContaining({
    bookingStatus: "confirmed",
    fulfillmentStatus: "in_progress",
  })));
  await waitFor(() => expect(apiGetReportsOverview).toHaveBeenLastCalledWith(expect.objectContaining({
    bookingStatus: "confirmed",
    fulfillmentStatus: "in_progress",
  })));
});

test("search changes refresh operations without refetching overview", async () => {
  apiGetBookingOperations.mockResolvedValue({ data: { items: [], pagination: {} } });
  renderPage();
  await waitFor(() => expect(apiGetReportsOverview).toHaveBeenCalledTimes(1));

  fireEvent.change(screen.getByLabelText("search"), { target: { value: "BK-22" } });
  fireEvent.click(screen.getByText("apply"));

  await waitFor(() => expect(apiGetBookingOperations).toHaveBeenCalledTimes(2));
  expect(apiGetReportsOverview).toHaveBeenCalledTimes(1);
});

test("operations page displays backend errors", async () => {
  apiGetBookingOperations.mockRejectedValue({ response: { data: { message: "Backend error" } } });
  renderPage();
  expect(await screen.findByText("Backend error")).not.toBeNull();
});

test("admin discount add, edit and removal refresh backend pricing", async () => {
  apiGetBookingOperations.mockResolvedValue({ data: { items: [], pagination: {} } });
  const draft = { _id: "draft1", pricing: { subtotal: 200, total: 200, currency: "SAR" } };
  apiGetAdminDrafts.mockResolvedValue({ data: { items: [draft], pages: 1 } });
  apiSetDraftAdminDiscount.mockResolvedValue({ data: {} });
  renderPage();
  fireEvent.click(await screen.findByText("إدارة الخصم"));
  fireEvent.click(screen.getByText("save fixed"));
  await waitFor(() => expect(apiSetDraftAdminDiscount).toHaveBeenCalledWith("draft1", { discount: { type: "FIXED", value: 25 }, reason: "approval" }));
  draft.draftAdminDiscount = { type: "FIXED", value: 25, reason: "approval" };
  draft.pricing = { subtotal: 200, total: 175, currency: "SAR", draftAdminDiscountAmount: 25 };
  await waitFor(() => expect(apiGetAdminDrafts).toHaveBeenCalledTimes(2));
  fireEvent.click(await screen.findByText("إدارة الخصم"));
  fireEvent.click(screen.getByText("save percentage"));
  await waitFor(() => expect(apiSetDraftAdminDiscount).toHaveBeenLastCalledWith("draft1", { discount: { type: "PERCENTAGE", value: 10 }, reason: "change" }));
  await waitFor(() => expect(apiGetAdminDrafts).toHaveBeenCalledTimes(3));
  fireEvent.click(await screen.findByText("إدارة الخصم"));
  fireEvent.click(screen.getByText("remove discount"));
  fireEvent.click(screen.getByText("confirm removal"));
  await waitFor(() => expect(apiSetDraftAdminDiscount).toHaveBeenLastCalledWith("draft1", { discount: null, reason: "remove" }));
});

test("blocking payment disables discount editing and displays backend price and coupon", async () => {
  apiGetBookingOperations.mockResolvedValue({ data: { items: [], pagination: {} } });
  apiGetAdminDrafts.mockResolvedValue({ data: { items: [{ _id: "draft2", paymentBlocked: true, pricing: { subtotal: 200, total: 165, taxAmount: 15, currency: "SAR", coupon: { code: "SAVE" }, couponCandidate: { code: "SAVE" }, couponDiscountAmount: 50 } }], pages: 1 } });
  renderPage();
  expect((await screen.findByText("الدفع قيد المعالجة")).disabled).toBe(true);
  expect(screen.getByText("SAVE (مطبق)")).not.toBeNull();
  expect(screen.getByText("165 SAR")).not.toBeNull();
  expect(apiSetDraftAdminDiscount).not.toHaveBeenCalled();
});
