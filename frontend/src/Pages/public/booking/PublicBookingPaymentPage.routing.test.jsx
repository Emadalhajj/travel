import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import PublicBookingPaymentPage from "./PublicBookingPaymentPage";

let mockDraft;
let mockConfigurations;
let mockInitializeResult;
let mockCurrentUser;
const mockDispatch = jest.fn();
const mockNavigate = jest.fn();
const mockAcceptTerms = jest.fn();
const mockAcceptPrice = jest.fn();
const mockResumeDraft = jest.fn();
const mockDraftPaymentStatus = jest.fn();
const mockInitializePayment = jest.fn((payload) => ({
  type: "payment/initialize",
  isPaymentInitialization: true,
  payload,
}));
const mockToastError = jest.fn();
const mockLoadStripe = jest.fn();
const mockEnsurePublicDraftBooking = jest.fn((...args) => ({
  type: "draft/load",
  payload: args,
}));
const mockFetchPaymentConfigurations = jest.fn((payload) => ({
  type: "config/load",
  payload,
}));

jest.mock("react-redux", () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector) => selector({ auth: { currentUser: mockCurrentUser } }),
}));
jest.mock("react-router-dom", () => ({
  ...jest.requireActual("react-router-dom"),
  useNavigate: () => mockNavigate,
  useParams: () => ({ draftId: "draft-1" }),
  Link: ({ to, children, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));
jest.mock("react-toastify", () => ({
  toast: { error: (...args) => mockToastError(...args), success: jest.fn() },
}));
jest.mock("@stripe/stripe-js", () => ({
  loadStripe: (...args) => mockLoadStripe(...args),
}));
jest.mock("@stripe/react-stripe-js", () => ({
  EmbeddedCheckoutProvider: ({ children }) => <div>{children}</div>,
  EmbeddedCheckout: () => <div>Stripe checkout</div>,
}));
jest.mock(
  "../../../Components/common/feedback/LoadingOverlay",
  () => () => null,
);
jest.mock("../../../Components/common/feedback/ErrorOverlay", () => () => null);
jest.mock("../../../Components/layout/PageHeader", () => () => null);
jest.mock(
  "../../../Components/shared/booking/BookingProgressTimeline",
  () => () => null,
);
jest.mock("../../../Components/common/CopyableValue", () => () => null);
jest.mock("../../../redux/public/bookingSlice", () => ({
  ensurePublicDraftBooking: (...args) => mockEnsurePublicDraftBooking(...args),
  resumePublicDraftBooking: (draftId) => ({ type: "draft/resume", recovery: mockResumeDraft(draftId) }),
  fetchPublicDraftBookingById: () => ({ type: "draft/fetch" }),
  selectPublicDraftBooking: () => mockDraft,
  selectPublicDraftError: () => null,
  selectPublicDraftLoading: () => false,
}));
jest.mock("../../../redux/public/publicPaymentConfigurationSlice", () => ({
  fetchPublicPaymentConfigurations: (...args) => mockFetchPaymentConfigurations(...args),
  selectPublicPaymentConfigurations: () => mockConfigurations,
  selectPublicPaymentConfigurationsError: () => null,
  selectPublicPaymentConfigurationsLoading: () => false,
}));
jest.mock("../../../redux/public/publicPaymentSlice", () => ({
  clearPublicPaymentError: jest.fn(() => ({ type: "payment/clear" })),
  initializePublicPayment: (...args) => mockInitializePayment(...args),
}));
jest.mock("../../../services/api/public/paymentApi", () => ({
  apiVerifyPublicProviderPayment: jest.fn(),
  apiGetDraftPaymentStatus: (...args) => mockDraftPaymentStatus(...args),
}));
jest.mock("../../../services/api/public/bookingApi", () => ({
  apiGetDraftBookingById: async () => ({ data: mockDraft }),
  apiGetAvailablePaymentCurrencies: async () => ({ data: { fxCheckoutEnabled: true, configurationIdsByCurrency: { USD: ["card-configuration"] } } }),
  apiAcceptDraftTerms: (...args) => mockAcceptTerms(...args),
  apiAcceptDraftPriceChange: (...args) => mockAcceptPrice(...args),
  apiResumeDraftBooking: (...args) => mockResumeDraft(...args),
  apiApplyDraftCoupon: jest.fn(),
  apiRemoveDraftCoupon: jest.fn(),
}));

const createDraft = () => ({
  _id: "draft-1",
  bookingContext: "SERVICE",
  serviceType: "EXTRA_SERVICE",
  currency: "SAR",
  travelers: [],
  data: {},
  pricing: { version: 2, total: 100, currency: "SAR" },
  policyContract: {
    componentCancellationPolicies: [],
    legalDocuments: {
      terms: { version: "terms-v1", contentEn: "Terms" },
      privacy: { version: "privacy-v1", contentEn: "Privacy" },
    },
  },
});

beforeEach(() => {
  jest.clearAllMocks();
  mockInitializePayment.mockImplementation((payload) => ({
    type: "payment/initialize",
    isPaymentInitialization: true,
    payload,
  }));
  mockEnsurePublicDraftBooking.mockImplementation((...args) => ({
    type: "draft/load",
    payload: args,
  }));
  mockFetchPaymentConfigurations.mockImplementation((payload) => ({
    type: "config/load",
    payload,
  }));
  cleanup();
  window.history.replaceState({}, "", "/booking/payment/draft-1");
  localStorage.setItem("lang", "en");
  mockDraft = createDraft();
  mockConfigurations = [];
  mockCurrentUser = { _id: "customer-1" };
  mockInitializeResult = {};
  mockAcceptTerms.mockResolvedValue({});
  mockAcceptPrice.mockResolvedValue({});
  mockResumeDraft.mockResolvedValue({});
  mockDraftPaymentStatus.mockResolvedValue({ data: null });
  mockLoadStripe.mockResolvedValue({ id: "stripe" });
  mockDispatch.mockImplementation((action) => ({
    unwrap: async () => action?.type === "draft/resume" ? action.recovery : ({ data: mockInitializeResult }),
  }));
});

const bankTransferConfiguration = {
  _id: "bank-configuration",
  configurationType: "BANK_ACCOUNT",
  paymentMethodCode: "BANK_TRANSFER",
  bankAccounts: [
    {
      _id: "bank-account-1",
      bankNameEn: "Test Bank",
      beneficiaryName: "Travel Platform",
      iban: "SA0000000000000000000000",
    },
  ],
};

test("payment shows the same backend pricing snapshot as draft review", () => {
  mockDraft.data = { selectedProducts: [{ productId: "extra-1", nameEn: "Transfer" }] };
  mockDraft.pricing = { version: 2, currency: "SAR", subtotal: 200, adminDiscountAmount: 20, couponDiscountAmount: 10, taxAmount: 25.5, total: 195.5, lines: [{ sourceType: "EXTRA_SERVICE", sourceId: "extra-1", unitPrice: 100, quantity: 2, subtotal: 200, chargeType: "PER_TRAVELER", currency: "SAR", tax: { enabled: true, rate: 15 } }] };
  render(<PublicBookingPaymentPage />);
  const summary = screen.getByTestId("booking-pricing-summary");
  expect(summary.textContent).toContain("Transfer");
  expect(summary.textContent).toContain("Quantity: 2");
  expect(summary.textContent).toContain("VAT 15%");
  expect(summary.textContent).toContain("195.50");
  expect(summary.textContent).toContain("20.00");
  expect(summary.textContent).toContain("10.00");
  expect(summary.textContent).toContain("25.50");
});

test("payment uses the accepted FX quote for display and provider eligibility", async () => {
  mockDraft.__v = 3;
  mockDraft.pricing.currencyTotals = [{ currency: "SAR", total: 100 }, { currency: "USD", total: 25 }];
  mockDraft.paymentCurrencyQuote = { paymentCurrency: "USD", totalMinorUnits: "5000", draftVersion: 3, acceptedAt: new Date().toISOString(), acceptedBy: "customer-1", validUntil: new Date(Date.now() + 60000).toISOString(), conversions: [{ fromCurrency: "SAR", toCurrency: "USD", rate: "0.25" }] };
  mockConfigurations = [{ _id: "card-configuration", configurationType: "PROVIDER", paymentMethodCode: "CARD" }];
  render(<PublicBookingPaymentPage />);
  expect(screen.getByText(/Amount to be charged/).textContent).toContain("50.00 USD");
  await waitFor(() => expect(mockFetchPaymentConfigurations).toHaveBeenCalledWith(expect.objectContaining({ currency: "USD", amount: 50 })));
});

test("expired FX quote blocks payment and asks for a new quote", async () => {
  mockDraft.__v = 3;
  mockDraft.pricing.currencyTotals = [{ currency: "SAR", total: 100 }, { currency: "USD", total: 25 }];
  mockDraft.paymentCurrencyQuote = { paymentCurrency: "USD", totalMinorUnits: "5000", draftVersion: 3, acceptedAt: new Date(Date.now() - 120000).toISOString(), acceptedBy: "customer-1", validUntil: new Date(Date.now() - 60000).toISOString(), conversions: [] };
  render(<PublicBookingPaymentPage />);
  expect(screen.getByRole("alert").textContent).toMatch(/quote expired/i);
  expect(mockInitializePayment).not.toHaveBeenCalled();
});

test("saved price change requires backend approval before payment", async () => {
  mockConfigurations = [{ _id: "cash-configuration", configurationType: "MANUAL", paymentMethodCode: "CASH" }];
  mockDraft.pricing.total = 150;
  mockDraft.priceChangeConsent = { previousPricing: { total: 100 }, pricingFingerprint: "version-1", acceptedAt: null };
  render(<PublicBookingPaymentPage />);
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: /Cash Payment/i }));
  expect(await screen.findByText(/Previous total: 100 SAR/)).not.toBeNull();
  expect(screen.getByText(/New total: 150 SAR/)).not.toBeNull();
  expect(screen.getByText(/Difference: 50 SAR/)).not.toBeNull();
  expect(screen.getByRole("button", { name: "Continue Payment" }).disabled).toBe(true);
  expect(mockInitializePayment).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Accept the new price" }));
  await waitFor(() => expect(mockAcceptPrice).toHaveBeenCalledWith({ draftId: "draft-1", pricingFingerprint: "version-1" }));
  expect(mockInitializePayment).not.toHaveBeenCalled();
});

