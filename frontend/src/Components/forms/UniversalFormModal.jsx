/*
إدارة المودال -- ج
عبارة عن ازار او غلاف للفورم العام 
Wrapper 
الاستخدام يكون 
<UniversalFormModal

  show={showModal}

  onHide={() =>
    setShowModal(false)
  }

  onSave={handleSave}

  config={hotelConfig}

  initialData={hotel}

  errors={errors}

  loading={loading}

/>

/*
=========================================================
UniversalFormModal.jsx
=========================================================

Wrapper خاص بعرض الفورم داخل Modal

المسؤوليات:
---------------------------------------------------------
1- عرض Modal فقط
2- تمرير البيانات إلى UniversalForm
3- تخصيص الأزرار الخاصة بالمودال
4- التحكم بالإغلاق
5- الحفاظ على فصل المنطق عن الشكل

مهم:
---------------------------------------------------------
لا يحتوي أي منطق خاص بالفورم.
كل المنطق داخل UniversalForm.

=========================================================
*/
import React, { useId, useRef } from "react";
import { Modal } from "react-bootstrap";
import ActionButton from "../common/buttons/ActionButton";
import { useTranslation } from "react-i18next";

import UniversalForm from "./UniversalForm";

export default function UniversalFormModal({
  show,
  onHide,

  onSave,
  config,
  initialData,
  errors,
  loading = false,
  onFormStateChange,
  afterFormContent,
  hideSaveAction = false,

  titleAr = "إضافة",
  titleEn = "Create",
}) {
  const formRef = useRef();
  const titleId = useId();
  const { i18n } = useTranslation();

  const isArabic = i18n.language === "ar";

  const handleSubmit = () => {
    formRef.current?.submit();
  };

  const handleHide = () => {
    if (!loading) {
      onHide?.();
    }
  };

  return (
    <Modal
      show={show}
      onHide={handleHide}
      size="xl"
      centered
      scrollable
      fullscreen="sm-down"
      backdrop="static"
      dir={isArabic ? "rtl" : "ltr"}
      keyboard={!loading}
      restoreFocus
      autoFocus
      aria-labelledby={titleId}
      contentClassName="overflow-hidden !rounded-app-lg border-0 bg-surface shadow-app-lg"
    >
      <Modal.Header closeButton className="items-center border-b border-line bg-surface px-app-4 py-app-3 md:px-app-6">
        <Modal.Title as="h2" id={titleId} className="text-lg font-bold leading-heading text-content">
          {isArabic ? titleAr : titleEn}
        </Modal.Title>
      </Modal.Header>

      <Modal.Body className="bg-surface p-app-4 md:p-app-6">
        <UniversalForm
          ref={formRef}
          show={show}
          config={config}
          initialData={initialData}
          onSave={onSave}
          errors={errors}
          loading={loading}
          onFormStateChange={onFormStateChange}
        />

        {afterFormContent}
      </Modal.Body>

      <Modal.Footer className="flex flex-wrap justify-end gap-app-2 border-t border-line bg-surface-muted px-app-4 py-app-3 md:px-app-6">
        <div className="flex flex-wrap items-center justify-end gap-app-2">
          <ActionButton
            action="close"
            onClick={handleHide}
            disabled={loading}
            showLabel
            //  label={isArabic ? "إلغاء" : "Cancel"}
          />
          {!hideSaveAction && (
            <ActionButton
              action="save"
              onClick={handleSubmit}
              loading={loading}
              showLabel
              label={
                loading ? (isArabic ? "جاري الحفظ..." : "Saving...") : undefined
              }
            />
          )}
        </div>
      </Modal.Footer>
    </Modal>
  );
}
