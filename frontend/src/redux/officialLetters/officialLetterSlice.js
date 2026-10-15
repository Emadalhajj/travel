import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";

import { handleApiError } from "../../Utils/handleApiError";
import {
  apiArchiveOfficialLetter,
  apiCreateOfficialLetter,
  apiDeleteOfficialLetter,
  apiGetOfficialLetter,
  apiIssueOfficialLetter,
  apiListOfficialLetters,
  apiUnarchiveOfficialLetter,
  apiUpdateOfficialLetter,
  apiVoidOfficialLetter,
} from "../../services/api/admin/officialLetters";

const thunk = (type, request) =>
  createAsyncThunk(type, async (args, { rejectWithValue }) => {
    try {
      return (await request(args)).data;
    } catch (error) {
      const payload = handleApiError(error, (value) => value, "ar", {
        structured: true,
      });
      return rejectWithValue({
        ...payload,
        httpStatus: error?.response?.status || null,
      });
    }
  });

export const fetchOfficialLetters = thunk(
  "officialLetters/list",
  apiListOfficialLetters,
);
export const fetchOfficialLetter = thunk("officialLetters/get", async (id) =>
  apiGetOfficialLetter(id),
);
export const createOfficialLetter = thunk(
  "officialLetters/create",
  async (data) => apiCreateOfficialLetter(data),
);
export const updateOfficialLetter = thunk(
  "officialLetters/update",
  async ({ id, data }) => apiUpdateOfficialLetter(id, data),
);
export const deleteOfficialLetter = thunk(
  "officialLetters/delete",
  async (id) => apiDeleteOfficialLetter(id),
);
export const issueOfficialLetter = thunk("officialLetters/issue", async (id) =>
  apiIssueOfficialLetter(id),
);
export const voidOfficialLetter = thunk(
  "officialLetters/void",
  async ({ id, voidReason }) => apiVoidOfficialLetter(id, voidReason),
);
export const archiveOfficialLetter = thunk(
  "officialLetters/archive",
  async (id) => apiArchiveOfficialLetter(id),
);
export const unarchiveOfficialLetter = thunk(
  "officialLetters/unarchive",
  async (id) => apiUnarchiveOfficialLetter(id),
);

const initialState = {
  items: [],
  selected: null,
  pagination: { total: 0, page: 1, limit: 20, totalPages: 0 },
  loading: false,
  detailLoading: false,
  mutationLoading: false,
  error: null,
};

const payloadData = (action) => action.payload?.data;
const officialLetterSlice = createSlice({
  name: "officialLetters",
  initialState,
  reducers: {
    setPage(state, action) {
      state.pagination.page = action.payload;
    },
    setLimit(state, action) {
      state.pagination.limit = action.payload;
      state.pagination.page = 1;
    },
    clearSelectedOfficialLetter(state) {
      state.selected = null;
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchOfficialLetters.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchOfficialLetters.fulfilled, (state, action) => {
        state.loading = false;
        state.items = action.payload.items || [];
        state.pagination = {
          total: action.payload.pagination?.total || 0,
          page: action.payload.pagination?.page || 1,
          limit: action.payload.pagination?.limit || 20,
          totalPages: action.payload.pagination?.pages || 0,
        };
      })
      .addCase(fetchOfficialLetters.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload?.message || action.payload;
      })
      .addCase(fetchOfficialLetter.pending, (state) => {
        state.detailLoading = true;
        state.error = null;
      })
      .addCase(fetchOfficialLetter.fulfilled, (state, action) => {
        state.detailLoading = false;
        state.selected = payloadData(action);
      })
      .addCase(fetchOfficialLetter.rejected, (state, action) => {
        state.detailLoading = false;
        state.error = action.payload?.message || action.payload;
      });

    [
      createOfficialLetter,
      updateOfficialLetter,
      issueOfficialLetter,
      voidOfficialLetter,
      archiveOfficialLetter,
      unarchiveOfficialLetter,
    ].forEach((operation) => {
      builder
        .addCase(operation.pending, (state) => {
          state.mutationLoading = true;
          state.error = null;
        })
        .addCase(operation.fulfilled, (state, action) => {
          state.mutationLoading = false;
          state.selected = payloadData(action);
          const index = state.items.findIndex(
            (item) =>
              (item.id || item._id) ===
              (state.selected?.id || state.selected?._id),
          );
          if (index >= 0) state.items[index] = state.selected;
        })
        .addCase(operation.rejected, (state, action) => {
          state.mutationLoading = false;
          state.error = action.payload?.message || action.payload;
        });
    });
    builder
      .addCase(deleteOfficialLetter.pending, (state) => {
        state.mutationLoading = true;
      })
      .addCase(deleteOfficialLetter.fulfilled, (state, action) => {
        state.mutationLoading = false;
        const id = payloadData(action)?.id;
        state.items = state.items.filter(
          (item) => (item.id || item._id) !== id,
        );
        if ((state.selected?.id || state.selected?._id) === id)
          state.selected = null;
      })
      .addCase(deleteOfficialLetter.rejected, (state, action) => {
        state.mutationLoading = false;
        state.error = action.payload?.message || action.payload;
      });
  },
});

export const { setPage, setLimit, clearSelectedOfficialLetter } =
  officialLetterSlice.actions;
export default officialLetterSlice.reducer;
