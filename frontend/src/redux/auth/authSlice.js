import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { toast } from "react-toastify";
// import axios from "axios";
import { register, login } from "../../services/api";
import { handleApiError } from "../../Utils/handleApiError";
import { updateUserProfile } from "../../services/api/admin/auth";
import { changePasswordUser } from "../../services/api/admin/auth";
import { exchangeGoogleAuth } from "../../services/api/admin/auth";
import { getCurrentUser } from "../../services/api/admin/auth";
import { logoutAuthSession, refreshAccessToken } from "../../services/api/api";
import {
  clearAuthMemory,
  getAuthSessionEpoch,
  setAuthMemory,
} from "../../services/api/authMemory";
import i18n from "../../i18n";

const clearStoredSession = () => {
  clearAuthMemory();
  sessionStorage.removeItem("travel.authenticated");
  localStorage.removeItem("currentUser");
  localStorage.removeItem("token");
};

const persistSession = (
  state,
  { user, token, csrfToken },
  { newSession = false } = {},
) => {
  const userId = user?._id || user?.id;
  const guestCart = sessionStorage.getItem("travel.guest-cart");
  if (newSession && userId && guestCart) {
    const ownerKey = `travel.guest-cart.${userId}`;
    let destination = ownerKey;
    let suffix = 1;
    while (sessionStorage.getItem(destination)) destination = `${ownerKey}.pending.${suffix++}`;
    sessionStorage.setItem(destination, guestCart);
    sessionStorage.removeItem("travel.guest-cart");
  }
  state.currentUser = user;
  state.token = token;
  state.bootstrapStatus = "resolved";
  state.sessionExpired = false;
  sessionStorage.setItem("travel.authenticated", "1");
  setAuthMemory({ token, csrfToken, newSession });
};

// 🟢 تسجيل المستخدم الجديد
export const registerUser = createAsyncThunk(
  "auth/registerUser",
  async (userData, thunkAPI) => {
    try {
      const response = await register(userData);
      return response.data;
    } catch (err) {
      return handleApiError(err, thunkAPI.rejectWithValue, "en", {
        fallbackMessage: "Registration failed",
      });
    }
  },
);
// 🟢 تسجيل الدخول
export const loginUser = createAsyncThunk(
  "auth/loginUser",
  async (loginData, thunkAPI) => {
    try {
      const response = await login(loginData);
      return response.data;
    } catch (err) {
      return handleApiError(
        err,
        thunkAPI.rejectWithValue,
        i18n.language === "ar" ? "ar" : "en",
        {
          fallbackMessage: "Login failed",
        },
      );
    }
  },
);

export const completeGoogleLogin = createAsyncThunk(
  "auth/completeGoogleLogin",
  async (_, { rejectWithValue }) => {
    try {
      const response = await exchangeGoogleAuth();
      return response.data;
    } catch (error) {
      return handleApiError(error, rejectWithValue, "en", {
        fallbackMessage: "Google login failed",
      });
    }
  },
);

export const fetchCurrentUser = createAsyncThunk(
  "auth/fetchCurrentUser",
  async (_, { rejectWithValue }) => {
    try {
      const requestSessionEpoch = getAuthSessionEpoch();
      // Always obtain a current CSRF cookie while bootstrapping. Besides
      // protecting the refresh request, this lets the server safely remove a
      // legacy /api/auth cookie that may coexist with the current /api cookie.
      const session = await refreshAccessToken({ forceCsrf: true });
      const response = await getCurrentUser();
      if (requestSessionEpoch !== getAuthSessionEpoch()) return { stale: true };
      return {
        user: response.data.data,
        token: session.token,
        csrfToken: session.csrfToken,
      };
    } catch (error) {
      const status = error?.response?.status;
      const isNetworkFailure = !error?.response;
      return rejectWithValue({
        ...(error?.response?.data || {}),
        message:
          error?.response?.data?.message ||
          error?.message ||
          "Unable to restore session",
        status,
        authInvalid: status === 401,
        networkError: isNetworkFailure,
      });
    }
  },
  {
    condition: (_, { getState }) =>
      getState().auth.bootstrapStatus !== "loading",
  },
);

