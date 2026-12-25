import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import {
  apiCreateDraftBooking,
  apiUpdateDraftBooking,
  apiUpdateDraftCart,
  apiGetDraftBookingById,
  apiCancelDraftBooking,
  apiCompleteDraftBooking,
  apiGetBookingById,
  apiGetMyBookings,
  apiGetMyDraftBookings,
  apiResumeDraftBooking,
} from "../../services/api/public/bookingApi";
import { createEmptyPagination, normalizePagination } from "../utils/pagination";
import { handleApiError } from "../../Utils/handleApiError";
import { apiGetAdminDrafts, apiSetDraftAdminDiscount } from "../../services/api/admin/operations";
import { loginUser, registerUser, completeGoogleLogin } from "../auth/authSlice";

export const fetchAdminDiscountDrafts = createAsyncThunk("publicBooking/adminDiscountDrafts", async ({ page, lang }, { rejectWithValue }) => {
  try { return (await apiGetAdminDrafts({ page, limit: 20, status: "draft" })).data; }
  catch (error) { return handleApiError(error, rejectWithValue, lang, { structured: true }); }
});
export const saveDraftAdminDiscount = createAsyncThunk("publicBooking/adminDiscount", async ({ id, payload, lang }, { rejectWithValue }) => {
  try { return (await apiSetDraftAdminDiscount(id, payload)).data; }
  catch (error) { return handleApiError(error, rejectWithValue, lang, { structured: true }); }
});

const rejectBookingError = (error, rejectWithValue, fallbackMessage, options = {}) =>
  handleApiError(error, rejectWithValue, "ar", {
    fallbackMessage,
    ...options,
  });

const DRAFT_CACHE_TTL = 60 * 1000;

/*
=========================================================
Public Booking Slice
=========================================================

هذا Slice مسؤول عن رحلة حجز العميل.

المنطق:
1- اختيار برنامج
2- إدخال بيانات المسافرين
3- إنشاء Draft Booking
4- لاحقًا Payment Authorization
5- لاحقًا Capture بعد تنفيذ الطلب

ملاحظة:
لا يتم إنشاء Booking نهائي من الواجهة العامة مباشرة.
=========================================================
*/

// إنشاء Draft Booking

export const createPublicDraftBooking = createAsyncThunk(
  "publicBooking/createPublicDraftBooking",
  async (data, { rejectWithValue, getState, requestId }) => {
    const owner = String(getState().auth?.currentUser?._id || getState().auth?.currentUser?.id || "");
    try {
      const response = await apiCreateDraftBooking(data);
      const state = getState();
      const currentOwner = String(state.auth?.currentUser?._id || state.auth?.currentUser?.id || "");
      if (owner !== currentOwner || !state.publicBooking.draftSubmitRequests[requestId] || state.publicBooking.draftActiveId) {
        return rejectWithValue({ code: "DRAFT_RECOVERY_SUPERSEDED" });
      }
      return response;
    } catch (error) {
      return rejectBookingError(error, rejectWithValue, "حدث خطأ أثناء إنشاء المسودة");
    }
  },
);

export const updatePublicDraftBooking = createAsyncThunk(
  "publicBooking/updatePublicDraftBooking",
  async ({ draftId, data, structuredErrors = false }, { rejectWithValue }) => {
    try {
      return await apiUpdateDraftBooking(draftId, data);
    } catch (error) {
      return rejectBookingError(error, rejectWithValue, "حدث خطأ أثناء تحديث المسودة", { structured: structuredErrors });
    }
  },
);

export const updatePublicDraftCart = createAsyncThunk(
  "publicBooking/updatePublicDraftCart",
  async ({ draftId, data }, { rejectWithValue, getState, requestId }) => {
    const owner = String(getState().auth?.currentUser?._id || getState().auth?.currentUser?.id || "");
    try {
      const response = await apiUpdateDraftCart(draftId, data);
      const state = getState();
      const currentOwner = String(state.auth?.currentUser?._id || state.auth?.currentUser?.id || "");
      const stored = state.publicBooking.draftBooking;
      if (owner !== currentOwner || !state.publicBooking.draftSubmitRequests[requestId] || state.publicBooking.draftActiveId !== String(draftId) || String(response?.data?._id || "") !== String(draftId) || (String(stored?._id || "") === String(draftId) && Number.isSafeInteger(stored?.__v) && Number.isSafeInteger(response?.data?.__v) && response.data.__v < stored.__v)) {
        return rejectWithValue({ code: "DRAFT_RECOVERY_SUPERSEDED" });
      }
      return response;
    } catch (error) {
      return rejectBookingError(error, rejectWithValue, "حدث خطأ أثناء تحديث السلة", { structured: true });
    }
  },
);

