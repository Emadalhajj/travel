import reducer, { setLimit, setPage } from "./tripDepartureSlice";

describe("trip departure pagination ownership", () => {
  it("changes page without fetching and resets page when limit changes", () => {
    const paged = reducer(undefined, setPage(8));
    expect(paged.pagination.page).toBe(8);

    const resized = reducer(paged, setLimit(25));
    expect(resized.pagination).toMatchObject({ page: 1, limit: 25 });
  });
});
