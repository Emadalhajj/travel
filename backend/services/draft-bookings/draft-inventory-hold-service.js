import { buildInventoryRequirementsFromDraft } from "./draft-inventory-builder.js";
import { createInventoryHoldService } from "../booking/inventory-hold-service.js";
import { assertDraftVisaInventoryContract } from "../visas/visa-inventory-contract-service.js";
import { applyAuthoritativeReadyPackageContract } from "./draft-booking-service.js";

export const createDraftInventoryHoldEnsurer = ({
  buildRequirements = buildInventoryRequirementsFromDraft,
  createHold = createInventoryHoldService,
  assertVisaInventory = assertDraftVisaInventoryContract,
  refreshReadyPackage = applyAuthoritativeReadyPackageContract,
} = {}) => async ({
  draft,
  idempotencyKey,
  paymentTransaction = null,
  expiresAt = null,
  userId = null,
  req = null,
  session = null,
}) => {
  const isReadyPackage =
    String(draft?.bookingContext || "").toUpperCase() === "READY_PACKAGE" ||
    String(draft?.data?.packageType || "").toUpperCase() === "READY_PACKAGE";

  if (isReadyPackage) {
    await refreshReadyPackage(draft);
    if (typeof draft.save === "function") {
      await draft.save(session ? { session } : undefined);
    }
  }
  await assertVisaInventory({ draft });
  const requirements = buildRequirements({ draft });

  if (
    !requirements.programReservation &&
    requirements.inventoryReservations.length === 0
  ) {
    return null;
  }

  return createHold({
    idempotencyKey,
    draftBooking: draft._id,
    paymentTransaction,
    user: userId || draft.user || req?.user?._id || null,
    programReservation: requirements.programReservation,
    inventoryReservations: requirements.inventoryReservations,
    ...(expiresAt ? { expiresAt } : {}),
    req,
    session,
  });
};

export const ensureDraftInventoryHoldService =
  createDraftInventoryHoldEnsurer();
