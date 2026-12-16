const router = require("express").Router();
const jwt = require("jsonwebtoken");
const { JWT_SECRET } = require("../../config/env.config");
const auth = require("../../common/middleware/auth.middleware");
const controller = require("./notifications.controller");

// SSE stream supports JWT via ?token= query param (EventSource cannot send headers)
const sseAuth = (req, res, next) => {
  const token =
    req.query?.token || req.headers.authorization?.split(" ")[1];

  if (!token) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    req.user = jwt.verify(String(token), JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ message: "Invalid token" });
  }
};

router.get("/stream", sseAuth, controller.stream);

router.use(auth);
router.get("/", controller.getAll);
router.patch("/read-all", controller.markAllRead);
router.patch("/:id/read", controller.markRead);

module.exports = router;
