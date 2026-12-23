// controllers/passwordReset.controller.js
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { User } = require("../models/user.model");
const { successResponse, errorResponse } = require("../utils/apiResponse");
const { MESSAGES } = require("../constants/messages");

const { PASSWORD, AUTH } = MESSAGES;

const cleanEmail = (value) =>
  typeof value === "string" ? value.trim().toLowerCase() : "";

const hashOtp = (otp) =>
  crypto.createHash("sha256").update(String(otp)).digest("hex");

// cryptographically secure, unlike Math.random()
const generateOtp = () => crypto.randomInt(100000, 1000000).toString();

// POST /api/auth/forgot-password
exports.forgotPassword = async (req, res, next) => {
  try {
    const email = cleanEmail(req.body?.email);
    if (!email) return errorResponse(res, PASSWORD.EMAIL_REQUIRED, 400);

    const user = await User.findOne({ email }).select(
      "+resetPasswordOtpHash +resetPasswordOtpExpires +resetPasswordVerified",
    );

    // Generic response prevents account enumeration
    if (!user) {
      return successResponse(res, PASSWORD.OTP_SENT, null);
    }

    const otp = generateOtp();
    user.resetPasswordOtpHash = hashOtp(otp);
    user.resetPasswordOtpExpires = new Date(Date.now() + 10 * 60 * 1000); // 10 mins
    user.resetPasswordVerified = false;
    await user.save({ validateBeforeSave: false });

    // TODO: Replace with your email service (SendGrid / Resend / Nodemailer)
    // await sendEmail({ to: user.email, subject: "CareerOS Password Reset OTP", text: `Your OTP is ${otp}` });

    return successResponse(res, PASSWORD.OTP_SENT, null);
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/verify-otp
exports.verifyResetOtp = async (req, res, next) => {
  try {
    const email = cleanEmail(req.body?.email);
    const otp = req.body?.otp;
    if (!email || !otp)
      return errorResponse(res, PASSWORD.EMAIL_OTP_REQUIRED, 400);
    const otpHash = hashOtp(otp);

    const user = await User.findOne({
      email,
      resetPasswordOtpHash: otpHash,
      resetPasswordOtpExpires: { $gt: new Date() },
    }).select("+resetPasswordVerified");

    if (!user) {
      return errorResponse(res, PASSWORD.OTP_INVALID, 400);
    }

    user.resetPasswordVerified = true;
    await user.save({ validateBeforeSave: false });

    return successResponse(res, PASSWORD.OTP_VERIFIED, null);
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/reset-password
exports.resetPassword = async (req, res, next) => {
  try {
    const email = cleanEmail(req.body?.email);
    const { otp, password } = req.body || {};
    if (!email || !otp || !password)
      return errorResponse(res, PASSWORD.ALL_REQUIRED, 400);
    if (typeof password !== "string" || password.length < 6)
      return errorResponse(res, AUTH.PASSWORD_SHORT, 400);
    const otpHash = hashOtp(otp);

    const user = await User.findOne({
      email,
      resetPasswordOtpHash: otpHash,
      resetPasswordOtpExpires: { $gt: new Date() },
    }).select(
      "+passwordHash +resetPasswordOtpHash +resetPasswordOtpExpires +resetPasswordVerified",
    );

    if (!user || !user.resetPasswordVerified) {
      return errorResponse(res, PASSWORD.VERIFY_FIRST, 400);
    }

    user.passwordHash = await bcrypt.hash(password, 12);
    user.provider = user.provider || "email";
    user.resetPasswordOtpHash = null;
    user.resetPasswordOtpExpires = null;
    user.resetPasswordVerified = false;
    user.refreshToken = null; // Force re-login on other sessions

    await user.save();

    return successResponse(res, PASSWORD.RESET_SUCCESS, null);
  } catch (err) {
    next(err);
  }
};