test("failed price acceptance keeps payment blocked", async () => {
  mockConfigurations = [{ _id: "cash-configuration", configurationType: "MANUAL", paymentMethodCode: "CASH" }];
  mockDraft.pricing.total = 150;
  mockDraft.priceChangeConsent = { previousPricing: { total: 100 }, pricingFingerprint: "old-version", acceptedAt: null };
  mockAcceptPrice.mockRejectedValue({ response: { data: { code: "PRICE_CHANGED" } } });
  render(<PublicBookingPaymentPage />);
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: /Cash Payment/i }));
  fireEvent.click(await screen.findByRole("button", { name: "Accept the new price" }));
  await waitFor(() => expect(mockToastError).toHaveBeenCalled());
  expect(screen.getByRole("button", { name: "Continue Payment" }).disabled).toBe(true);
  expect(mockInitializePayment).not.toHaveBeenCalled();
});

test("direct payment waits for resume revalidation before initialization", async () => {
  mockConfigurations = [{ _id: "cash-configuration", configurationType: "MANUAL", paymentMethodCode: "CASH" }];
  let finish;
  mockResumeDraft.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  render(<PublicBookingPaymentPage />);
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: /Cash Payment/i }));
  expect(screen.getByRole("button", { name: "Continue Payment" }).disabled).toBe(true);
  expect(mockInitializePayment).not.toHaveBeenCalled();
  finish({});
  await waitFor(() => expect(screen.getByRole("button", { name: "Continue Payment" }).disabled).toBe(false));
  expect(mockResumeDraft).toHaveBeenCalledWith("draft-1");
});

