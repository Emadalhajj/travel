import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

import PublicBankTransferProofPage from "./PublicBankTransferProofPage";
import {
  fetchPaymentStatus,
  submitBankTransferProof,
} from "../../../redux/public/publicPaymentSlice";
import { toast } from "react-toastify";

const mockLanguage = { current: "en" };
const mockParams = { current: { draftId: "draft-1", transactionId: "txn-1" } };
const mockState = { current: {} };
const mockDispatch = jest.fn();
const mockNavigate = jest.fn();
const mockUnwrap = jest.fn();

jest.mock("react-redux", () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector) => selector(mockState.current),
}));

jest.mock("react-router-dom", () => {
  const actual = jest.requireActual("react-router-dom");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useParams: () => mockParams.current,
  };
});

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: mockLanguage.current } }),
}));

jest.mock("react-toastify", () => ({
  toast: { error: jest.fn(), success: jest.fn() },
}));

jest.mock("../../../redux/public/publicPaymentSlice", () => ({
  fetchPaymentStatus: jest.fn((transactionId) => ({
    type: "publicPayment/fetchPaymentStatus",
    payload: transactionId,
  })),
  submitBankTransferProof: jest.fn((payload) => ({
    type: "publicPayment/submitBankTransferProof",
    payload,
  })),
}));

jest.mock(
  "../../../Components/common/FileAttachmentUploader",
  () =>
    ({ labelAr, labelEn, name, multiple, acceptedTypes, onChange }) => {
      const label = mockLanguage.current === "ar" ? labelAr : labelEn;
      return (
        <label>
          {label}
          <input
            type="file"
            name={name}
            aria-label={label}
            multiple={multiple}
            accept={acceptedTypes}
            onChange={(event) => onChange(Array.from(event.target.files || []))}
          />
        </label>
      );
    },
);

const bankAccount = {
  bankNameAr: "بنك الرياض",
  bankNameEn: "Riyad Bank",
  accountNameAr: "اسم المستفيد",
  accountNameEn: "Beneficiary Name",
  beneficiaryName: "Beneficiary Name",
  iban: "SA1234567890123456789012",
  accountNumber: "1234567890",
  swiftCode: "RIBLSARI",
};

const createPaymentState = (overrides = {}) => ({
  publicPayment: {
    initializationResult: {
      bankAccounts: [bankAccount],
      requiresReference: true,
      requiresAttachment: true,
      instructionsAr: "تعليمات التحويل",
      instructionsEn: "Transfer instructions",
    },
    proofSubmitting: false,
    proofFieldErrors: {},
    ...overrides,
  },
});

const renderPage = (language = "en") => {
  mockLanguage.current = language;
  return render(
    <MemoryRouter>
      <PublicBankTransferProofPage />
    </MemoryRouter>,
  );
};

const chooseReceipt = () => {
  const receipt = new File(["proof"], "receipt.pdf", {
    type: "application/pdf",
  });
  fireEvent.change(screen.getByLabelText("Transfer Receipt *"), {
    target: { files: [receipt] },
  });
  return receipt;
};

beforeEach(() => {
  jest.clearAllMocks();
  mockLanguage.current = "en";
  mockParams.current = { draftId: "draft-1", transactionId: "txn-1" };
  mockState.current = createPaymentState();
  mockUnwrap.mockResolvedValue({ data: { submitted: true } });
  mockDispatch.mockReturnValue({ unwrap: mockUnwrap });
});

test("renders account details, copy controls, transfer form, and uploader in English", () => {
  renderPage();

  expect(
    screen.getByRole("heading", { name: "Confirm Bank Transfer" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Riyad Bank")).toBeInTheDocument();
  expect(screen.getByText("Beneficiary Name")).toBeInTheDocument();
  expect(screen.getByText(bankAccount.iban)).toBeInTheDocument();
  expect(screen.getByText(bankAccount.accountNumber)).toBeInTheDocument();
  expect(screen.getByText(bankAccount.swiftCode)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Copy IBAN" })).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Copy Account Number" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Copy SWIFT" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "Transfer Details" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Transfer Receipt *")).toHaveAttribute(
    "accept",
    ".jpg,.jpeg,.png,.pdf",
  );
});

test("renders Arabic account details, labels, and payment steps", () => {
  renderPage("ar");

  expect(
    screen.getByRole("heading", { name: "تأكيد التحويل البنكي" }),
  ).toBeInTheDocument();
  expect(screen.getByText("بنك الرياض")).toBeInTheDocument();
  expect(screen.getByText("تعليمات التحويل")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "نسخ IBAN" })).toBeInTheDocument();
  expect(screen.getByLabelText("إيصال التحويل *")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "إرسال للمراجعة" }),
  ).toBeInTheDocument();
});

