// controllers/passwordReset.controller.js
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { User } = require("../models/user.model");

const hashOtp = (otp) =>
  crypto.createHash("sha256").update(String(otp)).digest("hex");

const generateOtp = () =>
  Math.floor(100000 + Math.random() * 900000).toString();

// POST /api/auth/forgot-password
exports.forgotPassword = async (req, res, next) => {
  try {
    const email = req.body.email?.trim().toLowerCase();
    const user = await User.findOne({ email }).select(
      "+resetPasswordOtpHash +resetPasswordOtpExpires +resetPasswordVerified",
    );

    // Generic response prevents account enumeration
    if (!user) {
      return res.status(200).json({
        success: true,
        message: "If an account with that email exists, an OTP has been sent.",
      });
    }

    const otp = generateOtp();
    user.resetPasswordOtpHash = hashOtp(otp);
    user.resetPasswordOtpExpires = new Date(Date.now() + 10 * 60 * 1000); // 10 mins
    user.resetPasswordVerified = false;
    await user.save({ validateBeforeSave: false });

    // TODO: Replace with your email service (SendGrid / Resend / Nodemailer)
    // await sendEmail({ to: user.email, subject: "CareerOS Password Reset OTP", text: `Your OTP is ${otp}` });

    return res.status(200).json({
      success: true,
      message: "If an account with that email exists, an OTP has been sent.",
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/verify-otp
exports.verifyResetOtp = async (req, res, next) => {
  try {
    const email = req.body.email?.trim().toLowerCase();
    const otpHash = hashOtp(req.body.otp);

    const user = await User.findOne({
      email,
      resetPasswordOtpHash: otpHash,
      resetPasswordOtpExpires: { $gt: new Date() },
    }).select("+resetPasswordVerified");

    if (!user) {
      return res.status(400).json({
        success: false,
        message: "Invalid or expired OTP.",
      });
    }

    user.resetPasswordVerified = true;
    await user.save({ validateBeforeSave: false });

    return res.status(200).json({
      success: true,
      message: "OTP verified successfully.",
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/reset-password
exports.resetPassword = async (req, res, next) => {
  try {
    const email = req.body.email?.trim().toLowerCase();
    const otpHash = hashOtp(req.body.otp);
    const { password } = req.body;

    const user = await User.findOne({
      email,
      resetPasswordOtpHash: otpHash,
      resetPasswordOtpExpires: { $gt: new Date() },
    }).select(
      "+passwordHash +resetPasswordOtpHash +resetPasswordOtpExpires +resetPasswordVerified",
    );

    if (!user || !user.resetPasswordVerified) {
      return res.status(400).json({
        success: false,
        message: "Please verify your OTP before resetting password.",
      });
    }

    user.passwordHash = await bcrypt.hash(password, 12);
    user.provider = user.provider || "email";
    user.resetPasswordOtpHash = null;
    user.resetPasswordOtpExpires = null;
    user.resetPasswordVerified = false;
    user.refreshToken = null; // Force re-login on other sessions

    await user.save();

    return res.status(200).json({
      success: true,
      message:
        "Password reset successful. Please log in with your new password.",
    });
  } catch (err) {
    next(err);
  }
};
