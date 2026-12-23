const Joi = require("joi");
const {
  ProfilePersonalInfo,
  ProfileSkill,
  ProfileExperience,
} = require("../models/candidate-profile.model");
const { successResponse, errorResponse } = require("../utils/apiResponse");
const { generateContent } = require("../services/gemini.service");
const { sendError } = require("../utils/handleError");
const { MESSAGES } = require("../constants/messages");

const { AI } = MESSAGES;

// --- Validation schemas ---
const jobTitle = Joi.string().trim().max(80).default("Software Developer");

const suggestSkillsSchema = Joi.object({ jobTitle });

const enhanceDescriptionSchema = Joi.object({
  text: Joi.string().trim().max(2000).required().messages({
    "any.required": AI.TEXT_REQUIRED,
    "string.empty": AI.TEXT_REQUIRED,
    "string.base": AI.TEXT_REQUIRED,
  }),
});

const suggestSocialSchema = Joi.object({ jobTitle });

const suggestCertificateSchema = Joi.object({
  jobTitle,
  skills: Joi.array().items(Joi.string().max(60)).max(50),
});

const validate = (schema, body) => schema.validate(body || {});

const PROMPTS = {
  SUMMARY: (jobTitle, skillList, expYears) =>
    `You are a career coach. Based on the following details:
Job Title: ${jobTitle || "Software Developer"}
Skills: ${skillList || "Software Engineering"}
Years of Experience: ${expYears}

Write a concise professional summary (3-4 sentences) and a career objective (2-3 sentences).
Do not include markdown code block formatting. Return valid JSON strictly matching this schema:
{
  "professionalSummary": "string",
  "careerObjective": "string"
}`,

  SKILLS: (jobTitle) =>
    `List top 10 technical skills for a ${jobTitle || "Software Developer"}.
Return a valid JSON array of strings containing only the skill names.
Example: ["React", "Node.js", "Python"]`,

  ENHANCE: (text) =>
    `Improve the following description for a resume bullet point.
Make it more impactful, professional, and quantifiable if possible.
Return only the improved text, no extra commentary or quotes.
Input: '${text}'`,

  SOCIAL: (jobTitle) =>
    `For a ${jobTitle || "Software Developer"}, suggest typical professional social/profile URLs.
Return valid JSON with keys: linkedInUrl, gitHubUrl, portfolioUrl, websiteUrl, twitterUrl, stackOverflowUrl, leetCodeUrl.
If a platform is not relevant, set its value to an empty string.`,

  CERTIFICATES: (jobTitle, skillList) =>
    `For a ${jobTitle || "Software Developer"} with skills in ${skillList || ""},
suggest 5 relevant professional certifications.
Return a valid JSON array of objects with keys: certificateName, issuedBy.`,
};

// --- Controllers ---
exports.generateSummary = async (req, res) => {
  try {
    const userId = req.user._id;
    const [personalInfo, skillsInfo, experienceInfo] = await Promise.all([
      ProfilePersonalInfo.findOne({ userId }).lean(),
      ProfileSkill.find({ userId }).lean(),
      ProfileExperience.find({ userId }).lean(),
    ]);

    const skillList = skillsInfo?.map((s) => s.skillName).join(", ") || "";
    const expYears = experienceInfo?.length || 0;

    const prompt = PROMPTS.SUMMARY(personalInfo?.jobTitle, skillList, expYears);

    const parsed = await generateContent(prompt, {}, true);
    if (parsed && parsed.professionalSummary) {
      return successResponse(res, AI.SUMMARY_SUCCESS, parsed);
    }

    const raw = typeof parsed === "string" ? parsed : parsed?.raw || "";
    if (!raw) return errorResponse(res, AI.SUMMARY_FAILED, 502);

    return successResponse(res, AI.SUMMARY_RAW, {
      professionalSummary: raw,
      careerObjective: "",
    });
  } catch (error) {
    return sendError(res, error, AI.SUMMARY_FAILED, "generateSummary");
  }
};

exports.suggestSkills = async (req, res) => {
  try {
    const { error, value } = validate(suggestSkillsSchema, req.body);
    if (error) return errorResponse(res, error.details[0].message, 400);

    const { jobTitle } = value;
    const prompt = PROMPTS.SKILLS(jobTitle);
    const parsed = await generateContent(prompt, { jobTitle }, true);

    const skills = Array.isArray(parsed)
      ? parsed
      : (parsed?.raw || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

    return successResponse(
      res,
      skills.length ? AI.SKILLS_SUCCESS : AI.SKILLS_EMPTY,
      skills,
    );
  } catch (error) {
    return sendError(res, error, AI.SKILLS_FAILED, "suggestSkills");
  }
};

exports.enhanceDescription = async (req, res) => {
  try {
    const { error, value } = validate(enhanceDescriptionSchema, req.body);
    if (error) return errorResponse(res, error.details[0].message, 400);

    const { text } = value;
    const prompt = PROMPTS.ENHANCE(text);
    const result = await generateContent(prompt, {}, false);
    const enhanced = typeof result === "string" ? result : result?.raw;
    if (!enhanced?.trim()) return errorResponse(res, AI.ENHANCE_FAILED, 502);

    return successResponse(res, AI.ENHANCE_SUCCESS, {
      enhanced: enhanced.trim(),
    });
  } catch (error) {
    return sendError(res, error, AI.ENHANCE_FAILED, "enhanceDescription");
  }
};

exports.suggestSocial = async (req, res) => {
  try {
    const { error, value } = validate(suggestSocialSchema, req.body);
    if (error) return errorResponse(res, error.details[0].message, 400);

    const { jobTitle } = value;
    const prompt = PROMPTS.SOCIAL(jobTitle);
    const parsed = await generateContent(prompt, { jobTitle }, true);

    // "raw" means the AI reply could not be read as JSON
    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      parsed.raw === undefined
    ) {
      return successResponse(res, AI.SOCIAL_SUCCESS, parsed);
    }

    return successResponse(res, AI.SOCIAL_EMPTY, {
      linkedInUrl: "",
      gitHubUrl: "",
      portfolioUrl: "",
      websiteUrl: "",
      twitterUrl: "",
      stackOverflowUrl: "",
      leetCodeUrl: "",
    });
  } catch (error) {
    return sendError(res, error, AI.SOCIAL_FAILED, "suggestSocial");
  }
};

exports.suggestCertificate = async (req, res) => {
  try {
    const { error, value } = validate(suggestCertificateSchema, req.body);
    if (error) return errorResponse(res, error.details[0].message, 400);

    const { jobTitle, skills = [] } = value;
    const skillList = skills.join(", ");
    const prompt = PROMPTS.CERTIFICATES(jobTitle, skillList);
    const parsed = await generateContent(prompt, { jobTitle, skillList }, true);

    const list = Array.isArray(parsed) ? parsed : [];
    return successResponse(
      res,
      list.length ? AI.CERTIFICATES_SUCCESS : AI.CERTIFICATES_EMPTY,
      list,
    );
  } catch (error) {
    return sendError(res, error, AI.CERTIFICATES_FAILED, "suggestCertificate");
  }
};
