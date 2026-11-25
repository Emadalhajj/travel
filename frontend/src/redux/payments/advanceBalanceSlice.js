import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { apiCreateAdvanceBalanceCashTopUp, apiCreateMyAdvanceBalanceBankTopUp, apiGetAdminAdvanceBalanceAccounts, apiGetAdminAdvanceBalanceLedger, apiGetAdvanceTopUpBankAccounts, apiGetMyAdvanceBalanceLedger, apiGetMyAdvanceBalanceTopUps, apiGetMyAdvanceBalances } from "../../services/api/advanceBalance";
import { handleApiError } from "../../Utils/handleApiError";

const request = async (callback, rejectWithValue) => {
  try {
    return await callback();
  } catch (error) {
    return handleApiError(error, rejectWithValue, "ar", { structured: true });
  }
};

export const fetchMyAdvanceBalances = createAsyncThunk(
  "advanceBalance/fetchMine",
  async (params, { rejectWithValue }) => request(() => apiGetMyAdvanceBalances(params), rejectWithValue),
);

export const fetchMyAdvanceBalanceLedger = createAsyncThunk(
  "advanceBalance/fetchMyLedger",
  async (params, { rejectWithValue }) => request(() => apiGetMyAdvanceBalanceLedger(params), rejectWithValue),
);

export const fetchAdvanceTopUpBankAccounts = createAsyncThunk(
  "advanceBalance/fetchTopUpBanks",
  async (params, { rejectWithValue }) => request(() => apiGetAdvanceTopUpBankAccounts(params), rejectWithValue),
);
export const createMyAdvanceBalanceBankTopUp = createAsyncThunk(
  "advanceBalance/createBankTopUp",
  async (payload, { rejectWithValue }) => request(() => apiCreateMyAdvanceBalanceBankTopUp(payload), rejectWithValue),
);
export const fetchMyAdvanceBalanceTopUps = createAsyncThunk(
  "advanceBalance/fetchTopUps",
  async (params, { rejectWithValue }) => request(() => apiGetMyAdvanceBalanceTopUps(params), rejectWithValue),
);
export const fetchAdminAdvanceBalanceAccounts = createAsyncThunk(
  "advanceBalance/fetchAdminAccounts",
  async (params, { rejectWithValue }) => request(() => apiGetAdminAdvanceBalanceAccounts(params), rejectWithValue),
);
export const fetchAdminAdvanceBalanceLedger = createAsyncThunk(
  "advanceBalance/fetchAdminLedger",
  async (params, { rejectWithValue }) => request(() => apiGetAdminAdvanceBalanceLedger(params), rejectWithValue),
);
export const createAdvanceBalanceCashTopUp = createAsyncThunk(
  "advanceBalance/createCashTopUp",
  async (payload, { rejectWithValue }) => request(() => apiCreateAdvanceBalanceCashTopUp(payload), rejectWithValue),
);

const slice = createSlice({
  name: "advanceBalance",
  initialState: { accounts: [], ledger: [], pagination: null, topUps: [], topUpsPagination: null, bankAccounts: [], adminAccounts: [], adminPagination: null, adminLedger: [], adminLedgerPagination: null, adminLoading: false, adminLedgerLoading: false, topUpLoading: false, bankAccountsLoading: false, error: null },
  reducers: {},
  extraReducers: (builder) => builder
    .addCase(fetchMyAdvanceBalances.pending, (state) => { state.loading = true; state.error = null; })
    .addCase(fetchMyAdvanceBalances.fulfilled, (state, action) => { state.loading = false; state.accounts = action.payload?.data || []; })
    .addCase(fetchMyAdvanceBalances.rejected, (state, action) => { state.loading = false; state.error = action.payload || action.error; })
    .addCase(fetchMyAdvanceBalanceLedger.pending, (state) => { state.ledgerLoading = true; state.error = null; })
    .addCase(fetchMyAdvanceBalanceLedger.fulfilled, (state, action) => { state.ledgerLoading = false; state.ledger = action.payload?.data || []; state.pagination = action.payload?.pagination || null; })
    .addCase(fetchMyAdvanceBalanceLedger.rejected, (state, action) => { state.ledgerLoading = false; state.error = action.payload || action.error; })
    .addCase(fetchAdvanceTopUpBankAccounts.pending, (state) => { state.bankAccountsLoading = true; })
    .addCase(fetchAdvanceTopUpBankAccounts.fulfilled, (state, action) => { state.bankAccountsLoading = false; state.bankAccounts = action.payload?.data || []; })
    .addCase(fetchAdvanceTopUpBankAccounts.rejected, (state, action) => { state.bankAccountsLoading = false; state.error = action.payload || action.error; })
    .addCase(createMyAdvanceBalanceBankTopUp.pending, (state) => { state.topUpLoading = true; })
    .addCase(createMyAdvanceBalanceBankTopUp.fulfilled, (state) => { state.topUpLoading = false; })
    .addCase(createMyAdvanceBalanceBankTopUp.rejected, (state, action) => { state.topUpLoading = false; state.error = action.payload || action.error; })
    .addCase(fetchMyAdvanceBalanceTopUps.fulfilled, (state, action) => { state.topUps = action.payload?.data || []; state.topUpsPagination = action.payload?.pagination || null; })
    .addCase(fetchAdminAdvanceBalanceAccounts.pending, (state) => { state.adminLoading = true; state.error = null; })
    .addCase(fetchAdminAdvanceBalanceAccounts.fulfilled, (state, action) => { state.adminLoading = false; state.adminAccounts = action.payload?.data || []; state.adminPagination = action.payload?.pagination || null; })
    .addCase(fetchAdminAdvanceBalanceAccounts.rejected, (state, action) => { state.adminLoading = false; state.error = action.payload || action.error; })
    .addCase(fetchAdminAdvanceBalanceLedger.pending, (state) => { state.adminLedgerLoading = true; })
    .addCase(fetchAdminAdvanceBalanceLedger.fulfilled, (state, action) => { state.adminLedgerLoading = false; state.adminLedger = action.payload?.data || []; state.adminLedgerPagination = action.payload?.pagination || null; })
    .addCase(fetchAdminAdvanceBalanceLedger.rejected, (state, action) => { state.adminLedgerLoading = false; state.error = action.payload || action.error; })
    .addCase(createAdvanceBalanceCashTopUp.pending, (state) => { state.topUpLoading = true; })
    .addCase(createAdvanceBalanceCashTopUp.fulfilled, (state) => { state.topUpLoading = false; })
    .addCase(createAdvanceBalanceCashTopUp.rejected, (state, action) => { state.topUpLoading = false; state.error = action.payload || action.error; }),
});

export default slice.reducer;