test("failed resume prevents payment initialization", async () => {
  mockConfigurations = [{ _id: "cash-configuration", configurationType: "MANUAL", paymentMethodCode: "CASH" }];
  mockResumeDraft.mockRejectedValue(new Error("availability failed"));
  render(<PublicBookingPaymentPage />);
  expect(await screen.findByText(/Unable to verify price and availability/i)).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: /Cash Payment/i }));
  expect(screen.getByRole("button", { name: "Continue Payment" }).disabled).toBe(true);
  expect(mockInitializePayment).not.toHaveBeenCalled();
});

test("a blocking payment is explained without initializing another payment", async () => {
  mockConfigurations = [{ _id: "cash-configuration", configurationType: "MANUAL", paymentMethodCode: "CASH" }];
  mockResumeDraft.mockRejectedValue({ code: "DRAFT_PAYMENT_IN_PROGRESS" });
  render(<PublicBookingPaymentPage />);
  expect(await screen.findByText(/payment is already in progress/i)).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: /Cash Payment/i }));
  expect(screen.getByRole("button", { name: "Continue Payment" }).disabled).toBe(true);
  expect(mockInitializePayment).not.toHaveBeenCalled();
  expect(mockAcceptTerms).not.toHaveBeenCalled();
});

test.each(["AUTHORIZED", "PAID_PENDING_BOOKING", "PENDING_PROOF", "PENDING_APPROVAL"])("restores an existing %s payment without initialization", async (status) => {
  mockResumeDraft.mockRejectedValue({ code: "DRAFT_PAYMENT_IN_PROGRESS" });
  mockDraftPaymentStatus.mockResolvedValue({ data: { transactionId: "existing-transaction", status } });
  render(<PublicBookingPaymentPage />);
  await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/booking/payment/draft-1/result?transactionId=existing-transaction&existingPayment=true", { replace: true }));
  expect(mockDraftPaymentStatus).toHaveBeenCalledWith("draft-1");
  expect(mockInitializePayment).not.toHaveBeenCalled();
  expect(mockAcceptTerms).not.toHaveBeenCalled();
});

