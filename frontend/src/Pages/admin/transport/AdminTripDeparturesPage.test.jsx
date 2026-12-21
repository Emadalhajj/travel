import { departureOperationErrorMessage } from "./AdminTripDeparturesPage";
import { handleApiError } from "../../../Utils/handleApiError";

jest.mock("../../../Components/forms/UniversalFormModal", () => () => null);

test.each([
  ["capacity.totalSeats", "السعة الكلية مطلوبة للجدولة"],
  ["departureAt", "لا يمكن جدولة مغادرة بتاريخ ماضٍ"],
])("shows the server message for a rejected schedule field %s", (field, message) => {
  const rejectedValue = handleApiError({ response: { data: { field, message } } }, (value) => value, "ar");
  expect(departureOperationErrorMessage(rejectedValue, "ar")).toBe(message);
});

test("preserves general scheduling errors", () => {
  expect(departureOperationErrorMessage("Schedule unavailable", "en")).toBe("Schedule unavailable");
  expect(departureOperationErrorMessage({ response: { data: { field: "departureAt", message: "Departure is past" } } }, "en")).toBe("Departure is past");
});
