// routes/passwordReset.routes.js (mount under /api/auth)
const router = require("express").Router();
const rateLimit = require("express-rate-limit");
const {
  forgotPassword,
  verifyResetOtp,
  resetPassword,
} = require("../controllers/passwordReset.controller");
const { securityHeaders } = require("../middlewares/security.middleware");

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many OTP requests. Try again later.",
  },
});

router.post("/forgot-password", securityHeaders.otpLimiter, otpLimiter, forgotPassword);
router.post("/verify-otp",  otpLimiter, verifyResetOtp);
router.post("/reset-password", otpLimiter, resetPassword);

module.exports = router;
