const mongoose = require("mongoose");

const paymentSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "users",
      required: true,
    },
    orderId: { type: String, required: true, unique: true },
    paymentId: { type: String, sparse: true, index: true },
    plan: { type: String, enum: ["pro", "premium"], required: true },
    billing: { type: String, enum: ["monthly", "yearly"], required: true },
    kind: { type: String, enum: ["new", "renew", "upgrade"], default: "new" },
    baseAmount: { type: Number, required: true, min: 1 }, // paise, list price
    creditAmount: { type: Number, default: 0, min: 0 }, // paise, unused-days credit
    amount: { type: Number, required: true, min: 100 }, // paise, what Razorpay charges
    currency: { type: String, default: "INR", trim: true },
    status: {
      type: String,
      enum: ["created", "paid", "failed", "refunded"],
      default: "created",
      index: true,
    },
    failureReason: String,
    paidAt: Date,
  },
  { timestamps: true },
);

paymentSchema.index({ user: 1, createdAt: -1 });
paymentSchema.index({
  user: 1,
  plan: 1,
  billing: 1,
  amount: 1,
  status: 1,
  createdAt: -1,
});

module.exports.Payment = mongoose.model("Payment", paymentSchema);
