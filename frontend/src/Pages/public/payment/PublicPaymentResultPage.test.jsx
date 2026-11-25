import { configureStore } from "@reduxjs/toolkit";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider } from "react-redux";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";

import paymentReducer from "../../../redux/public/publicPaymentSlice";
import { apiGetPaymentStatus } from "../../../services/api/public/paymentApi";
import PublicPaymentResultPage from "./PublicPaymentResultPage";

const mockLanguage = { current: "en" };

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: mockLanguage.current } }),
}));

jest.mock("../../../services/api/public/paymentApi", () => ({
  apiGetPaymentStatus: jest.fn(),
  apiInitializePublicPayment: jest.fn(),
  apiSubmitBankTransferProof: jest.fn(),
}));

function RouterControls({ showTransactionSwitch = false }) {
  const navigate = useNavigate();
  const location = useLocation();

  return (
    <>
      <output aria-label="Current route">
        {location.pathname}
        {location.search}
      </output>
      <button type="button" onClick={() => navigate(-1)}>
        Go back in history
      </button>
      {showTransactionSwitch && (
        <button
          type="button"
          onClick={() =>
            navigate("/booking/payment/draft-1/result?transactionId=txn-b")
          }
        >
          Switch transaction
        </button>
      )}
    </>
  );
}

const renderPage = ({
  path = "/booking/payment/draft-1/result?transactionId=txn-1",
  initialEntries = [path],
  language = "en",
  showTransactionSwitch = false,
} = {}) => {
  mockLanguage.current = language;
  const store = configureStore({
    reducer: { publicPayment: paymentReducer },
  });

  const view = render(
    <Provider store={store}>
      <MemoryRouter
        initialEntries={initialEntries}
        initialIndex={initialEntries.length - 1}
      >
        <RouterControls showTransactionSwitch={showTransactionSwitch} />
        <Routes>
          <Route path="/previous" element={<h1>Previous page</h1>} />
          <Route
            path="/booking/payment/:draftId/result"
            element={<PublicPaymentResultPage />}
          />
          <Route
            path="/booking/payment/:draftId"
            element={<h1>Payment page</h1>}
          />
          <Route path="/booking/:bookingId" element={<h1>Booking page</h1>} />
          <Route path="/my-draft-bookings" element={<h1>My drafts</h1>} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );

  return { ...view, store };
};

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

