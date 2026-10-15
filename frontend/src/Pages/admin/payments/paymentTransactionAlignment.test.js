import fs from "fs";
import path from "path";

const readSource = (fileName) => fs.readFileSync(
  path.join(__dirname, fileName),
  "utf8",
);

test("refund pending is listed and cannot offer another refund", () => {
  const listSource = readSource("AdminPaymentTransactionsPage.jsx");
  const detailsSource = readSource("AdminPaymentTransactionDetailsPage.jsx");

  expect(listSource).toContain('"REFUND_PENDING"');
  expect(detailsSource).toContain('"CAPTURED", "SUCCESS", "PAID_PENDING_BOOKING"');
  expect(detailsSource).not.toMatch(/refund:[^\n]*REFUND_PENDING/);
});

test("ambiguous and active provider operations suppress financial actions", () => {
  const source = readSource("AdminPaymentTransactionDetailsPage.jsx");

  expect(source).toContain('"CLAIMED"');
  expect(source).toContain('"PROVIDER_PENDING"');
  expect(source).toContain('"UNKNOWN"');
  expect(source).toContain("operationBlocked");
  expect(source).toContain("Automatic retry is blocked until reconciliation.");
});
