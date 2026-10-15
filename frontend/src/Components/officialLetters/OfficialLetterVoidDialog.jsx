import { useEffect, useState } from "react";
import { Form, Modal } from "react-bootstrap";

import ActionButton from "../common/buttons/ActionButton";

export default function OfficialLetterVoidDialog({ show, onHide, onConfirm, loading, isArabic }) {
  const [reason, setReason] = useState("");
  useEffect(() => { if (!show) setReason(""); }, [show]);
  const close = () => { if (!loading) { setReason(""); onHide(); } };
  const submit = () => { if (reason.trim()) onConfirm(reason.trim()); };
  return <Modal show={show} onHide={close} centered backdrop="static" dir={isArabic ? "rtl" : "ltr"}>
    <Modal.Header closeButton><Modal.Title>{isArabic ? "إبطال الخطاب الرسمي" : "Void official letter"}</Modal.Title></Modal.Header>
    <Modal.Body><p className="text-muted">{isArabic ? "سيبقى ملف PDF التاريخي متاحًا، ولا يمكن تعديل الخطاب بعد الإبطال." : "The historical PDF remains available and the letter cannot be edited after voiding."}</p><Form.Group><Form.Label>{isArabic ? "سبب الإبطال" : "Void reason"}</Form.Label><Form.Control as="textarea" rows={4} maxLength={1000} value={reason} disabled={loading} onChange={(event) => setReason(event.target.value)} required /></Form.Group></Modal.Body>
    <Modal.Footer><ActionButton action="cancel" showLabel label={isArabic ? "إلغاء" : "Cancel"} onClick={close} disabled={loading} /><ActionButton action="delete" showLabel label={isArabic ? "إبطال الخطاب" : "Void letter"} onClick={submit} loading={loading} disabled={!reason.trim()} /></Modal.Footer>
  </Modal>;
}
