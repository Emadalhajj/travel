import fs from "fs";
import path from "path";

const source = fs.readFileSync(
  path.resolve(__dirname, "./AdminInventoryList.jsx"),
  "utf8",
);
const lookupSource = fs.readFileSync(
  path.resolve(__dirname, "../../../services/api/admin/lookups.js"),
  "utf8",
);
const roomTypeSource = fs.readFileSync(
  path.resolve(__dirname, "../hotels/AdminRoomTypeList.jsx"),
  "utf8",
);

test("TripDeparture inventory resolves the existing SINGLE record then patches it", () => {
  const singleBranch = source.slice(
    source.indexOf('if (formState.inventoryType === "tripDeparture")'),
    source.indexOf("} else {", source.indexOf('if (formState.inventoryType === "tripDeparture")')),
  );

  expect(singleBranch).toContain("apiGetInventory");
  expect(singleBranch).toContain('inventoryType: "tripDeparture"');
  expect(singleBranch).toContain("updateInventory");
  expect(singleBranch).not.toContain("upsertInventoryPeriod");
  expect(singleBranch).toContain("blocked: formState.blocked");
  expect(singleBranch).toContain("notes: formState.notes");
  expect(singleBranch).not.toContain("total: formState.total");
});

test("period inventory keeps using period upsert", () => {
  expect(source).toContain("upsertInventoryPeriod({");
  expect(source).toContain("startDate: formState.startDate");
  expect(source).toContain("endDate: formState.endDate");
  expect(lookupSource).toContain('tripDeparture: "/lookups/trip-departures"');
  expect(source).toContain("tripDepartures: lookups.tripDeparture || []");
});

test("inventory product search is included in the paginated backend query", () => {
  expect(source).toContain('search: "", inventoryType: "", startDate: "", endDate: ""');
  expect(source).toContain("buildQuery(filters, { page: pagination.page, limit: pagination.limit })");
});

test("period delete sends its domain identity and never a synthetic document id", () => {
  expect(source).toContain("deleteInventoryPeriod(deleteModal.id)");
  expect(source).toContain("inventoryType: row.inventoryType");
  expect(source).toContain("itemId: row.itemId");
  expect(source).toContain("startDate: row.startDate");
  expect(source).toContain("endDate: row.endDate");
  expect(source).toContain("getRowKey={(row) => row.rowKey}");
});

test("room inventory handoff opens the existing period form with the selected RoomType", () => {
  expect(roomTypeSource).toContain('navigate("/admin/inventory"');
  expect(roomTypeSource).toContain("inventoryPrefill");
  expect(roomTypeSource).toContain("roomTypeId: room._id");
  expect(source).toContain("location.state?.inventoryPrefill");
  expect(source).toContain('new URLSearchParams(location.search).get("roomTypeId")');
  expect(source).toContain('await loadLookup("roomType")');
  expect(source).toContain('inventoryType: "roomType"');
  expect(source).toContain("itemId: roomTypeId");
});

test("period save preserves the backend field error returned by the rejected thunk", () => {
  expect(source).toContain("const fieldErrors = extractFieldErrors(err)");
  expect(source).toContain("Object.values(fieldErrors)[0]");
  expect(source).toMatch(/setFormErrors\(\s*Object\.keys\(fieldErrors\)\.length/);
});
