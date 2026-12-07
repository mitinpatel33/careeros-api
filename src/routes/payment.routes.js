// src/routes/payment.routes.js
const express = require("express");
const router = express.Router();
const {
  createPaymentOrder,
  verifyPayment,
  getPaymentStatus,
} = require("../controllers/payment.controller");
const { authorize } = require("../middlewares/auth.middleware");

// Note: POST /webhook is registered in app.js (before express.json) so it gets the raw body.

router.post("/order", authorize, createPaymentOrder);
router.post("/verify", authorize, verifyPayment);
router.get("/status/:orderId", authorize, getPaymentStatus);

module.exports = router;