const advanceTimers = async (milliseconds) => {
  await act(async () => {
    jest.advanceTimersByTime(milliseconds);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

const flushPromises = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

beforeEach(() => {
  jest.clearAllMocks();
  apiGetPaymentStatus.mockReset();
  jest.useRealTimers();
  mockLanguage.current = "en";
  apiGetPaymentStatus.mockResolvedValue({ status: "FAILED" });
});

afterEach(() => {
  jest.useRealTimers();
});

test("does not request status without transactionId and preserves back-to-payment navigation", () => {
  renderPage({ path: "/booking/payment/draft-1/result" });

  expect(apiGetPaymentStatus).not.toHaveBeenCalled();
  expect(
    screen.getByText("Unable to identify the payment transaction"),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Back to payment" }));
  expect(
    screen.getByRole("heading", { name: "Payment page" }),
  ).toBeInTheDocument();
});

test("fetches immediately for transactionId and shows initial loading", async () => {
  const request = deferred();
  apiGetPaymentStatus.mockReturnValue(request.promise);
  renderPage();

  expect(apiGetPaymentStatus).toHaveBeenCalledWith("txn-1");
  expect(
    await screen.findByText("Checking payment status..."),
  ).toBeInTheDocument();

  await act(async () => {
    request.resolve({ status: "SUCCESS", bookingId: "booking-1" });
    await request.promise;
    await flushPromises();
  });
  expect(
    await screen.findByRole("button", { name: "View booking" }),
  ).toBeInTheDocument();
});

test.each([
  "INITIATED",
  "PENDING",
  "PROCESSING",
  "CAPTURED",
  "PAID_PENDING_BOOKING",
])("continues automatic polling for %s", async (status) => {
  jest.useFakeTimers();
  apiGetPaymentStatus
    .mockResolvedValueOnce({ status })
    .mockResolvedValue({ status: "FAILED" });
  renderPage();

  const stateCopy =
    status === "PAID_PENDING_BOOKING"
      ? "Payment is confirmed and the booking is being created."
      : "Payment is being verified or processed";
  expect(await screen.findByText(stateCopy)).toBeInTheDocument();
  expect(apiGetPaymentStatus).toHaveBeenCalledTimes(1);

  await advanceTimers(2999);
  expect(apiGetPaymentStatus).toHaveBeenCalledTimes(1);
  await advanceTimers(1);
  expect(apiGetPaymentStatus).toHaveBeenCalledTimes(2);
});

test("stops after the current maximum and a manual timeout check starts a fresh poll cycle", async () => {
  jest.useFakeTimers();
  apiGetPaymentStatus.mockResolvedValue({ status: "PENDING" });
  const { store } = renderPage();

  expect(
    await screen.findByText("Payment is being verified or processed"),
  ).toBeInTheDocument();
  for (let responseCount = 1; responseCount < 20; responseCount += 1) {
    await advanceTimers(3000);
  }
  expect(apiGetPaymentStatus).toHaveBeenCalledTimes(20);
  expect(
    await screen.findByText(
      "Payment is taking longer than usual. You can check again manually.",
    ),
  ).toBeInTheDocument();

  await advanceTimers(60000);
  expect(apiGetPaymentStatus).toHaveBeenCalledTimes(20);

  fireEvent.click(screen.getByRole("button", { name: "Check again" }));
  await waitFor(() => expect(apiGetPaymentStatus).toHaveBeenCalledTimes(21));
  await waitFor(() =>
    expect(store.getState().publicPayment.statusLoading).toBe(false),
  );
  await act(async () => flushPromises());
  expect(
    await screen.findByText("Payment is being verified or processed"),
  ).toBeInTheDocument();
  await advanceTimers(3000);
  expect(apiGetPaymentStatus).toHaveBeenCalledTimes(22);
});

test.each(["FAILED", "REJECTED", "CANCELED", "CANCELLED", "EXPIRED"])(
  "stops polling for terminal failure %s and preserves replace retry navigation",
  async (status) => {
    jest.useFakeTimers();
    apiGetPaymentStatus.mockResolvedValue({
      status,
      failureMessage: "Declined",
    });
    renderPage({
      initialEntries: [
        "/previous",
        "/booking/payment/draft-1/result?transactionId=txn-1",
      ],
    });

    expect(
      await screen.findByText("Payment was not completed"),
    ).toBeInTheDocument();
    expect(screen.getByText("Declined")).toBeInTheDocument();
    await advanceTimers(6000);
    expect(apiGetPaymentStatus).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      screen.getByRole("heading", { name: "Payment page" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Go back in history" }));
    expect(
      screen.getByRole("heading", { name: "Previous page" }),
    ).toBeInTheDocument();
  },
);

test.each(["PENDING_VERIFICATION", "PENDING_REVIEW"])(
  "shows bank transfer review status %s without polling",
  async (status) => {
    jest.useFakeTimers();
    apiGetPaymentStatus.mockResolvedValue({
      status,
      paymentMethodCode: "BANK_TRANSFER",
    });
    renderPage();

    expect(
      await screen.findByText("The transfer was submitted for review"),
    ).toBeInTheDocument();
    expect(screen.getByText(status)).toBeInTheDocument();
    expect(screen.getByText("Transfer submitted")).toBeInTheDocument();
    await advanceTimers(9000);
    expect(apiGetPaymentStatus).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Back to my drafts" }));
    expect(
      screen.getByRole("heading", { name: "My drafts" }),
    ).toBeInTheDocument();
  },
);

test("shows a CREDIT pending approval request without presenting payment success", async () => {
  jest.useFakeTimers();
  apiGetPaymentStatus.mockResolvedValue({
    status: "PENDING_APPROVAL",
    paymentMethodCode: "CREDIT",
  });
  renderPage();

  expect(
    await screen.findByText("Your pay-later request was received"),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/No amount has been collected and the booking is not confirmed yet/i),
  ).toBeInTheDocument();
  expect(screen.queryByText("Payment completed successfully")).toBeNull();

  await advanceTimers(9000);
  expect(apiGetPaymentStatus).toHaveBeenCalledTimes(1);
});

test("keeps a CREDIT transaction reported as PROCESSING unresolved without claiming payment success", async () => {
  jest.useFakeTimers();
  apiGetPaymentStatus.mockResolvedValue({
    status: "PROCESSING",
    paymentMethodCode: "CREDIT",
  });
  renderPage();

  expect(
    await screen.findByText("Pay-later request status is unresolved"),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Check status again" })).toBeInTheDocument();
  expect(screen.queryByText("Payment completed successfully")).toBeNull();
  await advanceTimers(3000);
  expect(apiGetPaymentStatus).toHaveBeenCalledTimes(1);
});

test("shows an existing bank transfer awaiting proof with a continuation action", async () => {
  apiGetPaymentStatus.mockResolvedValue({
    status: "PENDING_PROOF",
    paymentMethodCode: "BANK_TRANSFER",
  });
  renderPage();

  expect(
    await screen.findByText("Bank transfer proof is still required"),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Continue bank transfer" }));
  expect(screen.getByRole("heading", { name: "Payment page" })).toBeInTheDocument();
});

test("shows CREDIT approval without implying that the debt was collected", async () => {
  apiGetPaymentStatus.mockResolvedValue({
    status: "APPROVED_PENDING_COLLECTION",
    paymentMethodCode: "CREDIT",
    bookingId: "booking-credit-1",
  });
  renderPage();

  expect(await screen.findByText("Pay-later request approved")).toBeInTheDocument();
  expect(screen.getByText(/No money has been collected yet/)).toBeInTheDocument();
  expect(screen.queryByText("Payment completed successfully")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "View booking" }));
  expect(screen.getByRole("heading", { name: "Booking page" })).toBeInTheDocument();
});

test("does not automatically poll or imply payment success for CREDIT PROCESSING", async () => {
  jest.useFakeTimers();
  apiGetPaymentStatus.mockResolvedValue({
    status: "PROCESSING",
    paymentMethodCode: "CREDIT",
  });
  renderPage();

  expect(await screen.findByText("Pay-later request status is unresolved")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Check status again" })).toBeInTheDocument();
  expect(screen.queryByText("Payment completed successfully")).toBeNull();
  await advanceTimers(9000);
  expect(apiGetPaymentStatus).toHaveBeenCalledTimes(1);
});

test("shows CASH PENDING_APPROVAL as awaiting review without reporting payment success", async () => {
  apiGetPaymentStatus.mockResolvedValue({
    status: "PENDING_APPROVAL",
    paymentMethodCode: "CASH",
  });
  renderPage();

  expect(await screen.findByText("Payment request is awaiting approval")).toBeInTheDocument();
  expect(screen.queryByText("Payment completed successfully")).toBeNull();
  expect(screen.getByRole("button", { name: "Refresh status" })).toBeInTheDocument();
});

test.each([
  {
    language: "en",
    title: "Payment authorized successfully",
    body: "Your payment method was verified and the amount is temporarily authorized. The booking will be confirmed after payment capture is approved.",
    refresh: "Refresh status",
    drafts: "Back to my drafts",
  },
  {
    language: "ar",
    title: "تم تفويض عملية الدفع بنجاح",
    body: "تم التحقق من وسيلة الدفع وحجز المبلغ مؤقتًا. سيتم تأكيد الحجز بعد اعتماد عملية التحصيل.",
    refresh: "تحديث الحالة",
    drafts: "العودة إلى مسوداتي",
  },
])("renders AUTHORIZED as a dedicated stable state in $language", async ({
  language,
  title,
  body,
  refresh,
  drafts,
}) => {
  jest.useFakeTimers();
  apiGetPaymentStatus.mockResolvedValue({ status: "AUTHORIZED" });
  renderPage({ language });

  expect(await screen.findByText(title)).toBeInTheDocument();
  expect(screen.getByText(body)).toBeInTheDocument();
  expect(screen.getByText("AUTHORIZED")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: refresh })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: drafts })).toBeInTheDocument();
  expect(
    screen.queryByText("Payment is being verified or processed"),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /Try again|إعادة المحاولة/ }),
  ).not.toBeInTheDocument();

  await advanceTimers(9000);
  expect(apiGetPaymentStatus).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: refresh }));
  await waitFor(() => expect(apiGetPaymentStatus).toHaveBeenCalledTimes(2));
  await advanceTimers(9000);
  expect(apiGetPaymentStatus).toHaveBeenCalledTimes(2);
});

