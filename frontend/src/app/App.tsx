import React, { lazy, Suspense, useEffect, useRef } from "react";
import "./App.css";
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { ToastContainer } from "react-toastify";
import { useDispatch, useSelector } from "react-redux";

import Loader from "../Components/common/Loader";
import Header from "../Components/layout/Header";
import ProtectedRoute from "../Components/auth/ProtectedRoute";
import { ADMIN_ROLES } from "../constants/auth/roles";
import { fetchCurrentUser } from "../redux/auth/authSlice";

const Home = lazy(() => import("../Pages/client/Home"));
const DashboardOverview = lazy(
  () => import("../Pages/admin/DashboardOverview"),
);
const AdminLayout = lazy(() => import("../Pages/admin/AdminLayout"));
const PublicProgramListPage = lazy(
  () => import("../Pages/public/programs/PublicProgramListPage"),
);
const PublicProgramDetailsPage = lazy(
  () => import("../Pages/public/programs/PublicProgramDetailsPage"),
);
const PublicBookingPage = lazy(
  () => import("../Pages/public/booking/PublicBookingPage"),
);
const PublicBookingSuccessPage = lazy(
  () => import("../Pages/public/booking/PublicBookingSuccessPage"),
);
const PublicBookingDetailsPage = lazy(
  () => import("../Pages/public/booking/PublicBookingDetailsPage"),
);
const PublicMyDraftBookingsPage = lazy(
  () => import("../Pages/public/booking/PublicMyDraftBookingsPage"),
);
const AuthPage = lazy(() => import("../Pages/Auth/AuthPage"));
const PasswordRecoveryPage = lazy(
  () => import("../Pages/Auth/PasswordRecoveryPage"),
);
const MyBookings = lazy(() => import("../Pages/client/MyBookings"));
const Profile = lazy(() => import("../Pages/client/Profile"));
const NotificationsPage = lazy(
  () => import("../Pages/client/NotificationsPage"),
);
const AdminUsersPage = lazy(
  () => import("../Pages/admin/Users/AdminUsersPage"),
);
const AdminVisaTypeList = lazy(
  () => import("../Pages/admin/visas/AdminVisaTypeList"),
);
const AdminRoomTypeList = lazy(
  () => import("../Pages/admin/hotels/AdminRoomTypeList"),
);

const AdminVisaList = lazy(() => import("../Pages/admin/visas/AdminVisaList"));
const AdminHotelList = lazy(
  () => import("../Pages/admin/hotels/AdminHotelList"),
);
const AdminHotelRooms = lazy(
  () => import("../Pages/admin/hotels/AdminHotelRooms"),
);

const AdminExtraServiceList = lazy(
  () => import("../Pages/admin/extraServices/AdminExtraServiceList"),
);
const AdminUmrahProgramList = lazy(
  () => import("../Pages/admin/umrah/AdminUmrahProgramList"),
);
const CreateUmrahPackagePage = lazy(
  () => import("../Pages/admin/umrah/packages/CreateUmrahPackagePage"),
);
const PublicCustomPackageBuilderPage = lazy(
  () => import("../Pages/public/custom-package/PublicCustomPackageBuilderPage"),
);
const AdminInventoryList = lazy(
  () => import("../Pages/admin/inventory/AdminInventoryList"),
);

const AdminTransportList = lazy(
  () => import("../Pages/admin/transport/AdminTransportList"),
);

const TransportTrips = lazy(
  () => import("../Pages/admin/transport/TransportTrips"),
);
const PublicFlightsPage = lazy(
  () => import("../Pages/public/flights/PublicFlightsPage"),
);
const AdminTripDeparturesPage = lazy(
  () => import("../Pages/admin/transport/AdminTripDeparturesPage"),
);

const AdminVehicleRentalList = lazy(
  () => import("../Pages/admin/transport/AdminVehicleRentalList"),
);
const PublicDraftBookingDetailsPage = lazy(
  () => import("../Pages/public/booking/PublicDraftBookingDetailsPage"),
);
const PublicBookingPaymentPage = lazy(
  () => import("../Pages/public/booking/PublicBookingPaymentPage"),
);
const PublicBookingLegalTermsPage = lazy(
  () => import("../Pages/public/booking/PublicBookingLegalTermsPage"),
);

