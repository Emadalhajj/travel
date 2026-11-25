export const isPublicBankAccountOperational = (account) =>
  Boolean(
    account &&
      account.isActive !== false &&
      account.isPublic !== false &&
      account.isDeleted !== true,
  );

// A payment transaction must retain the destination account that was shown at
// the time it was created.  Keep this shared with both public checkout and
// CREDIT collection requests so a later bank-account edit cannot alter proof
// instructions for an in-flight payment.
export const buildBankAccountSnapshot = (account = {}) => ({
  bankNameAr: account.bankNameAr || "",
  bankNameEn: account.bankNameEn || "",
  accountNameAr: account.accountNameAr || "",
  accountNameEn: account.accountNameEn || "",
  beneficiaryName: account.beneficiaryName || "",
  iban: account.iban || "",
  accountNumber: account.accountNumber || "",
  swiftCode: account.swiftCode || "",
  notesAr: account.notesAr || "",
  notesEn: account.notesEn || "",
  currency: account.currency || "",
});
