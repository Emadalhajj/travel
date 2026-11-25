import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import CheckboxGroupField from "./CheckboxGroupField";

const field = {
  name: "amenities",
  valueMode: "array",
  allowCustomLocalized: true,
  options: [{ key: "wifi", labelAr: "واي فاي", labelEn: "WiFi" }],
};

function Harness() {
  const [state, setState] = useState({ amenities: ["wifi"] });
  return <CheckboxGroupField
    field={field}
    isArabic
    formState={state}
    setFormState={setState}
    fieldErrors={{}}
    helpers={{
      getFieldStatePath: () => "amenities",
      getFieldValue: () => state.amenities,
      clearFieldError: () => {},
    }}
  />;
}

test("adds, de-duplicates, and removes localized custom amenities", () => {
  render(<Harness />);
  fireEvent.change(screen.getByPlaceholderText("اسم المرفق بالعربية"), { target: { value: "مصلى" } });
  fireEvent.change(screen.getByPlaceholderText("اسم المرفق بالإنجليزية"), { target: { value: "Prayer room" } });
  fireEvent.click(screen.getByRole("button", { name: "إضافة المرفق" }));
  expect(screen.getByText("مصلى")).toBeTruthy();

  fireEvent.change(screen.getByPlaceholderText("اسم المرفق بالعربية"), { target: { value: "مصلى" } });
  fireEvent.change(screen.getByPlaceholderText("اسم المرفق بالإنجليزية"), { target: { value: "Prayer room" } });
  fireEvent.click(screen.getByRole("button", { name: "إضافة المرفق" }));
  expect(screen.getAllByText("مصلى")).toHaveLength(1);

  fireEvent.click(screen.getByRole("button", { name: "حذف مصلى" }));
  expect(screen.queryByText("مصلى")).toBeNull();
});