test("keeps submit disabled until the required reference and proof are selected", () => {
  renderPage();
  const submitButton = screen.getByRole("button", {
    name: "Submit for Review",
  });

  expect(submitButton).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "TRANSFER-123" },
  });
  expect(submitButton).toBeDisabled();

  chooseReceipt();
  expect(screen.getByText("1 attachment(s) selected")).toBeInTheDocument();
  expect(submitButton).toBeEnabled();
});

test("submits the existing thunk payload and preserves result navigation", async () => {
  renderPage();
  const receipt = chooseReceipt();
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "TRANSFER-123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Submit for Review" }));

  const action = submitBankTransferProof.mock.results[0].value;
  expect(submitBankTransferProof).toHaveBeenCalledWith({
    transactionId: "txn-1",
    transferReference: "TRANSFER-123",
    proofAttachments: [receipt],
  });
  expect(mockDispatch).toHaveBeenCalledWith(action);
  await waitFor(() => {
    expect(mockNavigate).toHaveBeenCalledWith(
      "/booking/payment/draft-1/result?transactionId=txn-1",
      { replace: true },
    );
  });
  expect(toast.success).toHaveBeenCalledWith(
    "Transfer proof submitted for review",
  );
});

test("keeps both actions disabled and shows the existing submitting text", () => {
  mockState.current = createPaymentState({
    proofSubmitting: true,
    initializationResult: {
      bankAccounts: [bankAccount],
      requiresReference: false,
      requiresAttachment: false,
    },
  });
  renderPage();

  expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Submitting..." })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Submitting..." })).toHaveAttribute(
    "type",
    "button",
  );
});

test("shows Redux field errors without changing their messages", () => {
  mockState.current = createPaymentState({
    proofFieldErrors: {
      transferReference: "Reference is invalid",
      proofAttachments: "A receipt is required",
    },
  });
  renderPage();

  expect(screen.getByText("Reference is invalid")).toBeInTheDocument();
  expect(screen.getByText("A receipt is required")).toBeInTheDocument();
});

test("shows the existing submission error and does not navigate", async () => {
  mockUnwrap.mockRejectedValue(new Error("Proof submission failed"));
  renderPage();
  chooseReceipt();
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "TRANSFER-123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Submit for Review" }));

  await waitFor(() => {
    expect(toast.error).toHaveBeenCalledWith("Proof submission failed");
  });
  expect(mockNavigate).not.toHaveBeenCalled();
});

test("returns to payment when bank account data is unavailable", () => {
  mockState.current = createPaymentState({ initializationResult: null });
  renderPage("ar");

  expect(
    screen.getByText(/بيانات الحساب البنكي غير متاحة/),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "العودة إلى الدفع" }));
  expect(mockNavigate).toHaveBeenCalledWith("/booking/payment/draft-1");
});

test("uses the authorized transaction snapshot when opened through the standalone credit-collection link", () => {
  mockParams.current = { transactionId: "credit-child-1" };
  mockState.current = createPaymentState({
    initializationResult: null,
    paymentStatus: {
      transactionId: "credit-child-1",
      bankAccount,
      requiresReference: true,
      requiresAttachment: true,
      instructionsEn: "Use the original account snapshot.",
      isCreditCollection: true,
    },
  });

  renderPage();

  expect(screen.getByText("Use the original account snapshot.")).toBeInTheDocument();
  expect(screen.getByText("Riyad Bank")).toBeInTheDocument();
  expect(fetchPaymentStatus).not.toHaveBeenCalled();
});
