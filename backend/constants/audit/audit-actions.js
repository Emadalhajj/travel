// constants/audit/audit-actions.js

/*
=====================================================
Audit Actions Constants
=====================================================

هذا الملف يحتوي على أنواع العمليات التي يتم تسجيلها
داخل سجل التدقيق Audit Log.

الهدف:
-----------------------------------------------------
توحيد أسماء العمليات بدل كتابتها يدويًا في أكثر من ملف.
=====================================================
*/

export const AUDIT_ACTIONS = {
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  RESTORE: "restore",
  STATUS_CHANGE: "status_change",
  PAYMENT_STATUS_CHANGE: "payment_status_change",
  BANK_TRANSFER_APPROVE: "bank_transfer_approve",
  BANK_TRANSFER_REJECT: "bank_transfer_reject",
  CREDIT_ACCOUNT_UPDATED: "credit_account_updated",
  CREDIT_POLICY_UPDATED: "credit_policy_updated",
  COMMERCIAL_PROFILE_UPDATED: "commercial_profile_updated",
  CREDIT_SECTION_GRANT_UPDATED: "credit_section_grant_updated",
  CREDIT_REQUEST_APPROVED: "credit_request_approved",
  CREDIT_REQUEST_REJECTED: "credit_request_rejected",
  CREDIT_COLLECTION_RECORDED: "credit_collection_recorded",
  CREDIT_CANCELLATION_SETTLED: "credit_cancellation_settled",
  CREDIT_CANCELLATION_REFUND_CONFIRMED: "credit_cancellation_refund_confirmed",
  CREDIT_LIMIT_MODE_UPDATED: "credit_limit_mode_updated",
  CAPTURE: "capture",
  REFUND: "refund",
  FINANCIAL_EVIDENCE_MIGRATION: "financial_evidence_migration",
  FINANCIAL_RECONCILIATION_VIEWED: "financial_reconciliation_viewed",
  PROVIDER_VERIFICATION_STARTED: "provider_verification_started",
  PROVIDER_VERIFICATION_OBSERVED: "provider_verification_observed",
  CANCEL: "cancel",
  LOGIN: "login",
  LOGOUT: "logout",
  USER_CREATED_BY_ADMIN: "user_created_by_admin",
  USER_ROLE_CHANGED: "user_role_changed",
  USER_STATUS_CHANGED: "user_status_changed",
  USER_PASSWORD_RESET_BY_ADMIN: "user_password_reset_by_admin",
  TERMS_ACCEPTED: "terms_accepted",
  TERMS_REACCEPTED: "terms_reaccepted",
  COMPONENT_FULFILLMENT_UPDATED: "component_fulfillment_updated",
  CANCELLATION_COST_EVIDENCE_RECORDED: "cancellation_cost_evidence_recorded",
  CANCELLATION_COST_EVIDENCE_CONFIRMED: "cancellation_cost_evidence_confirmed",
  CANCELLATION_REQUESTED: "cancellation_requested",
  CANCELLATION_POLICY_CALCULATED: "cancellation_policy_calculated",
  NO_SHOW_RECORDED: "no_show_recorded",
  CANCELLATION_APPROVED: "cancellation_approved",
  CANCELLATION_REJECTED: "cancellation_rejected",
  REFUND_ENTITLEMENT_CONFIRMED: "refund_entitlement_confirmed",
  CANCELLATION_SETTLED: "cancellation_settled",
  TRAVELER_DOCUMENT_UPLOADED: "traveler_document_uploaded",
  TRAVELER_DOCUMENT_REPLACED: "traveler_document_replaced",
  TRAVELER_DOCUMENT_DELETED: "traveler_document_deleted",
  OFFICIAL_LETTER_DRAFT_CREATED: "official_letter_draft_created",
  OFFICIAL_LETTER_DRAFT_UPDATED: "official_letter_draft_updated",
  OFFICIAL_LETTER_DRAFT_DELETED: "official_letter_draft_deleted",
  OFFICIAL_LETTER_ISSUED: "official_letter_issued",
  OFFICIAL_LETTER_VOIDED: "official_letter_voided",
  OFFICIAL_LETTER_ARCHIVED: "official_letter_archived",
  OFFICIAL_LETTER_UNARCHIVED: "official_letter_unarchived",
  GENERATE_PDF: "generate_pdf",
};

export const AUDIT_ACTIONS_LIST = Object.values(AUDIT_ACTIONS);