test("explains that a prior CARD transaction is shown instead of the selected CREDIT request", async () => {
  apiGetPaymentStatus.mockResolvedValue({
    status: "PROCESSING",
    paymentMethodCode: "CARD",
    providerCode: "HYPERPAY",
  });
  renderPage({
    path: "/booking/payment/draft-1/result?transactionId=txn-1&existingPayment=true&requestedMethod=CREDIT",
  });

  expect(
    await screen.findByText(
      "Your Pay later request was not started. An existing Card transaction is shown instead of creating another payment.",
    ),
  ).toBeInTheDocument();
  expect(screen.getByText(/Existing transaction status: PROCESSING · HYPERPAY/)).toBeInTheDocument();
  expect(screen.getByText("Payment is being verified or processed")).toBeInTheDocument();
  expect(screen.queryByText("Payment completed successfully")).toBeNull();
});

test("manual AUTHORIZED refresh continues into the existing captured flow", async () => {
  apiGetPaymentStatus
    .mockResolvedValueOnce({ status: "AUTHORIZED" })
    .mockResolvedValue({ status: "CAPTURED" });
  renderPage();

  fireEvent.click(
    await screen.findByRole("button", { name: "Refresh status" }),
  );
  expect(
    await screen.findByText("Payment is being verified or processed"),
  ).toBeInTheDocument();
});

