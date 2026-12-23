// src/middlewares/security.middleware.js
// npm i helmet cors express-rate-limit
const helmet = require("helmet");
const cors = require("cors");
const { rateLimit, ipKeyGenerator } = require("express-rate-limit");
const { errorResponse } = require("../utils/apiResponse");
const { MESSAGES } = require("../constants/messages");

const { COMMON } = MESSAGES;
const MINUTE = 60 * 1000;

/* ---------------- only your own frontend may call the API ---------------- */
const allowedOrigins = String(process.env.CLIENT_ORIGINS || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

exports.corsGuard = cors({
  origin: allowedOrigins, // empty list = no cross-origin access
  credentials: true,
  exposedHeaders: ["Content-Disposition"], // resume download file name
});

exports.securityHeaders = helmet();

/* -------- block MongoDB operator injection such as { "$ne": null } -------- */
const hasOperator = (value, depth = 0) => {
  if (!value || typeof value !== "object") return false;
  if (depth > 10) return true;
  return Object.entries(value).some(
    ([key, child]) => key.startsWith("$") || hasOperator(child, depth + 1),
  );
};

exports.blockOperators = (req, res, next) =>
  hasOperator(req.body) || hasOperator(req.query)
    ? errorResponse(res, COMMON.INVALID_REQUEST, 400)
    : next();

/* ------------------------------ rate limits ------------------------------ */
const limiter = (windowMs, limit, keyGenerator) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    ...(keyGenerator && { keyGenerator }),
    handler: (req, res) => errorResponse(res, COMMON.TOO_MANY_REQUESTS, 429),
  });

const byEmail = (req) =>
  typeof req.body?.email === "string"
    ? `email:${req.body.email.trim().toLowerCase()}`
    : ipKeyGenerator(req.ip);

const byUser = (req) =>
  req.user?._id ? `user:${req.user._id}` : ipKeyGenerator(req.ip);

exports.apiLimiter = limiter(15 * MINUTE, 600); // everything, per IP
exports.authLimiter = limiter(15 * MINUTE, 20); // login / signup, per IP
exports.otpLimiter = limiter(15 * MINUTE, 5, byEmail); // OTP guesses, per account
exports.aiLimiter = limiter(MINUTE, 10, byUser); // AI calls cost money
