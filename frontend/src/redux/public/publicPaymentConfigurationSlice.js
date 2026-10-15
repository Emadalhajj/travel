import {
  createAsyncThunk,
  createSlice,
} from "@reduxjs/toolkit";

import {
  apiGetPublicPaymentConfigurations,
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
        return await apiGetPublicPaymentConfigurations(
          params,
        );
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
            (state) => {
              state.loading =
                true;

              state.error =
                null;
            },
          )
          .addCase(
            fetchPublicPaymentConfigurations.fulfilled,
            (
              state,
              action,
            ) => {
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
              state.loading =
                false;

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
