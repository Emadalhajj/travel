import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PolicyAcceptance } from "./PublicBookingPaymentPage";

test("policy acceptance links to the legal page while keeping acceptance visible", () => {
  const onChange = jest.fn();
  render(
    <MemoryRouter>
      <PolicyAcceptance
        draftId="draft-1"
        checked={false}
        onChange={onChange}
        isArabic={false}
        contract={{
        componentCancellationPolicies: [{
          sourceType: "TRIP_DEPARTURE",
          sourceId: "departure-1",
          labelEn: "Trip",
          policy: {
            policyCode: "TRIP_STANDARD",
            version: "2026-01",
            serviceType: "TRIP",
            windows: [{ minimumHoursBefore: 72, refundType: "PERCENTAGE", refundValue: 100 }],
          },
          legalDisplay: {
            titleEn: "Cancellation Notice for Trip",
            contentEn: "When cancelled 72 hours or more before service: 100% refund.",
          },
        }],
        legalDocuments: {
          terms: { titleEn: "Terms & Conditions", contentEn: "Terms text" },
          privacy: { titleEn: "Privacy Policy", contentEn: "Privacy text" },
        },
        }}
      />
    </MemoryRouter>,
  );
  const checkbox = screen.getByRole("checkbox");
  expect(checkbox.checked).toBe(false);
  expect(screen.getByRole("link", { name: "Cancellation policy" }).getAttribute("href")).toBe("/booking/payment/draft-1/legal-terms#cancellation");
  expect(screen.getByRole("link", { name: "Terms & Conditions" }).getAttribute("href")).toBe("/booking/payment/draft-1/legal-terms#terms");
  fireEvent.click(checkbox);
  expect(onChange).toHaveBeenCalledWith(true);
});

test("policy acceptance renders Arabic legal links with RTL-safe paths", () => {
  render(<MemoryRouter><PolicyAcceptance draftId="draft-1" checked={false} onChange={() => {}} isArabic contract={{
    componentCancellationPolicies: [{
      sourceType: "VISA", sourceId: "visa-1", labelAr: "تأشيرة", policy: { policyCode: "CUSTOM_VISA_VERSION" },
      legalDisplay: { titleAr: "إشعار إلغاء لخدمة التأشيرة", contentAr: "قبل إصدار التأشيرة: استرداد بنسبة 50% بعد خصم الرسوم الخارجية المثبتة." },
    }],
    legalDocuments: {
      terms: { titleAr: "الشروط والأحكام", contentAr: "نص الشروط" },
      privacy: { titleAr: "سياسة الخصوصية", contentAr: "نص الخصوصية" },
    },
  }} /></MemoryRouter>);
  expect(screen.getByRole("link", { name: "سياسة الإلغاء" }).getAttribute("href")).toBe("/booking/payment/draft-1/legal-terms#cancellation");
  expect(screen.getByRole("checkbox")).not.toBeNull();
});

test("policy summary keeps detailed policy text out of the payment page", () => {
  render(<MemoryRouter><PolicyAcceptance draftId="draft-1" checked={false} onChange={() => {}} isArabic={false} contract={{
    componentCancellationPolicies: [{
      sourceType: "VISA", sourceId: "visa-1", labelEn: "Visa", policy: {
        policyCode: "CUSTOM_VISA_VERSION", windows: [],
        beforeFulfillmentStep: { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 50, deductVerifiedExternalFees: true },
        atOrAfterFulfillmentStep: { step: "VISA_ISSUED", refundType: "PERCENTAGE", refundValue: 35 },
        supplierCancellation: { resolutions: ["FREE_REPLACEMENT"], customerApprovalRequiredForAlternatives: false },
      },
      legalDisplay: {
        titleEn: "Cancellation Notice for Visa",
        contentEn: "Before visa issuance: 50% refund after verified external fees are deducted.\nAt or after visa issuance: 35% refund.\nCompany/supplier cancellation: free replacement.",
      },
    }],
    legalDocuments: { terms: { titleEn: "Terms", contentEn: "Terms text" }, privacy: { titleEn: "Privacy", contentEn: "Privacy text" } },
  }} /></MemoryRouter>);
  expect(screen.getByRole("link", { name: "Cancellation policy" })).toBeTruthy();
  expect(screen.queryByText(/VISA_ISSUED/)).toBeNull();
});

test("legal document links navigate without toggling acceptance", () => {
  const onChange = jest.fn();
  render(<MemoryRouter><PolicyAcceptance draftId="draft-1" checked={false} onChange={onChange} isArabic={false} /></MemoryRouter>);
  const link = screen.getByRole("link", { name: "Terms & Conditions" });
  expect(link.getAttribute("href")).toBe("/booking/payment/draft-1/legal-terms#terms");
  fireEvent.click(link);
  expect(onChange).not.toHaveBeenCalled();
});
