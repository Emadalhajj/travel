import { createRef, StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import UniversalForm from "./UniversalForm";
import i18n from "../../i18n";
import { visaFormConfig } from "../common/ModalForms/visa/visaFormConfig";
import { roomTypeFormConfig } from "../common/ModalForms/hotel/roomTypeFormConfig";

jest.mock("../shared/accommodation/HotelMap", () => () => null);

const config = {
  conditionKey: "tripType",
  commonFields: [
    {
      name: "tripType",
      labelAr: "نوع الرحلة",
      labelEn: "Trip type",
      type: "select",
      options: [{ value: "transport", labelAr: "نقل", labelEn: "Transport" }],
    },
    {
      name: "capacity.maxAdults",
      labelAr: "عدد البالغين",
      labelEn: "Max adults",
      type: "number",
      required: true,
      min: 1,
    },
  ],
  conditionalFields: { transport: [] },
};

describe("UniversalForm field errors", () => {
  it("validates both languages in room pricing periods before saving", async () => {
    await i18n.changeLanguage("ar");
    const formRef = createRef();
    const onSave = jest.fn();
    const pricingField = roomTypeFormConfig().commonFields.find((field) => field.name === "pricing.pricingPeriods");
    const { unmount } = render(<UniversalForm ref={formRef} onSave={onSave} config={{ commonFields: [pricingField] }} initialData={{ pricing: { pricingPeriods: [{ nameAr: "Season", nameEn: "موسم", periodType: "weekend", price: 400 }] } }} />);
    await screen.findByDisplayValue("Season");
    await act(async () => formRef.current.submit());
    expect(screen.getByText("يرجى إدخال النص باللغة العربية")).toBeTruthy();
    expect(screen.getByText("يرجى إدخال النص باللغة الإنجليزية")).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/اسم الفترة \(عربي\)/), { target: { value: "موسم" } });
    fireEvent.change(screen.getByLabelText(/اسم الفترة \(إنجليزي\)/), { target: { value: "Season" } });
    expect(screen.queryByText("يرجى إدخال النص باللغة العربية")).toBeNull();
    expect(screen.queryByText("يرجى إدخال النص باللغة الإنجليزية")).toBeNull();
    await act(async () => formRef.current.submit());
    expect(onSave).toHaveBeenCalled();
    unmount();
    await i18n.changeLanguage("en");
  });
  it("preserves conditional array values during edit in StrictMode", async () => {
    const editConfig = {
      conditionKey: "type",
      commonFields: [{
        name: "type",
        labelAr: "النوع",
        labelEn: "Type",
        type: "select",
        options: [{ value: "LAND", labelAr: "بري", labelEn: "Land" }],
      }],
      conditionalFields: {
        LAND: [{
          name: "routeStops",
          labelAr: "محطات المسار",
          labelEn: "Route stops",
          type: "array",
          fields: [{ name: "location", labelAr: "الموقع", labelEn: "Location" }],
        }],
      },
    };

    render(
      <StrictMode>
        <UniversalForm
          config={editConfig}
          initialData={{
            type: "LAND",
            routeStops: [{ location: "تعز" }, { location: "عدن" }],
          }}
        />
      </StrictMode>,
    );

    expect(await screen.findByDisplayValue("تعز")).toBeTruthy();
    expect(await screen.findByDisplayValue("عدن")).toBeTruthy();
  });

  it("initializes explicit and specification field paths consistently", async () => {
    render(
      <UniversalForm
        config={{
          commonFields: [
            {
              name: "city",
              path: "location.city",
              labelAr: "المدينة",
              labelEn: "City",
            },
            {
              name: "capacity",
              isSpec: true,
              labelAr: "السعة",
              labelEn: "Capacity",
            },
          ],
        }}
        initialData={{
          location: { city: "Makkah" },
          specs: { capacity: "4" },
        }}
      />,
    );

    expect(await screen.findByDisplayValue("Makkah")).toBeTruthy();
    expect(await screen.findByDisplayValue("4")).toBeTruthy();
  });

  it("uses a shared field initialValue to preserve a legacy tax configuration", async () => {
    render(
      <UniversalForm
        config={{
          commonFields: [{
            name: "pricingPolicy.tax.calculationMethod",
            labelAr: "طريقة احتساب الضريبة",
            labelEn: "Tax Calculation Method",
            type: "select",
            initialValue: (data) => (
              data?.pricingPolicy?.tax?.enabled
                ? data.pricingPolicy.tax.inclusive ? "INCLUSIVE" : "EXCLUSIVE"
                : "NONE"
            ),
            options: [
              { value: "NONE", labelAr: "بدون ضريبة", labelEn: "No tax" },
              { value: "INCLUSIVE", labelAr: "شامل", labelEn: "Inclusive" },
              { value: "EXCLUSIVE", labelAr: "إضافة", labelEn: "Exclusive" },
            ],
          }],
        }}
        initialData={{ pricingPolicy: { tax: { enabled: true, inclusive: true } } }}
      />,
    );

    expect((await screen.findByRole("combobox", { name: "Tax Calculation Method" })).value).toBe("INCLUSIVE");
  });

  it("runs a field initial selection transform after applying its default", async () => {
    render(
      <UniversalForm
        config={{
          commonFields: [{
            name: "countryCode",
            labelAr: "الدولة",
            labelEn: "Country",
            type: "select",
            defaultValue: "SA",
            onInitialValue: ({ value, next }) => ({
              ...next,
              country: { ar: value === "SA" ? "المملكة العربية السعودية" : "", en: "Saudi Arabia" },
            }),
            options: [{ value: "SA", labelAr: "السعودية", labelEn: "Saudi Arabia" }],
          }],
        }}
      />,
    );

    expect((await screen.findByRole("combobox", { name: "Country" })).value).toBe("SA");
  });

  it("keeps an optional checkbox false when its computed initial value is absent", async () => {
    const formRef = createRef();

    render(
      <UniversalForm
        ref={formRef}
        config={{
          commonFields: [{
            name: "pricingPolicy.discount.enabled",
            labelAr: "تطبيق خصم إداري",
            labelEn: "Apply admin discount",
            type: "checkbox",
            defaultValue: false,
            initialValue: (data) => data?.pricingPolicy?.discount?.enabled,
          }],
        }}
      />,
    );

    await waitFor(() => {
      expect(formRef.current?.getValues()).toMatchObject({
        pricingPolicy: { discount: { enabled: false } },
      });
    });
  });

  it("initializes the default Visa country object before a save payload is built", async () => {
    const formRef = createRef();
    const countries = [{
      code: "SA",
      nameAr: "المملكة العربية السعودية",
      nameEn: "Saudi Arabia",
    }];

    render(<UniversalForm ref={formRef} config={visaFormConfig([], countries)} />);

    await waitFor(() => {
      expect(formRef.current?.getValues()).toMatchObject({
        countryCode: "SA",
        country: {
          ar: "المملكة العربية السعودية",
          en: "Saudi Arabia",
        },
      });
    });
  });

  it("shows immediate and backend errors below a nested conditional field", async () => {
    await i18n.changeLanguage("ar");
    const { rerender, unmount } = render(
      <UniversalForm
        config={config}
        initialData={{ tripType: "transport", capacity: { maxAdults: 1 } }}
      />,
    );

    const input = await screen.findByRole("spinbutton");
    fireEvent.change(input, { target: { value: "0" } });
    expect(await screen.findByText("يجب ألا تقل القيمة عن 1")).toBeTruthy();

    rerender(
      <UniversalForm
        config={config}
        initialData={{ tripType: "transport", capacity: { maxAdults: 1 } }}
        errors={{ "capacity.maxAdults": "خطأ قادم من الخادم" }}
      />,
    );
    expect(await screen.findByText("خطأ قادم من الخادم")).toBeTruthy();
    unmount();
    await i18n.changeLanguage("en");
  });

  it("links a normal field to its centralized help text", async () => {
    render(
      <UniversalForm
        config={{
          commonFields: [{
            name: "policyCode",
            labelAr: "رمز السياسة",
            labelEn: "Policy code",
            helpTextAr: "شرح الحقل",
            helpTextEn: "Field guidance",
          }],
        }}
        initialData={{ policyCode: "POL-1" }}
      />,
    );

    const input = await screen.findByDisplayValue("POL-1");
    const help = screen.getByText("Field guidance");
    expect(input.getAttribute("aria-describedby")).toBe(help.parentElement.id);
  });

  it("keeps the basic select controlled while applying tokens, help, and its configured placeholder", async () => {
    const formRef = createRef();
    const onSave = jest.fn();

    render(
      <UniversalForm
        ref={formRef}
        onSave={onSave}
        config={{
          commonFields: [{
            name: "serviceType",
            labelAr: "نوع الخدمة",
            labelEn: "Service type",
            type: "select",
            required: true,
            placeholderAr: "اختر الخدمة",
            placeholderEn: "Choose a service",
            helpTextAr: "اختر النوع المناسب.",
            helpTextEn: "Choose the appropriate type.",
            options: [
              { value: "VISA", labelAr: "تأشيرة", labelEn: "Visa" },
              { value: "TRIP", labelAr: "رحلة", labelEn: "Trip" },
            ],
          }],
        }}
      />,
    );

    const select = await screen.findByRole("combobox", { name: "Service type" });
    expect(select.value).toBe("");
    expect(select.classList.contains("!h-input")).toBe(true);
    expect(select.classList.contains("!rounded-app")).toBe(true);
    expect(select.classList.contains("!border-line")).toBe(true);
    expect(select.classList.contains("custom-select-trigger")).toBe(true);
    expect(select.getAttribute("dir")).toBe("ltr");
    expect(select.getAttribute("aria-required")).toBe("true");
    expect(select.textContent).toContain("Choose a service");

    fireEvent.click(select);
    fireEvent.click(screen.getByRole("option", { name: "Visa" }));
    await act(async () => {
      formRef.current.submit();
    });

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ serviceType: "VISA" }));
  });

  it("preserves basic select defaults, native keyboard focus, disabled state, and validation errors", async () => {
    const formRef = createRef();
    const onSave = jest.fn();

    render(
      <UniversalForm
        ref={formRef}
        onSave={onSave}
        config={{
          commonFields: [
            {
              name: "existingChoice",
              labelAr: "الخيار الحالي",
              labelEn: "Existing choice",
              type: "select",
              required: true,
              helpTextAr: "شرح الخيار.",
              helpTextEn: "Choice guidance.",
              options: [{ value: "0", labelAr: "صفر", labelEn: "Zero" }],
            },
            {
              name: "requiredChoice",
              labelAr: "خيار مطلوب",
              labelEn: "Required choice",
              type: "select",
              required: true,
              options: [{ value: "false", labelAr: "لا", labelEn: "No" }],
            },
            {
              name: "lockedChoice",
              labelAr: "خيار مقفل",
              labelEn: "Locked choice",
              type: "select",
              disabled: true,
              options: [{ value: "A", labelAr: "أ", labelEn: "A" }],
            },
          ],
        }}
        initialData={{ existingChoice: 0, lockedChoice: "A" }}
      />,
    );

    const existingChoice = await screen.findByRole("combobox", { name: "Existing choice" });
    const requiredChoice = screen.getByRole("combobox", { name: "Required choice" });
    const lockedChoice = screen.getByRole("combobox", { name: "Locked choice" });

    expect(existingChoice.value).toBe("0");
    expect(formRef.current.getValues().existingChoice).toBe(0);
    expect(existingChoice.getAttribute("aria-describedby")).toContain("field-help-existingChoice");
    expect(lockedChoice.disabled).toBe(true);

    existingChoice.focus();
    fireEvent.keyDown(existingChoice, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("option", { name: "Zero" }));

    await act(async () => {
      formRef.current.submit();
    });

    const error = await screen.findByRole("alert");
    expect(error.textContent).toBe("This field is required");
    expect(requiredChoice.getAttribute("aria-invalid")).toBe("true");
    expect(requiredChoice.getAttribute("aria-describedby")).toBe(error.id);
    expect(requiredChoice.classList.contains("!border-danger")).toBe(true);

    fireEvent.click(requiredChoice);
    fireEvent.click(screen.getByRole("option", { name: "No" }));
    await act(async () => {
      formRef.current.submit();
    });
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      existingChoice: 0,
      requiredChoice: "false",
    }));
  });

  it("keeps basic controls controlled while applying shared tokens, placeholders, and RTL-aware directions", async () => {
    const formRef = createRef();
    const onSave = jest.fn();

    render(
      <UniversalForm
        ref={formRef}
        onSave={onSave}
        config={{
          commonFields: [
            { name: "name", labelAr: "الاسم", labelEn: "Name", required: true, placeholderAr: "اكتب الاسم", placeholderEn: "Enter name" },
            { name: "notes", labelAr: "ملاحظات", labelEn: "Notes", type: "textarea", placeholderAr: "أضف ملاحظة", placeholderEn: "Add a note" },
            { name: "quantity", labelAr: "الكمية", labelEn: "Quantity", type: "number", required: true },
            { name: "email", labelAr: "البريد", labelEn: "Email", type: "email", required: true },
            { name: "password", labelAr: "كلمة المرور", labelEn: "Password", type: "password", required: true },
            { name: "reference", labelAr: "المرجع", labelEn: "Reference", readOnly: true },
            { name: "locked", labelAr: "مقفل", labelEn: "Locked", disabled: true },
          ],
        }}
        initialData={{
          name: "Ali",
          notes: "Initial note",
          quantity: 3,
          email: "ali@example.com",
          password: "secret",
          reference: "REF-1",
          locked: "LOCKED",
        }}
      />,
    );

    const name = await screen.findByDisplayValue("Ali");
    const notes = screen.getByDisplayValue("Initial note");
    const quantity = screen.getByRole("spinbutton");
    const email = screen.getByDisplayValue("ali@example.com");
    const password = screen.getByDisplayValue("secret");
    const reference = screen.getByDisplayValue("REF-1");
    const locked = screen.getByDisplayValue("LOCKED");

    [name, notes, quantity, email, password].forEach((control) => {
      expect(control.classList.contains("!rounded-app")).toBe(true);
      expect(control.classList.contains("!border-line")).toBe(true);
    });
    expect(name.getAttribute("placeholder")).toBe("Enter name");
    expect(notes.getAttribute("placeholder")).toBe("Add a note");
    expect(email.getAttribute("dir")).toBe("ltr");
    expect(quantity.getAttribute("dir")).toBe("ltr");
    expect(password.getAttribute("dir")).toBe("ltr");
    expect(reference.readOnly).toBe(true);
    expect(locked.disabled).toBe(true);

    fireEvent.change(quantity, { target: { value: "12" } });
    await act(async () => {
      formRef.current.submit();
    });

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ quantity: 12 }));
    });
  });

  it("associates required-field errors with the input without replacing form validation", async () => {
    const formRef = createRef();

    render(
      <UniversalForm
        ref={formRef}
        config={{
          commonFields: [{
            name: "email",
            labelAr: "البريد",
            labelEn: "Email",
            type: "email",
            required: true,
            helpTextAr: "استخدم البريد الرسمي.",
            helpTextEn: "Use the official email.",
          }],
        }}
      />,
    );

    await act(async () => {
      formRef.current.submit();
    });

    const error = await screen.findByRole("alert");
    const input = screen.getByRole("textbox", { name: /email/i });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(error.id);
    expect(error.textContent).toBe("This field is required");
  });

  it("keeps Arabic text fields RTL while preserving LTR email input", async () => {
    await i18n.changeLanguage("ar");

    const { unmount } = render(
      <UniversalForm
        config={{
          commonFields: [
            { name: "name", labelAr: "الاسم", labelEn: "Name", placeholderAr: "اكتب الاسم", placeholderEn: "Enter name" },
            { name: "email", labelAr: "البريد", labelEn: "Email", type: "email" },
            { name: "serviceType", labelAr: "نوع الخدمة", labelEn: "Service type", type: "select", options: [{ value: "VISA", labelAr: "تأشيرة", labelEn: "Visa" }] },
          ],
        }}
        initialData={{ name: "أحمد", email: "ahmed@example.com", serviceType: "VISA" }}
      />,
    );

    const name = await screen.findByDisplayValue("أحمد");
    const email = screen.getByDisplayValue("ahmed@example.com");
    const serviceType = screen.getByRole("combobox", { name: "نوع الخدمة" });
    expect(name.getAttribute("dir")).toBe("rtl");
    expect(name.getAttribute("placeholder")).toBe("اكتب الاسم");
    expect(email.getAttribute("dir")).toBe("ltr");
    expect(email.classList.contains("!text-left")).toBe(true);
    expect(serviceType.getAttribute("dir")).toBe("rtl");
    expect(serviceType.value).toBe("VISA");

    unmount();
    await i18n.changeLanguage("en");
  });
});
