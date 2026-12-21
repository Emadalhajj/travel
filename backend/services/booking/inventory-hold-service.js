import AppError from "../../utils/AppError.js";
import Inventory from "../../models/inventory-model.js";
import InventoryHold from "../../models/inventory-hold-model.js";
import {
  INVENTORY_HOLD_STATUSES,
  TERMINAL_INVENTORY_HOLD_STATUSES,
} from "../../constants/inventory/inventory-hold-statuses.js";
import {
  releaseInventory,
  releaseSingleInventory,
  reserveInventory,
  reserveSingleInventory,
} from "./inventory-service.js";
import { INVENTORY_RESERVATION_MODES } from "../../constants/inventory/inventory-reservation-modes.js";
import {
  releaseProgramSeats,
  reserveProgramSeats,
} from "../umrah-programs/umrah-program-service.js";
import { mapWithConcurrency } from "../../utils/async/mapWithConcurrency.js";

export const DEFAULT_INVENTORY_HOLD_DURATION_MS = 15 * 60 * 1000;
const HOLD_EXPIRATION_CONCURRENCY = 10;
const terminalStatuses = new Set(TERMINAL_INVENTORY_HOLD_STATUSES);

const positiveInteger = (value, field) => {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw new AppError("INVALID_POSITIVE_INTEGER", 400, field);
  }
  return number;
};

const normalizeResources = ({ programReservation, inventoryReservations = [] }) => ({
  programReservation: programReservation
    ? {
        program: programReservation.program || programReservation.programId,
        seats: positiveInteger(programReservation.seats, "seats"),
      }
    : null,
  inventoryReservations: inventoryReservations.map((resource) => {
    const reservationMode =
      resource.reservationMode || INVENTORY_RESERVATION_MODES.PERIOD;
    const normalized = {
      inventoryType: resource.inventoryType,
      reservationMode,
      itemId: resource.itemId,
      quantity: positiveInteger(
        resource.quantity ?? resource.requested,
        "quantity",
      ),
      defaultTotal: Math.max(Number(resource.defaultTotal) || 0, 0),
    };

    if (reservationMode === INVENTORY_RESERVATION_MODES.SINGLE) {
      normalized.date = resource.date;
      return normalized;
    }

    normalized.startDate = resource.startDate;
    normalized.endDate = resource.endDate;
    return normalized;
  }),
});

const asPlain = (document) =>
  typeof document?.toObject === "function" ? document.toObject() : document;