const PublicBankTransferProofPage = lazy(
  () => import("../Pages/public/payment/PublicBankTransferProofPage"),
);

const PublicCustomBookingCustomerPage = lazy(
  () =>
    import("../Pages/public/custom-package/PublicCustomBookingCustomerPage"),
);
const PublicBookingPartyPage = lazy(
  () => import("../Pages/public/booking/PublicBookingPartyPage"),
);
const PublicCustomBookingTravelersPage = lazy(
  () =>
    import("../Pages/public/custom-package/PublicCustomBookingTravelersPage"),
);

// طرق الدفع
const AdminBankAccountsPage = lazy(
  () => import("../Pages/admin/payments/AdminBankAccountsPage"),
);
const AdminPaymentManagementPage = lazy(
  () => import("../Pages/admin/payments/AdminPaymentManagementPage.jsx"),
);

const AdminPaymentMethodsPage = lazy(
  () => import("../Pages/admin/payments/AdminPaymentMethodsPage"),
);

const AdminPaymentProvidersPage = lazy(
  () => import("../Pages/admin/payments/AdminPaymentProvidersPage"),
);

const AdminPaymentConfigurationsPage = lazy(
  () => import("../Pages/admin/payments/AdminPaymentConfigurationsPage"),
);
const AdminPaymentTransactionsPage = lazy(
  () => import("../Pages/admin/payments/AdminPaymentTransactionsPage"),
);
const AdminPaymentTransactionDetailsPage = lazy(
  () => import("../Pages/admin/payments/AdminPaymentTransactionDetailsPage"),
);
const AdminAdvanceBalancesPage = lazy(
  () => import("../Pages/admin/payments/AdminAdvanceBalancesPage"),
);
const AdminLegalDocumentsPage = lazy(
  () => import("../Pages/admin/settings/AdminLegalDocumentsPage"),
);
const AdminLegalDocumentFormPage = lazy(
  () => import("../Pages/admin/settings/AdminLegalDocumentFormPage"),
);
const AdminLegalDocumentDetailsPage = lazy(
  () => import("../Pages/admin/settings/AdminLegalDocumentDetailsPage"),
);
const AdminCancellationPoliciesPage = lazy(
  () => import("../Pages/admin/settings/AdminCancellationPoliciesPage"),
);
const AdminCancellationPolicyFormPage = lazy(
  () => import("../Pages/admin/settings/AdminCancellationPolicyFormPage"),
);
const AdminCouponsPage = lazy(
  () => import("../Pages/admin/pricing/AdminCouponsPage"),
);
const AdminOperationsPage = lazy(
  () => import("../Pages/admin/operations/AdminOperationsPage"),
);
const AdminBookingOperationsDetailsPage = lazy(
  () => import("../Pages/admin/operations/AdminBookingOperationsDetailsPage"),
);
const AdminReportsPage = lazy(
  () => import("../Pages/admin/reports/AdminReportsPage"),
);
const AdminDocumentBrandingPage = lazy(
  () => import("../Pages/admin/settings/AdminDocumentBrandingPage"),
);
const PublicPaymentResultPage = lazy(
  () => import("../Pages/public/payment/PublicPaymentResultPage"),
);
const PublicServicesPage = lazy(
  () => import("../Pages/public/ourServices/PublicServicesPage"),
);
const PublicServiceCatalogPage = lazy(
  () => import("../Pages/public/ourServices/PublicServiceCatalogPage"),
);
const AdminNotificationsPage = lazy(
  () => import("../Pages/admin/notifications/AdminNotificationsPage"),
);
const AdminOfficialLettersPage = lazy(
  () => import("../Pages/admin/officialLetters/AdminOfficialLettersPage"),
);
const OfficialLetterEditorPage = lazy(
  () => import("../Pages/admin/officialLetters/OfficialLetterEditorPage"),
);
const NotFoundPage = lazy(() => import("../Pages/NotFoundPage"));

