const { MESSAGES } = require("../constants/messages");
const { errorResponse } = require("./apiResponse");
const logger = require("./logger");

const { COMMON, AI, RESUME, INTERVIEW } = MESSAGES;

// 5xx messages that are written for users. Any other 5xx text stays in the logs.
const SAFE_SERVER_MESSAGES = new Set([
  AI.BUSY,
  AI.FAILED,
  INTERVIEW.NO_NEW_QUESTIONS,
  RESUME.PARSE_FAILED,
  RESUME.EXPORT_FAILED("pdf"),
  RESUME.EXPORT_FAILED("docx"),
]);

/** Turns any thrown error into { status, message } that is safe to send. */
const resolveError = (error = {}, fallback = COMMON.SERVER_ERROR) => {
  if (error.name === "MulterError") {
    return error.code === "LIMIT_FILE_SIZE"
      ? { status: 413, message: COMMON.FILE_TOO_LARGE }
      : { status: 400, message: COMMON.FILE_INVALID };
  }
  if (error.type === "entity.parse.failed")
    return { status: 400, message: COMMON.INVALID_JSON };
  if (error.type === "entity.too.large")
    return { status: 413, message: COMMON.PAYLOAD_TOO_LARGE };
  if (error.name === "ValidationError")
    return { status: 400, message: COMMON.VALIDATION_FAILED };
  if (error.name === "CastError")
    return { status: 400, message: COMMON.INVALID_VALUE(error.path) };
  if (error.code === 11000) return { status: 409, message: COMMON.DUPLICATE };
  if (["JsonWebTokenError", "TokenExpiredError"].includes(error.name))
    return { status: 401, message: COMMON.SESSION_EXPIRED };

  const code = Number(error.statusCode || error.status);
  const status = code >= 400 && code < 600 ? code : 500;
  const safe = status < 500 || SAFE_SERVER_MESSAGES.has(error.message);
  return { status, message: (safe && error.message) || fallback };
};

/** For controllers with their own try/catch. */
const sendError = (res, error, fallback, context = "API") => {
  const { status, message } = resolveError(error, fallback);
  if (status >= 500) logger.error(`[${context}]`, error);
  return errorResponse(res, message, status);
};

module.exports = { resolveError, sendError };
