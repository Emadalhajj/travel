import { createHandleSave } from "./createHandleSave";

test("keeps pricing-period routing inside the save flow", async () => {
  const apiError = {
    message: "Pricing periods are invalid",
    errors: [{ message: "Periods overlap" }],
  };
  const dispatch = jest.fn(() => ({
    unwrap: () => Promise.reject(apiError),
  }));
  const setFormErrors = jest.fn();
  const handleSave = createHandleSave({
    dispatch,
    createAction: jest.fn((payload) => ({ type: "create", payload })),
    formConfig: {
      commonFields: [
        { name: "pricing.pricingPeriods", type: "array", fields: [] },
      ],
    },
    toast: { success: jest.fn() },
    setFormErrors,
    useFormData: false,
  });

  await handleSave({}, { formMode: "create" });

  expect(setFormErrors).toHaveBeenCalledWith({
    "pricing.pricingPeriods": "Periods overlap",
  });
});
