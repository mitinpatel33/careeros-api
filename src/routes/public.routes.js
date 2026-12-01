const express = require("express");
const { getPublicResume } = require("../controllers/publicResume.controller");

// no `protect` here: anyone with the link can view a published resume
const router = express.Router();
router.get("/resume/:slug", getPublicResume);

module.exports = router;
