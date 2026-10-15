import { handleApiError } from "../handleApiError";

export const createHandleDelete = ({
  dispatch,
  deleteAction,
  refreshAction,
  toast,
  lang = "ar",
  closeDelete,
  successMessageAr = "تم الحذف بنجاح",
  successMessageEn = "Deleted successfully",
}) => {
  return async (id) => {
    try {
      await dispatch(deleteAction(id)).unwrap();

      toast.success(
        lang === "ar" ? successMessageAr : successMessageEn,
      );

      if (refreshAction) {
        dispatch(refreshAction());
      }
    } catch (err) {
      toast.error(
        handleApiError(err, (message) => message, lang),
      );
    } finally {
      closeDelete?.();
    }
  };
};
