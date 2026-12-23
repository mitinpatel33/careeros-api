// services/gemini.service.js
const { GoogleGenAI } = require("@google/genai");
const NodeCache = require("node-cache");
const { appError } = require("../utils/appError");
const { MESSAGES } = require("../constants/messages");

// --- Configuration ---
const API_KEY = process.env.GEMINI_API_KEY;
if (!API_KEY) {
  throw new Error("GEMINI_API_KEY is missing from environment variables");
}

const PRIMARY_MODEL = (process.env.GEMINI_MODEL || "gemini-2.5-flash")
  .split(" ")[0]
  .trim();
const FALLBACK_MODELS = (process.env.GEMINI_FALLBACK_MODELS || "")
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);

const MODELS = [...new Set([PRIMARY_MODEL, ...FALLBACK_MODELS])];

const CACHE_TTL = parseInt(process.env.CACHE_TTL_SECONDS, 10) || 3600;
const STALE_TTL = parseInt(process.env.STALE_CACHE_TTL_SECONDS, 10) || 86400;
const MAX_RETRIES = parseInt(process.env.MAX_RETRIES, 10) || 2;
const RETRY_DELAY = parseInt(process.env.RETRY_DELAY_MS, 10) || 1500;
const AI_TIMEOUT_MS = parseInt(process.env.AI_TIMEOUT_MS, 10) || 30000;

// --- Initialize Client ---
const ai = new GoogleGenAI({ apiKey: API_KEY });

// --- Cache Instances ---
const cache = new NodeCache({ stdTTL: CACHE_TTL, checkperiod: 120 });
const staleCache = new NodeCache({ stdTTL: STALE_TTL, checkperiod: 300 });

function _cacheKey(prompt, params = {}) {
  return `${prompt.trim()}:${JSON.stringify(params)}`;
}

function _extractJSON(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    try {
      const cleanedText = text
        .replace(/```json/gi, "")
        .replace(/```/g, "")
        .trim();
      return JSON.parse(cleanedText);
    } catch {
      const jsonMatch = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
      if (jsonMatch) {
        try {
          return JSON.parse(jsonMatch[0]);
        } catch {
          return null;
        }
      }
      return null;
    }
  }
}

function _getErrorStatus(error) {
  return (
    error?.status ||
    error?.statusCode ||
    error?.code ||
    error?.error?.code ||
    null
  );
}

function _isRetryableError(error) {
  const status = _getErrorStatus(error);
  const msg = String(error?.message || "").toLowerCase();
  return (
    status === 503 ||
    status === 429 ||
    status === 500 ||
    status === 504 ||
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("high demand") ||
    msg.includes("rate limit") ||
    msg.includes("quota") ||
    msg.includes("timeout") ||
    msg.includes("econnreset") ||
    msg.includes("etimedout")
  );
}

function _sleepWithJitter(attempt) {
  const base = RETRY_DELAY * Math.pow(2, attempt - 1);
  const jitter = Math.floor(Math.random() * 500);
  return new Promise((resolve) => setTimeout(resolve, base + jitter));
}

async function _callWithTimeout(fn, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      fn(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error(
            `Gemini request timed out after ${timeoutMs}ms`,
          );
          err.statusCode = 504;
          reject(err);
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function generateContent(prompt, params = {}, parseJson = true) {
  const cacheKey = _cacheKey(prompt, params);
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  let lastError;
  let totalAttempts = 0;

  for (const model of MODELS) {
    for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
      totalAttempts++;
      try {
        const config = {
          temperature: 0.2,
          maxOutputTokens: 2048,
          ...(parseJson ? { responseMimeType: "application/json" } : {}),
        };

        const response = await _callWithTimeout(
          () =>
            ai.models.generateContent({
              model,
              contents: prompt,
              config,
            }),
          AI_TIMEOUT_MS,
        );

        const text = response.text;
        let parsed = text;
        if (parseJson) {
          parsed = _extractJSON(text) || { raw: text ? text.trim() : "" };
        }

        cache.set(cacheKey, parsed);
        staleCache.set(cacheKey, parsed);
        return parsed;
      } catch (error) {
        lastError = error;
        console.warn(
          `AI call failed (model=${model}, attempt=${attempt}/${MAX_RETRIES + 1}): ${error.message}`,
        );

        if (!_isRetryableError(error)) {
          break;
        }

        if (attempt <= MAX_RETRIES) {
          await _sleepWithJitter(attempt);
        }
      }
    }
  }

  const stale = staleCache.get(cacheKey);
  if (stale) {
    console.warn(
      "Serving stale cached AI response due to upstream unavailability.",
    );
    return stale;
  }

  const status = _getErrorStatus(lastError);
  // the technical reason goes to the log only; users get a clean message
  console.error(
    `AI service failed after ${totalAttempts} attempts: ${lastError?.message || "Unknown error"}`,
  );
  const busy = lastError ? _isRetryableError(lastError) : false;
  throw appError(
    busy ? MESSAGES.AI.BUSY : MESSAGES.AI.FAILED,
    busy ? (status === 429 ? 429 : 503) : 502,
  );
}

module.exports = { generateContent };
