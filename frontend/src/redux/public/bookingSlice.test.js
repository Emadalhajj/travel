import reducer, {
  ensurePublicDraftBooking,
  createPublicDraftBooking,
  updatePublicDraftBooking,
  updatePublicDraftCart,
  fetchPublicDraftBookingById,
  resumePublicDraftBooking,
} from "./bookingSlice";
import { configureStore } from "@reduxjs/toolkit";
import * as bookingApi from "../../services/api/public/bookingApi";
import { logoutUser, loginUser } from "../auth/authSlice";
import { rootReducer } from "../store";

describe("public draft reuse policy", () => {
  const draft = { _id: "draft-1", customer: { name: "Test" } };
  let now;

  beforeEach(() => {
    now = 1_000_000;
    jest.spyOn(Date, "now").mockImplementation(() => now);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const runEnsure = (publicBooking, draftId = "draft-1", options) => {
    const dispatched = { type: "request" };
    const dispatch = jest.fn(() => dispatched);
    const result = ensurePublicDraftBooking(draftId, options)(
      dispatch,
      () => ({ publicBooking }),
    );
    return { dispatch, result, dispatched };
  };

  it("fetches when Redux has no draft", () => {
    const { dispatch, result, dispatched } = runEnsure({
      draftBooking: null,
      draftLoadedAt: null,
      draftLoading: false,
    });

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(result).toBe(dispatched);
  });

  it("reuses the same fresh draft", async () => {
    const { dispatch, result } = runEnsure({
      draftBooking: draft,
      draftLoadedAt: now - 30_000,
      draftLoading: false,
    });

    await expect(result).resolves.toEqual({ cached: true, data: draft });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each([
    ["a different draft", "draft-2", 30_000, undefined],
    ["an expired draft", "draft-1", 60_000, undefined],
    ["a forced refresh", "draft-1", 30_000, { force: true }],
  ])("fetches for %s", (_label, draftId, age, options) => {
    const { dispatch } = runEnsure({
      draftBooking: draft,
      draftLoadedAt: now - age,
      draftLoading: false,
    }, draftId, options);

    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("refreshes draftLoadedAt after an update", () => {
    const next = reducer(undefined, updatePublicDraftBooking.fulfilled({ data: draft }));

    expect(next.draftBooking).toEqual(draft);
    expect(next.draftLoadedAt).toBe(now);
  });
});

describe("public draft request safety", () => {
  const first = { _id: "draft-1", __v: 1 };
  const newer = { _id: "draft-1", __v: 2 };
  const second = { _id: "draft-2", __v: 1 };

  it("keeps the newer cart version when update responses arrive out of order", () => {
    const args = { draftId: "draft-1", data: { expectedVersion: 1, items: [] } };
    let state = reducer(undefined, updatePublicDraftCart.pending("older", args));
    state = reducer(state, updatePublicDraftCart.pending("newer", args));
    state = reducer(state, updatePublicDraftCart.fulfilled({ data: newer }, "newer", args));
    state = reducer(state, updatePublicDraftCart.fulfilled({ data: first }, "older", args));
    expect(state.draftBooking).toEqual(newer);
  });

  it("passes expectedVersion unchanged to the cart endpoint", async () => {
    const update = jest.spyOn(bookingApi, "apiUpdateDraftCart").mockResolvedValue({ data: newer });
    const store = configureStore({ reducer: { publicBooking: reducer } });
    const data = { expectedVersion: 1, items: [] };
    await store.dispatch(updatePublicDraftCart({ draftId: "draft-1", data })).unwrap();
    expect(update).toHaveBeenCalledWith("draft-1", data);
    expect(store.getState().publicBooking.draftBooking).toEqual(newer);
    update.mockRestore();
  });

  it("keeps the latest request when responses arrive in reverse order", () => {
    let state = reducer(undefined, fetchPublicDraftBookingById.pending("first", "draft-1"));
    state = reducer(state, fetchPublicDraftBookingById.pending("second", "draft-1"));
    state = reducer(state, fetchPublicDraftBookingById.fulfilled({ data: newer }, "second", "draft-1"));
    state = reducer(state, fetchPublicDraftBookingById.fulfilled({ data: first }, "first", "draft-1"));
    expect(state.draftBooking).toEqual(newer);
    expect(state.draftLoading).toBe(false);
  });

  it("does not replace an update with an older in-flight fetch", () => {
    let state = reducer(undefined, fetchPublicDraftBookingById.pending("fetch", "draft-1"));
    state = reducer(state, updatePublicDraftBooking.pending("update", { draftId: "draft-1" }));
    state = reducer(state, updatePublicDraftBooking.fulfilled({ data: newer }, "update", { draftId: "draft-1" }));
    state = reducer(state, fetchPublicDraftBookingById.fulfilled({ data: first }, "fetch", "draft-1"));
    expect(state.draftBooking).toEqual(newer);
  });

  it("retains the latest version when mutation responses arrive out of order", () => {
    let state = reducer(undefined, updatePublicDraftBooking.pending("older", { draftId: "draft-1" }));
    state = reducer(state, updatePublicDraftBooking.pending("newer", { draftId: "draft-1" }));
    state = reducer(state, updatePublicDraftBooking.fulfilled({ data: newer }, "newer", { draftId: "draft-1" }));
    state = reducer(state, updatePublicDraftBooking.fulfilled({ data: first }, "older", { draftId: "draft-1" }));
    expect(state.draftBooking).toEqual(newer);
  });

  it("rejects an older version even from the latest fetch", () => {
    let state = reducer(undefined, updatePublicDraftBooking.fulfilled({ data: newer }));
    state = reducer(state, fetchPublicDraftBookingById.pending("fetch", "draft-1"));
    state = reducer(state, fetchPublicDraftBookingById.fulfilled({ data: first }, "fetch", "draft-1"));
    expect(state.draftBooking).toEqual(newer);
  });

  it("ignores a previous draft response after navigation", () => {
    let state = reducer(undefined, fetchPublicDraftBookingById.pending("first", "draft-1"));
    state = reducer(state, fetchPublicDraftBookingById.pending("second", "draft-2"));
    state = reducer(state, fetchPublicDraftBookingById.fulfilled({ data: second }, "second", "draft-2"));
    state = reducer(state, fetchPublicDraftBookingById.fulfilled({ data: first }, "first", "draft-1"));
    expect(state.draftBooking).toEqual(second);
  });

  it("does not replace the newly selected draft with a previous update response", () => {
    let state = reducer(undefined, updatePublicDraftBooking.pending("update", { draftId: "draft-1" }));
    state = reducer(state, fetchPublicDraftBookingById.pending("fetch", "draft-2"));
    state = reducer(state, fetchPublicDraftBookingById.fulfilled({ data: second }, "fetch", "draft-2"));
    state = reducer(state, updatePublicDraftBooking.fulfilled({ data: newer }, "update", { draftId: "draft-1" }));
    expect(state.draftBooking).toEqual(second);
  });

  it("does not restore an in-flight fetch or update after logout", () => {
    let state = rootReducer(undefined, fetchPublicDraftBookingById.pending("fetch", "draft-1"));
    state = rootReducer(state, updatePublicDraftBooking.pending("update", { draftId: "draft-1" }));
    state = rootReducer(state, logoutUser());
    state = rootReducer(state, fetchPublicDraftBookingById.fulfilled({ data: first }, "fetch", "draft-1"));
    state = rootReducer(state, updatePublicDraftBooking.fulfilled({ data: newer }, "update", { draftId: "draft-1" }));
    expect(state.publicBooking.draftBooking).toBeNull();
    expect(state.publicBooking.draftLoading).toBe(false);
  });

  it("invalidates in-flight requests on account login", () => {
    let state = reducer(undefined, fetchPublicDraftBookingById.pending("fetch", "draft-1"));
    state = reducer(state, loginUser.fulfilled({ user: { _id: "other-user" } }, "login"));
    state = reducer(state, fetchPublicDraftBookingById.fulfilled({ data: first }, "fetch", "draft-1"));
    expect(state.draftBooking).toBeNull();
  });

  it("permits a forced refresh while the same draft is loading", () => {
    const dispatch = jest.fn();
    ensurePublicDraftBooking("draft-1", { force: true })(dispatch, () => ({ publicBooking: { draftBooking: first, draftLoadedAt: Date.now(), draftLoading: true, draftRequestDraftId: "draft-1", draftRequestId: "pending" } }));
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});

describe("draft recovery", () => {
  afterEach(() => jest.restoreAllMocks());

  it("does not return a created draft after logout", async () => {
    const store = configureStore({ reducer: rootReducer });
    let release;
    jest.spyOn(bookingApi, "apiCreateDraftBooking").mockReturnValue(new Promise((resolve) => { release = resolve; }));
    const pending = store.dispatch(createPublicDraftBooking({}));
    store.dispatch(logoutUser());
    release({ data: { _id: "draft-1", __v: 0 } });
    await expect(pending.unwrap()).rejects.toEqual({ code: "DRAFT_RECOVERY_SUPERSEDED" });
    expect(store.getState().publicBooking.draftBooking).toBeNull();
  });

  it("does not return a cart update after another draft becomes active", async () => {
    const store = configureStore({ reducer: rootReducer });
    let release;
    jest.spyOn(bookingApi, "apiUpdateDraftCart").mockReturnValue(new Promise((resolve) => { release = resolve; }));
    const pending = store.dispatch(updatePublicDraftCart({ draftId: "draft-1", data: { expectedVersion: 1 } }));
    store.dispatch(fetchPublicDraftBookingById.pending("other", "draft-2"));
    release({ data: { _id: "draft-1", __v: 2 } });
    await expect(pending.unwrap()).rejects.toEqual({ code: "DRAFT_RECOVERY_SUPERSEDED" });
  });

  it("rejects a fetch response superseded by another draft before returning it", async () => {
    const store = configureStore({ reducer: rootReducer });
    let release;
    jest.spyOn(bookingApi, "apiGetDraftBookingById").mockImplementation((id) => id === "draft-1" ? new Promise((resolve) => { release = resolve; }) : Promise.resolve({ data: { _id: "draft-2", __v: 2 } }));
    const previous = store.dispatch(fetchPublicDraftBookingById("draft-1"));
    await store.dispatch(fetchPublicDraftBookingById("draft-2")).unwrap();
    release({ data: { _id: "draft-1", __v: 1 } });
    await expect(previous.unwrap()).rejects.toEqual({ code: "DRAFT_RECOVERY_SUPERSEDED" });
    expect(store.getState().publicBooking.draftBooking._id).toBe("draft-2");
  });

  it("rejects a fetch response after the account changes", async () => {
    const store = configureStore({ reducer: rootReducer });
    let release;
    jest.spyOn(bookingApi, "apiGetDraftBookingById").mockReturnValue(new Promise((resolve) => { release = resolve; }));
    const previous = store.dispatch(fetchPublicDraftBookingById("draft-1"));
    store.dispatch(loginUser.fulfilled({ user: { _id: "other-user" } }, "login"));
    release({ data: { _id: "draft-1", __v: 1 } });
    await expect(previous.unwrap()).rejects.toEqual({ code: "DRAFT_RECOVERY_SUPERSEDED" });
    expect(store.getState().publicBooking.draftBooking).toBeNull();
  });

  it("revalidates and force-fetches the authoritative draft into Redux", async () => {
    const store = configureStore({ reducer: rootReducer });
    jest.spyOn(bookingApi, "apiResumeDraftBooking").mockResolvedValue({});
    jest.spyOn(bookingApi, "apiGetDraftBookingById").mockResolvedValue({ data: { _id: "draft-1", __v: 3 } });
    await expect(store.dispatch(resumePublicDraftBooking("draft-1")).unwrap()).resolves.toEqual({ data: { _id: "draft-1", __v: 3 } });
    expect(store.getState().publicBooking.draftBooking.__v).toBe(3);
    expect(bookingApi.apiGetDraftBookingById).toHaveBeenCalledTimes(1);
  });

  it("does not fetch or restore a previous account after logout during resume", async () => {
    const store = configureStore({ reducer: rootReducer });
    let release;
    jest.spyOn(bookingApi, "apiResumeDraftBooking").mockReturnValue(new Promise((resolve) => { release = resolve; }));
    jest.spyOn(bookingApi, "apiGetDraftBookingById");
    const pending = store.dispatch(resumePublicDraftBooking("draft-1"));
    store.dispatch(logoutUser());
    release({});
    await expect(pending.unwrap()).rejects.toEqual({ code: "DRAFT_RECOVERY_SUPERSEDED" });
    expect(bookingApi.apiGetDraftBookingById).not.toHaveBeenCalled();
    expect(store.getState().publicBooking.draftBooking).toBeNull();
  });

  it("ignores a recovery superseded by another draft", async () => {
    const store = configureStore({ reducer: rootReducer });
    let release;
    jest.spyOn(bookingApi, "apiResumeDraftBooking").mockImplementation((id) => id === "draft-1" ? new Promise((resolve) => { release = resolve; }) : Promise.resolve({}));
    jest.spyOn(bookingApi, "apiGetDraftBookingById").mockResolvedValue({ data: { _id: "draft-2", __v: 2 } });
    const previous = store.dispatch(resumePublicDraftBooking("draft-1"));
    await store.dispatch(resumePublicDraftBooking("draft-2")).unwrap();
    release({});
    await expect(previous.unwrap()).rejects.toEqual({ code: "DRAFT_RECOVERY_SUPERSEDED" });
    expect(store.getState().publicBooking.draftBooking._id).toBe("draft-2");
    expect(bookingApi.apiGetDraftBookingById).toHaveBeenCalledTimes(1);
  });
});
