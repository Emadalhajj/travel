import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import AdminBookingOperationsDetailsPage from "./AdminBookingOperationsDetailsPage";
import {
  apiApproveCancellationReview,
  apiGetBookingOperationsDetails,
  apiUpdateBookingFulfillment,
} from "../../../services/api/admin/operations";

const mockLanguage = { current: "ar" };

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: mockLanguage.current } }),
}));
jest.mock("../../../services/api/admin/operations", () => ({
  apiGetBookingOperationsDetails: jest.fn(),
  apiUpdateBookingFulfillment: jest.fn(),
  apiDeliverBookingServiceDocuments: jest.fn(),
  apiUploadBookingServiceDocuments: jest.fn(),
  apiApproveCancellationReview: jest.fn(),
  apiRejectCancellationReview: jest.fn(),
}));
jest.mock("../../../Components/layout/PageHeader", () => () => <header />);
jest.mock(
  "../../../Components/layout/PublicSectionCard",
  () =>
    ({ title, children }) => (
      <section>
        <h2>{title}</h2>
        {children}
      </section>
    ),
);
jest.mock(
  "../../../Components/common/feedback/LoadingOverlay",
  () => () => null,
);
jest.mock(
  "../../../Components/common/feedback/ErrorOverlay",
  () =>
    ({ show, message }) =>
      show ? <div>{message}</div> : null,
);
jest.mock(
  "../../../Components/common/buttons/ActionButton",
  () =>
    ({ action, disabled, label, loading, onClick }) => (
      <button type="button" onClick={onClick} disabled={disabled} aria-busy={loading || undefined}>
        {label || action || "Action"}
      </button>
    ),
);
jest.mock("../../../Components/common/tables/UniversalTable", () => () => null);
jest.mock("../../../Components/shared/common/EmptyState", () => () => null);
jest.mock(
  "../../../Components/shared/booking/CustomerBookingTimeline",
  () => () => null,
);
jest.mock(
  "../../../Components/common/FileAttachmentUploader",
  () => () => null,
);
jest.mock(
  "../../../Components/shared/attachments/AttachmentPreviewCard",
  () => () => null,
);
jest.mock(
  "../../../Components/forms/UniversalFormModal",
  () =>
    ({ show, titleEn, initialData, onSave }) =>
      show ? (
        <div role="dialog" aria-label={titleEn}>
          <button type="button" onClick={() => onSave(initialData)}>
            Submit approval form
          </button>
        </div>
      ) : null,
);
jest.mock(
  "../../../Components/common/ConfirmModal",
  () =>
    ({ show, title, message, confirmText, cancelText, onConfirm, onHide }) =>
      show ? (
        <div role="dialog" aria-label={title}>
          <p>{message}</p>
          <button type="button" onClick={onConfirm}>
            {confirmText}
          </button>
          <button type="button" onClick={onHide}>
            {cancelText}
          </button>
        </div>
      ) : null,
);

jest.mock(
  "../../../Components/shared/booking/BookingFulfillmentTimeline",
  () =>
    ({ fulfillment }) => (
      <div data-testid="fulfillment-timeline">{fulfillment.status}</div>
    ),
);

const details = {
  attentionRequired: false,
  booking: {
    _id: "booking-1",
    bookingNumber: "BK-1",
    bookingStatus: "confirmed",
    paymentStatus: "paid",
    paymentMethod: "CARD",
    serviceType: "HOTEL",
    fulfillment: {
      status: "in_progress",
      currentStep: "REQUEST_RECEIVED",
      workflow: ["REQUEST_RECEIVED", "PROVIDER_CONFIRMED"],
      customerAction: null,
    },
    customer: {},
    pilgrims: [],
    program: {},
    pricing: {},
    serviceDocuments: [],
  },
  payments: [],
  timeline: [],
  audit: [],
  inventory: { hold: null, reservations: [] },
};

