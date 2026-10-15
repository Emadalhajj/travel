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
import React, { useRef } from "react";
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
  const { i18n } = useTranslation();

  const isArabic = i18n.language === "ar";

  const handleSubmit = () => {
    formRef.current?.submit();
  };

  return (
    <Modal
      show={show}
      onHide={onHide}
      size="xl"
      centered
      scrollable
      fullscreen="sm-down"
      backdrop="static"
      dir={isArabic ? "rtl" : "ltr"}
    >
      <Modal.Header closeButton className="bg-light border-bottom py-3">
        <Modal.Title className="fw-bold fs-5">
          {isArabic ? titleAr : titleEn}
        </Modal.Title>
      </Modal.Header>

      <Modal.Body>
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

      <Modal.Footer className="bg-light border-top py-3 px-4">
        <div className="d-flex gap-3">
          <ActionButton
            action="close"
            onClick={onHide}
            disabled={loading}
            showLabel
            //  label={isArabic ? "إلغاء" : "Cancel"}
          />
          {!hideSaveAction && (
            <ActionButton
              action="save"
              onClick={handleSubmit}
              disabled={loading}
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