test("uses the authenticated eligibility request scope and keeps CREDIT out of the guest request", async () => {
  render(<PublicBookingPaymentPage />);

  await waitFor(() =>
    expect(mockFetchPaymentConfigurations).toHaveBeenCalledWith(
      expect.objectContaining({
        authenticated: true,
        userScope: "customer-1",
        amount: 100,
      }),
    ),
  );

  cleanup();
  mockCurrentUser = null;
  render(<PublicBookingPaymentPage />);

  await waitFor(() =>
    expect(mockFetchPaymentConfigurations).toHaveBeenCalledWith(
      expect.objectContaining({
        authenticated: false,
        userScope: "guest",
      }),
    ),
  );
});

test("CREDIT explains the pending approval lifecycle and never treats it as a successful payment", async () => {
  mockConfigurations = [{
    _id: "credit-configuration",
    configurationType: "MANUAL",
    paymentMethodCode: "CREDIT",
  }];
  mockInitializeResult = {
    action: "PENDING_APPROVAL",
    paymentTransactionId: "credit-request-1",
  };
  render(<PublicBookingPaymentPage />);

  fireEvent.click(screen.getByRole("button", { name: /Pay Later/i }));
  expect(
    screen.getByText(/require administrative approval/i),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Continue Payment" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Continue Payment" }));

  await waitFor(() =>
    expect(mockNavigate).toHaveBeenCalledWith(
      "/booking/payment/draft-1/result?transactionId=credit-request-1",
    ),
  );
});

