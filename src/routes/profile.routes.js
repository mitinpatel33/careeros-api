const express = require("express");
const multer = require("multer");
const { protect, authorize } = require("../middlewares/auth.middleware");
const { ROLES } = require("../constants/roles");
const {
  SINGLE_SECTIONS,
  COLLECTION_SECTIONS,
  getProfessionSetup,
  saveProfessionSetup,
  getCompletion,
  publishProfile,
  getSingleSection,
  saveSingleSection,
  deleteSingleSection,
  getCollection,
  getCollectionById,
  saveCollection,
  deleteCollection,
  checkSlug,
  getProfileSections,
  bulkSaveProfile,
  importResume,
  getPublishStatus,
  unpublishProfile,
} = require("../controllers/candidateProfile.controller");
const { requireBulkTemplateAccess, requireTemplateAccess } = require("../middlewares/plan.middleware");

const router = express.Router();

router.use(protect, authorize(ROLES.CANDIDATE));

// Memory storage for zero local disk I/O latency
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB limit
  fileFilter: (req, file, cb) => {
    const validMimetypes = [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ];
    if (validMimetypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(
        new Error(
          "Unsupported file format. Please upload PDF or Word documents.",
        ),
      );
    }
  },
});

/**
 * @swagger
 * /profile/import-resume:
 *   post:
 *     summary: Parse resume using Gemini AI without saving to database
 *     tags: [Profile]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: Parsed JSON structure ready for client state/form initialization
 */
router.post("/import-resume", upload.single("file"), importResume);

/**
 * @swagger
 * /profile/bulk-save:
 *   post:
 *     summary: Save or replace all updated profile sections at once after user review/editing
 *     tags: [Profile]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       200:
 *         description: All profile sections saved successfully
 */
router.post("/bulk-save", requireBulkTemplateAccess, bulkSaveProfile);
router.post("/publish", publishProfile);
/**
 * @swagger
 * /profile/completion:
 *   get:
 *     summary: Get profile completion percentage
 *     tags:
 *       - Profile
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Completion score
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 completion:
 *                   type: number
 *                   example: 75
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Candidate role required
 */
router.get("/completion", getCompletion);

/**
 * @swagger
 * /profile/check-slug:
 *   get:
 *     summary: Check profile slug availability
 *     tags:
 *       - Profile
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: slug
 *         in: query
 *         required: true
 *         description: Profile slug to check
 *         schema:
 *           type: string
 *         example: mitin-patel
 *     responses:
 *       200:
 *         description: Availability result
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/CheckSlugResponse'
 *       401:
 *         description: Unauthorized
 */
router.get("/check-slug", checkSlug);

/**
 * @swagger
 * /profile/publish:
 *   post:
 *     summary: Publish or unpublish profile
 *     tags:
 *       - Profile
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/PublishRequest'
 *     responses:
 *       200:
 *         description: Profile publication status updated
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/PublishResponse'
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Candidate role required
 */
router.post("/publish", publishProfile);
router.post("/unpublish", unpublishProfile);
router.get("/published-url", getPublishStatus);

/**
 * @swagger
 * /sections:
 *   get:
 *     summary: Get all profile sections
 *     tags: [Profile]
 *     responses:
 *       200:
 *         description: All sections data
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               additionalProperties: true
 */
router.get("/sections", getProfileSections);

// Profession and selected steps setup (registered before dynamic /:section routes)
router.route("/profession").get(getProfessionSetup).put(saveProfessionSetup);

// Plan check for the template. Must stay ABOVE the loop below.
router.post("/settings", requireTemplateAccess);
router.put("/settings", requireTemplateAccess);

// Single sections (includes EXTRA_SINGLE_MODELS via SINGLE_SECTIONS)
for (const section of SINGLE_SECTIONS) {
  const route = router
    .route(`/${section}`)
    .get(getSingleSection(section))
    .post(saveSingleSection(section))
    .put(saveSingleSection(section));

  // deleting "settings" would wipe the profession, template and publish flag
  if (section !== "settings") route.delete(deleteSingleSection(section));
}

// Collection sections (includes EXTRA_LIST_MODELS via COLLECTION_SECTIONS)
for (const section of COLLECTION_SECTIONS) {
  router
    .route(`/${section}`)
    .get(getCollection(section))
    .post(saveCollection(section))
    .put(saveCollection(section));

  router
    .route(`/${section}/:id`)
    .get(getCollectionById(section))
    .put(saveCollection(section))
    .delete(deleteCollection(section));
}

module.exports = router;
