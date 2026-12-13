const router = require("express").Router();
const controller = require("./auth.controller");
const validate = require("../../common/middleware/validate.middleware");
const { loginSchema } = require("./auth.validation");

router.post("/login", validate(loginSchema), controller.login);

module.exports = router;