test.each([
  {
    name: "an existing CREDIT request awaiting approval",
    status: "PENDING_APPROVAL",
    paymentMethodCode: "CREDIT",
    providerCode: "",
  },
  {
    name: "an existing HyperPay transaction still processing",
    status: "PROCESSING",
    paymentMethodCode: "CARD",
    providerCode: "HYPERPAY",
  },
  {
    name: "an existing Stripe transaction that cannot be resumed in this selection",
    status: "PROCESSING",
    paymentMethodCode: "CARD",
    providerCode: "STRIPE",
  },
])("routes $name to its current status without starting another payment", async (existing) => {
  mockConfigurations = [
    {
      _id: "credit-configuration",
      configurationType: "MANUAL",
      paymentMethodCode: "CREDIT",
    },
  ];
  mockInitializeResult = {
    action: "EXISTING_PAYMENT",
    paymentTransactionId: "existing-transaction-1",
    ...existing,
  };
  render(<PublicBookingPaymentPage />);

  fireEvent.click(screen.getByRole("button", { name: /Pay Later/i }));
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Continue Payment" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Continue Payment" }));

  await waitFor(() =>
    expect(mockNavigate).toHaveBeenCalledWith(
      "/booking/payment/draft-1/result?transactionId=existing-transaction-1&existingPayment=true&requestedMethod=CREDIT",
      { replace: true },
    ),
  );
  expect(mockInitializePayment).toHaveBeenCalledTimes(1);
  expect(mockToastError).not.toHaveBeenCalled();
});

test("shows a clear error for unsupported initialization actions", async () => {
  mockConfigurations = [
    {
      _id: "credit-configuration",
      configurationType: "MANUAL",
      paymentMethodCode: "CREDIT",
    },
  ];
  mockInitializeResult = { action: "UNSUPPORTED_ACTION" };
  render(<PublicBookingPaymentPage />);

  fireEvent.click(screen.getByRole("button", { name: /Pay Later/i }));
  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Continue Payment" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Continue Payment" }));

  await waitFor(() =>
    expect(mockToastError).toHaveBeenCalledWith(
      "The payment initialization result is unsupported. Retry or check the payment status.",
    ),
  );
  expect(mockNavigate).not.toHaveBeenCalled();
});

test("a CREDIT eligibility error clears the stale choice and reloads the server-filtered options", async () => {
  mockConfigurations = [{
    _id: "credit-configuration",
    configurationType: "MANUAL",
    paymentMethodCode: "CREDIT",
  }];
  mockDispatch.mockImplementation((action) => {
    if (action?.isPaymentInitialization) {
      return {
        unwrap: async () => {
          throw {
            response: {
              data: {
                code: "CREDIT_NOT_ELIGIBLE",
                message: "Credit is no longer available.",
              },
            },
          };
        },
      };
    }
    return { unwrap: async () => ({ data: mockInitializeResult }) };
  });
  render(<PublicBookingPaymentPage />);

  fireEvent.click(screen.getByRole("button", { name: /Pay Later/i }));
  fireEvent.click(screen.getByRole("checkbox"));
  const continueButton = screen.getByRole("button", { name: "Continue Payment" });
  await waitFor(() => expect(continueButton.disabled).toBe(false));
  fireEvent.click(continueButton);

  await waitFor(() => expect(mockInitializePayment).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(window.location.search).toBe(""));
  expect(screen.getByRole("button", { name: /Pay Later/i }).className)
    .toContain("border-slate-200");
  expect(mockToastError).toHaveBeenCalledWith("Credit is no longer available.");
  expect(mockFetchPaymentConfigurations).toHaveBeenCalledTimes(2);
});

