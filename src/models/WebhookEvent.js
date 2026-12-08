const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  event: String,
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 30 }, // auto-delete after 30 days
});

module.exports = mongoose.model("WebhookEvent", schema);