function LegacyBookingWizardRedirect(): React.ReactElement {
  const { programId } = useParams();
  return (
    <Navigate
      to={programId ? `/booking/program/${programId}` : "/programs"}
      replace
    />
  );
}

function LegacyAdminHotelRoomsRedirect(): React.ReactElement {
  const { hotelId } = useParams();
  return (
    <Navigate
      to={hotelId ? `/admin/hotel/${hotelId}/rooms` : "/admin/hotels"}
      replace
    />
  );
}

function LegacyCartRedirect(): React.ReactElement {
  const { search } = useLocation();
  const draftId = new URLSearchParams(search).get("draftId");
  return (
    <Navigate
      to={draftId ? `/booking/draft/${encodeURIComponent(draftId)}/details` : "/my-draft-bookings"}
      replace
    />
  );
}

function App() {
  const dispatch = useDispatch();
  const location = useLocation();
  const navigate = useNavigate();
  const sessionExpired = useSelector((state: any) => state.auth.sessionExpired);
  const bootstrapStatus = useSelector(
    (state: any) => state.auth.bootstrapStatus,
  );
  const bootstrapRetryAttempt = useRef(0);

  useEffect(() => {
    if (bootstrapStatus === "idle") {
      bootstrapRetryAttempt.current = 0;
      dispatch(fetchCurrentUser() as any);
    }
    if (bootstrapStatus === "retryable") {
      const delay = Math.min(1000 * 2 ** bootstrapRetryAttempt.current, 30_000);
      bootstrapRetryAttempt.current += 1;
      const retry = window.setTimeout(() => {
        dispatch(fetchCurrentUser() as any);
      }, delay);
      return () => window.clearTimeout(retry);
    }
    if (bootstrapStatus === "resolved") {
      bootstrapRetryAttempt.current = 0;
    }
  }, [bootstrapStatus, dispatch]);

  useEffect(() => {
    if (sessionExpired && location.pathname !== "/authpage") {
      navigate("/authpage", { replace: true, state: { from: location.pathname + location.search, sessionExpired: true } });
    }
  }, [sessionExpired, location.pathname, location.search, navigate]);

  return (
    <Suspense fallback={<Loader />}>
      <ToastContainer
        position="top-right"
        autoClose={1000}
        hideProgressBar={false}
        newestOnTop={false}
        closeOnClick
        pauseOnFocusLoss
        draggable
        pauseOnHover
        theme="light"
      />
      <Header />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/authpage" element={<AuthPage />} />
        <Route path="/forgotPassword" element={<PasswordRecoveryPage />} />
        <Route path="/forgot-password" element={<PasswordRecoveryPage />} />
        <Route
          path="/reset-password/:token"
          element={<PasswordRecoveryPage />}
        />
        <Route
          path="/myBookings"
          element={<Navigate to="/my-bookings" replace />}
        />
        <Route
          path="/profile"
          element={
            <ProtectedRoute>
              <Profile />
            </ProtectedRoute>
          }
        />
        <Route path="/programs" element={<PublicProgramListPage />} />
        <Route path="/programs/:id" element={<PublicProgramDetailsPage />} />
        <Route path="/services/flights" element={<PublicFlightsPage />} />
        <Route
          path="/services/trips"
          element={<PublicServiceCatalogPage serviceType="trips" />}
        />
        <Route path="/services" element={<PublicServicesPage />} />
        <Route
          path="/services/hotels"
          element={<PublicServiceCatalogPage serviceType="hotels" />}
        />
        <Route
          path="/services/transports"
          element={<Navigate to="/services" replace />}
        />
        <Route
          path="/services/visas"
          element={<PublicServiceCatalogPage serviceType="visas" />}
        />
        <Route
          path="/services/ziyarats"
          element={<PublicServiceCatalogPage serviceType="ziyarats" />}
        />
        <Route
          path="/services/extras"
          element={<PublicServiceCatalogPage serviceType="extras" />}
        />
        <Route
          path="/cart"
          element={<LegacyCartRedirect />}
        />
        <Route
          element={
            <ProtectedRoute>
              <Outlet />
            </ProtectedRoute>
          }
        >
          <Route
            path="/booking/program/:programId"
            element={<PublicBookingPage />}
          />
          <Route
            path="/booking/success/:bookingId"
            element={<PublicBookingSuccessPage />}
          />
          <Route path="/my-bookings" element={<MyBookings />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route
            path="/booking/:bookingId"
            element={<PublicBookingDetailsPage />}
          />
          <Route
            path="/my-draft-bookings"
            element={<PublicMyDraftBookingsPage />}
          />
          <Route
            path="/custom-package-builder"
            element={<PublicCustomPackageBuilderPage />}
          />
          <Route
            path="/custom-package"
            element={<PublicCustomPackageBuilderPage />}
          />
          <Route
            path="/booking-wizard"
            element={<LegacyBookingWizardRedirect />}
          />
          <Route
            path="/booking-wizard/program/:programId"
            element={<LegacyBookingWizardRedirect />}
          />
          <Route
            path="/draft-booking/:draftId"
            element={<PublicDraftBookingDetailsPage />}
          />
          <Route
            path="/booking/payment/:draftId"
            element={<PublicBookingPaymentPage />}
          />
          <Route
            path="/booking/payment/:draftId/legal-terms"
            element={<PublicBookingLegalTermsPage />}
          />
          <Route
            path="/booking/payment/:draftId/bank-transfer/:transactionId"
            element={<PublicBankTransferProofPage />}
          />
          <Route
            path="/payment/bank-transfer/:transactionId/proof"
            element={<PublicBankTransferProofPage />}
          />
          <Route
            path="/booking/payment/:draftId/result"
            element={<PublicPaymentResultPage />}
          />

          <Route
            path="/booking/custom/:draftId/customer"
            element={<PublicCustomBookingCustomerPage />}
          />

          <Route
            path="/booking/draft/:draftId/details"
            element={<PublicBookingPartyPage />}
          />

          <Route
            path="/booking/custom/:draftId/travelers"
            element={<PublicCustomBookingTravelersPage />}
          />
        </Route>

        {/* Admin Routes توحيد المسارات تحت /admin/... */}
        <Route
          path="/admin"
          element={
            <ProtectedRoute allowedRoles={ADMIN_ROLES}>
              <AdminLayout />
            </ProtectedRoute>
          }
        >
          <Route index element={<DashboardOverview />} /> {/* /admin */}
          <Route path="dashboard" element={<DashboardOverview />} />{" "}
          {/* /admin/dashboard */}
          <Route
            path="products"
            element={<Navigate to="/admin" replace />}
          />{" "}
          <Route path="users" element={<AdminUsersPage />} />{" "}
          {/*  admin/users */}
          <Route path="hotels" element={<AdminHotelList />} />{" "}
          {/* /admin/hotels */}
          <Route path="visas" element={<AdminVisaList />} />{" "}
          {/* /admin/visas */}
          <Route path="visa-types" element={<AdminVisaTypeList />} />{" "}
          {/* /admin/visa-types */}
          <Route path="room-types" element={<AdminRoomTypeList />} />{" "}
          {/* Umrah Pages */}
          <Route
            path="umrah-program"
            element={<AdminUmrahProgramList />}
          />{" "}
          <Route path="inventory" element={<AdminInventoryList />} />{" "}
          <Route
            path="umrah-program/create"
            element={<CreateUmrahPackagePage />}
          />
          <Route
            path="umrah-program/edit/:id"
            element={<CreateUmrahPackagePage />}
          />
          <Route
            path="umrah-program/clone/:id"
            element={<CreateUmrahPackagePage />}
          />
          {/* /admin/room-types */}
          <Route
            path="hotel/:hotelId/rooms"
            element={<AdminHotelRooms />}
          />{" "}
          {/* extra serviecs */}
          <Route
            path="extra-services"
            element={<AdminExtraServiceList />}
          />{" "}
          {/* /admin/hotel/123/rooms */}
          <Route path="transports" element={<AdminTransportList />} />{" "}
          {/* /admin/transports */}
          <Route path="trips" element={<TransportTrips />} />{" "}
          <Route
            path="trips/:tripId/departures"
            element={<AdminTripDeparturesPage />}
          />
          {/* /admin/trips */}
          <Route
            path="vehicle-rentals"
            element={<AdminVehicleRentalList />}
          />{" "}
          {/* ادارة الدفع */}
          {/* /admin/vehicle-rentals */}
          <Route
            path="payments/bank-accounts"
            element={<AdminBankAccountsPage />}
          />
          <Route path="payments" element={<AdminPaymentManagementPage />} />
          <Route
            path="payments/advance-balances"
            element={<AdminAdvanceBalancesPage />}
          />
          <Route
            path="payments/methods"
            element={<AdminPaymentMethodsPage />}
          />
          <Route
            path="payments/providers"
            element={<AdminPaymentProvidersPage />}
          />
          <Route
            path="payments/configurations"
            element={<AdminPaymentConfigurationsPage />}
          />
          <Route
            path="settings"
            element={<Navigate to="/admin/settings/legal-documents" replace />}
          />
          <Route
            path="settings/legal-documents"
            element={<AdminLegalDocumentsPage />}
          />
          <Route
            path="settings/legal-documents/new"
            element={<AdminLegalDocumentFormPage mode="create" />}
          />
          <Route
            path="settings/legal-documents/:documentId"
            element={<AdminLegalDocumentDetailsPage />}
          />
          <Route
            path="settings/legal-documents/:documentId/edit"
            element={<AdminLegalDocumentFormPage mode="edit" />}
          />
          <Route
            path="settings/legal-documents/:documentId/versions/new"
            element={<AdminLegalDocumentFormPage mode="version" />}
          />
          <Route
            path="settings/cancellation-policies"
            element={<AdminCancellationPoliciesPage />}
          />
          <Route
            path="settings/cancellation-policies/new"
            element={<AdminCancellationPolicyFormPage mode="create" />}
          />
          <Route
            path="settings/cancellation-policies/:policyId/clone"
            element={<AdminCancellationPolicyFormPage mode="clone" />}
          />
          <Route
            path="settings/cancellation-policies/:policyId/edit"
            element={
              <AdminCancellationPolicyFormPage mode="edit-as-new-version" />
            }
          />
          <Route
            path="settings/cancellation-policies/:policyId/versions/new"
            element={<AdminCancellationPolicyFormPage mode="newVersion" />}
          />
          <Route
            path="payments/payment-transactions"
            element={<AdminPaymentTransactionsPage />}
          />
          <Route
            path="payments/payment-transactions/:transactionId"
            element={<AdminPaymentTransactionDetailsPage />}
          />
          <Route path="pricing/coupons" element={<AdminCouponsPage />} />
          <Route path="operations" element={<AdminOperationsPage />} />
          <Route
            path="operations/bookings/:bookingId"
            element={<AdminBookingOperationsDetailsPage />}
          />
          <Route path="reports" element={<AdminReportsPage />} />
          <Route path="notifications" element={<AdminNotificationsPage />} />
          <Route
            path="official-letters"
            element={<AdminOfficialLettersPage />}
          />
          <Route
            path="official-letters/new"
            element={<OfficialLetterEditorPage />}
          />
          <Route
            path="official-letters/:id"
            element={<OfficialLetterEditorPage />}
          />
          <Route
            path="settings/document-branding"
            element={<AdminDocumentBrandingPage />}
          />
        </Route>

        <Route
          path="/adminDashboard"
          element={<Navigate to="/admin" replace />}
        />
        <Route path="/allProducts" element={<Navigate to="/admin" replace />} />

        <Route
          path="/adminVisaTypeList"
          element={<Navigate to="/admin/visa-types" replace />}
        />
        <Route
          path="/adminHotelList"
          element={<Navigate to="/admin/hotels" replace />}
        />
        <Route
          path="/adminHotelRooms/:hotelId/rooms"
          element={<LegacyAdminHotelRoomsRedirect />}
        />
        <Route
          path="/adminTransportList"
          element={<Navigate to="/admin/transports" replace />}
        />
        <Route
          path="/transportTrips/"
          element={<Navigate to="/admin/trips" replace />}
        />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}

export default App;
