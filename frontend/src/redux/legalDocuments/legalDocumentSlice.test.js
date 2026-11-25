import { configureStore } from "@reduxjs/toolkit";
import legalDocumentReducer, { publishLegalDocument } from "./legalDocumentSlice";
import { publishLegalDocument as publishLegalDocumentRequest } from "../../services/api/admin/legalDocuments";

jest.mock("../../services/api/admin/legalDocuments", () => ({
  publishLegalDocument: jest.fn(),
}));

const createStore = () => configureStore({ reducer: legalDocumentReducer });

test("publishing resolves the server document without an optimistic local transition", async () => {
  const published = { _id: "legal-1", publicationStatus: "PUBLISHED", publishedAt: "2026-10-30T12:00:00.000Z" };
  publishLegalDocumentRequest.mockResolvedValue({ data: published });

  await expect(createStore().dispatch(publishLegalDocument("legal-1")).unwrap()).resolves.toEqual(published);
});

test("publishing preserves a structured API error for the confirmation view", async () => {
  publishLegalDocumentRequest.mockRejectedValue({
    response: { data: { message: "المسودة القانونية غير مكتملة", field: "contentAr" } },
  });

  await expect(createStore().dispatch(publishLegalDocument("legal-1")).unwrap()).rejects.toMatchObject({
    message: "المسودة القانونية غير مكتملة",
    field: "contentAr",
  });
});
