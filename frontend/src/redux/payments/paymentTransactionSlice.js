import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";

import {
  apiGetPaymentTransactions,
  apiGetPaymentTransactionDetails,
  apiApproveBankTransfer,
  apiRejectBankTransfer,
  apiApproveCredit,
  apiRejectCredit,
  apiRecordCreditCollection,
  apiConfirmCreditCancellationRefund,
  apiCapturePaymentTransaction,
  apiVerifyProviderPaymentTransaction,
  apiRefundPaymentTransaction,
  apiCancelPaymentTransaction,
  apiGetAdvanceTopUpAllocationQuote,
  apiAllocateAdvanceTopUpToCredit,
  apiApproveAdvanceWithdrawal,
  apiRejectAdvanceWithdrawal,
  apiUploadAdvanceWithdrawalPayoutProof,
} from "../../services/api/admin/paymentTransactions";

import { handleApiError } from "../../Utils/handleApiError";

const runOperation = async (apiCall, payload, rejectWithValue) => {
  try {
    return await apiCall(payload);
  } catch (error) {
    return handleApiError(error, rejectWithValue, "ar", { structured: true });
  }
};

export const fetchPaymentTransactions = createAsyncThunk(
  "paymentTransactions/fetchList",
  async (params, { rejectWithValue }) =>
    runOperation(apiGetPaymentTransactions, params, rejectWithValue),
);

export const fetchPaymentTransactionDetails = createAsyncThunk(
  "paymentTransactions/fetchDetails",
  async (transactionId, { rejectWithValue }) =>
    runOperation(
      apiGetPaymentTransactionDetails,
      transactionId,
      rejectWithValue,
    ),
);

const createOperationThunk = (name, apiCall) =>
  createAsyncThunk(
    `paymentTransactions/${name}`,
    async (payload, { rejectWithValue }) =>
      runOperation(apiCall, payload, rejectWithValue),
  );

export const approveBankTransfer = createOperationThunk(
  "approveBankTransfer",
  apiApproveBankTransfer,
);
export const rejectBankTransfer = createOperationThunk(
  "rejectBankTransfer",
  apiRejectBankTransfer,
);
export const approveCredit = createOperationThunk(
  "approveCredit",
  apiApproveCredit,
);
export const rejectCredit = createOperationThunk(
  "rejectCredit",
  apiRejectCredit,
);
export const recordCreditCollection = createOperationThunk(
  "recordCreditCollection",
  apiRecordCreditCollection,
);
export const confirmCreditCancellationRefund = createOperationThunk(
  "confirmCreditCancellationRefund",
  apiConfirmCreditCancellationRefund,
);
export const capturePaymentTransaction = createOperationThunk(
  "capture",
  apiCapturePaymentTransaction,
);
export const verifyProviderPaymentTransaction = createOperationThunk(
  "verifyProviderPayment",
  apiVerifyProviderPaymentTransaction,
);
export const refundPaymentTransaction = createOperationThunk(
  "refund",
  apiRefundPaymentTransaction,
);
export const cancelPaymentTransaction = createOperationThunk(
  "cancel",
  apiCancelPaymentTransaction,
);
export const fetchAdvanceTopUpAllocationQuote = createOperationThunk(
  "fetchAdvanceTopUpAllocationQuote",
  apiGetAdvanceTopUpAllocationQuote,
);
export const allocateAdvanceTopUpToCredit = createOperationThunk(
  "allocateAdvanceTopUpToCredit",
  apiAllocateAdvanceTopUpToCredit,
);
export const approveAdvanceWithdrawal = createOperationThunk(
  "approveAdvanceWithdrawal",
  apiApproveAdvanceWithdrawal,
);
export const rejectAdvanceWithdrawal = createOperationThunk(
  "rejectAdvanceWithdrawal",
  apiRejectAdvanceWithdrawal,
);
export const uploadAdvanceWithdrawalPayoutProof = createOperationThunk(
  "uploadAdvanceWithdrawalPayoutProof",
  apiUploadAdvanceWithdrawalPayoutProof,
);

