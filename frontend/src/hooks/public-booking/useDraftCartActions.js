import { useCallback } from "react";
import { useDispatch, useStore } from "react-redux";
import { createPublicDraftBooking } from "../../redux/public/bookingSlice";

export default function useDraftCartActions() {
  const dispatch = useDispatch();
  const store = useStore();
  const assertCartAccepted = useCallback((response, owner, expectedId) => {
    const state = store.getState();
    const currentOwner = String(state.auth?.currentUser?._id || state.auth?.currentUser?.id || "");
    const draft = response?.data;
    const accepted = state.publicBooking?.draftBooking;
    const id = String(draft?._id || "");
    if (!owner || currentOwner !== String(owner) || !id ||
        (expectedId && id !== String(expectedId)) || !Number.isSafeInteger(draft?.__v) ||
        String(state.publicBooking?.draftActiveId || "") !== id ||
        String(accepted?._id || "") !== id || accepted?.__v !== draft.__v) {
      const error = new Error("DRAFT_RECOVERY_SUPERSEDED");
      error.code = "DRAFT_RECOVERY_SUPERSEDED";
      throw error;
    }
    return response;
  }, [store]);

  const createCart = useCallback(async (data, owner) => {
    const response = await dispatch(createPublicDraftBooking(data)).unwrap();
    return assertCartAccepted(response, owner);
  }, [dispatch, assertCartAccepted]);
  return { createCart, assertCartAccepted };
}
