const mongoose = require("mongoose");
const { Schema } = mongoose;

const MODEL_NAME = "aiBuilderSession";

const transcriptEntrySchema = new Schema(
  {
    role: { type: String, default: "ai" },
    type: { type: String, default: "text" },
    text: { type: String, default: "" },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

/**
 * One AI-mode chat session per user. `state` is the engine's JSON state (small).
 * `rev` is an optimistic-lock counter so two fast clicks can't corrupt the conversation.
 * Sessions idle for 90 days are removed automatically (TTL on updatedAt).
 */
const aiSessionSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "users",
      required: true,
      unique: true,
    },
    rev: { type: Number, default: 0 },
    state: { type: Schema.Types.Mixed, required: true },
    transcript: {
      type: [transcriptEntrySchema],
      default: [],
    },
  },
  { timestamps: true, versionKey: false },
);

aiSessionSchema.index(
  { updatedAt: 1 },
  { expireAfterSeconds: 60 * 60 * 24 * 90 },
);

// Ensure stale/duplicate schema registration with [String] transcript is replaced
if (mongoose.models[MODEL_NAME]) delete mongoose.models[MODEL_NAME];
if (mongoose.connection?.models?.[MODEL_NAME])
  delete mongoose.connection.models[MODEL_NAME];

const AiSession = mongoose.model(MODEL_NAME, aiSessionSchema);

module.exports = { AiSession, aiSessionSchema };
