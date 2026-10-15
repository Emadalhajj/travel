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
