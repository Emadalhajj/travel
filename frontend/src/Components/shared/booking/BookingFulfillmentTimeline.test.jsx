import { buildFulfillmentTimeline } from "./BookingFulfillmentTimeline";
import { isTerminalFulfillmentStatus } from "../../../config/bookingFulfillment";

test("builds flight fulfillment independently from booking and payment statuses", () => {
  const steps = buildFulfillmentTimeline({
    serviceType: "FLIGHT",
    fulfillment: {
      status: "in_progress",
      currentStep: "TICKET_ISSUED",
      workflow: [
        "BOOKING_CREATED",
        "PAYMENT_RECEIVED",
        "PROVIDER_CONFIRMED",
        "TICKET_ISSUED",
        "DOCUMENTS_READY",
        "DELIVERED",
      ],
    },
    isArabic: false,
  });
  expect(steps.find((step) => step.key === "PROVIDER_CONFIRMED").status).toBe(
    "complete",
  );
  expect(steps.find((step) => step.key === "TICKET_ISSUED").status).toBe(
    "current",
  );
  expect(steps.find((step) => step.key === "DOCUMENTS_READY").status).toBe(
    "upcoming",
  );
});

test("marks every step complete only when fulfillment is completed", () => {
  const steps = buildFulfillmentTimeline({
    serviceType: "VISA",
    fulfillment: {
      status: "completed",
      currentStep: "DELIVERED",
      workflow: [
        "REQUEST_RECEIVED",
        "DOCUMENTS_REVIEW",
        "APPLICATION_SUBMITTED",
        "UNDER_PROCESSING",
        "VISA_ISSUED",
        "DELIVERED",
      ],
    },
    isArabic: true,
  });
  expect(steps.every((step) => step.status === "complete")).toBe(true);
});

test("marks the current fulfillment step failed and keeps failed terminal", () => {
  const steps = buildFulfillmentTimeline({
    fulfillment: {
      status: "failed",
      currentStep: "PROVIDER_CONFIRMED",
      workflow: ["REQUEST_RECEIVED", "PROVIDER_CONFIRMED", "DELIVERED"],
    },
  });
  expect(steps.map((step) => step.status)).toEqual([
    "complete",
    "failed",
    "upcoming",
  ]);
  expect(isTerminalFulfillmentStatus("failed")).toBe(true);
});

test("completed, cancelled and failed block further frontend actions", () => {
  expect(isTerminalFulfillmentStatus("completed")).toBe(true);
  expect(isTerminalFulfillmentStatus("cancelled")).toBe(true);
  expect(isTerminalFulfillmentStatus("failed")).toBe(true);
  expect(isTerminalFulfillmentStatus("in_progress")).toBe(false);
});
