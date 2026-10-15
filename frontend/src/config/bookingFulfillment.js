const LABELS = {
  BOOKING_CREATED: ["تم إنشاء الحجز", "Booking created"],
  PAYMENT_RECEIVED: ["تم استلام الدفع", "Payment received"],
  REQUEST_RECEIVED: ["تم استلام الطلب", "Request received"],
  AVAILABILITY_CHECK: ["التحقق من التوفر", "Availability check"],
  BOOKING_REQUESTED: ["تم إرسال طلب الحجز", "Booking requested"],
  PROVIDER_CONFIRMED: ["تم تأكيد الخدمة لدى المزود", "Provider confirmed"],
  TICKET_ISSUED: ["تم إصدار التذكرة", "Ticket issued"],
  DOCUMENTS_READY: ["المستندات جاهزة", "Documents ready"],
  DOCUMENTS_REVIEW: ["مراجعة المستندات", "Documents review"],
  APPLICATION_SUBMITTED: ["تم تقديم الطلب", "Application submitted"],
  UNDER_PROCESSING: ["قيد المعالجة", "Under processing"],
  VISA_ISSUED: ["تم إصدار التأشيرة", "Visa issued"],
  VOUCHER_READY: ["الفاوتشر جاهز", "Voucher ready"],
  VEHICLE_ASSIGNED: ["تم تعيين وسيلة النقل", "Vehicle assigned"],
  DRIVER_ASSIGNED: ["تم تعيين السائق", "Driver assigned"],
  SCHEDULED: ["تمت الجدولة", "Scheduled"],
  IN_PROGRESS: ["جاري تنفيذ الخدمة", "Service in progress"],
  SERVICE_READY: ["الخدمة جاهزة", "Service ready"],
  DELIVERED: ["تم التسليم واكتمال الخدمة", "Delivered and completed"],
};

export const getFulfillmentStepLabel = (step, isArabic = true) =>
  (LABELS[step] || [step, step])[isArabic ? 0 : 1];

export const isTerminalFulfillmentStatus = (status) =>
  ["completed", "cancelled", "failed"].includes(String(status || "").toLowerCase());