export const fetchPublicDraftBookingById = createAsyncThunk(
  "publicBooking/fetchPublicDraftBookingById",
  async (draftId, { getState, requestId, rejectWithValue }) => {
    const owner = String(getState().auth?.currentUser?._id || getState().auth?.currentUser?.id || "");
    try {
      const response = await apiGetDraftBookingById(draftId);
      const state = getState();
      const currentOwner = String(state.auth?.currentUser?._id || state.auth?.currentUser?.id || "");
      const stored = state.publicBooking.draftBooking;
      if (owner !== currentOwner || state.publicBooking.draftRequestId !== requestId || state.publicBooking.draftRequestDraftId !== String(draftId) || String(response?.data?._id || "") !== String(draftId) || (String(stored?._id || "") === String(draftId) && Number.isSafeInteger(stored?.__v) && Number.isSafeInteger(response?.data?.__v) && response.data.__v < stored.__v)) {
        return rejectWithValue({ code: "DRAFT_RECOVERY_SUPERSEDED" });
      }
      return response;
    } catch (error) {
      return rejectBookingError(error, rejectWithValue, "حدث خطأ أثناء جلب المسودة");
    }
  },
);

export const resumePublicDraftBooking = createAsyncThunk(
  "publicBooking/resumeDraftBooking",
  async (draftId, { dispatch, getState, requestId, rejectWithValue }) => {
    dispatch(fetchPublicDraftBookingById.pending(requestId, draftId));
    try {
      await apiResumeDraftBooking(draftId);
      if (getState().publicBooking.draftRequestId !== requestId) return rejectWithValue({ code: "DRAFT_RECOVERY_SUPERSEDED" });
      const response = await apiGetDraftBookingById(draftId);
      if (getState().publicBooking.draftRequestId !== requestId) return rejectWithValue({ code: "DRAFT_RECOVERY_SUPERSEDED" });
      dispatch(fetchPublicDraftBookingById.fulfilled(response, requestId, draftId));
      const stored = getState().publicBooking.draftBooking;
      if (String(stored?._id || "") !== String(draftId)) return rejectWithValue({ code: "DRAFT_RECOVERY_SUPERSEDED" });
      return { ...response, data: stored };
    } catch (error) {
      dispatch(fetchPublicDraftBookingById.rejected(error, requestId, draftId));
      return rejectWithValue(error?.response?.data || { message: error?.message });
    }
  },
);

export const fetchPublicBookingById = createAsyncThunk(
  "publicBooking/fetchPublicBookingById",
  async (bookingId, { rejectWithValue }) => {
    try {
      return await apiGetBookingById(bookingId);
    } catch (error) {
      return rejectBookingError(error, rejectWithValue, "حدث خطأ أثناء جلب الحجز");
    }
  },
);

export const fetchPublicMyBookings = createAsyncThunk(
  "publicBooking/fetchPublicMyBookings",
  async (params = {}, { rejectWithValue }) => {
    try {
      return await apiGetMyBookings(params);
    } catch (error) {
      return rejectBookingError(error, rejectWithValue, "حدث خطأ أثناء جلب حجوزاتك");
    }
  }
);

export const fetchPublicMyDraftBookings = createAsyncThunk(
  "publicBooking/fetchPublicMyDraftBookings",
  async (params = {}, { rejectWithValue }) => {
    try {
      return await apiGetMyDraftBookings(params);
    } catch (error) {
      return rejectBookingError(error, rejectWithValue, "حدث خطأ أثناء جلب مسودات الحجز");
    }
  }
);

export const ensurePublicDraftBooking =
  (draftId, { force = false } = {}) =>
  (dispatch, getState) => {
    const {
      draftBooking,
      draftLoadedAt,
      draftLoading,
      draftRequestId,
      draftRequestDraftId,
    } = getState().publicBooking;
    const sameDraft =
      String(draftBooking?._id || "") === String(draftId || "");
    const fresh =
      Number(draftLoadedAt) > 0 &&
      Date.now() - draftLoadedAt < DRAFT_CACHE_TTL;

    if (!force && sameDraft && fresh && (!draftRequestId || String(draftRequestDraftId) === String(draftId))) {
      return Promise.resolve({ cached: true, data: draftBooking });
    }

    if (!force && draftLoading && String(draftRequestDraftId || "") === String(draftId || "")) {
      return Promise.resolve({ skipped: true });
    }

    return dispatch(fetchPublicDraftBookingById(draftId));
  };

