import {
  buildCreditGrantDetailFields,
  buildPaymentConfigurationListQuery,
} from "./AdminPaymentConfigurationsPage";

describe("AdminPaymentConfigurationsPage list query", () => {
  it("keeps search, filters, and pagination as an object for the API layer", () => {
    const query = buildPaymentConfigurationListQuery(
      {
        search: "مدى",
        sectionCode: "BOOKING",
        isActive: "true",
      },
      2,
      25,
    );

    expect(query).toEqual({
      search: "مدى",
      sectionCode: "BOOKING",
      isActive: "true",
      page: 2,
      limit: 25,
    });
    expect(query).not.toBeInstanceOf(URLSearchParams);
  });
});

describe("credit configuration details", () => {
  test("shows the configured default grant amount, currency, and repayment term", () => {
    expect(
      buildCreditGrantDetailFields({
        customer: {
          defaultGrantEnabled: true,
          defaultLimitMode: "LIMITED",
          defaultCreditLimit: 2500,
          defaultTermsDays: 30,
          currency: "SAR",
        },
      }),
    ).toEqual([
      { label: "مبلغ المنحة الافتراضية", value: "SAR\u00a02,500.00" },
      { label: "مهلة السداد الافتراضية", value: "30 يوم" },
    ]);
  });

  test("shows unlimited grant correctly and hides values when the grant is disabled", () => {
    expect(
      buildCreditGrantDetailFields(
        {
          customer: {
            defaultGrantEnabled: true,
            defaultLimitMode: "UNLIMITED",
            defaultTermsDays: 45,
          },
        },
        false,
      ),
    ).toEqual([
      { label: "Default grant amount", value: "Unlimited" },
      { label: "Default repayment term", value: "45 days" },
    ]);
    expect(
      buildCreditGrantDetailFields({
        customer: { defaultGrantEnabled: false },
      }),
    ).toEqual([]);
  });

  test("shows an enabled agent policy as an inherited limit and term", () => {
    expect(
      buildCreditGrantDetailFields({
        agent: {
          enabled: true,
          defaultLimitMode: "LIMITED",
          defaultCreditLimit: 5000,
          defaultTermsDays: 1,
          currency: "SAR",
        },
      }),
    ).toEqual([
      { label: "حد الوكلاء الافتراضي", value: "SAR\u00a05,000.00" },
      { label: "مهلة الوكلاء الافتراضية", value: "1 يوم" },
    ]);
  });
});
