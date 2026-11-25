/*
=========================================================
UniversalFormPage.jsx
=========================================================

Wrapper لعرض الفورم داخل صفحة مستقلة

المسؤوليات:
---------------------------------------------------------
1- Layout الصفحة
2- العنوان
3- breadcrumbs مستقبلاً
4- actions خاصة بالصفحة
5- تمرير البيانات إلى UniversalForm

مهم:
---------------------------------------------------------
لا يحتوي منطق الفورم.
كل المنطق داخل UniversalForm.

=========================================================
*/

import React, { forwardRef, useImperativeHandle, useRef } from "react";

import { Container, Card } from "react-bootstrap";

import ActionButton from "../common/buttons/ActionButton";

import { useTranslation } from "react-i18next";

/*
=========================================================
Universal Form
=========================================================
*/

import UniversalForm from "./UniversalForm";

/*
=========================================================
Component
=========================================================
*/

const UniversalFormPage = forwardRef(function UniversalFormPage(
  {
    /*
  =========================================================
  Page Data
  =========================================================
  */

    titleAr = "إضافة",

    titleEn = "Create",

    /*
  =========================================================
  Form
  =========================================================
  */

    config,

    initialData,

    onSave,

    errors,

    loading,
    saveLabel,
    savingLabel,

    /*
  =========================================================
  Optional
  =========================================================
  */

    onCancel,

    onFormStateChange,

    children,
  },
  ref,
) {
  //============ re
  const formRef = useRef();

  useImperativeHandle(ref, () => ({
    getValues: () => formRef.current?.getValues?.() || {},
    getPayload: () =>
      formRef.current?.getPayload?.() || {
        formState: {},
        imageState: {},
      },
    submit: () => formRef.current?.submit?.(),
  }));

  /*
  =========================================================
  Language
  =========================================================
  */

  const { i18n } = useTranslation();

  const isArabic = i18n.language === "ar";

  /*
  =========================================================
  Render
  =========================================================
  */

  return (
    <Container fluid className="py-4">
      <Card className="shadow-sm border-0 rounded-4">
        {/* =========================================
            Header
        ========================================= */}

        <Card.Header className="bg-white border-bottom py-3">
          <h4 className="mb-0 fw-bold">{isArabic ? titleAr : titleEn}</h4>
        </Card.Header>

        {/* =========================================
            Body
        ========================================= */}

        <Card.Body>
          <UniversalForm
            ref={formRef}
            config={config}
            initialData={initialData}
            errors={errors}
            loading={loading}
            onSave={onSave}
            onFormStateChange={onFormStateChange}
          />

          {children}
        </Card.Body>

        {/* =========================================
            Footer
        ========================================= */}

        <Card.Footer className="bg-light border-top py-3">
          <div className="d-flex flex-wrap gap-2">
            {onCancel && (
              <ActionButton
                action="cancel"
                onClick={onCancel}
                disabled={loading}
                showLabel
              />
            )}

            <ActionButton
              action="save"
              onClick={() => formRef.current?.submit()}
              loading={loading}
              showLabel
              label={
                loading
                  ? (savingLabel || (isArabic ? "جارٍ الحفظ..." : "Saving..."))
                  : saveLabel
              }
            />
          </div>
        </Card.Footer>
      </Card>
    </Container>
  );
});

export default UniversalFormPage;
