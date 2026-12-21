import api from "../api";

export const apiGetAdminDrafts = (params = {}) => api.get("/draft-bookings", { params });
export const apiSetDraftAdminDiscount = (id, payload) => api.put(`/draft-bookings/${encodeURIComponent(id)}/admin-discount`, payload);

export const apiGetBookingOperations = (params = {}) =>
  api.get("/operations/bookings", { params });

export const apiGetBookingOperationsDetails = (bookingId) =>
  api.get(`/operations/bookings/${encodeURIComponent(bookingId)}`);

export const apiUpdateBookingFulfillment = (bookingId, payload) =>
  api.patch(`/operations/bookings/${encodeURIComponent(bookingId)}/fulfillment`, payload);

export const apiUploadBookingServiceDocuments = (bookingId, payload) => {
  const body = new FormData();
  payload.documents.forEach((file) => body.append("documents", file));
  ["documentType", "titleAr", "titleEn", "note", "sendEmail", "sendWhatsapp"].forEach((key) => {
    body.append(key, payload[key] ?? "");
  });
  return api.post(`/operations/bookings/${encodeURIComponent(bookingId)}/service-documents`, body);
};

export const apiDeliverBookingServiceDocuments = (bookingId, payload) =>
  api.post(`/operations/bookings/${encodeURIComponent(bookingId)}/service-documents/deliver`, payload);

export const apiApproveCancellationReview = (bookingId, payload = {}) =>
  api.post(`/operations/bookings/${encodeURIComponent(bookingId)}/cancellation-review/approve`, payload);
export const apiRejectCancellationReview = (bookingId, payload) =>
  api.post(`/operations/bookings/${encodeURIComponent(bookingId)}/cancellation-review/reject`, payload);
export const apiRecalculatePendingCancellationEntitlement = (bookingId) =>
  api.post(`/operations/bookings/${encodeURIComponent(bookingId)}/cancellation-review/recalculate`);
export const apiRecordCancellationCostEvidence = (bookingId, payload) =>
  api.post(`/operations/bookings/${encodeURIComponent(bookingId)}/cancellation-cost-evidence`, payload);
