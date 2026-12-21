const createMessages = (ar, en) => Object.freeze({ ar, en });

export const ERROR_MESSAGES = Object.freeze({
  CANCELLATION_REQUEST_ACTIVE: createMessages(
    "يوجد طلب إلغاء نشط لهذا الحجز",
    "An active cancellation request already exists for this booking",
  ),
  CANCELLATION_REQUEST_REASON_REQUIRED: createMessages(
    "سبب طلب الإلغاء مطلوب",
    "A cancellation request reason is required",
  ),
  CANCELLATION_REVIEW_REQUIRED: createMessages(
    "طلب الإلغاء غير جاهز للمراجعة",
    "The cancellation request is not ready for review",
  ),
  CANCELLATION_REVIEW_REASON_REQUIRED: createMessages(
    "سبب قرار مراجعة الإلغاء مطلوب",
    "A cancellation review reason is required",
  ),
  CANCELLATION_OVERRIDE_INVALID: createMessages(
    "قيمة تجاوز الاسترداد غير صالحة",
    "The refund override amount is invalid",
  ),
  CANCELLATION_ENTITLEMENT_CHANGED: createMessages(
    "تغير خط الأساس المالي لطلب الإلغاء؛ أوقفت العملية للمراجعة",
    "The cancellation financial baseline changed; processing was stopped for review",
  ),
  CANCELLATION_MULTIPLE_CAPTURE_REVIEW_REQUIRED: createMessages(
    "توجد تحصيلات مؤكدة متعددة؛ يلزم الربط والمراجعة اليدوية قبل الاسترجاع",
    "Multiple confirmed captures require documented allocation and manual review before refund",
  ),
  CANCELLATION_POLICY_NOT_FOUND: createMessages(
    "سياسة الإلغاء المالية غير موجودة",
    "Financial cancellation policy not found",
  ),
  CANCELLATION_POLICY_CONFLICT: createMessages(
    "يوجد أكثر من سياسة إلغاء مالية مطابقة بنفس الأولوية",
    "Multiple financial cancellation policies match with equal priority",
  ),
  CANCELLATION_POLICY_EFFECTIVE_OVERLAP: createMessages(
    "توجد سياسة مالية فعالة متداخلة لنفس النطاق",
    "An effective financial policy overlaps the same scope",
  ),
  CANCELLATION_POLICY_DATE_RANGE_INVALID: createMessages(
    "يجب أن يكون انتهاء السياسة بعد بدايتها",
    "Policy effective-to must be after effective-from",
  ),
  CANCELLATION_POLICY_WINDOWS_INVALID: createMessages(
    "نوافذ سياسة الإلغاء غير صالحة أو غير مرتبة",
    "Cancellation policy windows are invalid or unordered",
  ),
  CANCELLATION_POLICY_SECTION_SERVICE_INVALID: createMessages(
    "الخدمة غير مدعومة ضمن قسم الحجز المحدد",
    "The service is not supported by the selected booking section",
  ),
  CANCELLATION_POLICY_ANCHOR_INVALID: createMessages(
    "مرجع الوقت غير متوافق مع نوع الخدمة",
    "The time anchor is incompatible with the service type",
  ),
  CANCELLATION_POLICY_REFUND_TYPE_INVALID: createMessages(
    "نوع قاعدة الاسترداد غير مدعوم لهذه الخدمة",
    "The refund rule type is not supported for this service",
  ),
  CANCELLATION_POLICY_IMMUTABLE: createMessages(
    "لا يمكن تعديل قواعد إصدار سياسة منشور؛ أنشئ إصدارًا جديدًا",
    "Published policy rules are immutable; create a new version",
  ),
  LEGAL_DOCUMENT_DATE_RANGE_INVALID: createMessages(
    "يجب أن يكون تاريخ انتهاء المستند بعد تاريخ بدايته",
    "Legal document effective-until must be after effective-from",
  ),
  LEGAL_DOCUMENT_EFFECTIVE_OVERLAP: createMessages(
    "يوجد إصدار قانوني نشط متداخل لنفس القسم والنوع",
    "An overlapping active legal document version already exists for this section and type",
  ),
  LEGAL_DOCUMENT_NOT_FOUND: createMessages(
    "المستند القانوني غير موجود",
    "Legal document not found",
  ),
  LEGAL_DOCUMENT_POLICY_REQUIRED: createMessages(
    "يجب اختيار سياسة الإلغاء المالية لإشعار الإلغاء أو الاسترداد",
    "A financial cancellation policy must be selected for a cancellation or refund notice",
  ),
  LEGAL_DOCUMENT_POLICY_SECTION_MISMATCH: createMessages(
    "السياسة المالية المختارة لا تنتمي إلى القسم القانوني المحدد",
    "The selected financial policy does not belong to the selected legal section",
  ),
  LEGAL_DOCUMENT_POLICY_UNAVAILABLE: createMessages(
    "السياسة المالية المختارة غير نشطة أو غير سارية عند تاريخ المستند",
    "The selected financial policy is inactive or not effective on the document date",
  ),
  LEGAL_DOCUMENT_PUBLISHED_VERSION_IMMUTABLE: createMessages(
    "لا يمكن تعديل محتوى مستند قانوني منشور؛ أنشئ إصدارًا جديدًا",
    "Published legal document content is immutable; create a new version",
  ),
  LEGAL_DOCUMENT_VERSION_SCOPE_IMMUTABLE: createMessages(
    "لا يمكن تغيير قسم أو نوع المستند عند إنشاء إصدار جديد",
    "The document section and type cannot change when creating a new version",
  ),
  LEGAL_DOCUMENT_VERSION_DATE_INVALID: createMessages(
    "يجب أن يبدأ الإصدار القانوني الجديد بعد الإصدار السابق",
    "The new legal document version must start after the previous version",
  ),
  REFRESH_TOKEN_INVALID: createMessages(
    "جلسة تسجيل الدخول غير صالحة أو منتهية",
    "The login session is invalid or expired",
  ),
  SELLING_CURRENCY_NOT_AVAILABLE: createMessages(
    "عملة البيع غير متاحة عند الإطلاق",
    "The selling currency is not available for launch",
  ),
  CANCELLATION_ORIGIN_INVALID: createMessages(
    "مصدر طلب الإلغاء غير صالح",
    "The cancellation origin is invalid",
  ),
  CANCELLATION_SNAPSHOT_INCOMPLETE: createMessages(
    "بيانات الإلغاء التاريخية غير مكتملة",
    "Historical cancellation data is incomplete",
  ),
  CANCELLATION_CURRENCY_INCONSISTENT: createMessages(
    "عملات بيانات الإلغاء التاريخية غير متطابقة",
    "Historical cancellation currencies do not match",
  ),
  CANCELLATION_NOT_ELIGIBLE: createMessages(
    "لا يسمح قرار الإلغاء الحالي بإلغاء الحجز",
    "The current cancellation decision does not permit cancellation",
  ),
  CANCELLATION_REFUND_PENDING: createMessages(
    "الاسترداد بانتظار تأكيد مالي",
    "The refund is awaiting financial confirmation",
  ),
  CANCELLATION_SETTLEMENT_INVALID: createMessages(
    "لم تثبت التسوية المالية المطلوبة للإلغاء",
    "The required cancellation settlement has not been proven",
  ),
  CREDIT_CANCELLATION_REFUND_REQUIRED: createMessages(
    "يجب تنفيذ استرداد تحصيل الائتمان ضمن تسوية إلغاء الحجز",
    "A CREDIT collection refund must be processed through the booking cancellation settlement",
  ),
  CREDIT_CANCELLATION_SETTLEMENT_IN_PROGRESS: createMessages(
    "تسوية إلغاء الائتمان قيد التنفيذ",
    "The CREDIT cancellation settlement is in progress",
  ),
  CREDIT_CANCELLATION_REFUND_REFERENCE_REQUIRED: createMessages(
    "مرجع أو إثبات الاسترداد البنكي مطلوب",
    "An outgoing bank refund reference or proof is required",
  ),
  PACKAGE_ALLOCATION_WEIGHTS_REQUIRED: createMessages(
    "يجب تحديد أوزان توزيع الاسترداد لمكونات الباقة",
    "Refund allocation weights are required for package components",
  ),
  PACKAGE_ALLOCATION_WEIGHT_INVALID: createMessages(
    "وزن توزيع الاسترداد لأحد مكونات الباقة غير صالح",
    "A package component refund allocation weight is invalid",
  ),
  PACKAGE_ALLOCATION_WEIGHTS_TOTAL_INVALID: createMessages(
    "يجب أن يساوي مجموع أوزان توزيع الاسترداد 100%",
    "Package refund allocation weights must total 100%",
  ),
  PACKAGE_HOTEL_NIGHTLY_ALLOCATION_REQUIRED: createMessages(
    "لا يمكن نشر الباقة دون تفصيل مالي موثوق لليالي الإقامة",
    "The package cannot be published without authoritative accommodation nightly pricing",
  ),
  PACKAGE_HOTEL_NIGHTLY_ALLOCATION_INVALID: createMessages(
    "تفصيل أسعار ليالي الإقامة في الباقة غير صالح",
    "The package accommodation nightly pricing is invalid",
  ),
  PACKAGE_AUTHORITATIVE_PRICING_LINE_REQUIRED: createMessages(
    "سطر سعر الباقة المعتمد غير موجود",
    "The authoritative package pricing line is missing",
  ),
  BOOKING_COMPONENT_NOT_FOUND: createMessages(
    "مكوّن الحجز المطلوب غير موجود",
    "The requested booking component was not found",
  ),
  CANCELLATION_COST_COMPONENT_INVALID: createMessages(
    "لا يقبل مكوّن الحجز هذا تقييم تكاليف الإلغاء",
    "This booking component does not accept cancellation-cost assessment",
  ),
  CANCELLATION_COST_STATUS_INVALID: createMessages(
    "حالة تقييم تكاليف الإلغاء غير صالحة",
    "The cancellation-cost assessment status is invalid",
  ),
  CANCELLATION_COST_AMOUNT_INVALID: createMessages(
    "مبلغ تكاليف الإلغاء غير صالح",
    "A cancellation-cost amount is invalid",
  ),
  CANCELLATION_COST_OPERATION_KEY_REQUIRED: createMessages(
    "مفتاح عملية تقييم تكاليف الإلغاء مطلوب",
    "A cancellation-cost assessment operation key is required",
  ),
  CANCELLATION_COST_IDEMPOTENCY_CONFLICT: createMessages(
    "يتعارض مفتاح عملية تقييم تكاليف الإلغاء مع طلب سابق",
    "The cancellation-cost operation key conflicts with a previous request",
  ),
  CANCELLATION_COST_ALREADY_CONFIRMED: createMessages(
    "تم تأكيد تقييم تكاليف الإلغاء ولا يمكن استبداله",
    "The cancellation-cost assessment is already confirmed and cannot be replaced",
  ),
  CANCELLATION_COST_OPERATION_KEY_MISMATCH: createMessages(
    "يجب تأكيد تقييم التكلفة باستخدام مفتاح العملية نفسه",
    "The cost assessment must be confirmed with the same operation key",
  ),
  TERMS_ACCEPTANCE_REQUIRED: createMessages(
    "يجب الموافقة على الشروط وسياسة الخصوصية وسياسة الإلغاء قبل الدفع",
    "You must accept the terms, privacy policy and cancellation policy before payment",
  ),
  TERMS_ACCEPTANCE_STALE: createMessages(
    "تغيرت الشروط أو سياسة الإلغاء؛ يرجى مراجعتها والموافقة عليها مجددًا",
    "The terms or cancellation policy changed; please review and accept them again",
  ),
  TRIP_DEPARTURE_DATA_INCOMPLETE: createMessages(
    "بيانات مغادرة الرحلة غير مكتملة",
    "Trip departure data is incomplete",
  ),
  TRIP_NOT_FOUND: Object.freeze({
    ar: "الرحلة المرتبطة غير موجودة",
    en: "The related trip was not found",
  }),
  TRIP_DEPARTURE_NOT_FOUND: Object.freeze({
    ar: "موعد الرحلة رقم {{id}} غير موجود",
    en: "Trip departure #{{id}} was not found",
  }),
  TRIP_DEPARTURE_NOT_AVAILABLE: createMessages(
    "موعد الرحلة رقم {{id}} غير متاح للحجز",
    "Trip departure #{{id}} is not available for booking",
  ),
  TRIP_DEPARTURE_TRIP_MISMATCH: createMessages(
    "موعد الرحلة لا يتبع الرحلة المحددة",
    "The trip departure does not belong to the selected trip",
  ),
  INVALID_TRIP_FEATURES: Object.freeze({
    ar: "صيغة خصائص الرحلة غير صحيحة",
    en: "Invalid trip features format",
  }),
  TRIP_DATES_REQUIRED: Object.freeze({
    ar: "تاريخا بداية الرحلة ونهايتها مطلوبان",
    en: "Trip start and end dates are required",
  }),
  INVALID_TRIP_DATES: Object.freeze({
    ar: "تواريخ الرحلة غير صحيحة",
    en: "Invalid trip dates",
  }),
  TRIP_END_BEFORE_START: Object.freeze({
    ar: "يجب أن يكون تاريخ نهاية الرحلة بعد تاريخ البداية",
    en: "Trip end date must be after its start date",
  }),
  INVALID_TRIP_SUBTYPE: Object.freeze({
    ar: "النوع الفرعي {{subtype}} غير مسموح لنوع الرحلة {{type}}",
    en: "Subtype {{subtype}} is not allowed for trip type {{type}}",
  }),
  TRIP_ALREADY_DELETED: Object.freeze({
    ar: "الرحلة محذوفة بالفعل",
    en: "The trip is already deleted",
  }),
  TRIP_NOT_DELETED: Object.freeze({
    ar: "الرحلة غير محذوفة",
    en: "The trip is not deleted",
  }),
  USER_NOT_FOUND: createMessages("المستخدم غير موجود", "User not found"),
  EMAIL_ALREADY_REGISTERED: createMessages(
    "البريد الإلكتروني مسجل مسبقًا",
    "Email already registered",
  ),
  INVALID_CREDENTIALS: createMessages(
    "بيانات تسجيل الدخول غير صحيحة",
    "Invalid credentials",
  ),
  ACCOUNT_INACTIVE: createMessages(
    "هذا الحساب غير مفعل حاليًا. يرجى التواصل مع الإدارة لتفعيله.",
    "This account is currently inactive. Please contact support.",
  ),
  ACCOUNT_NOT_AVAILABLE: createMessages(
    "الحساب غير متاح",
    "Account is not available",
  ),
  GOOGLE_AUTH_FAILED: createMessages(
    "فشلت المصادقة بواسطة Google",
    "Google authentication failed",
  ),
  GOOGLE_AUTH_SESSION_MISSING: createMessages(
    "جلسة مصادقة Google مفقودة",
    "Google authentication session is missing",
  ),
  GOOGLE_AUTH_SESSION_INVALID: createMessages(
    "جلسة مصادقة Google غير صالحة أو منتهية",
    "Google authentication session is invalid or expired",
  ),
  CURRENT_PASSWORD_INVALID: createMessages(
    "كلمة المرور الحالية غير صحيحة",
    "The current password is incorrect",
  ),
  PASSWORD_RESET_EMAIL_FAILED: createMessages(
    "تعذر إرسال رسالة استعادة كلمة المرور. يرجى المحاولة لاحقًا.",
    "Unable to send the password reset email. Please try again later.",
  ),
  PASSWORD_RESET_TOKEN_INVALID: createMessages(
    "رابط إعادة تعيين كلمة المرور غير صالح أو منتهي",
    "The password reset link is invalid or expired",
  ),
  ROLE_ASSIGNMENT_FORBIDDEN: createMessages(
    "غير مصرح بتعيين هذا الدور",
    "You are not authorized to assign this role",
  ),
  USER_MANAGEMENT_FORBIDDEN: createMessages(
    "غير مصرح بإدارة هذا المستخدم",
    "You are not authorized to manage this user",
  ),
  SELF_ROLE_CHANGE_FORBIDDEN: createMessages(
    "لا يمكنك تغيير دور حسابك الحالي",
    "You cannot change the role of your current account",
  ),
  SELF_DEACTIVATION_FORBIDDEN: createMessages(
    "لا يمكنك تعطيل حسابك الحالي",
    "You cannot deactivate your current account",
  ),
  SELF_ADMIN_PASSWORD_RESET_FORBIDDEN: createMessages(
    "استخدم تغيير كلمة المرور الشخصي لتحديث كلمة مرور حسابك",
    "Use the self-service password change flow for your own account",
  ),
  BOOKING_NOT_FOUND: createMessages("الحجز غير موجود", "Booking not found"),
  BOOKING_ALREADY_DELETED: createMessages(
    "الحجز محذوف بالفعل",
    "Booking already deleted",
  ),
  INVENTORY_HOLD_OWNERSHIP_REQUIRED: createMessages(
    "مرجع ملكية حجز المخزون مطلوب",
    "Inventory reservation ownership reference is required",
  ),
  INVENTORY_HOLD_NOT_COMMITTED: createMessages(
    "حجز المخزون غير ملتزم بهذا الحجز",
    "The inventory reservation is not committed for this booking",
  ),
  ROOM_TYPE_DELETE_ACTIVE_HOLD: createMessages(
    "لا يمكن حذف نوع الغرفة لوجود حجز مخزون نشط",
    "Room type cannot be deleted while an active inventory hold exists",
  ),
  ROOM_TYPE_DELETE_RESERVED_INVENTORY: createMessages(
    "لا يمكن حذف نوع الغرفة لوجود مخزون محجوز",
    "Room type cannot be deleted while reserved inventory exists",
  ),
  ROOM_TYPE_DELETE_ACTIVE_DRAFT: createMessages(
    "لا يمكن حذف نوع الغرفة لارتباطه بمسودة حجز نشطة",
    "Room type cannot be deleted while an active booking draft references it",
  ),
  ROOM_TYPE_DELETE_ACTIVE_BOOKING: createMessages(
    "لا يمكن حذف نوع الغرفة لارتباطه بحجز تشغيلي نشط",
    "Room type cannot be deleted while an active operational booking references it",
  ),
  HOTEL_DELETE_ACTIVE_ROOM_TYPES: createMessages(
    "لا يمكن حذف الفندق قبل تعطيل أو حذف أنواع الغرف النشطة",
    "Hotel cannot be deleted while active room types exist",
  ),
  HOTEL_DELETE_ACTIVE_DRAFT: createMessages(
    "لا يمكن حذف الفندق لارتباطه بمسودة حجز نشطة",
    "Hotel cannot be deleted while an active booking draft references it",
  ),
  HOTEL_DELETE_ACTIVE_BOOKING: createMessages(
    "لا يمكن حذف الفندق لارتباطه بحجز تشغيلي نشط",
    "Hotel cannot be deleted while an active operational booking references it",
  ),
  HOTEL_DELETE_ACTIVE_PROGRAM: createMessages(
    "لا يمكن حذف الفندق لارتباطه ببرنامج تشغيلي نشط",
    "Hotel cannot be deleted while an active operational program references it",
  ),
  DRAFT_BOOKING_NOT_FOUND: createMessages(
    "مسودة الحجز غير موجودة",
    "Draft booking not found",
  ),
  DRAFT_BOOKING_UNAVAILABLE: createMessages(
    "مسودة الحجز غير موجودة أو لم تعد متاحة",
    "The draft booking was not found or is no longer available",
  ),
  DRAFT_UPDATE_FORBIDDEN: createMessages(
    "غير مصرح بتعديل هذه المسودة",
    "You are not authorized to update this draft",
  ),
  DRAFT_ATTACHMENT_FORBIDDEN: createMessages(
    "غير مصرح برفع مرفقات لهذه المسودة",
    "You are not authorized to upload attachments to this draft",
  ),
  FILE_REQUIRED: createMessages("لم يتم إرفاق ملف", "No file was attached"),
  DOCUMENT_NOT_FOUND: createMessages("المستند غير موجود", "Document not found"),
  INVALID_FILENAME: createMessages("اسم الملف غير صالح", "Invalid filename"),
  INVALID_DATE_RANGE: createMessages(
    "التاريخ أو الفترة غير صحيحة",
    "Invalid date or period",
  ),
  DATE_FROM_AFTER_DATE_TO: createMessages(
    "يجب أن يسبق تاريخ البداية تاريخ النهاية",
    "dateFrom must be before dateTo",
  ),
  AVAILABILITY_DATES_REQUIRED: createMessages(
    "تاريخا البداية والنهاية مطلوبان لجلب المنتجات المتاحة",
    "startDate and endDate are required to retrieve available products",
  ),
  PUBLIC_PRODUCT_CATEGORY_UNAVAILABLE: createMessages(
    "فئة المنتجات العامة غير متاحة",
    "This public product category is unavailable",
  ),
  INVALID_AVAILABILITY_MODE: createMessages(
    "وضع البحث عن المنتجات غير صالح",
    "Invalid product availability mode",
  ),
  VISA_INVENTORY_PERIOD_REQUIRED: createMessages(
    "يجب تحديد فترة خدمة صالحة لحجز التأشيرة محدودة التوفر",
    "A valid service period is required to book a limited-availability Visa",
  ),
  VISA_INVENTORY_UNAVAILABLE: createMessages(
    "لا يتوفر مخزون كافٍ للتأشيرة خلال الفترة المحددة",
    "The Visa does not have enough inventory for the selected period",
  ),
  INVALID_DATE_FORMAT: createMessages(
    "صيغة التاريخ غير صحيحة",
    "Invalid date format",
  ),
  PROGRAM_END_BEFORE_START: createMessages(
    "تاريخ نهاية البرنامج يجب أن يكون بعد تاريخ البداية",
    "Program end date must be after its start date",
  ),
  INVENTORY_NOT_FOUND: createMessages(
    "المخزون غير موجود",
    "Inventory not found",
  ),
  INVENTORY_DATES_INVALID: createMessages(
    "تواريخ المخزون غير صحيحة",
    "Invalid inventory dates",
  ),
  INVENTORY_PERIOD_INVALID: createMessages(
    "فترة المخزون غير صحيحة",
    "Invalid inventory period",
  ),
  INVENTORY_PERIOD_TYPE_UNSUPPORTED: createMessages(
    "هذا النوع من المخزون لا يُدار كفترة",
    "This inventory type cannot be managed as a period",
  ),
  INVENTORY_DATA_INCOMPLETE: createMessages(
    "بيانات المخزون غير مكتملة",
    "Inventory data is incomplete",
  ),
  INVENTORY_TYPE_INVALID: createMessages(
    "نوع المخزون غير صالح",
    "Invalid inventory type",
  ),
  INVENTORY_QUANTITY_INVALID: createMessages(
    "كمية المخزون غير صالحة",
    "Invalid inventory quantity",
  ),
  INVENTORY_ROOM_CAPACITY_EXCEEDED: createMessages(
    "كمية مخزون الغرفة لا يمكن أن تتجاوز إجمالي الغرف المسجل",
    "Room inventory cannot exceed the configured total rooms",
  ),
  INVENTORY_ALREADY_EXISTS: createMessages(
    "يوجد مخزون مسبقًا لبعض تواريخ هذه الفترة",
    "Inventory already exists for one or more dates in this period",
  ),
  INVALID_REQUESTED_QUANTITY: createMessages(
    "الكمية المطلوبة غير صحيحة",
    "Invalid requested quantity",
  ),
  INVALID_RELEASED_QUANTITY: createMessages(
    "الكمية المطلوب إرجاعها غير صحيحة",
    "Invalid released quantity",
  ),
  INVENTORY_UNAVAILABLE: createMessages(
    "لا يوجد توفر كافي",
    "Not enough availability",
  ),
  INVENTORY_TOTAL_INVALID: createMessages(
    "سعة المخزون غير صحيحة",
    "Invalid inventory capacity",
  ),
  INVENTORY_CAPACITY_BELOW_CONSUMED: createMessages(
    "لا يمكن تخفيض السعة إلى أقل من المقاعد المحجوزة أو المحجوبة",
    "Capacity cannot be reduced below reserved or blocked seats",
  ),
  INVENTORY_DELETE_HAS_RESERVATIONS: createMessages(
    "لا يمكن حذف مخزون يحتوي على حجوزات",
    "Inventory with reservations cannot be deleted",
  ),
  INVENTORY_DELETE_CONFLICT: createMessages(
    "تغير المخزون أثناء عملية الحذف",
    "Inventory changed while the delete operation was running",
  ),
  INVENTORY_RESCHEDULE_CONSUMED: createMessages(
    "لا يمكن تغيير موعد المغادرة بعد وجود حجوزات أو حجوزات مؤقتة عليها",
    "A departure with reserved or blocked seats cannot be rescheduled",
  ),
  INVENTORY_TARGET_DATE_EXISTS: createMessages(
    "يوجد مخزون لنفس المغادرة في الموعد الجديد",
    "Inventory already exists for this departure on the target date",
  ),
  TRIP_DEPARTURE_STATUS_UPDATE_FORBIDDEN: createMessages(
    "يجب تغيير حالة المغادرة من خلال عملية الحالة المخصصة",
    "Departure status must be changed through its dedicated lifecycle operation",
  ),
  TRIP_DEPARTURE_FIELD_IMMUTABLE: createMessages(
    "لا يمكن تغيير هذا الحقل بعد إنشاء المغادرة",
    "This trip departure field cannot be changed after creation",
  ),
  TRIP_DEPARTURE_DELETE_FORBIDDEN: createMessages(
    "يمكن حذف مسودة المغادرة فقط",
    "Only a draft trip departure can be deleted",
  ),
  TRIP_DEPARTURE_RESTORE_FORBIDDEN: createMessages(
    "يمكن استعادة مسودة مغادرة محذوفة فقط",
    "Only a deleted draft trip departure can be restored",
  ),
  TRIP_DEPARTURE_INVENTORY_INCONSISTENT: createMessages(
    "تحتوي مسودة المغادرة على مخزون تشغيلي غير متوقع",
    "The draft trip departure has unexpected operational inventory",
  ),
  TRIP_DEPARTURE_COMPLETE_EARLY: createMessages(
    "لا يمكن إكمال المغادرة قبل موعدها",
    "The trip departure cannot be completed before its departure time",
  ),
  TRIP_DEPARTURE_TRANSITION_INVALID: createMessages(
    "انتقال حالة موعد الرحلة غير مسموح",
    "The trip departure status transition is not allowed",
  ),
  TRIP_DEPARTURE_CAPACITY_REQUIRED: createMessages(
    "يجب أن تكون سعة موعد الرحلة أكبر من صفر قبل الجدولة",
    "Trip departure capacity must be greater than zero before scheduling",
  ),
  TRIP_DEPARTURE_PAST: createMessages(
    "يجب أن يكون موعد المغادرة في المستقبل",
    "Departure time must be in the future",
  ),
  TRIP_DEPARTURE_CONSUMED: createMessages(
    "لا يمكن إلغاء المغادرة لوجود مقاعد محجوزة أو محجوبة",
    "A departure with reserved or blocked seats cannot be cancelled",
  ),
  TRIP_DEPARTURE_TOGGLE_FORBIDDEN: createMessages(
    "يمكن تغيير التفعيل التشغيلي للمغادرة المجدولة فقط",
    "Only a scheduled departure supports operational active toggling",
  ),
  TRIP_HAS_DEPARTURES: createMessages(
    "لا يمكن حذف تعريف رحلة يحتوي على مغادرات",
    "A trip definition with departures cannot be deleted",
  ),
  INVENTORY_UNAVAILABLE_ON_DATE: createMessages(
    "لا يوجد توفر كافي بتاريخ {{date}}",
    "Not enough availability on {{date}}",
  ),
  INVENTORY_RELEASE_CONFLICT: createMessages(
    "تعذر إرجاع المخزون بسبب تغيره أثناء العملية",
    "Unable to release inventory because it changed concurrently",
  ),
  INVENTORY_ROLLBACK_INCOMPLETE: createMessages(
    "تعذر التراجع عن حجز المخزون بالكامل",
    "Unable to fully roll back the inventory reservation",
  ),
  INVENTORY_ROLLBACK_CONFLICT: createMessages(
    "تعذر التراجع عن حجز المخزون بسبب تغيره أثناء العملية",
    "Unable to roll back the inventory reservation because it changed concurrently",
  ),
  INVENTORY_HOLD_NOT_FOUND: createMessages(
    "حجز المخزون غير موجود",
    "Inventory hold not found",
  ),
  INVENTORY_HOLD_EMPTY: createMessages(
    "يجب أن يحتوي حجز المخزون على مورد واحد على الأقل",
    "Inventory hold requires at least one resource",
  ),
  INVENTORY_HOLD_EXPIRY_INVALID: createMessages(
    "يجب أن يكون انتهاء حجز المخزون في المستقبل",
    "Inventory hold expiry must be in the future",
  ),
  INVENTORY_HOLD_IN_PROGRESS: createMessages(
    "إنشاء حجز المخزون قيد التنفيذ بالفعل",
    "Inventory hold creation is already in progress",
  ),
  INVENTORY_HOLD_PROCESSING: createMessages(
    "حجز المخزون قيد المعالجة",
    "Inventory hold is being processed",
  ),
  INVENTORY_HOLD_NOT_ACTIVE: createMessages(
    "لا يمكن اعتماد إلا حجز مخزون نشط",
    "Only an active hold can be committed",
  ),
  PAYMENT_HOLD_MISMATCH: createMessages(
    "لا يوجد حجز مخزون صالح يطابق عملية الدفع والمسودة",
    "No valid inventory hold matches this payment and draft",
  ),
  CREDIT_NOT_ELIGIBLE: createMessages(
    "الحساب غير مؤهل للدفع الآجل",
    "This account is not eligible for credit payment",
  ),
  CREDIT_CURRENCY_MISMATCH: createMessages(
    "عملة الحساب الائتماني لا تطابق عملة الطلب",
    "The credit account currency does not match the request currency",
  ),
  CREDIT_LIMIT_EXCEEDED: createMessages(
    "المبلغ المطلوب يتجاوز الرصيد الائتماني المتاح",
    "The requested amount exceeds the available credit",
  ),
  CREDIT_CURRENCY_CHANGE_BLOCKED: createMessages(
    "لا يمكن تغيير عملة الحساب الائتماني وهناك رصيد مستخدم",
    "The credit account currency cannot change while credit is in use",
  ),
  CREDIT_REQUEST_EXPIRED: createMessages(
    "انتهت مهلة الموافقة على طلب الائتمان",
    "The credit request approval window has expired",
  ),
  CREDIT_REQUEST_NOT_PENDING: createMessages(
    "طلب الائتمان ليس بانتظار الموافقة",
    "The credit request is not awaiting approval",
  ),
  CREDIT_RESERVATION_IN_PROGRESS: createMessages(
    "حجز الرصيد الائتماني قيد المعالجة",
    "The credit reservation is already in progress",
  ),
  CREDIT_RESERVATION_CONFLICT: createMessages(
    "تعذر حجز الرصيد الائتماني بسبب تغير متزامن",
    "The credit reservation failed because of a concurrent change",
  ),
  CREDIT_ACCOUNT_UPDATE_FORBIDDEN: createMessages(
    "تعديل الحساب الائتماني متاح لمدير النظام الأعلى فقط",
    "Only a super administrator can update a credit account",
  ),
  CREDIT_POLICY_UPDATE_FORBIDDEN: createMessages(
    "تعديل سياسة الدفع الآجل متاح لمدير النظام الأعلى فقط",
    "Only a super administrator can update the credit policy",
  ),
  COMMERCIAL_PROFILE_UPDATE_FORBIDDEN: createMessages(
    "تعديل التصنيف التجاري متاح لمدير النظام الأعلى فقط",
    "Only a super administrator can update the commercial profile",
  ),
  CREDIT_SECTION_GRANT_UPDATE_FORBIDDEN: createMessages(
    "تعديل منحة الائتمان الفردية متاح لمدير النظام الأعلى فقط",
    "Only a super administrator can update an individual credit grant",
  ),
  CREDIT_REQUEST_LEGACY_REQUIRES_RESUBMISSION: createMessages(
    "طلب الائتمان القديم لا يحتوي على بيانات الاعتماد المطلوبة؛ يرجى إعادة تقديم الطلب أو مراجعته إداريًا",
    "This legacy credit request is missing approval data; please resubmit it or have it reviewed by an administrator",
  ),
  CREDIT_COLLECTION_NOT_ALLOWED: createMessages(
    "لا يمكن تسجيل تحصيل لهذه المعاملة الائتمانية بحالتها الحالية",
    "A collection cannot be recorded for this credit transaction in its current state",
  ),
  CREDIT_COLLECTION_ALREADY_SETTLED: createMessages(
    "تمت تسوية المديونية الائتمانية بالكامل بالفعل",
    "The credit debt has already been settled in full",
  ),
  CREDIT_COLLECTION_METHOD_NOT_SUPPORTED: createMessages(
    "طريقة التحصيل غير مدعومة للمديونية الائتمانية",
    "This collection method is not supported for credit debt",
  ),
  CREDIT_COLLECTION_EXCEEDS_REMAINING: createMessages(
    "مبلغ التحصيل يتجاوز المديونية الائتمانية المتبقية",
    "The collection amount exceeds the remaining credit debt",
  ),
  ADVANCE_BALANCE_ACCOUNT_NOT_FOUND: createMessages(
    "حساب الرصيد المقدم غير موجود",
    "Advance balance account not found",
  ),
  PAYMENT_TRANSACTION_NOT_FOUND: createMessages(
    "معاملة الدفع غير موجودة",
    "Payment transaction not found",
  ),
  PAYMENT_TRANSACTION_REQUIRED: createMessages(
    "يجب إرسال مرجع لمعاملة الدفع",
    "A payment transaction reference is required",
  ),
  PAYMENT_BOOKING_LINK_MISSING: createMessages(
    "معاملة الدفع غير مرتبطة بحجز صالح",
    "The payment transaction is not linked to a valid booking",
  ),
  PAYMENT_AMOUNT_INVALID: createMessages(
    "مبلغ الدفع غير صالح",
    "Invalid payment amount",
  ),
  PAYMENT_IDEMPOTENCY_KEY_REQUIRED: createMessages(
    "مفتاح منع التكرار لعملية التحصيل مطلوب",
    "A collection idempotency key is required",
  ),
  BANK_TRANSFER_REFERENCE_REQUIRED: createMessages(
    "مرجع التحويل البنكي مطلوب لإرسال إثبات التحويل",
    "A bank-transfer reference is required to submit the transfer proof",
  ),
  PAYMENT_METHOD_REQUIRED: createMessages(
    "طريقة الدفع غير محددة",
    "Payment method is required",
  ),
  PAYMENT_METHOD_NOT_FOUND: createMessages(
    "طريقة الدفع غير موجودة",
    "Payment method not found",
  ),
  PAYMENT_METHOD_UNAVAILABLE: createMessages(
    "طريقة الدفع غير موجودة أو غير مفعلة",
    "Payment method was not found or is inactive",
  ),
  PAYMENT_METHOD_NOT_AVAILABLE_FOR_BOOKING: createMessages(
    "طريقة الدفع المحددة غير متاحة لهذا الحجز",
    "The selected payment method is unavailable for this booking",
  ),
  PAYMENT_PROVIDER_REQUIRED: createMessages(
    "مزود الدفع غير محدد",
    "Payment provider is required",
  ),
  PAYMENT_PROVIDER_UNAVAILABLE: createMessages(
    "مزود الدفع غير متاح",
    "Payment provider is unavailable",
  ),
  PAYMENT_PROVIDER_UNSUPPORTED: createMessages(
    "مزود الدفع {{provider}} غير مدعوم",
    "Payment provider {{provider}} is not supported",
  ),
  PAYMENT_PROVIDER_OPERATION_UNSUPPORTED: createMessages(
    "مزود الدفع {{provider}} لا يدعم العملية {{operation}}",
    "Payment provider {{provider}} does not support operation {{operation}}",
  ),
  PAYMENT_PROVIDER_METHOD_UNSUPPORTED: createMessages(
    "مزود الدفع لا يدعم طريقة الدفع المحددة",
    "The payment provider does not support the selected payment method",
  ),
  PAYMENT_CONFIGURATION_NOT_FOUND: createMessages(
    "إعداد الدفع غير موجود",
    "Payment configuration not found",
  ),
  PAYMENT_CONFIGURATION_NOT_ONLINE: createMessages(
    "إعداد الدفع المحدد ليس دفعًا إلكترونيًا",
    "The selected payment configuration is not an online payment configuration",
  ),
  BANK_ACCOUNT_NOT_FOUND: createMessages(
    "الحساب البنكي غير موجود",
    "Bank account not found",
  ),
  BANK_ACCOUNT_HAS_ACTIVE_CONFIGURATIONS: createMessages(
    "عطّل إعدادات الدفع المرتبطة بالحساب البنكي أولًا",
    "Disable the bank account's active payment configurations first",
  ),
  BANK_ACCOUNT_DEFAULT_CONFLICT: createMessages(
    "يوجد حساب افتراضي آخر لهذه العملة",
    "Another default bank account already exists for this currency",
  ),
  BANK_ACCOUNT_UNAVAILABLE: createMessages(
    "الحساب البنكي المحدد غير متاح",
    "The selected bank account is unavailable",
  ),
  BANK_ACCOUNTS_UNAVAILABLE: createMessages(
    "لا توجد حسابات بنكية متاحة حاليًا",
    "No bank accounts are currently available",
  ),
  IBAN_ALREADY_USED: createMessages(
    "رقم الآيبان مستخدم مسبقًا",
    "The IBAN is already in use",
  ),
  PAYMENT_PROOF_REQUIRED: createMessages(
    "إيصال التحويل مطلوب",
    "Transfer receipt is required",
  ),
  PAYMENT_REFERENCE_REQUIRED: createMessages(
    "الرقم المرجعي للحوالة مطلوب",
    "Transfer reference is required",
  ),
  PAYMENT_REJECTION_REASON_REQUIRED: createMessages(
    "سبب الرفض مطلوب",
    "A rejection reason is required",
  ),
  NOTIFICATION_NOT_FOUND: createMessages(
    "الإشعار غير موجود",
    "Notification not found",
  ),
  INVALID_NOTIFICATION_USER: createMessages(
    "مستخدم الإشعار غير صالح",
    "Invalid notification user",
  ),
  INVALID_NOTIFICATION_BOOKING: createMessages(
    "حجز الإشعار غير صالح",
    "Invalid notification booking",
  ),
  INVALID_NOTIFICATION_TYPE: createMessages(
    "نوع الإشعار غير صالح",
    "Invalid notification type",
  ),
  INVALID_NOTIFICATION_CHANNEL: createMessages(
    "قناة الإشعار غير صالحة",
    "Invalid notification channel",
  ),
  INVALID_NOTIFICATION_STATUS: createMessages(
    "حالة الإشعار غير صالحة",
    "Invalid notification status",
  ),
  PROGRAM_NOT_FOUND: createMessages(
    "برنامج العمرة غير موجود",
    "Umrah program not found",
  ),
  PROGRAM_NOT_BOOKABLE: createMessages(
    "برنامج العمرة غير متاح للحجز",
    "The Umrah program is not available for booking",
  ),
  INVALID_SEAT_COUNT: createMessages(
    "عدد المقاعد يجب أن يكون رقمًا صحيحًا أكبر من صفر",
    "Seat count must be a positive integer",
  ),
  SERVICE_NOT_FOUND: createMessages("الخدمة غير موجودة", "Service not found"),
  EXTRA_SERVICE_INVENTORY_POLICY_REQUIRED: createMessages(
    "تعذر التحقق من سياسة مخزون الخدمة الإضافية",
    "The Extra Service inventory policy could not be verified",
  ),
  EXTRA_SERVICE_INVENTORY_PERIOD_REQUIRED: createMessages(
    "يجب تحديد فترة خدمة صالحة لحجز الخدمة الإضافية محدودة التوفر",
    "A valid service period is required to book a limited-availability Extra Service",
  ),
  EXTRA_SERVICE_HAS_ACTIVE_DEPENDENCIES: createMessages(
    "لا يمكن حذف الخدمة الإضافية لوجود حجوزات أو مخزون نشط مرتبط بها",
    "The Extra Service cannot be retired while active bookings or inventory depend on it",
  ),
  VEHICLE_RENTAL_NOT_FOUND: createMessages(
    "عرض التأجير غير موجود",
    "Vehicle rental not found",
  ),
  VEHICLE_RENTAL_TRANSPORT_UNAVAILABLE: createMessages(
    "فئة النقل المرتبطة بعرض التأجير غير متاحة",
    "The Transport category linked to this rental is unavailable",
  ),
  VEHICLE_RENTAL_HAS_ACTIVE_DEPENDENCIES: createMessages(
    "لا يمكن حذف عرض التأجير لوجود حجوزات أو مخزون نشط مرتبط به",
    "The vehicle rental cannot be deleted while active dependencies exist",
  ),
  VEHICLE_RENTAL_INVALID_TRANSPORT_CAPACITY: createMessages(
    "سعة فئة النقل المرتبطة بعرض التأجير غير صالحة",
    "The linked Transport capacity is invalid",
  ),
  VEHICLE_RENTAL_INVALID_PASSENGER_COUNT: createMessages(
    "عدد المسافرين لعرض التأجير غير صالح",
    "The passenger count for the vehicle rental is invalid",
  ),
  VEHICLE_RENTAL_INVALID_PERIOD: createMessages(
    "فترة التأجير غير صالحة",
    "The vehicle rental period is invalid",
  ),
  VEHICLE_RENTAL_DURATION_NOT_DETERMINISTIC: createMessages(
    "مدة التأجير لا تمثل عددًا صحيحًا من وحدات نوع التأجير المحدد",
    "The rental duration is not an exact number of the selected rental units",
  ),
  TRANSPORT_NOT_FOUND: createMessages(
    "وسيلة النقل غير موجودة",
    "Transport not found",
  ),
  TRANSPORT_INACTIVE: createMessages(
    "وسيلة النقل غير متاحة حاليًا",
    "Transport is currently unavailable",
  ),
  TRANSPORT_UNAVAILABLE: createMessages(
    "وسيلة النقل غير متاحة خلال الفترة المطلوبة",
    "Transport is unavailable for the requested period",
  ),
  TRANSPORT_RESOURCE_NOT_SELLABLE: createMessages(
    "لا يمكن حجز مورد النقل مباشرة. اختر رحلة أو عرض تأجير مركبة",
    "A transport resource cannot be booked directly. Select a Trip or Vehicle Rental offer",
  ),
  TRANSPORT_HAS_ACTIVE_DEPENDENCIES: createMessages(
    "لا يمكن إيقاف وسيلة النقل لوجود ارتباطات تشغيلية نشطة",
    "Transport cannot be retired while active operational dependencies exist",
  ),
  VISA_NOT_FOUND: createMessages("التأشيرة غير موجودة", "Visa not found"),
  VISA_INACTIVE: createMessages(
    "هذه التأشيرة غير متاحة حاليًا",
    "This visa is currently unavailable",
  ),
  VISA_UNAVAILABLE: createMessages(
    "هذه التأشيرة غير متاحة خلال الفترة المطلوبة",
    "Visa is unavailable for the requested period",
  ),
  VISA_HAS_ACTIVE_DEPENDENCIES: createMessages(
    "لا يمكن إيقاف التأشيرة لوجود حجوزات أو مخزون نشط مرتبط بها",
    "Visa cannot be retired while active bookings or inventory dependencies exist",
  ),
  VISA_TYPE_NOT_FOUND: createMessages(
    "نوع التأشيرة غير موجود",
    "Visa type not found",
  ),
  VISA_TYPE_NOT_AVAILABLE: createMessages(
    "نوع التأشيرة غير متاح",
    "Visa type is unavailable",
  ),
  VISA_TYPE_DUPLICATE: createMessages(
    "نوع التأشيرة موجود مسبقًا",
    "Visa type already exists",
  ),
  VISA_TYPE_HAS_ACTIVE_VISAS: createMessages(
    "لا يمكن إيقاف نوع التأشيرة لوجود تأشيرات نشطة مرتبطة به",
    "Visa type cannot be retired while active visas depend on it",
  ),
  HOTEL_NOT_FOUND: createMessages("الفندق غير موجود", "Hotel not found"),
  ROOM_TYPE_NOT_FOUND: createMessages(
    "نوع الغرفة غير موجود",
    "Room type not found",
  ),
  REQUIRED_FIELDS_MISSING: createMessages(
    "بعض الحقول المطلوبة غير مكتملة",
    "Required fields are missing",
  ),
  PRICING_PERIODS_INVALID: createMessages(
    "فترات التسعير غير صالحة",
    "Pricing periods are invalid",
  ),
  TRIP_INACTIVE: createMessages(
    "هذه الرحلة غير متاحة حاليًا",
    "This trip is currently unavailable",
  ),
  TRIP_UNAVAILABLE: createMessages(
    "الرحلة غير متاحة خلال الفترة المطلوبة",
    "Trip is unavailable for the requested period",
  ),
  BOOKING_DATES_INVALID: createMessages(
    "تواريخ الحجز غير صحيحة",
    "Invalid booking dates",
  ),
  CHECKOUT_BEFORE_CHECKIN: createMessages(
    "تاريخ المغادرة يجب أن يكون بعد تاريخ الوصول",
    "Checkout date must be after check-in date",
  ),
  ROOM_DATES_REQUIRED: createMessages(
    "يجب إدخال تاريخ الوصول والمغادرة لحساب سعر الغرفة",
    "Check-in and check-out are required to calculate room price",
  ),
  ROOM_CAPACITY_UNAVAILABLE: createMessages(
    "المتاح فقط {{available}} من الغرف",
    "Only {{available}} rooms are available",
  ),
  TRANSPORT_CAPACITY_INSUFFICIENT: createMessages(
    "سعة وسيلة النقل لا تكفي عدد المعتمرين",
    "Transport capacity is not enough",
  ),
  INVALID_BOOKING_STATUS: createMessages(
    "حالة الحجز غير صحيحة",
    "Invalid booking status",
  ),
  INVALID_BOOKING_SOURCE: createMessages(
    "مصدر الحجز غير صالح",
    "Invalid booking source",
  ),
  INVALID_SERVICE_TYPE: createMessages(
    "نوع الخدمة غير صالح",
    "Invalid service type",
  ),
  INVALID_CURRENT_BOOKING_STATUS: createMessages(
    "حالة الحجز الحالية غير صحيحة",
    "Current booking status is invalid",
  ),
  INVALID_PAYMENT_STATUS: createMessages(
    "حالة الدفع غير صحيحة",
    "Invalid payment status",
  ),
  BOOKING_STATUS_TRANSITION_INVALID: createMessages(
    "لا يمكن تغيير حالة الحجز من {{from}} إلى {{to}}",
    "Cannot change booking status from {{from}} to {{to}}",
  ),
  BOOKING_CANCELLATION_FORBIDDEN: createMessages(
    "لا يمكن إلغاء هذا الحجز",
    "This booking cannot be cancelled",
  ),
  BOOKING_FULFILLMENT_INCOMPLETE: createMessages(
    "لا يمكن إكمال الحجز قبل اكتمال تنفيذ الخدمة",
    "The booking cannot be completed before service fulfillment is complete",
  ),
  BOOKING_CONCURRENT_CHANGE: createMessages(
    "تغيرت حالة الحجز بواسطة عملية أخرى، يرجى المحاولة مجددًا",
    "The booking state changed concurrently; please retry",
  ),
  INVALID_POSITIVE_INTEGER: createMessages(
    "يجب أن يكون {{field}} رقمًا صحيحًا موجبًا",
    "{{field}} must be a positive integer",
  ),
  INVALID_NON_NEGATIVE_INTEGER: createMessages(
    "يجب ألا يكون {{field}} رقمًا سالبًا",
    "{{field}} must be a non-negative integer",
  ),
  ACCOMMODATION_INVALID_DATES: createMessages(
    "تواريخ الإقامة غير صحيحة",
    "Accommodation dates are invalid",
  ),
  ACCOMMODATION_CAPACITY_EXCEEDED: createMessages(
    "عدد النزلاء يتجاوز سعة الغرف المختارة",
    "The selected rooms cannot accommodate these guests",
  ),
  ACCOMMODATION_NOT_AVAILABLE: createMessages(
    "نوع الغرفة غير متاح للفترة أو العدد المطلوب",
    "The room type is unavailable for the requested stay",
  ),
  ACCOMMODATION_ROOM_TYPE_NOT_FOUND: createMessages(
    "نوع الغرفة المطلوب غير موجود",
    "The requested room type was not found",
  ),
  IDEMPOTENCY_KEY_REQUIRED: createMessages(
    "مفتاح منع التكرار مطلوب",
    "idempotencyKey is required",
  ),
  PHONE_INVALID: createMessages(
    "رقم الجوال يجب أن يتكون من 7 إلى 15 رقمًا دون حروف",
    "Phone number must contain 7 to 15 digits only",
  ),
  HOST_ID_REQUIRED: createMessages(
    "معرف المستضيف مطلوب",
    "Host ID is required",
  ),
  DUPLICATE_HOST: createMessages(
    "يوجد مستضيف مكرر في الحجز",
    "The booking contains a duplicate host",
  ),
  HOST_ALREADY_ADDED: createMessages(
    "لا يمكن إضافة نفس المستضيف أكثر من مرة",
    "The same host cannot be added more than once",
  ),
  TRAVELER_HOST_NOT_FOUND: createMessages(
    "المستضيف المرتبط بالمعتمر غير موجود في الحجز",
    "The host linked to the traveler was not found in the booking",
  ),
  HOST_TRAVELER_LIMIT_EXCEEDED: createMessages(
    "لا يمكن ربط أكثر من 5 معتمرين بالمستضيف الواحد",
    "A host cannot be linked to more than 5 travelers",
  ),
  TRAVELER_PASSPORT_REQUIRED: createMessages(
    "صورة جواز المعتمر رقم {{index}} مطلوبة",
    "Passport image for traveler #{{index}} is required",
  ),
  TRAVELER_PERSONAL_PHOTO_REQUIRED: createMessages(
    "الصورة الشخصية للمسافر رقم {{index}} مطلوبة للتأشيرة",
    "A personal photo for traveler #{{index}} is required for the visa",
  ),
  BOOKING_TRAVELER_REQUIRED: createMessages(
    "يجب إضافة مسافر واحد على الأقل لهذا النوع من الحجوزات",
    "At least one traveler is required for this booking type",
  ),
  HOST_ID_DOCUMENT_REQUIRED: createMessages(
    "صورة هوية أو إقامة المستضيف رقم {{index}} مطلوبة",
    "ID or residence image for host #{{index}} is required",
  ),
  HOST_ADDRESS_DOCUMENT_REQUIRED: createMessages(
    "صورة العنوان الوطني للمستضيف رقم {{index}} مطلوبة",
    "National address image for host #{{index}} is required",
  ),
  DRAFT_STATUS_UPDATE_FORBIDDEN: createMessages(
    "يمكن تحديث مسودات الحجز فقط",
    "Only draft bookings can be updated",
  ),
  PAYMENT_REQUIRED_FOR_HOLD_CONVERSION: createMessages(
    "معاملة الدفع مطلوبة عند التحويل باستخدام حجز مخزون",
    "Payment transaction is required when converting with an inventory hold",
  ),
  INVALID_FILTER_FIELD: createMessages(
    "قيمة {{field}} غير صالحة",
    "Invalid {{field}}",
  ),
  INVALID_DATE: createMessages("التاريخ غير صالح", "Invalid date"),
  INVALID_RECOVERY_CURSOR: createMessages(
    "مؤشر الاسترداد غير صالح",
    "Invalid recovery cursor",
  ),
  INVALID_AUDIT_ACTION: createMessages(
    "إجراء التدقيق غير صالح",
    "Invalid audit action",
  ),
  INVALID_AUDIT_ENTITY: createMessages(
    "كيان التدقيق غير صالح",
    "Invalid audit entity",
  ),
  INVALID_ENTITY_ID: createMessages("معرف الكيان غير صالح", "Invalid entityId"),
  INVALID_USER_ID: createMessages("معرف المستخدم غير صالح", "Invalid user"),
  INVALID_SECURITY_EVENT_TYPE: createMessages(
    "نوع الحدث الأمني غير صالح",
    "Invalid security event type",
  ),
  INVALID_BOOKING_ID: createMessages(
    "معرف الحجز غير صالح",
    "Invalid bookingId",
  ),
  INVALID_PAYMENT_METHOD: createMessages(
    "طريقة الدفع غير صالحة",
    "Invalid paymentMethod",
  ),
  PAYMENT_NOT_BANK_TRANSFER: createMessages(
    "المعاملة ليست تحويلًا بنكيًا",
    "The transaction is not a bank transfer",
  ),
  PAYMENT_APPROVAL_NOT_ALLOWED: createMessages(
    "المعاملة لا تقبل الاعتماد في حالتها الحالية",
    "The transaction cannot be approved in its current status",
  ),
  PAYMENT_REJECTION_NOT_ALLOWED: createMessages(
    "المعاملة لا تقبل الرفض في حالتها الحالية",
    "The transaction cannot be rejected in its current status",
  ),
  PAYMENT_DRAFT_LINK_MISSING: createMessages(
    "المعاملة غير مرتبطة بمسودة حجز",
    "The transaction is not linked to a draft booking",
  ),
  CONVERSION_BOOKING_INVALID: createMessages(
    "لم ينتج عن التحويل حجز صالح",
    "The conversion did not produce a valid booking",
  ),
  PROVIDER_AMOUNT_MISSING: createMessages(
    "مزود الدفع لم يُرجع مبلغًا صالحًا للتحقق",
    "The payment provider did not return a valid amount for verification",
  ),
  PAYMENT_AMOUNT_MISMATCH: createMessages(
    "مبلغ الدفع المؤكد لا يطابق مبلغ المعاملة",
    "The confirmed payment amount does not match the transaction amount",
  ),
  PROVIDER_CURRENCY_MISSING: createMessages(
    "مزود الدفع لم يُرجع عملة للتحقق",
    "The payment provider did not return a currency for verification",
  ),
  PAYMENT_CURRENCY_MISMATCH: createMessages(
    "عملة الدفع المؤكدة لا تطابق عملة المعاملة",
    "The confirmed payment currency does not match the transaction currency",
  ),
  FINANCIAL_EVENT_KEY_REQUIRED: createMessages(
    "مفتاح الحدث المالي مطلوب",
    "Financial event operation key is required",
  ),
  FINANCIAL_EVENT_TYPE_INVALID: createMessages(
    "نوع الحدث المالي غير صالح",
    "Invalid financial event type",
  ),
  PAYMENT_CURRENCY_REQUIRED: createMessages(
    "عملة الدفع مطلوبة",
    "Payment currency is required",
  ),
  FINANCIAL_EVENT_DATE_INVALID: createMessages(
    "وقت الحدث المالي غير صالح",
    "Invalid financial event occurrence time",
  ),
  FINANCIAL_EVIDENCE_SOURCE_INVALID: createMessages(
    "مصدر الدليل المالي غير صالح",
    "Invalid financial evidence source",
  ),
  FINANCIAL_EVENT_IDEMPOTENCY_CONFLICT: createMessages(
    "مفتاح العملية مرتبط بدليل مالي مختلف",
    "The operation key is already linked to different financial evidence",
  ),
  PAYMENT_REFUND_EXCEEDS_CAPTURED: createMessages(
    "مبلغ الاسترداد يتجاوز الرصيد المحصل",
    "Refund amount exceeds the captured balance",
  ),
  PAYMENT_CAPTURE_EXCEEDS_TRANSACTION: createMessages(
    "المبلغ المحصل يتجاوز قيمة معاملة الدفع",
    "Captured amount exceeds the payment transaction amount",
  ),
  PRICING_VALUE_INVALID: createMessages(
    "قيمة {{field}} في التسعير غير صالحة",
    "Invalid pricing value for {{field}}",
  ),
  PRICING_PERCENTAGE_INVALID: createMessages(
    "نسبة التسعير يجب أن تكون بين 0 و100",
    "Pricing percentage must be between 0 and 100",
  ),
  PRICING_DISCOUNT_TYPE_INVALID: createMessages(
    "نوع خصم الإدارة غير صالح",
    "Invalid admin discount type",
  ),
  PRICING_CHARGE_TYPE_INVALID: createMessages(
    "طريقة احتساب السعر غير صالحة",
    "Invalid pricing charge type",
  ),
  PRICING_CURRENCY_UNSUPPORTED: createMessages(
    "عملة التسعير غير مدعومة",
    "Pricing currency is not supported",
  ),
  PRICING_CURRENCY_MISMATCH: createMessages(
    "لا يمكن جمع بنود تسعير بعملات مختلفة",
    "Pricing lines with different currencies cannot be combined",
  ),
  PRICING_DATE_INVALID: createMessages(
    "تاريخ انتهاء الخصم غير صالح",
    "Discount expiry date is invalid",
  ),
  PRICING_LINES_REQUIRED: createMessages(
    "يجب إضافة بند تسعير واحد على الأقل",
    "At least one pricing line is required",
  ),
  PROVIDER_REFERENCE_MISSING: createMessages(
    "مزود الدفع لم يُرجع مرجع المعاملة للتحقق",
    "The payment provider did not return a transaction reference for verification",
  ),
  PAYMENT_REFERENCE_MISMATCH: createMessages(
    "مرجع مزود الدفع لا يطابق مرجع المعاملة",
    "The provider reference does not match the transaction reference",
  ),
  PAYMENT_PROVIDER_LINK_MISSING: createMessages(
    "المعاملة غير مرتبطة بمزود دفع",
    "The transaction is not linked to a payment provider",
  ),
  BOOKING_NOT_CREATED_AFTER_PAYMENT: createMessages(
    "لم يتم إنشاء الحجز بعد تأكيد الدفع",
    "The booking was not created after payment confirmation",
  ),
  PROVIDER_TIMEOUT: createMessages(
    "انتهت مهلة الاتصال بمزود الدفع",
    "The payment provider request timed out",
  ),
  PROVIDER_RESPONSE_READ_FAILED: createMessages(
    "تعذر قراءة استجابة مزود الدفع",
    "Unable to read the payment provider response",
  ),
  PROVIDER_EMPTY_RESPONSE: createMessages(
    "مزود الدفع أعاد استجابة فارغة",
    "The payment provider returned an empty response",
  ),
  HYPERPAY_RESPONSE_INVALID: createMessages(
    "استجابة مزود الدفع غير صالحة. تحقق من عنوان HyperPay وإعدادات البيئة",
    "Invalid payment provider response. Check the HyperPay URL and environment configuration",
  ),
  HYPERPAY_CREDENTIALS_MISSING: createMessages(
    "بيانات اعتماد HyperPay غير معدة",
    "HyperPay credentials are missing",
  ),
  HYPERPAY_BASE_URL_MISSING: createMessages(
    "عنوان HyperPay الأساسي غير معد",
    "HyperPay base URL is missing",
  ),
  HYPERPAY_VERIFICATION_CONFIG_MISSING: createMessages(
    "إعدادات تحقق HyperPay غير مكتملة",
    "HyperPay verification configuration is missing",
  ),
  HYPERPAY_RESOURCE_PATH_INVALID: createMessages(
    "مسار مورد HyperPay غير صالح",
    "HyperPay resourcePath is invalid",
  ),
  HYPERPAY_RESOURCE_ORIGIN_FORBIDDEN: createMessages(
    "مصدر مسار مورد HyperPay غير مسموح",
    "HyperPay resourcePath origin is not allowed",
  ),
  HYPERPAY_CHECKOUT_ID_REQUIRED: createMessages(
    "معرف Checkout الخاص بـHyperPay مطلوب",
    "HyperPay checkoutId is required",
  ),
  HYPERPAY_OPERATION_CONFIG_MISSING: createMessages(
    "إعدادات عملية HyperPay غير مكتملة",
    "HyperPay operation configuration is missing",
  ),
  HYPERPAY_PAYMENT_ID_REQUIRED: createMessages(
    "مرجع دفع HyperPay مطلوب",
    "HyperPay referenced payment ID is required",
  ),
  HYPERPAY_CHECKOUT_FAILED: createMessages(
    "تعذر إنشاء جلسة الدفع لدى HyperPay",
    "Unable to create the HyperPay checkout session",
  ),
  HYPERPAY_VERIFICATION_FAILED: createMessages(
    "تعذر التحقق من عملية الدفع لدى HyperPay",
    "Unable to verify the HyperPay payment",
  ),
  HYPERPAY_OPERATION_FAILED: createMessages(
    "تعذر تنفيذ عملية {{operation}} لدى HyperPay",
    "Unable to perform HyperPay operation {{operation}}",
  ),
  HYPERPAY_ENVIRONMENT_INVALID: createMessages(
    "بيئة HyperPay غير صالحة",
    "HyperPay environment is invalid",
  ),
  HYPERPAY_BASE_URL_INVALID: createMessages(
    "عنوان HyperPay غير صالح",
    "HyperPay base URL is invalid",
  ),
  HYPERPAY_BASE_URL_HTTPS_REQUIRED: createMessages(
    "يجب أن يستخدم عنوان HyperPay اتصال HTTPS آمنًا",
    "HyperPay base URL must use secure HTTPS",
  ),
  HYPERPAY_TEST_ENDPOINT_REQUIRED: createMessages(
    "يجب أن تستخدم بيئة الاختبار نقطة النهاية التجريبية لـ HyperPay",
    "HyperPay TEST environment must use the HyperPay test endpoint",
  ),
  HYPERPAY_LIVE_ENDPOINT_FORBIDDEN: createMessages(
    "لا يمكن استخدام نقطة نهاية الاختبار في بيئة HyperPay الحية",
    "HyperPay TEST endpoint cannot be used in the LIVE environment",
  ),
  HYPERPAY_WEBHOOK_SECRET_INVALID: createMessages(
    "سر Webhook الخاص بـ HyperPay غير صالح",
    "HyperPay webhook secret is invalid",
  ),
  HYPERPAY_WEBHOOK_PAYLOAD_INVALID: createMessages(
    "حمولة Webhook الخاصة بـ HyperPay غير صالحة",
    "HyperPay webhook payload is invalid",
  ),
  HYPERPAY_WEBHOOK_DECRYPTION_FAILED: createMessages(
    "تعذر التحقق من حمولة Webhook الخاصة بـ HyperPay",
    "Unable to verify the HyperPay webhook payload",
  ),
  HYPERPAY_WEBHOOK_HTTPS_REQUIRED: createMessages(
    "يجب أن يصل Webhook الخاص بـ HyperPay عبر HTTPS",
    "HyperPay webhook must be received over HTTPS",
  ),
  HYPERPAY_PROVIDER_MISMATCH: createMessages(
    "مزود الدفع في Webhook لا يطابق المعاملة",
    "Webhook payment provider does not match the transaction",
  ),
  HYPERPAY_ENVIRONMENT_MISMATCH: createMessages(
    "بيئة HyperPay في Webhook لا تطابق إعداد المزود",
    "Webhook HyperPay environment does not match the provider configuration",
  ),
  HYPERPAY_ENTITY_MISMATCH: createMessages(
    "معرف كيان HyperPay في Webhook لا يطابق إعداد المزود",
    "Webhook HyperPay entity ID does not match the provider configuration",
  ),
  HYPERPAY_REFUND_REFERENCE_MISMATCH: createMessages(
    "مرجع استرداد HyperPay لا يطابق العملية المعلقة",
    "HyperPay refund reference does not match the pending operation",
  ),
  HYPERPAY_REFUND_VERIFICATION_UNKNOWN: createMessages(
    "تعذر تأكيد حالة استرداد HyperPay",
    "Unable to confirm the HyperPay refund status",
  ),
  HYPERPAY_WEBHOOK_EVENT_INVALID: createMessages(
    "حدث Webhook الخاص بـ HyperPay غير صالح",
    "HyperPay webhook event is invalid",
  ),
  HYPERPAY_WEBHOOK_REFERENCE_MISSING: createMessages(
    "مرجع معاملة HyperPay مفقود من Webhook",
    "HyperPay transaction reference is missing from the webhook",
  ),
  INVALID_LOOKUP_ID: createMessages(
    "المعرف المرسل غير صالح",
    "The supplied identifier is invalid",
  ),
  PAYMENT_MINIMUM_NOT_MET: createMessages(
    "الحد الأدنى لهذه الطريقة هو {{amount}}",
    "The minimum amount for this method is {{amount}}",
  ),
  PAYMENT_MAXIMUM_EXCEEDED: createMessages(
    "الحد الأعلى لهذه الطريقة هو {{amount}}",
    "The maximum amount for this method is {{amount}}",
  ),
  BANK_ACCOUNT_SELECTION_REQUIRED: createMessages(
    "يرجى اختيار الحساب البنكي",
    "Please select a bank account",
  ),
  PAYMENT_CONFIGURATION_TYPE_UNSUPPORTED: createMessages(
    "نوع إعداد الدفع غير مدعوم",
    "Payment configuration type is not supported",
  ),
  STRIPE_PUBLISHABLE_KEY_MISSING: createMessages(
    "المفتاح العام لـStripe غير معد",
    "Stripe publishable key is not configured",
  ),
  STRIPE_CLIENT_SECRET_MISSING: createMessages(
    "لم يتم استلام مفتاح جلسة Stripe المضمنة",
    "Stripe embedded session client secret was not received",
  ),
  DRAFT_NOT_ACTIVE_FOR_PAYMENT: createMessages(
    "لا يمكن الدفع لمسودة غير نشطة",
    "Payment cannot be initialized for an inactive draft",
  ),
  CHECKOUT_ID_INVALID: createMessages(
    "لم يُرجع مزود الدفع معرف Checkout صالحًا",
    "The payment provider did not return a valid checkout ID",
  ),
  PAYMENT_METHOD_CODE_DUPLICATE: createMessages(
    "كود طريقة الدفع مستخدم مسبقًا",
    "Payment method code is already in use",
  ),
  PROVIDER_REFERENCE_ABSENT: createMessages(
    "معاملة المزود لا تحتوي مرجع المزود",
    "The provider transaction has no provider reference",
  ),
  PAYMENT_PROVIDER_REFERENCE_CONFLICT: createMessages(
    "مرجع المزود الموثق يتعارض مع المرجع المحفوظ",
    "The verified provider reference conflicts with the stored reference",
  ),
  START_DATE_INVALID: createMessages(
    "تاريخ البداية غير صالح",
    "Invalid start date",
  ),
  END_DATE_INVALID: createMessages(
    "تاريخ النهاية غير صالح",
    "Invalid end date",
  ),
  PAYMENT_CAPTURE_NOT_AUTHORIZED: createMessages(
    "لا يمكن تأكيد التحصيل قبل اكتمال تفويض الدفع لدى المزود",
    "Payment cannot be captured before provider authorization is complete",
  ),
  PAYMENT_REFUND_NOT_PAID: createMessages(
    "لا يمكن استرجاع معاملة غير مدفوعة",
    "Only paid transactions can be refunded",
  ),
  PAID_PAYMENT_CANCEL_FORBIDDEN: createMessages(
    "لا يمكن إلغاء معاملة مالية مكتملة؛ استخدم الاسترجاع بدلًا من ذلك",
    "A completed payment cannot be cancelled; issue a refund instead",
  ),
  PAYMENT_RELATION_REQUIRED: createMessages(
    "يجب ربط معاملة الدفع بمسودة أو حجز",
    "A payment transaction must be linked to a draft or booking",
  ),
  PAYMENT_LOOKUP_AMBIGUOUS: createMessages(
    "يجب إرسال معرف بحث واحد فقط",
    "Exactly one lookup identifier must be supplied",
  ),
  PAYMENT_STATUS_TRANSITION_INVALID: createMessages(
    "لا يمكن تغيير حالة المعاملة من {{from}} إلى {{to}}",
    "Cannot change payment status from {{from}} to {{to}}",
  ),
  PAYMENT_CONCURRENT_CHANGE: createMessages(
    "تغيرت حالة معاملة الدفع أثناء تنفيذ العملية؛ يرجى إعادة المحاولة",
    "The payment status changed during processing; please try again",
  ),
  PAYMENT_OPERATION_IN_PROGRESS: createMessages(
    "توجد عملية مالية قيد التنفيذ أو تحتاج إلى تسوية قبل إعادة المحاولة",
    "A financial operation is in progress or requires reconciliation before retrying",
  ),
  PAYMENT_REFUND_CONFIRMATION_INVALID: createMessages(
    "لا يمكن تأكيد الاسترداد من الحالة الحالية",
    "The refund cannot be confirmed from the current state",
  ),
  PAYMENT_BOOKING_CONFLICT: createMessages(
    "معاملة الدفع مرتبطة بحجز آخر",
    "The payment transaction is linked to another booking",
  ),
  PAYMENT_PROOF_NOT_ALLOWED: createMessages(
    "عملية الدفع غير موجودة أو لا تقبل إرسال إثبات",
    "The payment transaction was not found or does not accept proof submission",
  ),
  PAYMENT_PROOF_NOT_BANK_TRANSFER: createMessages(
    "عملية الدفع ليست تحويلًا بنكيًا",
    "The payment transaction is not a bank transfer",
  ),
  STRIPE_SECRET_KEY_MISSING: createMessages(
    "مفتاح Stripe السري غير معد",
    "Stripe secret key is not configured",
  ),
  STRIPE_METHOD_UNSUPPORTED: createMessages(
    "طريقة الدفع {{method}} غير مدعومة حاليًا عبر Stripe",
    "Payment method {{method}} is not currently supported by Stripe",
  ),
  STRIPE_SESSION_SECRET_MISSING: createMessages(
    "لم تُرجع Stripe مفتاح الجلسة المضمنة",
    "Stripe did not return an embedded session client secret",
  ),
  STRIPE_SESSION_DATA_INCOMPLETE: createMessages(
    "بيانات جلسة Stripe المضمنة غير مكتملة",
    "Stripe embedded session data is incomplete",
  ),
  STRIPE_SESSION_ID_REQUIRED: createMessages(
    "معرف جلسة Stripe مطلوب",
    "Stripe session ID is required",
  ),
  STRIPE_PAYMENT_INTENT_MISSING: createMessages(
    "جلسة Stripe لا تحتوي PaymentIntent قابلًا للتحصيل",
    "Stripe session has no capturable PaymentIntent",
  ),
  STRIPE_CAPTURE_STATUS_INVALID: createMessages(
    "لا يمكن تحصيل PaymentIntent في الحالة {{status}}",
    "PaymentIntent cannot be captured in status {{status}}",
  ),
  STRIPE_REFUND_STATUS_INVALID: createMessages(
    "لا يمكن استرجاع PaymentIntent في الحالة {{status}}",
    "PaymentIntent cannot be refunded in status {{status}}",
  ),
  STRIPE_REFUND_FAILED: createMessages(
    "فشل استرجاع Stripe بالحالة {{status}}",
    "Stripe refund failed with status {{status}}",
  ),
  STRIPE_CAPTURED_CANCEL_FORBIDDEN: createMessages(
    "تم تحصيل دفعة Stripe؛ استخدم الاسترجاع بدل الإلغاء",
    "The Stripe payment was captured; issue a refund instead of cancelling",
  ),
  STRIPE_WEBHOOK_SECRET_MISSING: createMessages(
    "Webhook Secret الخاص بـStripe غير معد",
    "Stripe webhook secret is not configured",
  ),
  STRIPE_SIGNATURE_MISSING: createMessages(
    "توقيع Stripe مفقود",
    "Stripe signature is missing",
  ),
  STRIPE_SIGNATURE_INVALID: createMessages(
    "توقيع Stripe غير صالح",
    "Stripe signature is invalid",
  ),
  STRIPE_PROVIDER_UNAVAILABLE: createMessages(
    "مزود Stripe غير متاح",
    "Stripe provider is unavailable",
  ),
  STRIPE_WEBHOOK_REFERENCE_MISSING: createMessages(
    "Stripe Webhook لا يحتوي مرجع المعاملة",
    "Stripe webhook has no transaction reference",
  ),
  STRIPE_PROVIDER_MISMATCH: createMessages(
    "المعاملة لا تخص مزود Stripe المحدد",
    "The transaction does not belong to the selected Stripe provider",
  ),
  PAYMENT_PROVIDER_EVENT_ID_REQUIRED: createMessages(
    "هوية حدث مزود الدفع مطلوبة",
    "The payment provider event identity is required",
  ),
  PROGRAM_CAPACITY_INSUFFICIENT: createMessages(
    "المقاعد المتاحة في هذا البرنامج {{available}} فقط، ولا يمكن حجز {{requested}} معتمر",
    "Only {{available}} seats are available; {{requested}} travelers cannot be booked",
  ),
  PROGRAM_CAPACITY_BELOW_BOOKED: createMessages(
    "لا يمكن خفض سعة البرنامج إلى أقل من عدد المقاعد المحجوزة",
    "Program capacity cannot be reduced below its booked seats",
  ),
  INVALID_UMRAH_PROGRAM_STATUS_TRANSITION: createMessages(
    "لا يمكن تغيير حالة برنامج العمرة بهذا التسلسل",
    "The Umrah program status cannot be changed through this transition",
  ),
  UMRAH_PROGRAM_COMPONENT_UNSUPPORTED: createMessages(
    "تصنيف مكون برنامج العمرة {{category}} غير مدعوم",
    "Umrah program component category {{category}} is unsupported",
  ),
  UMRAH_PROGRAM_COMPONENT_DUPLICATE: createMessages(
    "لا يمكن إضافة أكثر من مكون واحد من النوع {{componentType}}",
    "Only one {{componentType}} component can be added to an Umrah program",
  ),
  DRAFT_BOOKING_CONTEXT_IMMUTABLE: createMessages(
    "لا يمكن تغيير نوع مسودة الباقة الجاهزة",
    "A ready-package draft booking context cannot be changed",
  ),
  UMRAH_PROGRAM_HAS_ACTIVE_DEPENDENCIES: createMessages(
    "لا يمكن حذف البرنامج لوجود حجوزات أو مسودات أو حجوزات مخزون نشطة",
    "The program cannot be retired while active drafts, bookings, or inventory holds exist",
  ),
  PROGRAM_RESERVATION_CONFLICT: createMessages(
    "تعذر حجز المقاعد بسبب تغير السعة أثناء العملية، يرجى المحاولة مرة أخرى",
    "Unable to reserve seats because capacity changed concurrently; please try again",
  ),
  PROGRAM_RELEASE_CONFLICT: createMessages(
    "تعذر إرجاع المقاعد بسبب تغير السعة أثناء العملية، يرجى المحاولة مرة أخرى",
    "Unable to release seats because capacity changed concurrently; please try again",
  ),
  PAYMENT_ALREADY_REFUNDED: createMessages(
    "تم استرجاع هذه العملية مسبقًا",
    "Transaction already refunded",
  ),
  INVALID_PROGRAM_ID: createMessages(
    "معرف البرنامج غير صالح",
    "Invalid programId",
  ),
  NOTIFICATION_NOT_RETRYABLE: createMessages(
    "لا يمكن إعادة محاولة إرسال هذا الإشعار",
    "This notification cannot be retried",
  ),
  PAYMENT_PROVIDER_REQUEST_FAILED: createMessages(
    "تعذر إكمال الطلب لدى مزود الدفع",
    "The payment provider request could not be completed",
  ),
  TRIP_DEPARTURE_DATE_REQUIRED: createMessages(
    "تاريخ ووقت المغادرة مطلوب",
    "Departure date and time are required",
  ),
  TRIP_DEPARTURE_DATE_INVALID: createMessages(
    "تاريخ المغادرة غير صالح",
    "Departure date is invalid",
  ),
  TRIP_ARRIVAL_DATE_INVALID: createMessages(
    "تاريخ الوصول غير صالح",
    "Arrival date is invalid",
  ),
  TRIP_ARRIVAL_BEFORE_DEPARTURE: createMessages(
    "وقت الوصول يجب أن يكون بعد وقت المغادرة",
    "Arrival time must be after departure time",
  ),
  TRIP_SEGMENT_DEPARTURE_INVALID: createMessages(
    "وقت المغادرة غير صالح في المقطع {{index}}",
    "Departure time is invalid in segment {{index}}",
  ),
  TRIP_SEGMENT_ARRIVAL_INVALID: createMessages(
    "وقت الوصول غير صالح في المقطع {{index}}",
    "Arrival time is invalid in segment {{index}}",
  ),
  TRIP_SEGMENT_ARRIVAL_BEFORE_DEPARTURE: createMessages(
    "وقت الوصول يجب أن يكون بعد وقت المغادرة في المقطع {{index}}",
    "Arrival time must be after departure time in segment {{index}}",
  ),
  TRIP_SEGMENT_OVERLAP: createMessages(
    "المقطع {{index}} يبدأ قبل انتهاء المقطع السابق",
    "Segment {{index}} starts before the previous segment ends",
  ),
  TRIP_PROVIDER_REQUIRED: createMessages(
    "مزود الخدمة مطلوب للرحلات القادمة من API",
    "Provider is required for API-sourced trips",
  ),
  TRIP_EXTERNAL_ID_REQUIRED: createMessages(
    "المعرف الخارجي مطلوب للرحلات القادمة من API",
    "External ID is required for API-sourced trips",
  ),
  TRIP_MAIN_DEPARTURE_AFTER_FIRST_SEGMENT: createMessages(
    "وقت المغادرة الرئيسي لا يمكن أن يكون بعد أول مقطع",
    "Main departure time cannot be after the first segment",
  ),
  TRIP_MAIN_ARRIVAL_BEFORE_LAST_SEGMENT: createMessages(
    "وقت الوصول الرئيسي لا يمكن أن يكون قبل آخر مقطع",
    "Main arrival time cannot be before the last segment",
  ),
  TRIP_DEPARTURE_ALREADY_DELETED: createMessages(
    "موعد الرحلة محذوف بالفعل",
    "The trip departure is already deleted",
  ),
  TRIP_DEPARTURE_NOT_DELETED: createMessages(
    "موعد الرحلة غير محذوف",
    "The trip departure is not deleted",
  ),
  FLIGHT_PROVIDER_NOT_CONFIGURED: createMessages(
    "مزود البحث عن الرحلات غير معد",
    "The flight search provider is not configured",
  ),
  FLIGHT_PROVIDER_TIMEOUT_CONFIG_INVALID: createMessages(
    "إعداد مهلة مزود الرحلات غير صالح",
    "The flight provider timeout configuration is invalid",
  ),
  FLIGHT_PROVIDER_AUTH_ERROR: createMessages(
    "تعذر التحقق من بيانات مزود الرحلات",
    "The flight provider credentials could not be authenticated",
  ),
  FLIGHT_PROVIDER_RATE_LIMITED: createMessages(
    "مزود الرحلات مشغول حاليًا، يرجى المحاولة لاحقًا",
    "The flight provider is rate limited; please try again later",
  ),
  FLIGHT_SEARCH_INVALID: createMessages(
    "بيانات البحث عن الرحلات غير مقبولة",
    "The flight search criteria are invalid",
  ),
  FLIGHT_PROVIDER_UNAVAILABLE: createMessages(
    "مزود الرحلات غير متاح حاليًا",
    "The flight provider is currently unavailable",
  ),
  FLIGHT_PROVIDER_TIMEOUT: createMessages(
    "انتهت مهلة الاتصال بمزود الرحلات",
    "The flight provider request timed out",
  ),
  FLIGHT_PROVIDER_UNSUPPORTED: createMessages(
    "مزود الرحلات المحدد غير مدعوم",
    "The selected flight provider is not supported",
  ),
  EXTERNAL_FLIGHT_OFFER_INVALID: createMessages(
    "عرض الرحلة الخارجي غير صالح",
    "The external flight offer is invalid",
  ),
  EXTERNAL_FLIGHT_OFFER_EXPIRED: createMessages(
    "انتهت صلاحية عرض الرحلة؛ يرجى إعادة البحث",
    "The flight offer has expired; please search again",
  ),
  EXTERNAL_FLIGHT_PRICE_CHANGED: createMessages(
    "تغير سعر الرحلة الخارجية؛ يرجى مراجعة السعر الجديد والموافقة عليه",
    "The external flight price changed; review and accept the new price",
  ),
  EXTERNAL_FLIGHT_UNAVAILABLE: createMessages(
    "عرض الرحلة الخارجية لم يعد متاحًا",
    "The external flight offer is no longer available",
  ),
  EXTERNAL_FLIGHT_PASSENGER_COUNT_MISMATCH: createMessages(
    "عدد المسافرين لا يطابق عرض الرحلة",
    "Traveler count does not match the flight offer",
  ),
  EXTERNAL_FLIGHT_PASSENGER_CATEGORY_MISMATCH: createMessages(
    "فئة المسافر لا تطابق عرض الرحلة",
    "Traveler category does not match the flight offer",
  ),
  EXTERNAL_FLIGHT_PASSENGER_NAME_REQUIRED: createMessages(
    "اسم المسافر الأول واسم العائلة مطلوبان للحجز الجوي",
    "Passenger given and family names are required for flight booking",
  ),
  EXTERNAL_FLIGHT_PASSENGER_DOB_REQUIRED: createMessages(
    "تاريخ ميلاد المسافر مطلوب للحجز الجوي",
    "Passenger date of birth is required for flight booking",
  ),
  EXTERNAL_FLIGHT_PASSENGER_GENDER_REQUIRED: createMessages(
    "جنس المسافر مطلوب للحجز الجوي",
    "Passenger gender is required for flight booking",
  ),
  EXTERNAL_FLIGHT_PASSENGER_CONTACT_REQUIRED: createMessages(
    "بريد وهاتف المسافر مطلوبان للحجز الجوي",
    "Passenger email and phone are required for flight booking",
  ),
  EXTERNAL_FLIGHT_PASSENGER_DOCUMENT_REQUIRED: createMessages(
    "بيانات وثيقة سفر المسافر المطلوبة غير مكتملة",
    "Required passenger identity document data is incomplete",
  ),
  EXTERNAL_FLIGHT_INFANT_ADULT_INVALID: createMessages(
    "يجب ربط كل رضيع بمسافر بالغ مختلف",
    "Each infant must be linked to a distinct adult traveler",
  ),
  EXTERNAL_FLIGHT_ORDER_TYPE_INVALID: createMessages(
    "نوع حجز مزود الرحلة غير صالح",
    "External flight order type is invalid",
  ),
  EXTERNAL_FLIGHT_ORDER_PAYMENT_MISMATCH: createMessages(
    "مبلغ أو عملة دفع مزود الرحلة لا تطابق العرض",
    "External flight provider payment does not match the offer",
  ),
  EXTERNAL_FLIGHT_ORDER_PAYMENT_REQUIRED: createMessages(
    "طريقة دفع مزود الرحلة مطلوبة للحجز الفوري",
    "External flight provider payment method is required for an instant order",
  ),
  EXTERNAL_FLIGHT_INSTANT_PAYMENT_REQUIRED: createMessages(
    "هذا العرض يتطلب دفعًا فوريًا لدى مزود الرحلة",
    "This offer requires instant provider payment",
  ),
  EXTERNAL_FLIGHT_SEGMENTS_MISSING: createMessages(
    "عرض الرحلة لا يحتوي مقاطع تشغيلية صالحة",
    "The flight offer has no valid operational segments",
  ),
  EXTERNAL_FLIGHT_IMPORT_CONFLICT: createMessages(
    "تم استيراد العرض بالتزامن؛ يرجى تحديث القائمة",
    "The offer was imported concurrently; please refresh the list",
  ),
  EXTERNAL_FLIGHT_ORDER_FAILED: createMessages(
    "تعذر إتمام حجز الرحلة لدى المزود",
    "The external flight order could not be completed",
  ),
  EXTERNAL_FLIGHT_ORDER_CREATION_FAILED: createMessages(
    "فشل مزود الرحلة في إنشاء الحجز",
    "The flight provider failed to create the order",
  ),
  EXTERNAL_FLIGHT_PASSPORT_EXPIRES_BEFORE_TRAVEL: createMessages(
    "يجب أن يبقى جواز السفر صالحًا حتى نهاية الرحلة",
    "The passport must remain valid through the end of the trip",
  ),
  EXTERNAL_FLIGHT_PASSENGER_TYPE_MISMATCH: createMessages(
    "تاريخ الميلاد لا يتوافق مع نوع الراكب المحدد في عرض الرحلة. الرضيع أقل من سنتين، والطفل من سنتين إلى أقل من 12 سنة، والبالغ 12 سنة فأكثر في تاريخ السفر",
    "Birth date does not match the passenger type selected in the flight offer. An infant is under 2, a child is at least 2 and under 12, and an adult is 12 or older on the travel date",
  ),
  INVALID_WEBHOOK_SIGNATURE: createMessages(
    "توقيع إشعار مزود الرحلة غير صالح",
    "The flight provider webhook signature is invalid",
  ),
  INVALID_WEBHOOK_PAYLOAD: createMessages(
    "محتوى إشعار مزود الرحلة غير صالح",
    "The flight provider webhook payload is invalid",
  ),
  INVALID_FULFILLMENT_STATUS: createMessages(
    "حالة تنفيذ الخدمة غير صالحة",
    "The service fulfillment status is invalid",
  ),
  INVALID_FULFILLMENT_SERVICE_TYPE: createMessages(
    "نوع خدمة التنفيذ غير صالح",
    "The fulfillment service type is invalid",
  ),
  INVALID_DOCUMENT_TYPE: createMessages(
    "نوع المستند غير صالح",
    "Invalid document type",
  ),
  INVALID_FILE_CONTENT: createMessages(
    "محتوى الملف لا يطابق نوعًا مسموحًا",
    "File content does not match an allowed type",
  ),
  INVALID_DRAFT_DOCUMENT_REFERENCE: createMessages(
    "مرجع المستند لا يخص هذه المسودة",
    "The document reference does not belong to this draft",
  ),
  DUPLICATE_TRAVELER_DOCUMENT: createMessages(
    "لا يمكن تكرار هوية المسافر داخل الحجز",
    "A traveler document identity cannot be duplicated within the booking",
  ),
  DRAFT_RESPONSIBLE_ADULT_INVALID: createMessages(
    "يجب ربط الرضيع بمسافر بالغ موجود في نفس الحجز",
    "The infant must be linked to an adult traveler in the same booking",
  ),
  INVALID_FULFILLMENT_STEP: createMessages(
    "خطوة تنفيذ الخدمة غير صالحة لهذا النوع من الحجوزات",
    "The fulfillment step is invalid for this booking type",
  ),
  INVALID_FULFILLMENT_TRANSITION: createMessages(
    "لا يمكن تجاوز خطوات تنفيذ الخدمة بالترتيب الحالي",
    "Fulfillment steps cannot be skipped in the current sequence",
  ),
  FULFILLMENT_PAYMENT_REQUIRED: createMessages(
    "يجب اكتمال الدفع قبل متابعة تنفيذ الخدمة",
    "Payment must be completed before service fulfillment can continue",
  ),
  FULFILLMENT_ACTION_REASON_REQUIRED: createMessages(
    "يرجى توضيح الإجراء المطلوب من العميل",
    "Describe the action required from the customer",
  ),
  FULFILLMENT_TERMINAL: createMessages(
    "لا يمكن تعديل تنفيذ خدمة منتهية أو ملغاة أو فاشلة",
    "A completed, cancelled, or failed fulfillment cannot be changed",
  ),
  FULFILLMENT_BOOKING_TERMINAL: createMessages(
    "لا يمكن تعديل تنفيذ خدمة لحجز منتهٍ أو ملغى",
    "Fulfillment cannot change for a completed or cancelled booking",
  ),
  FULFILLMENT_CONCURRENT_CHANGE: createMessages(
    "تم تحديث تنفيذ الخدمة بواسطة مستخدم آخر؛ يرجى إعادة تحميل الصفحة",
    "Fulfillment was updated by another user; reload the page",
  ),
  FULFILLMENT_ACTION_NOT_REQUIRED: createMessages(
    "هذا الحجز لا ينتظر إجراءً من العميل",
    "This booking is not waiting for customer action",
  ),
  FULFILLMENT_ACTION_RESPONSE_REQUIRED: createMessages(
    "يرجى إضافة ملاحظة أو إرفاق مستند واحد على الأقل",
    "Add a note or attach at least one document",
  ),
  INVALID_SERVICE_DOCUMENT_TYPE: createMessages(
    "نوع مستند الخدمة غير صالح",
    "Invalid service document type",
  ),
  INVALID_DOCUMENT_DELIVERY_CHANNEL: createMessages(
    "قناة إرسال المستند غير صالحة",
    "Invalid document delivery channel",
  ),
  SERVICE_DOCUMENT_NOT_FOUND: createMessages(
    "مستند الخدمة غير موجود",
    "Service document not found",
  ),
  ARABIC_TEXT_REQUIRED: createMessages(
    "يرجى إدخال النص باللغة العربية",
    "Please enter this text in Arabic",
  ),
  ENGLISH_TEXT_REQUIRED: createMessages(
    "يرجى إدخال النص باللغة الإنجليزية",
    "Please enter this text in English",
  ),
  TRIP_TRANSPORT_CAPACITY_EXCEEDED: createMessages(
    "سعة وسيلة النقل المختارة {{transportCapacity}} راكبًا، بينما سعة المغادرة المطلوبة {{passengersCount}}. اختر وسيلة نقل بسعة أكبر أو خفّض عدد الركاب",
    "The selected transport capacity is {{transportCapacity}}, while the departure requires {{passengersCount}} seats. Select a larger transport or reduce the passenger count",
  ),
  TRIP_TRANSPORT_TYPE_INCOMPATIBLE: createMessages(
    "نوع وسيلة النقل {{vehicleType}} لا يتوافق مع نوع الرحلة {{tripType}}",
    "Transport type {{vehicleType}} is not compatible with trip type {{tripType}}",
  ),
  TRANSPORT_CAPACITY_BELOW_FUTURE_TRIPS: createMessages(
    "لا يمكن خفض السعة إلى {{transportCapacity}} لوجود مغادرة مستقبلية تحتاج {{requiredCapacity}} مقعدًا",
    "Capacity cannot be reduced to {{transportCapacity}} because a future departure requires {{requiredCapacity}} seats",
  ),
  PRICE_CHANGED: createMessages(
    "تغير السعر؛ يرجى مراجعة السعر الجديد قبل متابعة الدفع",
    "The price changed; review the new quote before continuing payment",
  ),
  DRAFT_CONCURRENT_UPDATE: createMessages(
    "تغيرت المسودة أثناء معالجة الطلب؛ يرجى تحديث الصفحة والتحقق من حالة الدفع قبل المحاولة مجددًا.",
    "The draft changed while the request was processing. Refresh and check the payment status before trying again.",
  ),
  DRAFT_PAYMENT_IN_PROGRESS: createMessages(
    "يوجد طلب دفع قيد المعالجة أو المراجعة لهذه المسودة. لتغيير الكوبون أو تفاصيل الحجز، تواصل مع الإدارة لمعالجة الطلب الحالي أولاً.",
    "A payment request for this draft is being processed or reviewed. Contact an administrator to resolve it before changing the coupon or booking details.",
  ),
  PRICING_PRODUCT_TYPE_UNSUPPORTED: createMessages(
    "نوع المنتج غير مدعوم في التسعير",
    "The product type is not supported for pricing",
  ),
  DRAFT_DUPLICATE_EXTRA_SERVICE: createMessages(
    "لا يمكن إضافة الخدمة الإضافية نفسها أكثر من مرة",
    "The same extra service cannot be added more than once",
  ),
  DRAFT_UNSUPPORTED_COMBINATION: createMessages(
    "لا يمكن جمع هذه الخدمات في حجز واحد حاليًا",
    "These services cannot currently be combined in one booking",
  ),
  PRICING_PRODUCT_UNAVAILABLE: createMessages(
    "المنتج غير متاح أو غير نشط",
    "The product is unavailable or inactive",
  ),
  COUPON_INVALID: createMessages(
    "رمز الكوبون غير صالح",
    "The coupon code is invalid",
  ),
  COUPON_NOT_FOUND: createMessages("الكوبون غير موجود", "Coupon not found"),
  COUPON_NOT_STARTED: createMessages(
    "لم تبدأ صلاحية الكوبون بعد",
    "The coupon is not active yet",
  ),
  COUPON_EXPIRED: createMessages(
    "انتهت صلاحية الكوبون",
    "The coupon has expired",
  ),
  COUPON_USAGE_LIMIT_REACHED: createMessages(
    "تم بلوغ حد استخدام الكوبون",
    "The coupon usage limit has been reached",
  ),
  COUPON_CUSTOMER_LIMIT_REACHED: createMessages(
    "تم بلوغ حد استخدام هذا الكوبون للعميل",
    "The customer coupon usage limit has been reached",
  ),
  COUPON_MINIMUM_AMOUNT_NOT_MET: createMessages(
    "قيمة الحجز أقل من الحد الأدنى للكوبون",
    "The booking amount is below the coupon minimum",
  ),
  COUPON_NOT_APPLICABLE: createMessages(
    "الكوبون غير متاح للمنتجات أو الخدمة المحددة",
    "The coupon is not applicable to the selected products or service",
  ),
  COUPON_CURRENCY_REQUIRED: createMessages(
    "عملة الكوبون ذي المبلغ الثابت مطلوبة",
    "A currency is required for a fixed-amount coupon",
  ),
  COUPON_CURRENCY_MISMATCH: createMessages(
    "عملة الكوبون لا تطابق عملة الحجز",
    "The coupon currency does not match the booking currency",
  ),
  COUPON_ZERO_TOTAL_NOT_SUPPORTED: createMessages(
    "لا يمكن أن يخفض الكوبون المبلغ المستحق إلى صفر",
    "A coupon cannot reduce the payable total to zero",
  ),
  COUPON_TARGET_INVALID: createMessages(
    "أحد المنتجات المستهدفة غير صالح أو غير متاح للكوبونات",
    "A targeted product is invalid or unavailable for coupons",
  ),
  COUPON_CLAIM_UNAVAILABLE: createMessages(
    "لم تعد سعة استخدام الكوبون متاحة",
    "Coupon usage capacity is no longer available",
  ),
  COUPON_CLAIM_INVALID: createMessages(
    "حجز استخدام الكوبون غير صالح لهذه المعاملة",
    "The coupon claim is invalid for this payment",
  ),
  COUPON_CLAIM_OWNERSHIP_MISMATCH: createMessages(
    "حجز الكوبون لا يخص هذه المسودة أو العميل",
    "The coupon claim does not belong to this draft or customer",
  ),
  COUPON_CLAIM_RELEASED: createMessages(
    "تم تحرير حجز استخدام الكوبون لهذه المعاملة",
    "The coupon claim for this payment was released",
  ),
  OFFICIAL_LETTER_NOT_FOUND: createMessages(
    "الخطاب الرسمي غير موجود",
    "Official letter not found",
  ),
  OFFICIAL_LETTER_IMMUTABLE: createMessages(
    "لا يمكن تعديل محتوى خطاب صادر أو ملغى",
    "Issued or void official letter content is immutable",
  ),
  OFFICIAL_LETTER_ISSUANCE_IN_PROGRESS: createMessages(
    "إصدار الخطاب قيد التنفيذ",
    "Official letter issuance is in progress",
  ),
  OFFICIAL_LETTER_ARCHIVE_NOT_ALLOWED: createMessages(
    "يمكن أرشفة الخطابات الصادرة أو الملغاة فقط",
    "Only issued or void letters can be archived",
  ),
  OFFICIAL_LETTER_VOID_NOT_ALLOWED: createMessages(
    "يمكن إلغاء خطاب صادر فقط",
    "Only an issued official letter can be voided",
  ),
  OFFICIAL_LETTER_SEQUENCE_YEAR_INVALID: createMessages(
    "سنة تسلسل الخطاب غير صالحة",
    "Official letter sequence year is invalid",
  ),
  OFFICIAL_LETTER_SEQUENCE_INVALID: createMessages(
    "تسلسل الخطاب غير صالح",
    "Official letter sequence is invalid",
  ),
  OFFICIAL_LETTER_ISSUER_REQUIRED: createMessages(
    "يجب إكمال اسم الشركة في إعدادات هوية المستند قبل إصدار الخطاب",
    "Complete the company name in Document Branding before issuing the letter",
  ),
  OFFICIAL_LETTER_PREVIEW_NOT_ALLOWED: createMessages(
    "المعاينة متاحة لمسودة الخطاب فقط",
    "Only a draft official letter can be previewed",
  ),
  OFFICIAL_LETTER_DOWNLOAD_NOT_ALLOWED: createMessages(
    "لا يتوفر مستند نهائي لهذه المسودة",
    "No final document is available for this draft",
  ),
  OFFICIAL_LETTER_DOCUMENT_MISSING: createMessages(
    "ملف الخطاب الرسمي غير موجود في التخزين الخاص",
    "The stored official letter document is missing",
  ),
  OFFICIAL_LETTER_FINALIZATION_FAILED: createMessages(
    "تعذر إكمال إصدار الخطاب الرسمي",
    "Official letter finalization could not be completed",
  ),
  INVALID_SERVICE_DOCUMENT_STORAGE_NAME: createMessages(
    "اسم ملف مستند الخدمة غير صالح",
    "The service document storage name is invalid",
  ),
  UNSAFE_SERVICE_DOCUMENT_STORAGE: createMessages(
    "ملف مستند الخدمة غير آمن للاستخدام",
    "The service document file is not safe to use",
  ),
  SERVICE_DOCUMENT_STORAGE_NOT_CONFIGURED: createMessages(
    "لم تُعتمد بيئة تخزين مستندات الخدمة للإصلاح الآمن",
    "Service-document storage is not approved for safe repair",
  ),
  SERVICE_DOCUMENT_STORAGE_UNAVAILABLE: createMessages(
    "مسار تخزين مستندات الخدمة غير متاح لهذه العملية",
    "The service-document storage path is unavailable to this process",
  ),
  CONFIRMATION_REPAIR_REASON_REQUIRED: createMessages(
    "سبب إصلاح ملف تأكيد الحجز مطلوب",
    "A booking confirmation file repair reason is required",
  ),
  CONFIRMATION_REPAIR_REASON_TOO_LONG: createMessages(
    "سبب إصلاح ملف تأكيد الحجز طويل جدًا",
    "The booking confirmation file repair reason is too long",
  ),
  CONFIRMATION_REPAIR_BRANDING_ACKNOWLEDGEMENT_REQUIRED: createMessages(
    "يلزم تأكيد استخدام هوية المستند الحالية لإعادة الإصدار",
    "Confirmation that current Document Branding will be used is required",
  ),
  CONFIRMATION_FILE_ALREADY_EXISTS: createMessages(
    "ملف تأكيد الحجز موجود بالفعل؛ لا يلزم إصلاحه",
    "The booking confirmation file already exists; repair is not needed",
  ),
  CONFIRMATION_REPAIR_IN_PROGRESS: createMessages(
    "توجد عملية إصلاح نشطة لملف تأكيد الحجز",
    "A booking confirmation file repair is already in progress",
  ),
  CONFIRMATION_REPAIR_CLAIM_CHANGED: createMessages(
    "تغيرت عملية إصلاح الملف؛ أعد تحميل البيانات قبل المحاولة",
    "The confirmation repair claim changed; reload before retrying",
  ),
  CONFIRMATION_REPAIR_CLAIM_LOST: createMessages(
    "فقدت عملية إصلاح الملف حق تحديث المستند؛ لم تُستبدل النسخة الحالية",
    "The confirmation repair lost its update claim; the current document was not replaced",
  ),
  BOOKING_CONFIRMATION_NOT_AVAILABLE: createMessages(
    "لا يتوفر مستند تأكيد قبل تأكيد الحجز رسميًا",
    "A confirmation document is available only after the booking is confirmed",
  ),
  CONFIRMATION_DOCUMENT_NOT_AVAILABLE: createMessages(
    "سجل مستند تأكيد الحجز غير متاح للإصلاح",
    "The booking confirmation document record is not available for repair",
  ),
  BOOKING_CONFIRMATION_GENERATION_FAILED: createMessages(
    "تعذر إنشاء ملف تأكيد الحجز البديل",
    "The replacement booking confirmation file could not be generated",
  ),
  BOOKING_CONFIRMATION_REGISTRATION_FAILED: createMessages(
    "تعذر تسجيل ملف تأكيد الحجز",
    "The booking confirmation file could not be registered",
  ),
  BOOKING_CONFIRMATION_GENERATION_CLAIM_LOST: createMessages(
    "فقدت عملية إنشاء ملف تأكيد الحجز حق تسجيل النتيجة؛ لم يتم إنشاء مستند إضافي",
    "The booking confirmation generation lost its claim; no additional document was registered",
  ),
  BOOKING_CONFIRMATION_BRANDING_SNAPSHOT_MISSING: createMessages(
    "لا يمكن إنشاء تأكيد الحجز تلقائيًا لأن نسخة هوية المستند التاريخية غير متوفرة",
    "The booking confirmation cannot be generated automatically because its historical Branding snapshot is unavailable",
  ),
  CONFIRMATION_EMAIL_RESEND_ACKNOWLEDGEMENT_REQUIRED: createMessages(
    "قد يكون بريد تأكيد الحجز قد وصل بالفعل؛ يلزم تأكيد إداري صريح قبل إعادة إرساله",
    "The confirmation email may already have been delivered; explicit administrative acknowledgement is required before resending",
  ),
  FORBIDDEN: createMessages(
    "غير مصرح بتنفيذ هذه العملية",
    "You are not authorized to perform this operation",
  ),
});

export const translateError = (code, language = "ar", params = {}) => {
  const messages = ERROR_MESSAGES[code];
  if (!messages) return code;

  let message = messages[language] || messages.ar || code;

  Object.entries(params).forEach(([key, value]) => {
    message = message.split(`{{${key}}}`).join(String(value));
  });

  return message;
};
