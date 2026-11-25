import buildPaymentConfigurationFormConfig from "./paymentConfigurationFormConfig";

const paymentMethods = [
  {
    code: "BANK_TRANSFER",
    nameAr: "تحويل بنكي",
    nameEn: "Bank Transfer",
    requiresBankAccount: true,
    isActive: true,
  },
  {
    code: "CARD",
    nameAr: "الدفع الإلكتروني",
    nameEn: "Online Payment",
    requiresPaymentProvider: true,
    isActive: true,
  },
  {
    code: "SADAD",
    nameAr: "سداد",
    nameEn: "SADAD",
    requiresPaymentProvider: true,
    isActive: true,
  },
  {
    code: "CREDIT",
    nameAr: "آجل",
    nameEn: "Credit",
    isActive: true,
  },
];

describe("payment configuration form policy", () => {
  const getField = (name) =>
    buildPaymentConfigurationFormConfig({ paymentMethods }).commonFields.find(
      (field) => field.name === name,
    );

  test("shows every active configurable method for the Visa booking section", () => {
    const paymentMethodField = getField("paymentMethodCode");

    expect(paymentMethodField.options.map(({ value }) => value)).toEqual([
      "BANK_TRANSFER",
      "CARD",
      "SADAD",
      "CREDIT",
    ]);
  });

  test("does not impose a Visa-specific reset on the selected method", () => {
    const sectionField = getField("sectionCode");

    expect(sectionField.onValueChange).toBeUndefined();
  });

  test("shows CREDIT policy fields only in the CREDIT branch", () => {
    const configuration = buildPaymentConfigurationFormConfig({
      paymentMethods,
    });
    const creditFields = configuration.conditionalFields.CREDIT;

    expect(creditFields.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "creditPolicy.customer.enabled",
        "creditPolicy.customer.defaultGrantEnabled",
        "creditPolicy.customer.defaultCreditLimit",
        "creditPolicy.customer.defaultTermsDays",
        "creditPolicy.customer.currency",
        "creditPolicy.agent.enabled",
        "creditPolicy.agent.defaultLimitMode",
        "creditPolicy.agent.defaultCreditLimit",
        "creditPolicy.agent.defaultTermsDays",
        "creditPolicy.agent.currency",
        "creditPolicy.agent.notice",
      ]),
    );
    expect(
      creditFields.find(({ name }) => name === "creditPolicy.agent.enabled"),
    ).toMatchObject({
      type: "checkbox",
      defaultValue: false,
    });
    expect(
      creditFields
        .find(({ name }) => name === "creditPolicy.customer.defaultCreditLimit")
        .visibleWhen({
          creditPolicy: {
            customer: { enabled: true, defaultGrantEnabled: true },
          },
        }),
    ).toBe(true);
    expect(
      creditFields
        .find(({ name }) => name === "creditPolicy.customer.defaultCreditLimit")
        .visibleWhen({
          creditPolicy: {
            customer: { enabled: true, defaultGrantEnabled: false },
          },
        }),
    ).toBe(false);
    expect(
      creditFields
        .find(({ name }) => name === "creditPolicy.agent.defaultCreditLimit")
        .visibleWhen({
          creditPolicy: {
            agent: { enabled: true, defaultLimitMode: "LIMITED" },
          },
        }),
    ).toBe(true);
    expect(
      creditFields
        .find(({ name }) => name === "creditPolicy.agent.defaultCreditLimit")
        .visibleWhen({
          creditPolicy: {
            agent: { enabled: true, defaultLimitMode: "UNLIMITED" },
          },
        }),
    ).toBe(false);
  });
});
