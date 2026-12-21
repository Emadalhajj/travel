import { createHandleSave } from "./createHandleSave";

test("maps a nested pricing period error to its indexed field", async () => {
  const setFormErrors = jest.fn();
  const dispatch = jest.fn(() => ({ unwrap: () => Promise.reject({ "pricing.pricingPeriods[1].price": "Period 2 — Price is required" }) }));
  const save = createHandleSave({ dispatch, createAction: jest.fn(), formConfig: { commonFields: [{ name: "pricing.pricingPeriods", type: "array", fields: [{ name: "price" }] }] }, toast: { success: jest.fn() }, setFormErrors, useFormData: false, lang: "en" });
  await save({}, { formMode: "create" });
  expect(setFormErrors).toHaveBeenCalledWith({ "pricing.pricingPeriods.1.price": "Period 2 — Price is required" });
});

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

test("maps generated attachment errors to the attachment field", async () => {
  const apiError = {
    message: "Invalid attachment URL",
    response: {
      data: {
        errors: { "newAttachments[0].url": "Attachment URL is invalid" },
      },
    },
  };
  const dispatch = jest.fn(() => ({ unwrap: () => Promise.reject(apiError) }));
  const setFormErrors = jest.fn();
  const handleSave = createHandleSave({
    dispatch,
    createAction: jest.fn((payload) => ({ type: "create", payload })),
    formConfig: {
      commonFields: [{ name: "attachments", type: "file-attachment" }],
    },
    toast: { success: jest.fn() },
    setFormErrors,
    useFormData: false,
  });

  await handleSave({}, { formMode: "create" });

  expect(setFormErrors).toHaveBeenCalledWith({
    attachments: "Attachment URL is invalid",
  });
});

test("shows backend errors for unknown fields in the form alert", async () => {
  const apiError = {
    message: "Invalid server-generated field",
    response: {
      data: { errors: { "serverField.deep": "Invalid generated value" } },
    },
  };
  const dispatch = jest.fn(() => ({ unwrap: () => Promise.reject(apiError) }));
  const setFormErrors = jest.fn();
  const handleSave = createHandleSave({
    dispatch,
    createAction: jest.fn((payload) => ({ type: "create", payload })),
    formConfig: { commonFields: [{ name: "name", type: "text" }] },
    toast: { success: jest.fn() },
    setFormErrors,
    useFormData: false,
  });

  await handleSave({}, { formMode: "create" });

  expect(setFormErrors).toHaveBeenCalledWith({
    _form: "Invalid generated value",
  });
});

test("keeps the backend message when a rejected thunk provides a data string", async () => {
  const dispatch = jest.fn(() => ({
    unwrap: () => Promise.reject({ data: 'قيمة الحقل "data" غير صحيحة' }),
  }));
  const setFormErrors = jest.fn();
  const handleSave = createHandleSave({
    dispatch,
    createAction: jest.fn((payload) => ({ type: "create", payload })),
    formConfig: { commonFields: [{ name: "name", type: "text" }] },
    toast: { success: jest.fn() },
    setFormErrors,
    useFormData: false,
  });

  await handleSave({}, { formMode: "create" });

  expect(setFormErrors).toHaveBeenCalledWith({
    _form: 'قيمة الحقل "data" غير صحيحة',
  });
});