export const createInventoryHoldServiceLayer = ({
  HoldModel = InventoryHold,
  InventoryModel = Inventory,
  reserveDailyInventory = reserveInventory,
  releaseDailyInventory = releaseInventory,
  reserveSingleInventoryRecord = reserveSingleInventory,
  releaseSingleInventoryRecord = releaseSingleInventory,
  reserveSeats = reserveProgramSeats,
  releaseSeats = releaseProgramSeats,
  now = () => new Date(),
} = {}) => {
  const reserveResource = async ({ resource, req, session = null }) => {
    if (resource.reservationMode === INVENTORY_RESERVATION_MODES.SINGLE) {
      return reserveSingleInventoryRecord({
        Inventory: InventoryModel,
        inventoryType: resource.inventoryType,
        itemId: resource.itemId,
        date: resource.date,
        requested: resource.quantity,
        defaultTotal: resource.defaultTotal,
        req,
        session,
      });
    }

    return reserveDailyInventory({
      Inventory: InventoryModel,
      inventoryType: resource.inventoryType,
      itemId: resource.itemId,
      startDate: resource.startDate,
      endDate: resource.endDate,
      requested: resource.quantity,
      defaultTotal: resource.defaultTotal,
      req,
      session,
    });
  };

  const releaseResource = async ({ resource, req, session = null }) => {
    if (resource.reservationMode === INVENTORY_RESERVATION_MODES.SINGLE) {
      return releaseSingleInventoryRecord({
        Inventory: InventoryModel,
        inventoryType: resource.inventoryType,
        itemId: resource.itemId,
        date: resource.date,
        released: resource.quantity,
        req,
        session,
      });
    }

    return releaseDailyInventory({
      Inventory: InventoryModel,
      inventoryType: resource.inventoryType,
      itemId: resource.itemId,
      startDate: resource.startDate,
      endDate: resource.endDate,
      released: resource.quantity,
      req,
      session,
    });
  };

  const waitForConcurrentHold = async (key, session = null) => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      let query = HoldModel.findOne({
        idempotencyKey: key,
        isActive: true,
      });
      if (session) query = query.session(session);
      const existing = await query;
      if (!existing || existing.status !== INVENTORY_HOLD_STATUSES.CREATING) {
        return existing;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const query = HoldModel.findOne({ idempotencyKey: key, isActive: true });
    if (session) query.session(session);
    return query;
  };

  const releaseResources = async ({ hold, req, expiration = false, session = null }) => {
    const resources = [...(hold.inventoryReservations || [])].reverse();

    for (const resource of resources) {
      if (resource.releasedAt) continue;
      await releaseResource({ resource, req, session });
      await HoldModel.updateOne(
        { _id: hold._id, "inventoryReservations._id": resource._id },
        { $set: { "inventoryReservations.$.releasedAt": now() } },
        { ...(session ? { session } : {}) },
      );
    }

    if (hold.programReservation && !hold.programReservation.releasedAt) {
      await releaseSeats({
        programId: hold.programReservation.program,
        seats: hold.programReservation.seats,
        req,
        session,
      });
      await HoldModel.updateOne(
        { _id: hold._id },
        { $set: { "programReservation.releasedAt": now() } },
        { ...(session ? { session } : {}) },
      );
    }

    const releasedAt = now();
    return HoldModel.findOneAndUpdate(
      { _id: hold._id, status: INVENTORY_HOLD_STATUSES.RELEASING },
      {
        $set: {
          status: expiration
            ? INVENTORY_HOLD_STATUSES.EXPIRED
            : INVENTORY_HOLD_STATUSES.RELEASED,
          isActive: false,
          releasedAt,
          failureReason: "",
        },
      },
      { new: true, ...(session ? { session } : {}) },
    );
  };

  const releaseHold = async ({
    holdId,
    reason = "",
    req = null,
    expiration = false,
    session = null,
  }) => {
    const releaseFilter = {
      _id: holdId,
      status: {
        $in: [
          INVENTORY_HOLD_STATUSES.HELD,
          INVENTORY_HOLD_STATUSES.RELEASE_FAILED,
        ],
      },
      isActive: true,
    };
    if (expiration) releaseFilter.expiresAt = { $lte: now() };
    let hold = await HoldModel.findOneAndUpdate(
      releaseFilter,
      {
        $set: {
          status: INVENTORY_HOLD_STATUSES.RELEASING,
          releaseReason: String(reason || "").trim(),
        },
      },
      { new: true, ...(session ? { session } : {}) },
    );

    if (!hold) {
      let holdQuery = HoldModel.findById(holdId);
      if (session) holdQuery = holdQuery.session(session);
      hold = await holdQuery;
      if (!hold) throw new AppError("INVENTORY_HOLD_NOT_FOUND", 404, "holdId");
      if (terminalStatuses.has(hold.status)) return hold;
      throw new AppError("INVENTORY_HOLD_PROCESSING", 409, "status");
    }

    try {
      return await releaseResources({ hold: asPlain(hold), req, expiration, session });
    } catch (error) {
      await HoldModel.updateOne(
        { _id: hold._id, status: INVENTORY_HOLD_STATUSES.RELEASING },
        {
          $set: {
            status: INVENTORY_HOLD_STATUSES.RELEASE_FAILED,
            failureReason: error?.message || "Inventory hold release failed",
          },
        },
        { ...(session ? { session } : {}) },
      );
      throw error;
    }
  };

  const releaseCommittedHold = async ({
    draftBooking,
    reason = "booking_cancelled",
    req = null,
    session = null,
  }) => {
    if (!draftBooking) {
      throw new AppError("INVENTORY_HOLD_OWNERSHIP_REQUIRED", 400, "draftBooking");
    }

    let hold = await HoldModel.findOneAndUpdate(
      {
        draftBooking,
        status: {
          $in: [
            INVENTORY_HOLD_STATUSES.COMMITTED,
            INVENTORY_HOLD_STATUSES.RELEASE_FAILED,
          ],
        },
        isActive: false,
      },
      {
        $set: {
          status: INVENTORY_HOLD_STATUSES.RELEASING,
          releaseReason: String(reason || "booking_cancelled").trim(),
        },
      },
      { new: true, ...(session ? { session } : {}) },
    );

    if (!hold) {
      let holdQuery = HoldModel.findOne({ draftBooking });
      if (session) holdQuery = holdQuery.session(session);
      hold = await holdQuery;
      if (!hold) return null;
      if (hold.status === INVENTORY_HOLD_STATUSES.RELEASED) return hold;
      if (hold.status === INVENTORY_HOLD_STATUSES.RELEASING) {
        throw new AppError("INVENTORY_HOLD_PROCESSING", 409, "status");
      }
      throw new AppError("INVENTORY_HOLD_NOT_COMMITTED", 409, "status");
    }

    try {
      return await releaseResources({ hold: asPlain(hold), req, session });
    } catch (error) {
      await HoldModel.updateOne(
        { _id: hold._id, status: INVENTORY_HOLD_STATUSES.RELEASING },
        {
          $set: {
            status: INVENTORY_HOLD_STATUSES.RELEASE_FAILED,
            isActive: false,
            failureReason:
              error?.message || "Committed inventory release failed",
          },
        },
        { ...(session ? { session } : {}) },
      );
      throw error;
    }
  };

  const createHold = async ({
    idempotencyKey,
    draftBooking = null,
    paymentTransaction = null,
    paymentGroupKey = null,
    rejectExpiredReuse = false,
    user = null,
    programReservation = null,
    inventoryReservations = [],
    expiresAt = null,
    req = null,
    session = null,
  }) => {
    const key = String(idempotencyKey || "").trim();
    if (!key) throw new AppError("IDEMPOTENCY_KEY_REQUIRED", 400, "idempotencyKey");
    if (paymentGroupKey && !draftBooking) throw new AppError("DRAFT_BOOKING_REQUIRED", 400, "draftBooking");
    if (paymentGroupKey && rejectExpiredReuse) {
      let previousQuery = HoldModel.findOne({ draftBooking, paymentGroupKey, isActive: false });
      if (session) previousQuery = previousQuery.session(session);
      if (await previousQuery) throw new AppError("PAYMENT_HOLD_MISMATCH", 409, "inventoryHold");
    }

    const resources = normalizeResources({ programReservation, inventoryReservations });
    if (!resources.programReservation && resources.inventoryReservations.length === 0) {
      throw new AppError("INVENTORY_HOLD_EMPTY", 400, "resources");
    }

    const expiry = expiresAt ? new Date(expiresAt) : new Date(now().getTime() + DEFAULT_INVENTORY_HOLD_DURATION_MS);
    if (Number.isNaN(expiry.getTime()) || expiry <= now()) {
      throw new AppError("INVENTORY_HOLD_EXPIRY_INVALID", 400, "expiresAt");
    }

    let hold;
    try {
      [hold] = await HoldModel.create([{
        idempotencyKey: key,
        isActive: true,
        draftBooking,
        paymentTransaction,
        paymentGroupKey,
        user,
        status: INVENTORY_HOLD_STATUSES.CREATING,
        ...resources,
        expiresAt: expiry,
      }], session ? { session } : undefined);
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const existing = await waitForConcurrentHold(key, session);
      if (paymentGroupKey && existing && (String(existing.draftBooking || "") !== String(draftBooking) || existing.paymentGroupKey !== paymentGroupKey)) {
        throw new AppError("INVENTORY_HOLD_IN_PROGRESS", 409, "idempotencyKey");
      }
      if (
        existing?.status === INVENTORY_HOLD_STATUSES.HELD &&
        new Date(existing.expiresAt) <= now()
      ) {
        if (rejectExpiredReuse) throw new AppError("PAYMENT_HOLD_MISMATCH", 409, "inventoryHold");
        await releaseHold({
          holdId: existing._id,
          reason: "expired_before_checkout_reuse",
          req,
          expiration: true,
          session,
        });
        return createHold({
          idempotencyKey: key,
          draftBooking,
          paymentTransaction,
          paymentGroupKey,
          rejectExpiredReuse,
          user,
          programReservation,
          inventoryReservations,
          expiresAt,
          req,
          session,
        });
      }
      if (existing?.status === INVENTORY_HOLD_STATUSES.HELD) {
        return existing;
      }
      throw new AppError("INVENTORY_HOLD_IN_PROGRESS", 409, "idempotencyKey");
    }

    const reservedInventory = [];
    let programReserved = false;
    try {
      if (resources.programReservation) {
        await reserveSeats({
          programId: resources.programReservation.program,
          seats: resources.programReservation.seats,
          req,
          session,
        });
        programReserved = true;
      }

      for (const resource of resources.inventoryReservations) {
        await reserveResource({ resource, req, session });
        reservedInventory.push(resource);
      }

      return await HoldModel.findOneAndUpdate(
        { _id: hold._id, status: INVENTORY_HOLD_STATUSES.CREATING },
        { $set: { status: INVENTORY_HOLD_STATUSES.HELD, heldAt: now() } },
        { new: true, ...(session ? { session } : {}) },
      );
    } catch (error) {
      for (const resource of reservedInventory.reverse()) {
        await releaseResource({ resource, req, session });
      }
      if (programReserved) {
        await releaseSeats({
          programId: resources.programReservation.program,
          seats: resources.programReservation.seats,
          req,
          session,
        });
      }
      await HoldModel.findOneAndUpdate(
        { _id: hold._id },
        {
          $set: {
            status: INVENTORY_HOLD_STATUSES.RELEASED,
            isActive: false,
            releasedAt: now(),
            releaseReason: "creation_failed",
            failureReason: error?.message || "Inventory hold creation failed",
          },
        },
        { new: true, ...(session ? { session } : {}) },
      );
      throw error;
    }
  };

  const commitHold = async ({ holdId, allowExpired = false, session = null }) => {
    const committedAt = now();
    const activeHoldFilter = {
      _id: holdId,
      status: INVENTORY_HOLD_STATUSES.HELD,
      isActive: true,
      releasedAt: null,
      "programReservation.releasedAt": null,
      inventoryReservations: {
        $not: { $elemMatch: { releasedAt: { $ne: null } } },
      },
    };
    if (!allowExpired) activeHoldFilter.expiresAt = { $gt: committedAt };
    const committed = await HoldModel.findOneAndUpdate(
      activeHoldFilter,
      {
        $set: {
          status: INVENTORY_HOLD_STATUSES.COMMITTED,
          isActive: false,
          committedAt,
        },
      },
      { new: true, ...(session ? { session } : {}) },
    );
    if (committed) return committed;

    let holdQuery = HoldModel.findById(holdId);
    if (session) holdQuery = holdQuery.session(session);
    const hold = await holdQuery;
    if (!hold) throw new AppError("INVENTORY_HOLD_NOT_FOUND", 404, "holdId");
    if (hold.status === INVENTORY_HOLD_STATUSES.COMMITTED) return hold;
    throw new AppError("INVENTORY_HOLD_NOT_ACTIVE", 409, "status");
  };

  const expireHolds = async ({ limit = 100, req = null } = {}) => {
    const expiredCandidates = await HoldModel.find({
      status: INVENTORY_HOLD_STATUSES.HELD,
      expiresAt: { $lte: now() },
    }).select("_id").limit(Math.max(1, Math.min(Number(limit) || 100, 500)));

    const results = await mapWithConcurrency(
      expiredCandidates,
      HOLD_EXPIRATION_CONCURRENCY,
      async (hold) => {
        try {
          return {
            status: "fulfilled",
            value: await releaseHold({
              holdId: hold._id,
              reason: "expired",
              req,
              expiration: true,
            }),
          };
        } catch (reason) {
          return { status: "rejected", reason };
        }
      },
    );
    const holds = results.map((result, index) => ({
      holdId: expiredCandidates[index]._id,
      status: result.status === "fulfilled" ? "expired" : "failed",
      hold: result.status === "fulfilled" ? result.value : null,
      error:
        result.status === "rejected"
          ? result.reason?.message || "Inventory hold expiration failed"
          : "",
    }));
    return {
      processed: results.length,
      expired: results.filter((result) => result.status === "fulfilled").length,
      failed: results.filter((result) => result.status === "rejected").length,
      holds,
    };
  };

  const getHoldForCommit = async ({
    holdId = null,
    draftBooking = null,
    paymentTransaction = null,
    paymentGroupKey = null,
    allowExpired = false,
    session = null,
  }) => {
    const filter = {};
    if (paymentGroupKey && !draftBooking) throw new AppError("DRAFT_BOOKING_REQUIRED", 400, "draftBooking");
    if (holdId) filter._id = holdId;
    if (draftBooking) filter.draftBooking = draftBooking;
    if (paymentGroupKey) filter.paymentGroupKey = paymentGroupKey;
    else if (paymentTransaction) filter.paymentTransaction = paymentTransaction;

    let holdQuery = HoldModel.findOne(filter);
    if (session) holdQuery = holdQuery.session(session);
    const hold = await holdQuery;
    const isCommitted = hold?.status === INVENTORY_HOLD_STATUSES.COMMITTED;
    const isValidActiveHold =
      hold?.status === INVENTORY_HOLD_STATUSES.HELD &&
      hold?.isActive === true &&
      (allowExpired || new Date(hold.expiresAt) > now());

    if (!isCommitted && !isValidActiveHold) {
      throw new AppError(
        "PAYMENT_HOLD_MISMATCH",
        409,
        "inventoryHold",
      );
    }
    return hold;
  };

  const findActiveHold = async ({ paymentTransaction, draftBooking = null, session = null }) => {
    const filter = {
      paymentTransaction,
      status: INVENTORY_HOLD_STATUSES.HELD,
      isActive: true,
      expiresAt: { $gt: now() },
    };
    if (draftBooking) filter.draftBooking = draftBooking;
    const query = HoldModel.findOne(filter);
    if (session) query.session(session);
    return query;
  };

  const findHoldByPaymentTransaction = async ({ paymentTransaction, session = null }) => {
    const query = HoldModel.findOne({ paymentTransaction }).sort({ createdAt: -1 });
    if (session) query.session(session);
    return query;
  };

  const findReleasableHoldsByDraft = async ({ draftBooking, session = null }) => {
    if (!draftBooking) return [];
    const query = HoldModel.find({
      draftBooking,
      isActive: true,
      status: {
        $in: [
          INVENTORY_HOLD_STATUSES.HELD,
          INVENTORY_HOLD_STATUSES.RELEASE_FAILED,
        ],
      },
    }).sort({ createdAt: 1, _id: 1 });
    if (session) query.session(session);
    return query;
  };

  const findHoldsForRecovery = async ({ recoveryNow = now(), limit = 100 } = {}) =>
    HoldModel.find({
      isActive: true,
      status: {
        $in: [
          INVENTORY_HOLD_STATUSES.HELD,
          INVENTORY_HOLD_STATUSES.RELEASE_FAILED,
        ],
      },
      $or: [
        { expiresAt: { $lte: recoveryNow } },
        { status: INVENTORY_HOLD_STATUSES.RELEASE_FAILED },
        { paymentTransaction: { $ne: null } },
      ],
    })
      .sort({ expiresAt: 1, _id: 1 })
      .limit(Math.max(1, Math.min(Number(limit) || 100, 500)));

  const updateHoldExpiry = async ({ holdId, expiresAt, session = null }) => {
    const requestedExpiry = new Date(expiresAt);
    if (Number.isNaN(requestedExpiry.getTime()) || requestedExpiry <= now()) {
      throw new AppError("INVENTORY_HOLD_EXPIRY_INVALID", 400, "expiresAt");
    }

    const updated = await HoldModel.findOneAndUpdate(
      {
        _id: holdId,
        status: INVENTORY_HOLD_STATUSES.HELD,
        isActive: true,
        releasedAt: null,
        "programReservation.releasedAt": null,
        inventoryReservations: {
          $not: { $elemMatch: { releasedAt: { $ne: null } } },
        },
      },
      { $max: { expiresAt: requestedExpiry } },
      { new: true, ...(session ? { session } : {}) },
    );
    if (updated) return updated;
    let holdQuery = HoldModel.findById(holdId);
    if (session) holdQuery = holdQuery.session(session);
    const hold = await holdQuery;
    if (!hold) throw new AppError("INVENTORY_HOLD_NOT_FOUND", 404, "holdId");
    throw new AppError("PAYMENT_HOLD_MISMATCH", 409, "inventoryHold");
  };

  return {
    createInventoryHoldService: createHold,
    commitInventoryHoldService: commitHold,
    releaseInventoryHoldService: releaseHold,
    releaseCommittedInventoryHoldService: releaseCommittedHold,
    expireInventoryHoldsService: expireHolds,
    getInventoryHoldForCommitService: getHoldForCommit,
    findActiveInventoryHoldService: findActiveHold,
    findInventoryHoldByPaymentTransactionService: findHoldByPaymentTransaction,
    findReleasableInventoryHoldsByDraftService: findReleasableHoldsByDraft,
    findInventoryHoldsForRecoveryService: findHoldsForRecovery,
    updateInventoryHoldExpiryService: updateHoldExpiry,
  };
};

const inventoryHoldServices = createInventoryHoldServiceLayer();

export const createInventoryHoldService = inventoryHoldServices.createInventoryHoldService;
export const commitInventoryHoldService = inventoryHoldServices.commitInventoryHoldService;
export const releaseInventoryHoldService = inventoryHoldServices.releaseInventoryHoldService;
export const releaseCommittedInventoryHoldService =
  inventoryHoldServices.releaseCommittedInventoryHoldService;
export const expireInventoryHoldsService = inventoryHoldServices.expireInventoryHoldsService;
export const getInventoryHoldForCommitService = inventoryHoldServices.getInventoryHoldForCommitService;
export const findActiveInventoryHoldService = inventoryHoldServices.findActiveInventoryHoldService;
export const findInventoryHoldByPaymentTransactionService = inventoryHoldServices.findInventoryHoldByPaymentTransactionService;
export const findReleasableInventoryHoldsByDraftService =
  inventoryHoldServices.findReleasableInventoryHoldsByDraftService;
export const findInventoryHoldsForRecoveryService = inventoryHoldServices.findInventoryHoldsForRecoveryService;
export const updateInventoryHoldExpiryService = inventoryHoldServices.updateInventoryHoldExpiryService;
