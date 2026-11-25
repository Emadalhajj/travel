import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { handleApiError } from "../../Utils/handleApiError";
import { publishLegalDocument as publishLegalDocumentRequest } from "../../services/api/admin/legalDocuments";

export const publishLegalDocument = createAsyncThunk(
  "legalDocuments/publish",
  async (id, { rejectWithValue }) => {
    try {
      const response = await publishLegalDocumentRequest(id);
      return response.data;
    } catch (error) {
      return handleApiError(error, rejectWithValue, "ar", { structured: true });
    }
  },
);

const legalDocumentSlice = createSlice({
  name: "legalDocuments",
  initialState: { publishLoading: false, error: null },
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(publishLegalDocument.pending, (state) => {
        state.publishLoading = true;
        state.error = null;
      })
      .addCase(publishLegalDocument.fulfilled, (state) => {
        state.publishLoading = false;
      })
      .addCase(publishLegalDocument.rejected, (state, action) => {
        state.publishLoading = false;
        state.error = action.payload || action.error?.message || null;
      });
  },
});

export default legalDocumentSlice.reducer;