test("manual payment navigates to the refresh-safe result route after acceptance", async () => {
  mockConfigurations = [
    {
      _id: "cash-configuration",
      configurationType: "MANUAL",
      paymentMethodCode: "CASH",
    },
  ];
  mockInitializeResult = {
    action: "PENDING_APPROVAL",
    paymentTransactionId: "transaction/with space",
  };
  render(<PublicBookingPaymentPage />);

  const policyCheckbox = screen.getByRole("checkbox");
  fireEvent.click(policyCheckbox);
  await waitFor(() => expect(policyCheckbox.checked).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: /Cash Payment/i }));
  const continueButton = screen.getByRole("button", {
    name: "Continue Payment",
  });
  await waitFor(() => expect(continueButton.disabled).toBe(false));
  fireEvent.click(continueButton);

  await waitFor(() => {
    expect(mockNavigate).toHaveBeenCalledWith(
      "/booking/payment/draft-1/result?transactionId=transaction%2Fwith%20space",
    );
  });
  expect(mockAcceptTerms).toHaveBeenCalledWith(
    expect.objectContaining({ draftId: "draft-1", accepted: true }),
  );
});

test("bank transfer opens the proof page instead of the payment result page", async () => {
  mockConfigurations = [bankTransferConfiguration];
  mockInitializeResult = {
    action: "BANK_TRANSFER",
    paymentTransactionId: "transfer-1",
  };
  render(<PublicBookingPaymentPage />);

  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: /Bank Transfer/i }));
  fireEvent.click(screen.getByRole("radio", { name: "Select Test Bank" }));
  const continueButton = screen.getByRole("button", {
    name: "Continue Bank Transfer",
  });
  await waitFor(() => expect(continueButton.disabled).toBe(false));
  fireEvent.click(continueButton);

  await waitFor(() =>
    expect(mockNavigate).toHaveBeenCalledWith(
      "/booking/payment/draft-1/bank-transfer/transfer-1",
    ),
  );
  expect(mockNavigate).not.toHaveBeenCalledWith(
    expect.stringContaining("/result"),
  );
});

test("online payment renders the embedded checkout instead of navigating away", async () => {
  mockConfigurations = [
    {
      _id: "card-configuration",
      configurationType: "PROVIDER",
      paymentMethodCode: "CARD",
    },
  ];
  mockInitializeResult = {
    action: "EMBEDDED_CHECKOUT",
    paymentTransactionId: "transaction-1",
    publishableKey: "pk_test_safe",
    clientSecret: "secret_test_safe",
  };
  render(<PublicBookingPaymentPage />);

  const policyCheckbox = screen.getByRole("checkbox");
  fireEvent.click(policyCheckbox);
  await waitFor(() => expect(policyCheckbox.checked).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: /Electronic Payment/i }));

  expect(await screen.findByLabelText("Secure Payment")).toBeTruthy();
  expect(screen.getByText("Stripe checkout")).toBeTruthy();
  expect(mockLoadStripe).toHaveBeenCalledWith("pk_test_safe");
  expect(mockNavigate).not.toHaveBeenCalled();
});

test("a 409 legal acceptance failure clears local consent and prevents payment initialization", async () => {
  mockConfigurations = [
    {
      _id: "cash-configuration",
      configurationType: "MANUAL",
      paymentMethodCode: "CASH",
    },
  ];
  mockAcceptTerms.mockRejectedValue({
    response: {
      data: {
        code: "TERMS_ACCEPTANCE_STALE",
        message: "The terms changed; please review them again.",
      },
    },
  });
  render(<PublicBookingPaymentPage />);
  fireEvent.click(screen.getByRole("button", { name: /Cash Payment/i }));
  const policyCheckbox = screen.getByRole("checkbox");
  fireEvent.click(policyCheckbox);
  const continueButton = screen.getByRole("button", {
    name: "Continue Payment",
  });
  await waitFor(() => expect(continueButton.disabled).toBe(false));
  fireEvent.click(continueButton);
  await waitFor(() => expect(screen.getByRole("checkbox").checked).toBe(false));
  expect(mockToastError).toHaveBeenCalledWith(
    "The terms changed; please review them again.",
  );
  expect(mockEnsurePublicDraftBooking).toHaveBeenCalledWith("draft-1", {
    force: true,
  });
  expect(mockInitializePayment).not.toHaveBeenCalled();
});

