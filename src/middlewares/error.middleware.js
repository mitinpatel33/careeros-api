// src/middlewares/error.middleware.js
const { errorResponse } = require("../utils/apiResponse");
const { resolveError } = require("../utils/handleError");
const logger = require("../utils/logger");

exports.notFound = (req, res, next) => {
  logger.warn(
    `404 Not Found - ${req.method} ${req.originalUrl} - IP: ${req.ip}`,
  );
  return errorResponse(res, `Route not found: ${req.originalUrl}`, 404);
};

// Express needs all 4 arguments to treat this as an error handler
exports.errorHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);

  // status + message that are safe to send to the client
  const { status, message } = resolveError(error);
  // the real technical message goes to the logs only
  const errorMessage = error.message || "Internal server error";

  const logPayload = {
    message: errorMessage,
    statusCode: status,
    method: req.method,
    url: req.originalUrl,
    ip: req.ip,
    stack: error.stack,
  };

  // Log 5xx errors as 'error' and 4xx client errors as 'warn'
  if (status >= 500) {
    logger.error(`API Error: ${errorMessage}`, logPayload);
  } else {
    logger.warn(`API Warning: ${errorMessage}`, logPayload);
  }

  return errorResponse(res, message, status);
};
