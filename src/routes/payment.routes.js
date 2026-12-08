const express = require("express");
const router = express.Router();
const controller = require("../controllers/payment.controller");
const { protect, authorize } = require("../middlewares/auth.middleware");
const { ROLES } = require("../constants/roles");

// Public
router.get("/plans", controller.getPlans);

// Everything below needs a logged-in candidate
router.use(protect);
router.use(authorize(ROLES.CANDIDATE));

router.get("/me", controller.getMe);
router.post("/quote", controller.getQuote);
router.post("/order", controller.createPaymentOrder);
router.post("/verify", controller.verifyPayment);
router.get("/status/:orderId", controller.getPaymentStatus);

module.exports = router;
