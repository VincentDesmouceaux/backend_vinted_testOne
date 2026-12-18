const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  offer: { type: mongoose.Schema.Types.ObjectId, ref: "Offer", required: true, unique: true },
  buyer: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  title: { type: String, required: true },
  itemCents: { type: Number, required: true },
  protectionCents: { type: Number, required: true },
  shippingCents: { type: Number, required: true },
  amountCents: { type: Number, required: true },
  currency: { type: String, enum: ["eur"], required: true },
  status: { type: String, enum: ["pending", "paid"], required: true },
  paymentIntentId: { type: String, unique: true, sparse: true },
  paidAt: Date,
  createdAt: { type: Date, required: true },
}, { collection: "payment_orders_v2_test", timestamps: false, autoCreate: false, autoIndex: false });
module.exports = mongoose.model("PaymentOrder", schema);
