const router = require("express").Router();
const auth = require("../../common/middleware/auth.middleware");
const authorize = require("../../common/middleware/role.middleware");
const ROLES = require("../../common/constants/roles.constant");
const upload = require("../../common/middleware/upload.middleware");
const controller = require("./community.controller");

router.use(auth);
router.use(authorize(ROLES.SUPERADMIN, ROLES.FRANCHISE, ROLES.STAFF));

router.get("/conversations", controller.getConversations);
router.get("/messages/:conversationId", controller.getMessages);
router.get("/message-info/:messageId", controller.getMessageInfo);
router.patch("/read/:conversationId", controller.markRead);
router.post("/upload", upload.single("image"), controller.uploadAttachment);
router.get("/profile", controller.getProfile);
router.patch("/profile", controller.updateProfile);

module.exports = router;