test("a transient consent API failure clears local approval and permits an explicit successful retry", async () => {
  mockConfigurations = [
    {
      _id: "cash-configuration",
      configurationType: "MANUAL",
      paymentMethodCode: "CASH",
    },
  ];
  mockAcceptTerms
    .mockRejectedValueOnce(new Error("Network unavailable"))
    .mockResolvedValueOnce({});
  render(<PublicBookingPaymentPage />);

  fireEvent.click(screen.getByRole("button", { name: /Cash Payment/i }));
  const policyCheckbox = screen.getByRole("checkbox");
  fireEvent.click(policyCheckbox);
  const continueButton = screen.getByRole("button", {
    name: "Continue Payment",
  });
  await waitFor(() => expect(continueButton.disabled).toBe(false));
  fireEvent.click(continueButton);

  await waitFor(() => expect(policyCheckbox.checked).toBe(false));
  expect(mockToastError).toHaveBeenCalledWith("Network unavailable");
  expect(mockInitializePayment).not.toHaveBeenCalled();

  fireEvent.click(policyCheckbox);
  await waitFor(() => expect(policyCheckbox.checked).toBe(true));
  fireEvent.click(continueButton);

  await waitFor(() => expect(mockInitializePayment).toHaveBeenCalledTimes(1));
  expect(mockAcceptTerms).toHaveBeenCalledTimes(2);
});

test("preserves a CARD selection through legal terms and browser Back without storing payment data", async () => {
  mockConfigurations = [
    {
      _id: "card-configuration",
      configurationType: "PROVIDER",
      paymentMethodCode: "CARD",
    },
  ];
  render(<PublicBookingPaymentPage />);

  fireEvent.click(screen.getByRole("button", { name: /Electronic Payment/i }));
  const termsLink = screen.getByRole("link", { name: /Terms & Conditions/i });
  expect(termsLink.getAttribute("href")).toBe(
    "/booking/payment/draft-1/legal-terms?paymentGroup=ONLINE&paymentConfiguration=card-configuration#terms",
  );
  expect(termsLink.getAttribute("href")).not.toContain("clientSecret");

  cleanup();
  window.history.replaceState(
    {},
    "",
    "/booking/payment/draft-1?paymentGroup=ONLINE&paymentConfiguration=card-configuration",
  );
  render(<PublicBookingPaymentPage />);

  fireEvent.click(screen.getByRole("checkbox"));
  await waitFor(() =>
    expect(mockInitializePayment).toHaveBeenCalledWith(
      expect.objectContaining({ configurationId: "card-configuration" }),
    ),
  );
});

test("preserves the selected bank account through legal terms and restores it from browser Back", async () => {
  mockConfigurations = [bankTransferConfiguration];
  render(<PublicBookingPaymentPage />);

  fireEvent.click(screen.getByRole("button", { name: /Bank Transfer/i }));
  expect(screen.getByRole("radio", { name: "Select Test Bank" }).checked).toBe(
    true,
  );
  expect(window.location.search).toBe(
    "?paymentGroup=BANK_TRANSFER&paymentConfiguration=bank-configuration&bankAccount=bank-account-1",
  );

  cleanup();
  window.history.replaceState(
    {},
    "",
    "/booking/payment/draft-1?paymentGroup=BANK_TRANSFER&paymentConfiguration=bank-configuration&bankAccount=bank-account-1",
  );
  render(<PublicBookingPaymentPage />);

  expect(screen.getByRole("radio", { name: "Select Test Bank" }).checked).toBe(
    true,
  );
});

