import fs from "fs";
import path from "path";
import api from "../../../services/api/api";
import { apiRequestBookingCancellation } from "../../../services/api/public/bookingApi";
import { apiApproveCancellationReview, apiRecalculatePendingCancellationEntitlement,
  apiRecordCancellationCostEvidence, apiRejectCancellationReview } from "../../../services/api/admin/operations";
import { cancellationCostOperationKey, hasExplicitNonNegativeCosts,
  isCancellationApprovalAllowed } from "../../admin/operations/AdminBookingOperationsDetailsPage";

jest.mock("../../../services/api/api", () => ({ __esModule: true, default: { patch: jest.fn(), post: jest.fn() } }));

test("customer request uses the review endpoint and sends reason only", async () => {
  api.patch.mockResolvedValue({ data: { success: true } });
  await apiRequestBookingCancellation({ bookingId: "booking/1", reason: "سبب" });
  expect(api.patch).toHaveBeenCalledWith("/bookings/booking%2F1/cancel", { reason: "سبب" });
});

test("admin approve and reject use protected operations review endpoints", async () => {
  api.post.mockResolvedValue({ data: { success: true } });
  await apiApproveCancellationReview("b1", { approvedRefundAmount: 0 });
  await apiRejectCancellationReview("b1", { reviewNote: "rejected" });
  expect(api.post).toHaveBeenNthCalledWith(1, "/operations/bookings/b1/cancellation-review/approve", { approvedRefundAmount: 0 });
  expect(api.post).toHaveBeenNthCalledWith(2, "/operations/bookings/b1/cancellation-review/reject", { reviewNote: "rejected" });
});

test("admin pending-review recalculation uses its narrow protected endpoint", async () => {
  api.post.mockResolvedValue({ data: { success: true } });
  await apiRecalculatePendingCancellationEntitlement("booking/1");
  expect(api.post).toHaveBeenCalledWith("/operations/bookings/booking%2F1/cancellation-review/recalculate");
});

test("cost evidence uses the existing endpoint and a stable lifecycle operation key", async () => {
  api.post.mockResolvedValue({ data: { success: true } });
  const component = { sourceType: "VISA", sourceId: "visa/1" };
  const operationKey = cancellationCostOperationKey("b1", component);
  const payload = { ...component, assessmentStatus: "CONFIRMED", externalFees: 0, supplierCosts: 0,
    currency: "SAR", evidenceReference: "verified zero", operationKey };
  await apiRecordCancellationCostEvidence("b1", payload);
  expect(api.post).toHaveBeenCalledWith("/operations/bookings/b1/cancellation-cost-evidence", payload);
  expect(cancellationCostOperationKey("b1", component)).toBe(operationKey);
});

test("explicit zero costs are valid, blanks are not, and approval stays fail-closed", () => {
  expect(hasExplicitNonNegativeCosts({ externalFees: 0, supplierCosts: 0 })).toBe(true);
  expect(hasExplicitNonNegativeCosts({ externalFees: "", supplierCosts: 0 })).toBe(false);
  expect(hasExplicitNonNegativeCosts({ externalFees: -1, supplierCosts: 0 })).toBe(false);
  expect(isCancellationApprovalAllowed({ eligible: false, blockedReason: "COST_ASSESSMENT_REQUIRED" })).toBe(false);
  expect(isCancellationApprovalAllowed({ eligible: true, blockedReason: "" })).toBe(true);
});

test("customer and admin screens expose bilingual review UX", () => {
  const customer = fs.readFileSync(path.join(__dirname, "PublicBookingDetailsPage.jsx"), "utf8");
  const admin = fs.readFileSync(path.join(__dirname, "../../admin/operations/AdminBookingOperationsDetailsPage.jsx"), "utf8");
  expect(customer).toContain("طلب إلغاء الحجز");
  expect(customer).toContain("Request booking cancellation");
  expect(customer).toContain("تم إرسال طلب الإلغاء للمراجعة");
  expect(admin).toContain("مراجعة طلب الإلغاء");
  expect(admin).toContain("Cancellation review");
  expect(admin).toContain("approvedRefundAmount");
  expect(admin).toContain("overrideReason");
  expect(admin).toContain("تقييم تكاليف الإلغاء مطلوب");
  expect(admin).toContain("Cancellation cost assessment required");
  expect(admin).toContain("apiRecalculatePendingCancellationEntitlement");
  expect(admin).not.toContain("JSON.stringify(booking.cancellationDecision.breakdown)");
});

test("customer fulfillment attachments reuse the shared uploader with the server limits", () => {
  const customer = fs.readFileSync(path.join(__dirname, "PublicBookingDetailsPage.jsx"), "utf8");

  expect(customer).toContain("FileAttachmentUploader");
  expect(customer).toContain('name="fulfillmentActionAttachments"');
  expect(customer).toContain("maxFiles={5}");
  expect(customer).toContain("maxSizeMB={10}");
});
