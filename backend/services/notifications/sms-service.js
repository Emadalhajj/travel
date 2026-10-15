// services/notifications/sms-service.js

/*
=====================================================
SMS Service
=====================================================

هذا الملف مسؤول عن إرسال SMS.

لاحقاً يمكن ربطه مع:
-----------------------------------------------------
- Twilio
- Unifonic
- SMSA
- أي مزود محلي
=====================================================
*/

export const sendSMS = async ({
  to,
  message,
}) => {
  void to;
  void message;

  const error = new Error("SMS provider is not configured");
  error.code = "SMS_PROVIDER_NOT_CONFIGURED";
  throw error;
};