test("clears a restored payment selection that is no longer available", async () => {
  window.history.replaceState(
    {},
    "",
    "/booking/payment/draft-1?paymentGroup=ONLINE&paymentConfiguration=removed-configuration",
  );
  mockConfigurations = [
    {
      _id: "cash-configuration",
      configurationType: "MANUAL",
      paymentMethodCode: "CASH",
    },
  ];
  render(<PublicBookingPaymentPage />);

  await waitFor(() =>
    expect(mockToastError).toHaveBeenCalledWith(
      "Your previously selected payment method is no longer available for this booking.",
    ),
  );
  expect(window.location.search).toBe("");
});

test("a stale response after a successful consent write clears consent, refreshes the contract, and requires a new acceptance", async () => {
  mockConfigurations = [
    {
      _id: "cash-configuration",
      configurationType: "MANUAL",
      paymentMethodCode: "CASH",
    },
  ];
  render(<PublicBookingPaymentPage />);

  fireEvent.click(screen.getByRole("button", { name: /Cash Payment/i }));
  const policyCheckbox = screen.getByRole("checkbox");
  fireEvent.click(policyCheckbox);
  const continueButton = screen.getByRole("button", {
    name: "Continue Payment",
  });
  await waitFor(() => expect(continueButton.disabled).toBe(false));
  let paymentDispatches = 0;
  mockDispatch.mockImplementation(() => {
    paymentDispatches += 1;
    if (paymentDispatches === 1) {
      return {
        unwrap: async () => {
          throw {
            response: {
              data: {
                code: "TERMS_ACCEPTANCE_STALE",
                message: "The terms changed; please review them again.",
              },
            },
          };
        },
      };
    }
    if (paymentDispatches === 2) {
      return Promise.resolve({ meta: { requestStatus: "fulfilled" } });
    }
    return {
      unwrap: async () => ({
        data: { action: "PENDING_APPROVAL", paymentTransactionId: "tx-1" },
      }),
    };
  });
  fireEvent.click(continueButton);

  await waitFor(() => expect(mockInitializePayment).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByRole("checkbox").checked).toBe(false));
  expect(mockAcceptTerms).toHaveBeenCalledTimes(1);
  expect(mockInitializePayment).toHaveBeenCalledTimes(1);
  expect(mockEnsurePublicDraftBooking).toHaveBeenCalledWith("draft-1", {
    force: true,
  });

  fireEvent.click(policyCheckbox);
  await waitFor(() => expect(continueButton.disabled).toBe(false));
  fireEvent.click(continueButton);
  await waitFor(() => expect(mockInitializePayment).toHaveBeenCalledTimes(2));
  expect(mockAcceptTerms).toHaveBeenCalledTimes(2);
});

test("a failed legal-contract refresh keeps payment disabled until the customer can refresh the terms", async () => {
  mockConfigurations = [
    {
      _id: "cash-configuration",
      configurationType: "MANUAL",
      paymentMethodCode: "CASH",
    },
  ];
  render(<PublicBookingPaymentPage />);

  fireEvent.click(screen.getByRole("button", { name: /Cash Payment/i }));
  const policyCheckbox = screen.getByRole("checkbox");
  fireEvent.click(policyCheckbox);
  const continueButton = screen.getByRole("button", {
    name: "Continue Payment",
  });
  await waitFor(() => expect(continueButton.disabled).toBe(false));
  let paymentDispatches = 0;
  mockDispatch.mockImplementation(() => {
    paymentDispatches += 1;
    if (paymentDispatches === 1) {
      return {
        unwrap: async () => {
          throw {
            response: {
              data: {
                code: "TERMS_ACCEPTANCE_REQUIRED",
                message: "Terms acceptance is required.",
              },
            },
          };
        },
      };
    }
    return Promise.resolve({ meta: { requestStatus: "rejected" } });
  });
  fireEvent.click(continueButton);

  await waitFor(() => expect(screen.getByRole("checkbox").disabled).toBe(true));
  expect(screen.getByRole("alert").textContent).toContain(
    "The terms changed or could not be refreshed",
  );
  expect(continueButton.disabled).toBe(true);
});
