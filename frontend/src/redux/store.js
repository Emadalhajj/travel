import { combineReducers, configureStore } from "@reduxjs/toolkit";

import authReducer, { logoutUser } from "./auth/authSlice";
import visaReducer from "./visas/visaSlice";
import visaTypeReducer from "./visas/visaTypeSlice";
import roomTypeReducer from "./hotels/roomtypeSlice";
import hotelReducer from "./hotels/hotelSlice";
import transportReducer from "./transports/transportSlice";
import tripReducer from "./transports/tripSlice";
import tripDepartureReducer from "./transports/tripDepartureSlice";
import usersReducer from "./auth/usersSlice";
import umrahProgramReducer from "./umrah/umrahProgramSlice";
import extraServiceReducer from "./extraServices/extraServiceSlice";
import vehicleRentalReducer from "./transports/vehicleRentalSlice";
import inventoryReducer from "./inventory/inventorySlice";
import publicProgramReducer from "./public/programSlice";
import publicBookingReducer from "./public/bookingSlice";
import publicPaymentReducer from "./public/publicPaymentSlice";
import bankAccountsReducer from "./payments/bankAccountSlice";
import paymentMethodsReducer from "./payments/paymentMethodSlice";
import paymentProvidersReducer from "./payments/paymentProviderSlice";
import paymentConfigurationReducer from "./payments/paymentConfigurationSlice";
import publicPaymentConfigurationReducer from "./public/publicPaymentConfigurationSlice";
import paymentTransactionReducer from "./payments/paymentTransactionSlice";
import advanceBalanceReducer from "./payments/advanceBalanceSlice";
import couponReducer from "./pricing/couponSlice";
import notificationReducer from "./notifications/notificationSlice";
import officialLetterReducer from "./officialLetters/officialLetterSlice";
import legalDocumentReducer from "./legalDocuments/legalDocumentSlice";

const appReducer = combineReducers({
  auth: authReducer,
  visas: visaReducer,
  visaTypes: visaTypeReducer,
  roomTypes: roomTypeReducer,
  hotels: hotelReducer,
  transport: transportReducer,
  trip: tripReducer,
  tripDepartures: tripDepartureReducer,
  users: usersReducer,
  umrahPrograms: umrahProgramReducer,
  extraServices: extraServiceReducer,
  vehicleRentals: vehicleRentalReducer,
  inventory: inventoryReducer,
  publicPrograms: publicProgramReducer,
  publicBooking: publicBookingReducer,
  publicPayment: publicPaymentReducer,
  bankAccounts: bankAccountsReducer,
  paymentMethods: paymentMethodsReducer,
  paymentProviders: paymentProvidersReducer,
  paymentConfigurations: paymentConfigurationReducer,
  publicPaymentConfigurations: publicPaymentConfigurationReducer,
  paymentTransactions: paymentTransactionReducer,
  advanceBalance: advanceBalanceReducer,
  coupons: couponReducer,
  notifications: notificationReducer,
  officialLetters: officialLetterReducer,
  legalDocuments: legalDocumentReducer,
});

export const rootReducer = (state, action) =>
  appReducer(action.type === logoutUser.type ? undefined : state, action);

const store = configureStore({
  reducer: rootReducer,
});

export default store;