const renderPage = async (language = "ar", responseDetails = details) => {
  mockLanguage.current = language;
  apiGetBookingOperationsDetails.mockResolvedValue({
    data: { data: responseDetails },
  });
  apiUpdateBookingFulfillment.mockResolvedValue({ data: { success: true } });
  render(
    <MemoryRouter initialEntries={["/admin/operations/bookings/booking-1"]}>
      <Routes>
        <Route
          path="/admin/operations/bookings/:bookingId"
          element={<AdminBookingOperationsDetailsPage />}
        />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByText("BK-1");
};

beforeEach(() => {
  jest.clearAllMocks();
});

test("failure action is labeled in Arabic and requires a reason", async () => {
  await renderPage("ar");
  const button = screen.getByRole("button", {
    name: "تسجيل تعذر تنفيذ الخدمة",
  });
  expect(button).toBeDisabled();
  fireEvent.change(
    screen.getByPlaceholderText("سبب الإجراء المطلوب من العميل"),
    {
      target: { value: "تعذر تأكيد الخدمة لدى المزود" },
    },
  );
  expect(button).toBeEnabled();
});

test("English failure action opens a safe confirmation and cancel sends no request", async () => {
  await renderPage("en");
  fireEvent.change(screen.getByPlaceholderText("Reason for customer action"), {
    target: { value: "Provider cannot fulfill the service" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Mark service fulfillment failed" }),
  );

  const dialog = screen.getByRole("dialog", {
    name: "Confirm service fulfillment failure",
  });
  expect(dialog).toHaveTextContent("It will not cancel the booking");
  expect(dialog).toHaveTextContent("issue an automatic refund");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(apiUpdateBookingFulfillment).not.toHaveBeenCalled();
});

test("confirming failure submits current step, failed status, and entered reason", async () => {
  await renderPage("ar");
  fireEvent.change(
    screen.getByPlaceholderText("سبب الإجراء المطلوب من العميل"),
    {
      target: { value: "تعذر تأكيد الخدمة لدى المزود" },
    },
  );
  fireEvent.click(
    screen.getByRole("button", { name: "تسجيل تعذر تنفيذ الخدمة" }),
  );

  const dialog = screen.getByRole("dialog", {
    name: "تأكيد تعذر تنفيذ الخدمة",
  });
  expect(dialog).toHaveTextContent("لا يلغي الحجز");
  expect(dialog).toHaveTextContent("لا ينفذ استردادًا ماليًا تلقائيًا");
  fireEvent.click(screen.getByRole("button", { name: "تأكيد" }));

  await waitFor(() =>
    expect(apiUpdateBookingFulfillment).toHaveBeenCalledWith("booking-1", {
      currentStep: "REQUEST_RECEIVED",
      status: "failed",
      actionRequiredReason: "تعذر تأكيد الخدمة لدى المزود",
    }),
  );
});

test("normal cancellation approval omits the stale stored zero and awaits the dedicated endpoint", async () => {
  const approvalDetails = {
    ...details,
    booking: {
      ...details.booking,
      cancellationDecision: {
        reviewStatus: "PENDING_REVIEW",
        settlementStatus: "NOT_STARTED",
        eligible: true,
        blockedReason: "",
        grossPaid: 2500,
        calculatedRefundAmount: 2500,
        approvedRefundAmount: 0,
        refundNow: 2500,
        retainedAmount: 0,
        penalties: 0,
        externalFees: 0,
        supplierCosts: 0,
        currency: "SAR",
        reason: "Customer request",
        breakdown: [],
      },
    },
  };
  apiApproveCancellationReview.mockResolvedValue({ data: { success: true } });
  await renderPage("en", approvalDetails);

  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  expect(apiApproveCancellationReview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Submit approval form" }));

  await waitFor(() =>
    expect(apiApproveCancellationReview).toHaveBeenCalledWith("booking-1", {
      overrideReason: "",
      reviewNote: "",
    }),
  );
  expect(apiGetBookingOperationsDetails).toHaveBeenCalledTimes(2);
});

test("approval failure stays visible and does not report success or hide the form", async () => {
  const approvalDetails = {
    ...details,
    booking: {
      ...details.booking,
      cancellationDecision: {
        reviewStatus: "PENDING_REVIEW",
        settlementStatus: "NOT_STARTED",
        eligible: true,
        blockedReason: "",
        grossPaid: 2500,
        calculatedRefundAmount: 2500,
        approvedRefundAmount: 0,
        refundNow: 2500,
        retainedAmount: 0,
        penalties: 0,
        externalFees: 0,
        supplierCosts: 0,
        currency: "SAR",
        breakdown: [],
      },
    },
  };
  apiApproveCancellationReview.mockRejectedValue({
    response: { data: { message: "Safe approval error" } },
  });
  await renderPage("en", approvalDetails);
  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  fireEvent.click(screen.getByRole("button", { name: "Submit approval form" }));

  expect(await screen.findByText("Safe approval error")).toBeInTheDocument();
  expect(
    screen.getByRole("dialog", { name: "Approve cancellation request" }),
  ).toBeInTheDocument();
  expect(apiGetBookingOperationsDetails).toHaveBeenCalledTimes(1);
});
