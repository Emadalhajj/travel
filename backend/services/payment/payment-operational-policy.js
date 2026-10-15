export const isPublicBankAccountOperational = (account) =>
  Boolean(
    account &&
      account.isActive !== false &&
      account.isPublic !== false &&
      account.isDeleted !== true,
  );
