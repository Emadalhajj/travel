import {
  createAsyncThunk,
  createSlice,
} from "@reduxjs/toolkit";

import {
  apiGetPublicPaymentConfigurations,
  apiGetEligiblePublicPaymentConfigurations,
} from "../../services/api/public/paymentConfiguration";

import {
  handleApiError,
} from "../../Utils/handleApiError";

export const fetchPublicPaymentConfigurations =
  createAsyncThunk(
    "publicPaymentConfigurations/fetch",

    async (
      params,
      {
        rejectWithValue,
      },
    ) => {
      try {
        return await (params?.authenticated
          ? apiGetEligiblePublicPaymentConfigurations(params)
          : apiGetPublicPaymentConfigurations(params));
      } catch (error) {
        return handleApiError(
          error,
          rejectWithValue,
        );
      }
    },
  );

const initialState = {
  items: [],

  loading: false,

  error: null,

  requestScope: null,
};

const publicPaymentConfigurationSlice =
  createSlice({
    name:
      "publicPaymentConfigurations",

    initialState,

    reducers: {
    },

    extraReducers:
      (builder) => {
        builder
          .addCase(
            fetchPublicPaymentConfigurations.pending,
            (state, action) => {
              const requestScope = action.meta.arg?.userScope || "guest";
              if (
                state.requestScope &&
                state.requestScope !== requestScope
              ) {
                // Never leave a previous account's filtered methods visible
                // while the new account's eligibility request is in flight.
                state.items = [];
              }
              state.loading =
                true;

              state.error =
                null;

              state.requestScope =
                requestScope;
            },
          )
          .addCase(
            fetchPublicPaymentConfigurations.fulfilled,
            (state, action) => {
              const requestScope = action.meta.arg?.userScope || "guest";
              if (
                state.requestScope &&
                state.requestScope !== requestScope
              ) {
                return;
              }
              state.loading =
                false;

              state.items =
                action.payload?.data ||
                [];

            },
          )
          .addCase(
            fetchPublicPaymentConfigurations.rejected,
            (
              state,
              action,
            ) => {
              const requestScope = action.meta.arg?.userScope || "guest";
              if (
                state.requestScope &&
                state.requestScope !== requestScope
              ) {
                return;
              }
              state.loading =
                false;

              state.items = [];

              state.error =
                action.payload?.message ||
                action.payload ||
                "تعذر تحميل طرق الدفع";
            },
          );
      },
  });

export const selectPublicPaymentConfigurations =
  (state) =>
    state.publicPaymentConfigurations
      ?.items || [];

export const selectPublicPaymentConfigurationsLoading =
  (state) =>
    Boolean(
      state.publicPaymentConfigurations
        ?.loading,
    );

export const selectPublicPaymentConfigurationsError =
  (state) =>
    state.publicPaymentConfigurations
      ?.error ||
    null;

export default publicPaymentConfigurationSlice.reducer;
