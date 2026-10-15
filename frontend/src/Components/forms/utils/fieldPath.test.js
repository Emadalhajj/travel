import { getFieldPath } from "./fieldPath";

describe("getFieldPath", () => {
  it("prioritizes an explicit path", () => {
    expect(getFieldPath({ name: "city", path: "location.city" })).toBe(
      "location.city",
    );
  });

  it("places specification fields below specs", () => {
    expect(getFieldPath({ name: "capacity", isSpec: true })).toBe(
      "specs.capacity",
    );
  });

  it("uses the field name by default", () => {
    expect(getFieldPath({ name: "nameAr" })).toBe("nameAr");
    expect(getFieldPath()).toBeUndefined();
  });
});
