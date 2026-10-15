import { configureStore } from "@reduxjs/toolkit";

import bankAccountReducer, {
  deleteBankAccount,
  updateBankAccountStatus,
} from "./bankAccountSlice";
import paymentProviderReducer, {
  deletePaymentProvider,
  updatePaymentProviderStatus,
} from "./paymentProviderSlice";
import {
  apiDeleteBankAccount,
  apiUpdateBankAccountStatus,
} from "../../services/api/admin/bankAccountApi";
import {
  apiDeletePaymentProvider,
  apiUpdatePaymentProviderStatus,
} from "../../services/api/admin/paymentProvider";

jest.mock("../../services/api/admin/bankAccountApi", () => ({
  apiUpdateBankAccountStatus: jest.fn(),
  apiDeleteBankAccount: jest.fn(),
}));

jest.mock("../../services/api/admin/paymentProvider", () => ({
  apiUpdatePaymentProviderStatus: jest.fn(),
  apiDeletePaymentProvider: jest.fn(),
}));

const conflict = (field, message) => ({
  response: {
    data: {
      message,
      field,
    },
  },
});

test("bank account dependency conflict preserves the backend message", async () => {
  apiUpdateBankAccountStatus.mockRejectedValueOnce(
    conflict("bankAccount", "Disable linked configurations first"),
  );
  const store = configureStore({ reducer: { bankAccounts: bankAccountReducer } });

  await expect(
    store.dispatch(
      updateBankAccountStatus({ id: "bank", data: { isActive: false } }),
    ).unwrap(),
  ).rejects.toEqual(expect.objectContaining({
    message: "Disable linked configurations first",
    field: "bankAccount",
  }));
});

test("provider dependency conflict preserves the backend message", async () => {
  apiUpdatePaymentProviderStatus.mockRejectedValueOnce(
    conflict("providerId", "Disable linked configurations first"),
  );
  const store = configureStore({ reducer: { paymentProviders: paymentProviderReducer } });

  await expect(
    store.dispatch(
      updatePaymentProviderStatus({ providerId: "provider", isActive: false }),
    ).unwrap(),
  ).rejects.toEqual(expect.objectContaining({
    message: "Disable linked configurations first",
    field: "providerId",
  }));
});

test("bank account delete conflict preserves the backend message", async () => {
  apiDeleteBankAccount.mockRejectedValueOnce(
    conflict("bankAccount", "Disable linked configurations first"),
  );
  const store = configureStore({ reducer: { bankAccounts: bankAccountReducer } });
  await expect(store.dispatch(deleteBankAccount("bank")).unwrap()).rejects.toEqual(
    expect.objectContaining({ message: "Disable linked configurations first" }),
  );
});

test("provider delete conflict preserves the backend message", async () => {
  apiDeletePaymentProvider.mockRejectedValueOnce(
    conflict("providerId", "Disable linked configurations first"),
  );
  const store = configureStore({ reducer: { paymentProviders: paymentProviderReducer } });
  await expect(
    store.dispatch(deletePaymentProvider("provider")).unwrap(),
  ).rejects.toEqual(
    expect.objectContaining({ message: "Disable linked configurations first" }),
  );
});
