import { configureStore } from "@reduxjs/toolkit";

import reducer, {
  fetchOfficialLetters,
  issueOfficialLetter,
  setLimit,
  setPage,
} from "./officialLetterSlice";
import {
  apiIssueOfficialLetter,
  apiListOfficialLetters,
} from "../../services/api/admin/officialLetters";

jest.mock("../../services/api/admin/officialLetters", () => ({
  apiListOfficialLetters: jest.fn(),
  apiGetOfficialLetter: jest.fn(),
  apiCreateOfficialLetter: jest.fn(),
  apiUpdateOfficialLetter: jest.fn(),
  apiDeleteOfficialLetter: jest.fn(),
  apiIssueOfficialLetter: jest.fn(),
  apiVoidOfficialLetter: jest.fn(),
  apiArchiveOfficialLetter: jest.fn(),
  apiUnarchiveOfficialLetter: jest.fn(),
}));

test("list query remains server-paginated and stores backend pagination", async () => {
  apiListOfficialLetters.mockResolvedValueOnce({
    data: {
      items: [{ id: "1", status: "DRAFT" }],
      pagination: { total: 21, page: 2, limit: 10, pages: 3 },
    },
  });
  const store = configureStore({ reducer: { officialLetters: reducer } });
  await store
    .dispatch(
      fetchOfficialLetters({
        search: "Ministry",
        status: "DRAFT",
        page: 2,
        limit: 10,
      }),
    )
    .unwrap();
  expect(apiListOfficialLetters).toHaveBeenCalledWith(
    expect.objectContaining({ search: "Ministry", status: "DRAFT", page: 2 }),
  );
  expect(store.getState().officialLetters.items).toEqual([
    { id: "1", status: "DRAFT" },
  ]);
  expect(store.getState().officialLetters.pagination).toEqual({
    total: 21,
    page: 2,
    limit: 10,
    totalPages: 3,
  });
});

test("pagination reducers reset page when limit changes", () => {
  let state = reducer(undefined, setPage(5));
  state = reducer(state, setLimit(50));
  expect(state.pagination).toEqual(
    expect.objectContaining({ page: 1, limit: 50 }),
  );
});

test("idempotent issue response converges selected letter to authoritative server state", async () => {
  apiIssueOfficialLetter.mockResolvedValueOnce({
    data: {
      data: { id: "1", status: "ISSUED", letterNumber: "MR-2026-000001" },
    },
  });
  const store = configureStore({ reducer: { officialLetters: reducer } });
  await store.dispatch(issueOfficialLetter("1")).unwrap();
  expect(store.getState().officialLetters.selected).toEqual(
    expect.objectContaining({
      status: "ISSUED",
      letterNumber: "MR-2026-000001",
    }),
  );
});
