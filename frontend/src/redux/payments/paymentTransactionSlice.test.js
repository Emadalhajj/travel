import reducer, { fetchPaymentTransactions } from "./paymentTransactionSlice";

test("a late transaction-list response cannot replace the active tab result", () => {
  const firstRequest = "first-request";
  const secondRequest = "second-request";
  let state = reducer(undefined, fetchPaymentTransactions.pending(firstRequest, { page: 1 }));

  expect(state.items).toEqual([]);
  expect(state.listLoading).toBe(true);

  state = reducer(state, fetchPaymentTransactions.pending(secondRequest, { page: 1 }));
  state = reducer(state, fetchPaymentTransactions.fulfilled({
    data: [{ transactionId: "current" }],
    pagination: { page: 1 },
  }, secondRequest, { page: 1 }));
  state = reducer(state, fetchPaymentTransactions.fulfilled({
    data: [{ transactionId: "stale" }],
    pagination: { page: 1 },
  }, firstRequest, { page: 1 }));

  expect(state.items).toEqual([{ transactionId: "current" }]);
  expect(state.listLoading).toBe(false);
});