const operationThunks = [
  approveBankTransfer,
  rejectBankTransfer,
  approveCredit,
  rejectCredit,
  recordCreditCollection,
  confirmCreditCancellationRefund,
  capturePaymentTransaction,
  verifyProviderPaymentTransaction,
  refundPaymentTransaction,
  cancelPaymentTransaction,
  fetchAdvanceTopUpAllocationQuote,
  allocateAdvanceTopUpToCredit,
  approveAdvanceWithdrawal,
  rejectAdvanceWithdrawal,
  uploadAdvanceWithdrawalPayoutProof,
];

const initialState = {
  items: [],
  pagination: null,
  creditDebtSummary: null,
  filters: {
    page: 1,
    limit: 20,
    search: "",
    bookingNumber: "",
    status: "",
    paymentMethodCode: "",
    providerCode: "",
    dateFrom: "",
    dateTo: "",
    creditDebtStatus: "",
    creditDebtReport: false,
    collectionOnly: false,
  },
  selectedTransaction: null,
  listLoading: false,
  activeListRequestId: null,
  detailsLoading: false,
  operationLoading: false,
  activeOperation: "",
  error: null,
  advanceAllocationQuote: null,
};

const slice = createSlice({
  name: "paymentTransactions",
  initialState,
  reducers: {
    setPaymentTransactionFilters: (state, action) => {
      state.filters = {
        ...state.filters,
        ...action.payload,
      };
    },
    clearSelectedPaymentTransaction: (state) => {
      state.selectedTransaction = null;
      state.advanceAllocationQuote = null;
    },
    clearPaymentTransactionError: (state) => {
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchPaymentTransactions.pending, (state, action) => {
        state.listLoading = true;
        state.error = null;
        state.activeListRequestId = action.meta.requestId;
        state.items = [];
        state.pagination = null;
        state.creditDebtSummary = null;
      })
      .addCase(fetchPaymentTransactions.fulfilled, (state, action) => {
        if (state.activeListRequestId !== action.meta.requestId) return;
        state.listLoading = false;
        state.activeListRequestId = null;
        state.items = action.payload?.data || [];
        state.pagination = action.payload?.pagination || null;
        state.creditDebtSummary = action.payload?.summary || null;
      })
      .addCase(fetchPaymentTransactions.rejected, (state, action) => {
        if (state.activeListRequestId !== action.meta.requestId) return;
        state.listLoading = false;
        state.activeListRequestId = null;
        state.error = action.payload;
      })
      .addCase(fetchPaymentTransactionDetails.pending, (state) => {
        state.detailsLoading = true;
        state.error = null;
      })
      .addCase(fetchPaymentTransactionDetails.fulfilled, (state, action) => {
        state.detailsLoading = false;
        state.selectedTransaction = action.payload?.data || null;
      })
      .addCase(fetchPaymentTransactionDetails.rejected, (state, action) => {
        state.detailsLoading = false;
        state.error = action.payload;
      });

    operationThunks.forEach((thunk) => {
      builder
        .addCase(thunk.pending, (state) => {
          state.operationLoading = true;
          state.activeOperation = thunk.typePrefix;
          state.error = null;
        })
        .addCase(thunk.fulfilled, (state, action) => {
          state.operationLoading = false;
          state.activeOperation = "";
          const result = action.payload?.data;
          if (thunk === fetchAdvanceTopUpAllocationQuote) {
            state.advanceAllocationQuote = result || null;
          }
          if (state.selectedTransaction && result?.transactionId) {
            state.selectedTransaction = {
              ...state.selectedTransaction,
              ...result,
            };
          }
        })
        .addCase(thunk.rejected, (state, action) => {
          state.operationLoading = false;
          state.activeOperation = "";
          state.error = action.payload;
        });
    });
  },
});

export const {
  setPaymentTransactionFilters,
  clearSelectedPaymentTransaction,
  clearPaymentTransactionError,
} = slice.actions;

export default slice.reducer;
