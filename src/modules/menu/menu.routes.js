const router = require("express").Router();

const controller = require("./menu.controller");
const auth = require("../../common/middleware/auth.middleware");
const authorize = require("../../common/middleware/role.middleware");
const ROLES = require("../../common/constants/roles.constant");
const upload = require("../../common/middleware/upload.middleware");

router.use(auth);

router.post(
  "/",
  authorize(ROLES.SUPERADMIN, ROLES.FRANCHISE),
  upload.single("image"),
  controller.create
);

router.get(
  "/",
  authorize(ROLES.SUPERADMIN, ROLES.FRANCHISE, ROLES.STAFF),
  controller.getAll
);

router.get(
  "/bulk-template",
  authorize(ROLES.SUPERADMIN),
  controller.downloadBulkTemplate
);

router.post(
  "/bulk-upload",
  authorize(ROLES.SUPERADMIN),
  upload.single("file"),
  controller.bulkUpload
);

router.get(
  "/hidden-defaults",
  authorize(ROLES.FRANCHISE),
  controller.getHiddenDefaults
);

router.post(
  "/:id/restore",
  authorize(ROLES.FRANCHISE),
  controller.restoreDefault
);

router.get(
  "/admin/franchises",
  authorize(ROLES.SUPERADMIN),
  controller.getAllFranchisesMenuData
);

router.get(
  "/admin/franchises/:franchiseId",
  authorize(ROLES.SUPERADMIN),
  controller.getFranchiseMenuData
);

router.put(
  "/:id",
  authorize(ROLES.SUPERADMIN, ROLES.FRANCHISE),
  upload.single("image"),
  controller.update
);

router.delete(
  "/:id",
  authorize(ROLES.SUPERADMIN, ROLES.FRANCHISE),
  controller.delete
);

module.exports = router;