export const fetchPublicPendingBookingReviews = createAsyncThunk(
  "publicBooking/fetchPendingBookingReviews",
  async (params = {}, { rejectWithValue }) => {
    try {
      return await apiGetMyDraftBookings({
        ...params,
        status: "pending_review",
      });
    } catch (error) {
      return rejectBookingError(error, rejectWithValue, "تعذر جلب الحجوزات قيد المراجعة");
    }
  },
);

export const cancelPublicDraftBooking = createAsyncThunk(
  "publicBooking/cancelDraft",
  async (payload, { rejectWithValue }) => {
    try {
      const draftId =
        typeof payload === "string"
          ? payload
          : payload?.draftId;

      if (!draftId) {
        throw new Error("معرف المسودة مطلوب");
      }

      return await apiCancelDraftBooking(draftId);
    } catch (error) {
      return rejectBookingError(error, rejectWithValue, "حدث خطأ أثناء إلغاء المسودة", {
        preferErrorMessage: true,
      });
    }
  },
);

export const completePublicDraftBooking = createAsyncThunk(
  "publicBooking/completePublicDraftBooking",
  async (draftId, { rejectWithValue }) => {
    try {
      return await apiCompleteDraftBooking(draftId);
    } catch (error) {
      return rejectBookingError(
        error,
        rejectWithValue,
        "حدث خطأ أثناء تحويل المسودة إلى حجز",
      );
    }
  },
);

const initialState = {
  draftBooking: null,
  draftLoadedAt: null,
  draftRequestId: null,
  draftRequestDraftId: null,
  draftActiveId: null,
  draftSubmitRequests: {},
  finalBooking: null,
  myBookings: [],
  myDraftBookings: [],
  pendingBookingReviews: [],
  pendingReviewsLoading: false,
  pendingReviewsError: null,
  draftPagination: createEmptyPagination(),
  pagination: createEmptyPagination(),
  draftLoading: false,
  draftError: null,
  bookingDetailsLoading: false,
  bookingDetailsError: null,
  bookingsListLoading: false,
  bookingsListError: null,
  draftsListLoading: false,
  draftsListError: null,
  submitLoading: false,
  submitError: null,
};

const draftUpdatePending = (state, action) => {
  state.draftSubmitRequests[action.meta.requestId] = true;
  state.draftActiveId = String(action.meta.arg?.draftId || "");
  state.submitLoading = true;
  state.submitError = null;
};

const draftUpdateFulfilled = (state, action) => {
  if (action.meta.requestId && !state.draftSubmitRequests[action.meta.requestId]) return;
  delete state.draftSubmitRequests[action.meta.requestId];
  state.submitLoading = false;
  if (action.meta.arg?.draftId && state.draftActiveId !== String(action.meta.arg.draftId)) return;
  const draft = action.payload?.data || action.payload;
  if (action.meta.arg?.draftId && String(draft?._id || "") !== String(action.meta.arg.draftId)) return;
  if (String(state.draftBooking?._id || "") === String(draft?._id || "") && Number.isSafeInteger(state.draftBooking?.__v) && Number.isSafeInteger(draft?.__v) && draft.__v < state.draftBooking.__v) return;
  state.draftBooking = draft;
  state.draftLoadedAt = Date.now();
  state.draftRequestId = null;
  state.draftRequestDraftId = null;
  state.draftLoading = false;
};

const draftUpdateRejected = (state, action) => {
  if (action.meta.requestId && !state.draftSubmitRequests[action.meta.requestId]) return;
  delete state.draftSubmitRequests[action.meta.requestId];
  state.submitLoading = false;
  state.submitError = action.payload;
};

