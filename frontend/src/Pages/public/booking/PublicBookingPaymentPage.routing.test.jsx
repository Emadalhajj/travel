import fs from "fs";
import path from "path";

test("manual pending approval uses the existing refresh-safe payment result route", () => {
  const pageSource = fs.readFileSync(
    path.join(__dirname, "PublicBookingPaymentPage.jsx"),
    "utf8",
  );
  const appSource = fs.readFileSync(
    path.join(__dirname, "../../../app/App.tsx"),
    "utf8",
  );

  expect(pageSource).toContain('result.action === "PENDING_APPROVAL"');
  expect(pageSource).toContain("/result?transactionId=${encodeURIComponent(");
  expect(pageSource).not.toContain("/pending/${result.paymentTransactionId}");
  expect(appSource).toContain('path="/booking/payment/:draftId/result"');
});

test("Stripe checkout renders inline on the payment page", () => {
  const pageSource = fs.readFileSync(
    path.join(__dirname, "PublicBookingPaymentPage.jsx"),
    "utf8",
  );

  expect(pageSource).toContain("<EmbeddedCheckout />");
  expect(pageSource).toContain('result.action === "EMBEDDED_CHECKOUT"');
  expect(pageSource).toContain('aria-label={isArabic ? "إتمام الدفع الآمن" : "Secure Payment"}');
  expect(pageSource).not.toContain("متابعة الدفع الآمن");
  expect(pageSource).not.toContain("Continue to secure payment");
  expect(pageSource).not.toContain('import Modal from "react-bootstrap/Modal"');
  expect(pageSource).not.toContain("paymentModalOpen");
  expect(pageSource).toContain("await apiVerifyPublicProviderPayment(");
});

test("online initialization is event-driven and guarded without an effect", () => {
  const pageSource = fs.readFileSync(
    path.join(__dirname, "PublicBookingPaymentPage.jsx"),
    "utf8",
  );
  const embeddedBranch = pageSource.slice(
    pageSource.indexOf('result.action === "EMBEDDED_CHECKOUT"'),
    pageSource.indexOf('result.action === "REDIRECT"'),
  );

  expect(pageSource).toContain("void handleContinuePayment({");
  expect(pageSource).toContain("handlePolicyAcceptanceChange");
  expect(pageSource).toContain("paymentInitializationInFlight.current");
  expect(pageSource).toContain("if (!acceptedPolicies)");
  expect(pageSource).toContain("group.code !== PUBLIC_PAYMENT_GROUPS.ONLINE");
  expect(pageSource).toContain("selectedGroupCode === PUBLIC_PAYMENT_GROUPS.ONLINE");
  expect(pageSource).toContain("dispatch(\n        initializePublicPayment({");
  expect(pageSource).not.toContain("autoInitializedConfigurationId");
  expect(embeddedBranch).toContain("setEmbeddedPayment({");
  expect(embeddedBranch).not.toContain("navigate(");
});

test("a resumable Stripe EXISTING_PAYMENT response never navigates to result", () => {
  const pageSource = fs.readFileSync(
    path.join(__dirname, "PublicBookingPaymentPage.jsx"),
    "utf8",
  );
  const existingBranch = pageSource.slice(
    pageSource.indexOf('result.action === "EXISTING_PAYMENT"'),
    pageSource.indexOf('result.action === "EMBEDDED_CHECKOUT"'),
  );

  expect(existingBranch).toContain('existingProvider === "STRIPE"');
  expect(existingBranch).toContain('["INITIATED", "PROCESSING"]');
  expect(existingBranch).toContain("setPaymentContractError({");
  expect(existingBranch.indexOf("return;")).toBeLessThan(
    existingBranch.indexOf("navigate("),
  );
});
