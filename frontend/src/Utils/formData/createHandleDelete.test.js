import { createHandleDelete } from "./createHandleDelete";

test("runs the standard delete contract and refreshes without awaiting it", async () => {
  const deleteRequest = { type: "entity/delete", payload: "entity-1" };
  const refreshRequest = { type: "entity/fetch" };
  const refreshAction = jest.fn(() => refreshRequest);
  const deleteAction = jest.fn(() => deleteRequest);
  const unwrap = jest.fn(() => Promise.resolve());
  const dispatch = jest.fn((action) =>
    action === deleteRequest ? { unwrap } : undefined,
  );
  const toast = { success: jest.fn(), error: jest.fn() };
  const closeDelete = jest.fn();
  const handleDelete = createHandleDelete({
    dispatch,
    deleteAction,
    refreshAction,
    toast,
    lang: "en",
    closeDelete,
  });

  await handleDelete("entity-1");

  expect(deleteAction).toHaveBeenCalledWith("entity-1");
  expect(unwrap).toHaveBeenCalledTimes(1);
  expect(toast.success).toHaveBeenCalledWith("Deleted successfully");
  expect(refreshAction).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenNthCalledWith(2, refreshRequest);
  expect(closeDelete).toHaveBeenCalledTimes(1);
  expect(toast.error).not.toHaveBeenCalled();
});

test("reports delete errors and closes without refreshing", async () => {
  const apiError = { message: "Delete failed" };
  const deleteRequest = { type: "entity/delete", payload: "entity-1" };
  const refreshAction = jest.fn(() => ({ type: "entity/fetch" }));
  const dispatch = jest.fn(() => ({
    unwrap: () => Promise.reject(apiError),
  }));
  const toast = { success: jest.fn(), error: jest.fn() };
  const closeDelete = jest.fn();
  const handleDelete = createHandleDelete({
    dispatch,
    deleteAction: jest.fn(() => deleteRequest),
    refreshAction,
    toast,
    lang: "en",
    closeDelete,
  });

  await handleDelete("entity-1");

  expect(toast.error).toHaveBeenCalledWith("Delete failed");
  expect(toast.success).not.toHaveBeenCalled();
  expect(refreshAction).not.toHaveBeenCalled();
  expect(closeDelete).toHaveBeenCalledTimes(1);
});
