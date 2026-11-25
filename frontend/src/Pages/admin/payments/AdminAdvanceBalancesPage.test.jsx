import AdminAdvanceBalancesPage, {
  updateAdvanceBalanceFilters,
} from "./AdminAdvanceBalancesPage";
import fs from "fs";
import path from "path";

test("advance-balance administration page module loads", () => {
  expect(AdminAdvanceBalancesPage).toBeDefined();
});

test("account filters apply functional updates and reset pagination", () => {
  const currentFilters = {
    page: 3,
    limit: 50,
    search: "old search",
    accountType: "AGENT",
    currency: "SAR",
  };

  expect(
    updateAdvanceBalanceFilters(currentFilters, (current) => ({
      ...current,
      search: "customer@example.com",
    })),
  ).toEqual({
    page: 1,
    limit: 50,
    search: "customer@example.com",
    accountType: "AGENT",
    currency: "SAR",
  });
});

test("top-up form keeps recipient search inside its single recipient field", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "AdminAdvanceBalancesPage.jsx"),
    "utf8",
  );

  expect(source).toMatch(
    /type: "searchable-select",\s*searchableOptions: true/,
  );
  expect(source).toContain("onSearch: handleRecipientSearch");
  expect(source).toContain("onMenuOpen: handleRecipientMenuOpen");
  expect(source).toMatch(
    /fetchUsers\(\{\s*page: 1,\s*limit: 100,\s*search: recipientSearch\s*\}\)/,
  );
  expect(source).not.toContain("isActive: true");
  expect(source).not.toContain("البحث عن العميل أو الوكيل");
  expect(source).not.toContain("Find customer or agent");
});

test("account view explains pending top-ups separately from credited balance", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "AdminAdvanceBalancesPage.jsx"),
    "utf8",
  );

  expect(source).toContain(
    'header: isArabic ? "شحن قيد الاعتماد" : "Top-up pending approval"',
  );
  expect(source).toMatch(
    /isArabic\s*\?\s*"شحنات بانتظار الاعتماد"\s*:\s*"Top-ups awaiting approval"/,
  );
  expect(source).toContain("selectedAccount.pendingTopUpAmount");
  expect(source).toContain("selectedAccount.pendingTopUps || []");
  expect(source).toContain("لم يُضف إلى الرصيد المتاح بعد");
});

test("top-up uses the shared supported-currency contract and reloads bank accounts when it changes", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "AdminAdvanceBalancesPage.jsx"),
    "utf8",
  );

  expect(source).toContain("CURRENCY_OPTIONS");
  expect(source).toContain("DEFAULT_CURRENCY");
  expect(source).toContain("handleTopUpFormStateChange");
  expect(source).toContain('bankAccountId: ""');
  expect(source).toContain("fetchAdvanceTopUpBankAccounts({ currency })");
  expect(source).toMatch(
    /String\(account\.currency \|\| ""\)\.toUpperCase\(\)\s*===\s*topUpCurrency/,
  );
  expect(source).not.toContain('options: [{ value: "SAR"');
});