const publicBookingSlice = createSlice({
  name: "publicBooking",
  initialState,
  reducers: {
    resetPublicBooking: () => initialState,
    clearPublicBookingError: (state) => {
      state.draftError = null;
      state.bookingDetailsError = null;
      state.bookingsListError = null;
      state.draftsListError = null;
      state.submitError = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(createPublicDraftBooking.pending, (state, action) => {
        state.draftSubmitRequests[action.meta.requestId] = true;
        state.draftActiveId = null;
        state.submitLoading = true;
        state.submitError = null;
      })
      .addCase(createPublicDraftBooking.fulfilled, (state, action) => {
        if (action.meta.requestId && !state.draftSubmitRequests[action.meta.requestId]) return;
        delete state.draftSubmitRequests[action.meta.requestId];
        state.submitLoading = false;
        if (state.draftActiveId) return;
        state.draftBooking = action.payload?.data || action.payload;
        state.draftActiveId = String(state.draftBooking?._id || "");
        state.draftLoadedAt = Date.now();
        state.draftRequestId = null;
        state.draftRequestDraftId = null;
        state.draftLoading = false;
      })
      .addCase(createPublicDraftBooking.rejected, (state, action) => {
        if (action.meta.requestId && !state.draftSubmitRequests[action.meta.requestId]) return;
        delete state.draftSubmitRequests[action.meta.requestId];
        state.submitLoading = false;
        state.submitError = action.payload;
      })

      .addCase(updatePublicDraftBooking.pending, draftUpdatePending)
      .addCase(updatePublicDraftBooking.fulfilled, draftUpdateFulfilled)
      .addCase(updatePublicDraftBooking.rejected, draftUpdateRejected)
      .addCase(updatePublicDraftCart.pending, draftUpdatePending)
      .addCase(updatePublicDraftCart.fulfilled, draftUpdateFulfilled)
      .addCase(updatePublicDraftCart.rejected, draftUpdateRejected)

      .addCase(fetchPublicDraftBookingById.pending, (state, action) => {
        state.draftLoading = true;
        state.draftError = null;
        state.draftRequestId = action.meta.requestId;
        state.draftRequestDraftId = String(action.meta.arg);
        state.draftActiveId = String(action.meta.arg);
      })
      .addCase(fetchPublicDraftBookingById.fulfilled, (state, action) => {
        if (state.draftRequestId !== action.meta.requestId || state.draftRequestDraftId !== String(action.meta.arg)) return;
        state.draftLoading = false;
        state.draftRequestId = null;
        state.draftRequestDraftId = null;
        const draft = action.payload?.data || action.payload;
        if (String(draft?._id || "") !== String(action.meta.arg)) return;
        if (String(state.draftBooking?._id || "") === String(draft._id) && Number.isSafeInteger(state.draftBooking?.__v) && Number.isSafeInteger(draft.__v) && draft.__v < state.draftBooking.__v) return;
        state.draftBooking = draft;
        state.draftLoadedAt = Date.now();
      })
      .addCase(fetchPublicDraftBookingById.rejected, (state, action) => {
        if (state.draftRequestId !== action.meta.requestId || state.draftRequestDraftId !== String(action.meta.arg)) return;
        state.draftLoading = false;
        state.draftRequestId = null;
        state.draftRequestDraftId = null;
        state.draftError = action.payload;
      })

      .addCase(fetchPublicBookingById.pending, (state) => {
        state.bookingDetailsLoading = true;
        state.bookingDetailsError = null;
      })
      .addCase(fetchPublicBookingById.fulfilled, (state, action) => {
        state.bookingDetailsLoading = false;
        state.finalBooking = action.payload?.data || action.payload;
      })
      .addCase(fetchPublicBookingById.rejected, (state, action) => {
        state.bookingDetailsLoading = false;
        state.bookingDetailsError = action.payload;
      })
.addCase(fetchPublicMyBookings.pending, (state) => {
  state.bookingsListLoading = true;
  state.bookingsListError = null;
})
.addCase(fetchPublicMyBookings.fulfilled, (state, action) => {
  state.bookingsListLoading = false;

  state.myBookings =
    action.payload?.data ||
    action.payload?.items ||
    [];

  state.pagination = normalizePagination(action.payload, state.pagination);
})
.addCase(fetchPublicMyBookings.rejected, (state, action) => {
  state.bookingsListLoading = false;
  state.bookingsListError = action.payload;
})
.addCase(fetchPublicMyDraftBookings.pending, (state) => {
  state.draftsListLoading = true;
  state.draftsListError = null;
})
.addCase(fetchPublicMyDraftBookings.fulfilled, (state, action) => {
  state.draftsListLoading = false;

  state.myDraftBookings =
    action.payload?.data ||
    action.payload?.items ||
    [];

  state.draftPagination = normalizePagination(action.payload, state.draftPagination);
})
// 
.addCase(fetchPublicMyDraftBookings.rejected, (state, action) => {
  state.draftsListLoading = false;
  state.draftsListError = action.payload;
})
.addCase(fetchPublicPendingBookingReviews.pending, (state) => {
  state.pendingReviewsLoading = true;
  state.pendingReviewsError = null;
})
.addCase(fetchPublicPendingBookingReviews.fulfilled, (state, action) => {
  state.pendingReviewsLoading = false;
  state.pendingBookingReviews =
    action.payload?.data || action.payload?.items || [];
})
.addCase(fetchPublicPendingBookingReviews.rejected, (state, action) => {
  state.pendingReviewsLoading = false;
  state.pendingReviewsError = action.payload;
})
.addCase(cancelPublicDraftBooking.pending, (state, action) => {
  state.draftSubmitRequests[action.meta.requestId] = true;
  state.draftActiveId = String(typeof action.meta.arg === "string" ? action.meta.arg : action.meta.arg?.draftId || "");
  state.submitLoading = true;
  state.submitError = null;
})
.addCase(cancelPublicDraftBooking.fulfilled, (state, action) => {
  if (action.meta.requestId && !state.draftSubmitRequests[action.meta.requestId]) return;
  delete state.draftSubmitRequests[action.meta.requestId];
  state.submitLoading = false;
  const draftId = typeof action.meta.arg === "string" ? action.meta.arg : action.meta.arg?.draftId;
  if (draftId && state.draftActiveId !== String(draftId)) return;
  state.draftBooking = action.payload?.data || action.payload;
  state.draftLoadedAt = Date.now();
  state.draftRequestId = null;
  state.draftRequestDraftId = null;
  state.draftLoading = false;
})
.addCase(cancelPublicDraftBooking.rejected, (state, action) => {
  if (action.meta.requestId && !state.draftSubmitRequests[action.meta.requestId]) return;
  delete state.draftSubmitRequests[action.meta.requestId];
  state.submitLoading = false;
  state.submitError = action.payload;
})

.addCase(completePublicDraftBooking.pending, (state, action) => {
  state.draftSubmitRequests[action.meta.requestId] = true;
  state.draftActiveId = String(action.meta.arg || "");
  state.submitLoading = true;
  state.submitError = null;
})
.addCase(completePublicDraftBooking.fulfilled, (state, action) => {
  if (action.meta.requestId && !state.draftSubmitRequests[action.meta.requestId]) return;
  delete state.draftSubmitRequests[action.meta.requestId];
  state.submitLoading = false;
  if (action.meta.arg && state.draftActiveId !== String(action.meta.arg)) return;

  const payload = action.payload?.data || action.payload;

  state.draftBooking = payload?.draft || payload;
  state.draftLoadedAt = Date.now();
  state.draftRequestId = null;
  state.draftRequestDraftId = null;
  state.draftLoading = false;
  state.finalBooking = payload?.booking || payload?.finalBooking || null;
})
.addCase(completePublicDraftBooking.rejected, (state, action) => {
  if (action.meta.requestId && !state.draftSubmitRequests[action.meta.requestId]) return;
  delete state.draftSubmitRequests[action.meta.requestId];
  state.submitLoading = false;
  state.submitError = action.payload;
})
    builder.addCase(loginUser.fulfilled, () => initialState);
    builder.addCase(registerUser.fulfilled, () => initialState);
    builder.addCase(completeGoogleLogin.fulfilled, () => initialState);
  },
});

export const {
  resetPublicBooking,
  clearPublicBookingError,
} = publicBookingSlice.actions;

export const selectPublicDraftBooking = (state) => state.publicBooking.draftBooking;
export const selectPublicDraftLoading = (state) => state.publicBooking.draftLoading;
export const selectPublicDraftError = (state) => state.publicBooking.draftError;
export const selectPublicFinalBooking = (state) => state.publicBooking.finalBooking;
export const selectPublicBookingDetailsLoading = (state) => state.publicBooking.bookingDetailsLoading;
export const selectPublicBookingDetailsError = (state) => state.publicBooking.bookingDetailsError;
export const selectPublicMyBookings = (state) => state.publicBooking.myBookings;
export const selectPublicBookingsPagination = (state) => state.publicBooking.pagination;
export const selectPublicBookingsListLoading = (state) => state.publicBooking.bookingsListLoading;
export const selectPublicBookingsListError = (state) => state.publicBooking.bookingsListError;
export const selectPublicMyDraftBookings = (state) => state.publicBooking.myDraftBookings;
export const selectPublicDraftsPagination = (state) => state.publicBooking.draftPagination;
export const selectPublicDraftsListLoading = (state) => state.publicBooking.draftsListLoading;
export const selectPublicDraftsListError = (state) => state.publicBooking.draftsListError;
export const selectPublicBookingSubmitLoading = (state) => state.publicBooking.submitLoading;
export const selectPublicBookingSubmitError = (state) => state.publicBooking.submitError;
export const selectPublicPendingBookingReviews = (state) => state.publicBooking.pendingBookingReviews;
export const selectPublicPendingReviewsLoading = (state) => state.publicBooking.pendingReviewsLoading;
export const selectPublicPendingReviewsError = (state) => state.publicBooking.pendingReviewsError;

export default publicBookingSlice.reducer;