export const logoutCurrentSession = createAsyncThunk(
  "auth/logoutCurrentSession",
  async (_, { dispatch }) => {
    const logoutRequest = logoutAuthSession();
    dispatch(logoutUser());
    try {
      await logoutRequest;
    } catch {
      // Local credentials are cleared immediately; server cookie revocation is best-effort.
    }
  },
);
//updateMyProfile
export const updateMyProfile = createAsyncThunk(
  "auth/updateMyProfile",
  async (formData, thunkAPI) => {
    try {
      const response = await updateUserProfile(formData);
      return response.data.data;
    } catch (err) {
      return handleApiError(err, thunkAPI.rejectWithValue, "en", {
        fallbackMessage: "Update profile failed",
      });
    }
  },
);
// chage password (لما المستخدم يغير كلمة مروره بنفسه)
export const changePassword = createAsyncThunk(
  "auth/changePassword",
  async (payload, { rejectWithValue }) => {
    try {
      const response = await changePasswordUser(payload); // payload كامل
      return response.data;
    } catch (err) {
      return handleApiError(err, rejectWithValue, "en", {
        fallbackMessage: "Change password failed",
      });
    }
  },
);

// 🟣 الشريحة الرئيسية
const authSlice = createSlice({
  name: "auth",
  initialState: {
    currentUser: null,
    token: null,
    loading: false,
    error: null,
    TypeAction: null,
    bootstrapStatus: "idle",
    sessionExpired: false,
  },
  reducers: {
    logoutUser: (state) => {
      state.currentUser = null;
      clearStoredSession();
      state.token = null;
      state.TypeAction = "logout";
      state.sessionExpired = false;
      state.bootstrapStatus = "resolved";
    },
    clearError: (state) => {
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(registerUser.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(registerUser.fulfilled, (state, action) => {
        state.loading = false;
        persistSession(state, action.payload, { newSession: true });
        state.TypeAction = "register";
        // toast.success("registration successful");
      })
      .addCase(registerUser.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
        toast.error(action.payload);
      })
      .addCase(loginUser.pending, (state) => {
        state.loading = true;
        state.error = null;
        state.TypeAction = null;
      })
      .addCase(loginUser.fulfilled, (state, action) => {
        state.loading = false;

        persistSession(state, action.payload, { newSession: true });
        state.TypeAction = "login";
      })
      .addCase(loginUser.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
        state.TypeAction = null;
        toast.error(action.payload);
      })
      .addCase(completeGoogleLogin.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(completeGoogleLogin.fulfilled, (state, action) => {
        state.loading = false;
        persistSession(state, action.payload, { newSession: true });
        state.TypeAction = "login";
      })
      .addCase(completeGoogleLogin.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
        toast.error(action.payload);
      })
      .addCase(updateMyProfile.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(updateMyProfile.fulfilled, (state, action) => {
        state.loading = false;

        const updatedUser = action.payload;
        state.currentUser = updatedUser;
        toast.success("Profile updated successfully");
      })
      .addCase(updateMyProfile.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
        toast.error(action.payload);
      })
      .addCase(changePassword.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(changePassword.fulfilled, (state, action) => {
        state.loading = false;
        state.currentUser = null;
        state.token = null;
        state.TypeAction = "logout";
        state.bootstrapStatus = "resolved";
        clearStoredSession();
        toast.success(
          action.payload.message || "Password changed successfully",
        );
      })
      .addCase(changePassword.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload;
        toast.error(action.payload);
      })
      .addCase(fetchCurrentUser.pending, (state) => {
        state.bootstrapStatus = "loading";
      })
      .addCase(fetchCurrentUser.fulfilled, (state, action) => {
        if (action.payload?.guest) {
          state.currentUser = null;
          state.token = null;
          state.bootstrapStatus = "resolved";
          clearStoredSession();
          return;
        }
        if (action.payload?.stale) return;
        persistSession(state, action.payload);
      })
      .addCase(fetchCurrentUser.rejected, (state, action) => {
        if (action.meta.condition) return;
        if (!action.payload?.authInvalid) {
          // Do not turn a temporary session-service failure into a guest
          // redirect. App retries the bootstrap while ProtectedRoute keeps
          // the protected location pending.
          state.bootstrapStatus = "retryable";
          return;
        }
        state.currentUser = null;
        state.token = null;
        state.bootstrapStatus = "resolved";
        state.sessionExpired = sessionStorage.getItem("travel.authenticated") === "1";
        clearStoredSession();
      });
  },
});

export const { logoutUser, clearError } = authSlice.actions;
export default authSlice.reducer;