test.each(["SUCCESS", "PAID"])(
  "polls while %s has no bookingId, then offers booking navigation without auto-navigation",
  async (status) => {
    jest.useFakeTimers();
    const firstResponse = deferred();
    apiGetPaymentStatus
      .mockImplementationOnce(() => firstResponse.promise)
      .mockResolvedValue({ status, bookingId: "booking-1" });
    renderPage();

    expect(
      await screen.findByText("Checking payment status..."),
    ).toBeInTheDocument();
    await act(async () => {
      firstResponse.resolve({ status });
      await firstResponse.promise;
      await flushPromises();
    });
    expect(
      await screen.findByText(
        "Payment is confirmed and the booking is being created.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("The status will update automatically."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Current route")).toHaveTextContent(
      "transactionId=txn-1",
    );

    await advanceTimers(3000);
    expect(
      await screen.findByRole("button", { name: "View booking" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Current route")).toHaveTextContent(
      "transactionId=txn-1",
    );
    fireEvent.click(screen.getByRole("button", { name: "View booking" }));
    expect(
      screen.getByRole("heading", { name: "Booking page" }),
    ).toBeInTheDocument();
  },
);

test("successful payment with bookingId waits for the user to open the booking and replaces history", async () => {
  apiGetPaymentStatus.mockResolvedValue({
    status: "SUCCESS",
    bookingId: "booking-1",
  });
  renderPage({
    initialEntries: [
      "/previous",
      "/booking/payment/draft-1/result?transactionId=txn-1",
    ],
  });

  expect(
    await screen.findByText("Payment completed successfully"),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Current route")).toHaveTextContent(
    "transactionId=txn-1",
  );
  fireEvent.click(screen.getByRole("button", { name: "View booking" }));
  expect(
    screen.getByRole("heading", { name: "Booking page" }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Go back in history" }));
  expect(
    screen.getByRole("heading", { name: "Previous page" }),
  ).toBeInTheDocument();
});

test("request error offers a manual retry that resumes polling when still pending", async () => {
  jest.useFakeTimers();
  apiGetPaymentStatus
    .mockRejectedValueOnce(new Error("Temporary network error"))
    .mockResolvedValue({ status: "PENDING" });
  renderPage();

  expect(await screen.findByRole("alert")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Check again" }));
  await waitFor(() => expect(apiGetPaymentStatus).toHaveBeenCalledTimes(2));
  expect(
    await screen.findByText("Payment is being verified or processed"),
  ).toBeInTheDocument();

  await advanceTimers(3000);
  expect(apiGetPaymentStatus).toHaveBeenCalledTimes(3);
});

test("clears the scheduled poll timer on unmount", async () => {
  jest.useFakeTimers();
  apiGetPaymentStatus.mockResolvedValue({ status: "PENDING" });
  const { unmount } = renderPage();

  expect(
    await screen.findByText("Payment is being verified or processed"),
  ).toBeInTheDocument();
  unmount();
  await advanceTimers(9000);
  expect(apiGetPaymentStatus).toHaveBeenCalledTimes(1);
});

test("ignores late results and polling continuation from a previous transactionId", async () => {
  jest.useFakeTimers();
  const requestA = deferred();
  const requestB = deferred();
  apiGetPaymentStatus.mockImplementation((transactionId) =>
    transactionId === "txn-a" ? requestA.promise : requestB.promise,
  );
  renderPage({
    path: "/booking/payment/draft-1/result?transactionId=txn-a",
    showTransactionSwitch: true,
  });
  expect(apiGetPaymentStatus).toHaveBeenCalledWith("txn-a");

  fireEvent.click(screen.getByRole("button", { name: "Switch transaction" }));
  expect(apiGetPaymentStatus).toHaveBeenCalledWith("txn-b");
  await act(async () => {
    requestB.resolve({
      status: "FAILED",
      failureMessage: "Transaction B failed",
    });
    await requestB.promise;
    await flushPromises();
  });
  expect(await screen.findByText("Transaction B failed")).toBeInTheDocument();

  await act(async () => {
    requestA.resolve({ status: "PENDING" });
    await requestA.promise;
    await flushPromises();
  });
  await advanceTimers(6000);

  expect(screen.getByText("Transaction B failed")).toBeInTheDocument();
  expect(screen.getByLabelText("Current route")).toHaveTextContent(
    "transactionId=txn-b",
  );
  expect(apiGetPaymentStatus).toHaveBeenCalledTimes(2);
  expect(
    screen.queryByRole("button", { name: "View booking" }),
  ).not.toBeInTheDocument();
});

test("renders principal status and action labels in Arabic", async () => {
  apiGetPaymentStatus.mockResolvedValue({ status: "FAILED" });
  renderPage({ language: "ar" });

  expect(await screen.findByText("لم تكتمل عملية الدفع")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "إعادة المحاولة" }),
  ).toBeInTheDocument();
});

test("renders principal status and action labels in English", async () => {
  apiGetPaymentStatus.mockResolvedValue({ status: "FAILED" });
  renderPage({ language: "en" });

  expect(
    await screen.findByText("Payment was not completed"),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
});
