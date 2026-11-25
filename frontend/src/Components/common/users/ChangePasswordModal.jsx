import React, { useId, useState } from "react";
import { Modal, Form } from "react-bootstrap";
import { useTranslation } from "react-i18next";
import { useDispatch } from "react-redux";
import { toast } from "react-toastify";
import { changePassword as changePasswordUser } from "../../../redux/auth/usersSlice";
import { changePassword as changePasswordOwn } from "../../../redux/auth/authSlice";
import PasswordInput from "../PasswordInput";
import ActionButton from "../buttons/ActionButton";

export default function ChangePasswordModal({
  show,
  onHide,
  userId, // معرف المستخدم المختار
  userName, // اسم المستخدم للعرض (اختياري)
  onSuccess, // callback بعد النجاح (اختياري)
  requireCurrentPassword = false, // (الافتراضي false للأدمن)
}) {
  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const titleId = useId();

  const dispatch = useDispatch();

  const handleSubmit = async () => {
    // تنظيف المدخلات
    const trimmedNew = newPassword.trim();
    const trimmedConfirm = confirmPassword.trim();
    const trimmedCurrent = currentPassword.trim();

    if (!trimmedNew || !trimmedConfirm) {
      toast.error(
        lang === "ar" ? "يرجى ملء جميع الحقول" : "Please fill all fields",
      );
      return;
    }

    if (trimmedNew !== trimmedConfirm) {
      toast.error(
        lang === "ar" ? "كلمتا المرور غير متطابقتين" : "Passwords do not match",
      );
      return;
    }

    if (trimmedNew.length < 6) {
      toast.error(
        lang === "ar"
          ? "كلمة المرور يجب أن تكون أكثر من 6 أحرف"
          : "Password must be more than 6 characters",
      );
      return;
    }

    if (requireCurrentPassword && !trimmedCurrent) {
      toast.error(
        lang === "ar"
          ? "يرجى إدخال كلمة المرور الحالية"
          : "Please enter your current password",
      );
      return;
    }

    setLoading(true);

    try {
      if (userId) {
        await dispatch(
          changePasswordUser({ id: userId, password: trimmedNew }),
        ).unwrap();
      } else {
        const payload = {
          currentPassword: requireCurrentPassword ? trimmedCurrent : undefined,
          newPassword: trimmedNew,
          confirmNewPassword: trimmedConfirm,
        };
        // إزالة currentPassword إذا لم يكن مطلوبًا
        if (!requireCurrentPassword) {
          delete payload.currentPassword;
        }
        await dispatch(changePasswordOwn(payload)).unwrap();
      }

      toast.success(
        lang === "ar"
          ? "تم تغيير كلمة المرور بنجاح"
          : "Password changed successfully",
      );

      if (typeof onSuccess === "function") onSuccess();

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      onHide();
    } catch (err) {
      toast.error(
        err?.response?.data?.message ||
          err?.data?.message ||
          err?.message ||
          (lang === "ar"
            ? "فشل تغيير كلمة المرور"
            : "Failed to change password"),
      );
    } finally {
      setLoading(false);
    }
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
      centered
      size="md"
      dir={lang === "ar" ? "rtl" : "ltr"}
      keyboard={!loading}
      restoreFocus
      autoFocus
      aria-labelledby={titleId}
      contentClassName="overflow-hidden !rounded-app-lg border-0 bg-surface shadow-app-lg"
    >
      <Modal.Header closeButton className="items-center border-b border-line bg-surface px-app-4 py-app-3 md:px-app-6">
        <Modal.Title as="h2" id={titleId} className="text-lg font-bold leading-heading text-content">
          {lang === "ar" ? "تغيير كلمة المرور" : "Change Password"}
          {userName && <small className="text-muted ms-2">({userName})</small>}
        </Modal.Title>
      </Modal.Header>

      <Modal.Body className="bg-surface p-app-4 md:p-app-6">
        <Form>
          {requireCurrentPassword && (
            // <Form.Group className="mb-3">
            //   <Form.Label>
            //     {lang === "ar" ? "كلمة المرور الحالية" : "Current Password"}
            //   </Form.Label>
            //   <Form.Control
            //     type="password"
            //     value={currentPassword}
            //     onChange={(e) => setCurrentPassword(e.target.value)}
            //     placeholder={
            //       lang === "ar"
            //         ? "أدخل كلمة المرور الحالية"
            //         : "Enter current password"
            //     }
            //     required
            //     disabled={loading}
            //   ></Form.Control>
            // </Form.Group>
            <PasswordInput
              label={
                lang === "ar"
                  ? "أدخل كلمة المرور الحالية"
                  : "Enter current password"
              }
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder={
                lang === "ar"
                  ? "أدخل كلمة المرور الحالية"
                  : "Enter current password"
              }
              required
              disabled={loading}
              autoFocus
            />
          )}
          {/* كلمة المرور الجديدة */}

          {/* <Form.Group className="mb-3">
            <Form.Label>
              {lang === "ar" ? "كلمة المرور الجديدة" : "New Password"}
            </Form.Label>
            <Form.Control
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={
                lang === "ar"
                  ? "أدخل كلمة المرور الجديدة"
                  : "Enter new password"
              }
              autoFocus
              disabled={loading}
            />
          </Form.Group> */}
          <PasswordInput
            label={lang === "ar" ? "كلمة المرور الجديدة" : "New Password"}
            name="newPassword"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder={
              lang === "ar" ? "أدخل كلمة المرور الجديدة" : "Enter new password"
            }
            required
            disabled={loading}
            autoFocus={!requireCurrentPassword} // يركز هنا إذا ما طلبش الحالية
          />
          {/* تأكيد كلمة المرور الجديدة */}
          <PasswordInput
            label={lang === "ar" ? "تأكيد كلمة المرور" : "Confirm New Password"}
            name="confirmPassword"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder={
              lang === "ar" ? "أعد إدخال كلمة المرور" : "Re-enter new password"
            }
            required
            disabled={loading}
          />
          {/* <Form.Group className="mb-3">
            <Form.Label>
              {lang === "ar" ? "تأكيد كلمة المرور" : "Confirm New Password"}
            </Form.Label>
            <Form.Control
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder={
                lang === "ar"
                  ? "أعد إدخال كلمة المرور"
                  : "Re-enter new password"
              }
              disabled={loading}
            />
          </Form.Group> */}
        </Form>
      </Modal.Body>

      <Modal.Footer className="flex flex-wrap justify-end gap-app-2 border-t border-line bg-surface-muted px-app-4 py-app-3 md:px-app-6">
        <ActionButton
          action="cancel"
          onClick={handleHide}
          disabled={loading}
          showLabel
          label={lang === "ar" ? "إلغاء" : "Cancel"}
        />
        <ActionButton
          action="save"
          onClick={handleSubmit}
          loading={loading}
          showLabel
          label={loading ? (lang === "ar" ? "جاري الحفظ..." : "Saving...") : (lang === "ar" ? "حفظ التغييرات" : "Save Changes")}
        />
      </Modal.Footer>
    </Modal>
  );
}
