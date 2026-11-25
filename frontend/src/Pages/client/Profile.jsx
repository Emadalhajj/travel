// src/pages/client/Profile.jsx
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import { Form, Button, Spinner } from "react-bootstrap";
import { useNavigate } from "react-router-dom";
import { updateMyProfile } from "../../redux/auth/authSlice"; // افترض أنك أضفت الـ thunk ده
import ImageUploader from "../../Components/common/ImageUploader";
import ChangePasswordModal from "../../Components/common/users/ChangePasswordModal";
import { createMyAdvanceBalanceBankTopUp, fetchAdvanceTopUpBankAccounts, fetchMyAdvanceBalanceLedger, fetchMyAdvanceBalanceTopUps, fetchMyAdvanceBalances } from "../../redux/payments/advanceBalanceSlice";
import { formatPrice } from "../../Utils/roundPrice";

export default function Profile() {
  const { i18n } = useTranslation();
  const lang = i18n.language || "ar";
  const dispatch = useDispatch();
  const navigate = useNavigate();

  const authState = useSelector((state) => state.auth);
  const loading = authState?.loading;
  const currentUser = authState?.currentUser?.user || authState?.currentUser;
  const advanceBalance = useSelector((state) => state.advanceBalance || {});

  //password change
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [showTopUp, setShowTopUp] = useState(false);
  const [topUp, setTopUp] = useState({ amount: "", currency: "SAR", bankAccountId: "" });
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    username: "",
    email: "",
    profileImage: null,
  });

  useEffect(() => {
    if (currentUser) {
      setForm({
        firstName: currentUser.firstName || "",
        lastName: currentUser.lastName || "",
        username: currentUser.username || "",
        email: currentUser.email || "",
        profileImage: null,
      });
    }
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser?._id && !currentUser?.id) return;
    dispatch(fetchMyAdvanceBalances());
    dispatch(fetchMyAdvanceBalanceLedger({ page: 1, limit: 10 }));
    dispatch(fetchMyAdvanceBalanceTopUps({ page: 1, limit: 10 }));
  }, [currentUser?._id, currentUser?.id, dispatch]);

  useEffect(() => {
    if (showTopUp) dispatch(fetchAdvanceTopUpBankAccounts({ currency: topUp.currency }));
  }, [dispatch, showTopUp, topUp.currency]);

  const submitBankTopUp = async (event) => {
    event.preventDefault();
    const idempotencyKey = `advance-topup-ui:${currentUser?._id || currentUser?.id}:${Date.now()}`;
    try {
      const result = await dispatch(createMyAdvanceBalanceBankTopUp({ ...topUp, amount: Number(topUp.amount), idempotencyKey })).unwrap();
      const transactionId = result?.data?.transactionId;
      toast.success(lang === "ar" ? "تم إنشاء طلب الشحن. أرفق إثبات التحويل للمتابعة." : "Top-up request created. Submit the transfer proof to continue.");
      setShowTopUp(false);
      if (transactionId) navigate(`/payment/bank-transfer/${transactionId}/proof`);
    } catch (error) {
      toast.error(error?.message || (lang === "ar" ? "تعذر إنشاء طلب الشحن" : "Unable to create the top-up request"));
    }
  };

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
  };

  const handleImageChange = useCallback((data) => {
    const profileImage = data?.newImages?.[0];
    setForm((previous) => ({
      ...previous,
      profileImage: profileImage instanceof File ? profileImage : null,
    }));
  }, []);

  const initialProfileImages = useMemo(
    () => (currentUser?.profileImage ? [currentUser.profileImage] : []),
    [currentUser?.profileImage],
  );

  const handleSubmit = async (e) => {
    e.preventDefault();

    const fd = new FormData();
    fd.append("firstName", form.firstName);
    fd.append("lastName", form.lastName);
    fd.append("username", form.username);
    fd.append("email", form.email);
    if (form.profileImage instanceof File) {
      fd.append("profileImage", form.profileImage);
    }

    try {
      await dispatch(updateMyProfile(fd)).unwrap();
      toast.success(
        lang === "ar"
          ? "تم تحديث الملف الشخصي"
          : "Profile updated successfully",
      );
    } catch (err) {
      toast.error(
        err?.message || (lang === "ar" ? "حدث خطأ" : "An error occurred"),
      );
    }
  };

  if (!currentUser) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center p-8 bg-white rounded-2xl shadow-xl max-w-md w-full">
          <h3 className="text-2xl font-bold text-gray-800 mb-4">
            {lang === "ar" ? "يرجى تسجيل الدخول" : "Please sign in"}
          </h3>
          <Button variant="primary" onClick={() => navigate("/authpage")}>
            {lang === "ar" ? "تسجيل الدخول" : "Sign In"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto">
        <div className="bg-white shadow-2xl rounded-3xl overflow-hidden">
          {/* Header */}
          <div className="bg-gradient-to-r from-indigo-600 to-purple-600 px-8 py-12 text-center">
            <h1 className="text-4xl font-bold text-white mb-2">
              {lang === "ar" ? "الملف الشخصي" : "My Profile"}
            </h1>
            <p className="text-indigo-100">
              {lang === "ar"
                ? "قم بتحديث بياناتك الشخصية هنا"
                : "Update your personal information here"}
            </p>
          </div>

          {/* Form Content */}
          <div className="p-8 lg:p-12">
            <div className="flex flex-col items-center mb-10">
              <div className="relative">
                <ImageUploader
                  initialImages={initialProfileImages}
                  onChange={handleImageChange}
                  multiple={false}
                  maxImages={1}
                />
              </div>
              <h2 className="mt-4 text-2xl font-semibold text-gray-800">
                {currentUser.firstName} {currentUser.lastName}
              </h2>
              <p className="text-gray-500">{currentUser.email}</p>
            </div>

            <Form onSubmit={handleSubmit}>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <Form.Group>
                  <Form.Label className="font-medium text-gray-700">
                    {lang === "ar" ? "الاسم الأول" : "First Name"}
                  </Form.Label>
                  <Form.Control
                    name="firstName"
                    value={form.firstName}
                    onChange={handleChange}
                    className="rounded-lg border-gray-300 focus:ring-indigo-500 focus:border-indigo-500"
                  />
                </Form.Group>

                <Form.Group>
                  <Form.Label className="font-medium text-gray-700">
                    {lang === "ar" ? "الاسم الأخير" : "Last Name"}
                  </Form.Label>
                  <Form.Control
                    name="lastName"
                    value={form.lastName}
                    onChange={handleChange}
                    className="rounded-lg border-gray-300 focus:ring-indigo-500 focus:border-indigo-500"
                  />
                </Form.Group>

                <Form.Group>
                  <Form.Label className="font-medium text-gray-700">
                    {lang === "ar" ? "اسم المستخدم" : "Username"}
                  </Form.Label>
                  <Form.Control
                    name="username"
                    value={form.username}
                    onChange={handleChange}
                    className="rounded-lg border-gray-300 focus:ring-indigo-500 focus:border-indigo-500"
                  />
                </Form.Group>

                <Form.Group>
                  <Form.Label className="font-medium text-gray-700">
                    {lang === "ar" ? "البريد الإلكتروني" : "Email"}
                  </Form.Label>
                  <Form.Control
                    disabled
                    name="email"
                    type="email"
                    value={form.email}
                    onChange={handleChange}
                    className="rounded-lg border-gray-300 focus:ring-indigo-500 focus:border-indigo-500"
                  />
                </Form.Group>

                <Button
                  variant="outline-primary"
                  onClick={() => setShowChangePasswordModal(true)}
                  className="mt-4"
                >
                  {lang === "ar" ? "تغيير كلمة المرور" : "Change Password"}
                </Button>
              </div>

              <div className="mt-10">
                <Button
                  type="submit"
                  className="w-full bg-indigo-600 hover:bg-indigo-700 text-white py-3 rounded-xl font-medium transition-all duration-200 shadow-lg hover:shadow-xl disabled:opacity-50"
                  disabled={loading}
                >
                  {loading ? (
                    <div className="flex items-center justify-center gap-2">
                      <Spinner animation="border" size="sm" />
                      <span>
                        {lang === "ar" ? "جاري الحفظ..." : "Saving..."}
                      </span>
                    </div>
                  ) : lang === "ar" ? (
                    "حفظ التغييرات"
                  ) : (
                    "Save Changes"
                  )}
                </Button>
              </div>
            </Form>

            <section className="mt-10 rounded-2xl border border-slate-200 bg-slate-50 p-5" dir={lang === "ar" ? "rtl" : "ltr"}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">{lang === "ar" ? "الرصيد المقدم" : "Advance Balance"}</h2>
                  <p className="mt-1 text-sm text-slate-500">{lang === "ar" ? "الرصد الفعلي محفوظ في النظام المالي ولا يمكن تعديله من هذه الصفحة." : "Your displayed balance is read from the financial ledger and cannot be edited here."}</p>
                </div>
                <Button variant="outline-primary" size="sm" disabled={advanceBalance.loading} onClick={() => {
                  dispatch(fetchMyAdvanceBalances());
                  dispatch(fetchMyAdvanceBalanceLedger({ page: 1, limit: 10 }));
                }}>{lang === "ar" ? "تحديث" : "Refresh"}</Button>
                <Button variant="primary" size="sm" onClick={() => setShowTopUp((value) => !value)}>{lang === "ar" ? "شحن بتحويل بنكي" : "Bank top-up"}</Button>
              </div>
              {showTopUp && <Form onSubmit={submitBankTopUp} className="mt-4 rounded-xl border bg-white p-4">
                <h3 className="mb-3 text-sm font-bold text-slate-800">{lang === "ar" ? "إنشاء طلب شحن" : "Create top-up request"}</h3>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <Form.Group><Form.Label>{lang === "ar" ? "المبلغ" : "Amount"}</Form.Label><Form.Control required min="0.01" type="number" step="0.01" value={topUp.amount} onChange={(event) => setTopUp({ ...topUp, amount: event.target.value })} /></Form.Group>
                  <Form.Group><Form.Label>{lang === "ar" ? "العملة" : "Currency"}</Form.Label><Form.Select value={topUp.currency} onChange={(event) => setTopUp({ ...topUp, currency: event.target.value, bankAccountId: "" })}><option value="SAR">SAR</option></Form.Select></Form.Group>
                  <Form.Group><Form.Label>{lang === "ar" ? "الحساب البنكي" : "Bank account"}</Form.Label><Form.Select required value={topUp.bankAccountId} disabled={advanceBalance.bankAccountsLoading} onChange={(event) => setTopUp({ ...topUp, bankAccountId: event.target.value })}><option value="">{lang === "ar" ? "اختر الحساب" : "Select account"}</option>{advanceBalance.bankAccounts?.map((account) => <option key={account._id} value={account._id}>{lang === "ar" ? account.bankNameAr || account.bankNameEn : account.bankNameEn || account.bankNameAr} — {account.iban}</option>)}</Form.Select></Form.Group>
                </div>
                <p className="mt-3 text-xs text-slate-500">{lang === "ar" ? "لن يضاف الرصيد حتى تعتمد الإدارة إثبات التحويل." : "Balance is not credited until an administrator approves the transfer proof."}</p>
                <Button className="mt-3" type="submit" disabled={advanceBalance.topUpLoading || advanceBalance.bankAccountsLoading}>{lang === "ar" ? "متابعة لإثبات التحويل" : "Continue to proof"}</Button>
              </Form>}
              {advanceBalance.loading ? <p className="mt-4 text-sm text-slate-500">{lang === "ar" ? "جارٍ تحميل الرصيد..." : "Loading balance..."}</p> : advanceBalance.accounts?.length ? (
                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                  {advanceBalance.accounts.map((account) => <article key={account.currency} className="rounded-xl border bg-white p-4">
                    <p className="text-sm text-slate-500">{account.currency}</p>
                    <p className="mt-1 text-lg font-bold text-emerald-700">{formatPrice(account.availableAmount, account.currency)}</p>
                    <p className="mt-1 text-xs text-slate-500">{lang === "ar" ? "محجوز: " : "Reserved: "}{formatPrice(account.reservedAmount, account.currency)}</p>
                  </article>)}
                </div>
              ) : <p className="mt-4 text-sm text-slate-500">{lang === "ar" ? "لا يوجد رصيد مقدم متاح حاليًا." : "No advance balance is currently available."}</p>}
              {advanceBalance.ledger?.length > 0 && <div className="mt-5 overflow-x-auto">
                <h3 className="mb-2 text-sm font-bold text-slate-800">{lang === "ar" ? "آخر الحركات" : "Recent activity"}</h3>
                <table className="min-w-full text-sm"><thead className="text-slate-500"><tr><th className="p-2 text-start">{lang === "ar" ? "النوع" : "Type"}</th><th className="p-2 text-start">{lang === "ar" ? "المبلغ" : "Amount"}</th><th className="p-2 text-start">{lang === "ar" ? "العملة" : "Currency"}</th></tr></thead><tbody>{advanceBalance.ledger.map((item) => <tr key={item._id || item.operationKey} className="border-t"><td className="p-2">{item.entryType || item.sourceType}</td><td className="p-2">{formatPrice(item.amount, item.currency)}</td><td className="p-2">{item.currency}</td></tr>)}</tbody></table>
              </div>}
              {advanceBalance.topUps?.length > 0 && <div className="mt-5 overflow-x-auto"><h3 className="mb-2 text-sm font-bold text-slate-800">{lang === "ar" ? "طلبات الشحن" : "Top-up requests"}</h3><table className="min-w-full text-sm"><thead className="text-slate-500"><tr><th className="p-2 text-start">{lang === "ar" ? "المبلغ" : "Amount"}</th><th className="p-2 text-start">{lang === "ar" ? "الحالة" : "Status"}</th><th className="p-2 text-start">{lang === "ar" ? "إجراء" : "Action"}</th></tr></thead><tbody>{advanceBalance.topUps.map((item) => <tr key={item.transactionId} className="border-t"><td className="p-2">{formatPrice(item.amount, item.currency)}</td><td className="p-2">{item.status}</td><td className="p-2">{item.status === "PENDING_PROOF" && <Button size="sm" variant="outline-primary" onClick={() => navigate(`/payment/bank-transfer/${item.transactionId}/proof`)}>{lang === "ar" ? "رفع الإثبات" : "Upload proof"}</Button>}</td></tr>)}</tbody></table></div>}
            </section>
          </div>
        </div>
      </div>
      <ChangePasswordModal
        show={showChangePasswordModal}
        onHide={() => setShowChangePasswordModal(false)}
        onSuccess={() => {
          navigate("/authpage", { replace: true });
        }}
        requireCurrentPassword={true}
      />
    </div>
  );
}
