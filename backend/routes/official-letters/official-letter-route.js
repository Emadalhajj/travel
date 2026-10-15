import express from "express";

import { authorize, protect } from "../../middleware/authMiddleware.js";
import { USER_ROLES } from "../../constants/auth/roles.js";
import {
  archive,
  download,
  destroy,
  index,
  issue,
  preview,
  show,
  store,
  unarchive,
  update,
  voidLetter,
} from "../../controllers/official-letters/official-letter-controller.js";
import {
  createOfficialLetterSchema,
  officialLetterIdSchema,
  officialLetterListQuerySchema,
  updateOfficialLetterSchema,
  validateOfficialLetterRequest,
  voidOfficialLetterSchema,
} from "../../validations/official-letters/official-letter-validation.js";

const router = express.Router();

router.use(
  "/official-letters",
  protect,
  authorize(USER_ROLES.ADMIN, USER_ROLES.SUPER_ADMIN),
);

router.route("/official-letters")
  .get(validateOfficialLetterRequest(officialLetterListQuerySchema, "query"), index)
  .post(validateOfficialLetterRequest(createOfficialLetterSchema), store);

router.post(
  "/official-letters/:id/preview",
  validateOfficialLetterRequest(officialLetterIdSchema, "params"),
  preview,
);
router.post(
  "/official-letters/:id/issue",
  authorize(USER_ROLES.SUPER_ADMIN),
  validateOfficialLetterRequest(officialLetterIdSchema, "params"),
  issue,
);
router.get(
  "/official-letters/:id/download",
  validateOfficialLetterRequest(officialLetterIdSchema, "params"),
  download,
);

router.post(
  "/official-letters/:id/void",
  authorize(USER_ROLES.SUPER_ADMIN),
  validateOfficialLetterRequest(officialLetterIdSchema, "params"),
  validateOfficialLetterRequest(voidOfficialLetterSchema),
  voidLetter,
);
router.post(
  "/official-letters/:id/archive",
  authorize(USER_ROLES.SUPER_ADMIN),
  validateOfficialLetterRequest(officialLetterIdSchema, "params"),
  archive,
);
router.post(
  "/official-letters/:id/unarchive",
  authorize(USER_ROLES.SUPER_ADMIN),
  validateOfficialLetterRequest(officialLetterIdSchema, "params"),
  unarchive,
);

router.route("/official-letters/:id")
  .get(validateOfficialLetterRequest(officialLetterIdSchema, "params"), show)
  .patch(
    validateOfficialLetterRequest(officialLetterIdSchema, "params"),
    validateOfficialLetterRequest(updateOfficialLetterSchema),
    update,
  )
  .delete(validateOfficialLetterRequest(officialLetterIdSchema, "params"), destroy);

export default router;
