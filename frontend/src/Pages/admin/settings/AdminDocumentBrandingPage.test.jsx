import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MemoryRouter } from "react-router-dom";

import AdminDocumentBrandingPage from "./AdminDocumentBrandingPage";
import {
  apiGetDocumentBranding,
  apiUpdateDocumentBranding,
} from "../../../services/api/admin/documentBranding";
import { clearDocumentBrandingCache } from "../../../Utils/documentPdfBranding";

const mockLanguage = { current: "ar" };

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: mockLanguage.current } }),
}));

jest.mock("../../../services/api/admin/documentBranding", () => ({
  apiGetDocumentBranding: jest.fn(),
  apiUpdateDocumentBranding: jest.fn(),
}));

jest.mock("../../../Utils/documentPdfBranding", () => ({
  clearDocumentBrandingCache: jest.fn(),
}));

jest.mock(
  "../../../Components/common/buttons/ActionButton",
  () =>
    ({
      action,
      label,
      type = "button",
      onClick,
      disabled,
      fullWidth,
      className = "",
    }) => (
      <button
        type={type}
        onClick={onClick}
        disabled={disabled}
        data-action={action}
        className={`${fullWidth ? "w-full" : ""} ${className}`.trim()}
      >
        {label}
      </button>
    ),
);

const branding = {
  companyNameAr: "شركة السفر",
  companyNameEn: "Travel Company",
  addressAr: "الرياض",
  addressEn: "Riyadh",
  phone: "+966500000000",
  whatsapp: "",
  email: "info@example.com",
  website: "https://example.com",
  commercialRegistrationNumber: "1010123456",
  taxNumber: "310123456700003",
  logoDataUrl: "",
  stampDataUrl: "",
  signatureDataUrl: "",
  qrValue: "https://example.com/verify",
  showLogo: true,
  showQr: true,
  showStamp: false,
  showSignature: false,
};

const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminDocumentBrandingPage />
    </MemoryRouter>,
  );

beforeEach(() => {
  mockLanguage.current = "ar";
  apiGetDocumentBranding.mockReset();
  apiUpdateDocumentBranding.mockReset();
  clearDocumentBrandingCache.mockReset();
});

test("shows loading and then renders the loaded branding form in English", async () => {
  mockLanguage.current = "en";
  let resolveLoad;
  apiGetDocumentBranding.mockReturnValue(
    new Promise((resolve) => {
      resolveLoad = resolve;
    }),
  );

  renderPage();

  expect(screen.getByText("Loading...")).toBeInTheDocument();
  expect(
    screen.queryByLabelText("English company name"),
  ).not.toBeInTheDocument();

  resolveLoad({ data: { data: branding } });

  expect(await screen.findByLabelText("English company name")).toHaveValue(
    "Travel Company",
  );
  expect(
    screen.getByRole("heading", { name: "PDF Branding" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Commercial registration number")).toHaveValue(
    "1010123456",
  );
  expect(screen.getByLabelText("VAT / Tax number")).toHaveValue(
    "310123456700003",
  );
  expect(screen.getByTestId("document-branding-page")).toHaveAttribute(
    "dir",
    "ltr",
  );
});

test("saves the existing payload, clears the PDF cache, and shows Arabic success", async () => {
  apiGetDocumentBranding.mockResolvedValue({ data: { data: branding } });
  apiUpdateDocumentBranding.mockResolvedValue({ data: { data: branding } });

  renderPage();

  const companyName = await screen.findByLabelText("اسم الشركة بالعربية");
  fireEvent.change(companyName, { target: { value: "مؤسسة السفر" } });
  fireEvent.click(screen.getByRole("button", { name: "حفظ إعدادات PDF" }));

  await waitFor(() => {
    expect(apiUpdateDocumentBranding).toHaveBeenCalledWith({
      ...branding,
      companyNameAr: "مؤسسة السفر",
    });
  });
  expect(clearDocumentBrandingCache).toHaveBeenCalledTimes(1);
  expect(await screen.findByText("تم حفظ هوية ملفات PDF")).toBeInTheDocument();
  expect(screen.getByTestId("document-branding-page")).toHaveAttribute(
    "dir",
    "rtl",
  );
});

test("shows save errors and keeps the loaded form available", async () => {
  apiGetDocumentBranding.mockResolvedValue({ data: { data: branding } });
  apiUpdateDocumentBranding.mockRejectedValue({
    response: { data: { message: "Unable to save branding" } },
  });

  renderPage();
  await screen.findByLabelText("اسم الشركة بالعربية");
  fireEvent.click(screen.getByRole("button", { name: "حفظ إعدادات PDF" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Unable to save branding",
  );
  expect(screen.getByLabelText("اسم الشركة بالعربية")).toBeInTheDocument();
  expect(clearDocumentBrandingCache).not.toHaveBeenCalled();
});

test("does not show an editable form when the initial settings request fails", async () => {
  apiGetDocumentBranding.mockRejectedValue(
    new Error("Unable to load branding"),
  );

  renderPage();

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Unable to load branding",
  );
  expect(
    screen.queryByRole("button", { name: "حفظ إعدادات PDF" }),
  ).not.toBeInTheDocument();
});

test("uses a single-column mobile layout and a full-width mobile save action", async () => {
  apiGetDocumentBranding.mockResolvedValue({ data: { data: branding } });

  renderPage();

  await screen.findByLabelText("اسم الشركة بالعربية");
  expect(screen.getByTestId("document-branding-form")).toHaveClass(
    "grid",
    "min-w-0",
    "xl:grid-cols-2",
  );
  expect(screen.getByRole("button", { name: "حفظ إعدادات PDF" })).toHaveClass(
    "w-full",
    "sm:w-auto",
  );
});

test("keeps stamp and signature controls inside the protected admin form", async () => {
  mockLanguage.current = "en";
  apiGetDocumentBranding.mockResolvedValue({ data: { data: branding } });

  renderPage();

  expect(await screen.findByLabelText("Stamp")).toHaveAttribute(
    "accept",
    "image/png,image/jpeg",
  );
  expect(screen.getByLabelText("Signature")).toHaveAttribute(
    "accept",
    "image/png,image/jpeg",
  );
  expect(
    screen.getByLabelText("Show stamp in official document"),
  ).not.toBeChecked();
  expect(
    screen.getByLabelText("Show signature in official document"),
  ).not.toBeChecked();
});
