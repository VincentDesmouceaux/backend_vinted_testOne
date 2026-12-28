const express = require("express");
const Stripe = require("stripe");
const mongoose = require("mongoose");
const auth = require("../middlewares/isAuthenticated");
const Offer = require("../models/Offer");
const { makePaymentService, PaymentError, verifyStripeEvent } = require("../services/payment-v2");

function createPaymentRoutes(env = process.env) {
  const api = express.Router();
  const webhook = express.Router();
  const disabled = (_req, res) => res.status(503).json({ message: "Paiement test indisponible." });
  // Aucun secret live, aucun fallback vers l'ancienne configuration.
  if (env.PAYMENT_V2_ENABLED !== "true" ||
      !/^sk_test_/.test(env.STRIPE_V2_SECRET_KEY || "") ||
      !/^whsec_/.test(env.STRIPE_V2_WEBHOOK_SECRET || "") ||
      !/^[a-zA-Z0-9_-]+_payment_test$/.test(env.PAYMENT_V2_DB_NAME || "")) {
    api.use(disabled);
    webhook.use(disabled);
    return { api, webhook };
  }
  const Order = require("../models/PaymentOrder");
  const stripe = new Stripe(env.STRIPE_V2_SECRET_KEY);
  let indexes;
  const ensureIndexes = async () => {
    if (mongoose.connection.readyState !== 1 || mongoose.connection.name !== env.PAYMENT_V2_DB_NAME) {
      throw new PaymentError(503, "Base de test non configuree.");
    }
    if (!indexes) indexes = Order.createIndexes().catch((e) => { indexes = undefined; throw e; });
    await indexes;
  };
  const store = {
    getOffer: (id) => Offer.findById(id).select("product_name product_price owner").lean(),
    findByOffer: (offer) => Order.findOne({ offer }).lean(),
    findById: (id) => Order.findById(id).lean(),
    async reserve(fields) {
      try {
        return await Order.findOneAndUpdate({ offer: fields.offer },
          { $setOnInsert: fields }, { upsert: true, returnDocument: "after", runValidators: true }).lean();
      } catch (e) {
        if (e.code !== 11000) throw e;
        const existing = await Order.findOne({ offer: fields.offer }).lean();
        if (!existing) throw e;
        return existing;
      }
    },
    attachIntent: (id, paymentIntentId) => Order.findOneAndUpdate({
      _id: id, $or: [{ paymentIntentId: { $exists: false } }, { paymentIntentId }],
    }, { $set: { paymentIntentId } }, { returnDocument: "after" }).lean(),
    markPaid: (id, paymentIntentId) => Order.updateOne(
      { _id: id, paymentIntentId, status: "pending" },
      { $set: { status: "paid", paidAt: new Date() } }),
  };
  const service = makePaymentService({ store, stripe });
  const reply = (res, error) => {
    if (!(error instanceof PaymentError)) console.error("PAYMENT_V2_ERROR", error.name);
    return res.status(error instanceof PaymentError ? error.status : 503)
      .json({ message: error instanceof PaymentError ? error.message : "Paiement temporairement indisponible." });
  };
  api.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  api.post("/orders", auth, async (req, res) => {
    try {
      await ensureIndexes();
      res.json(await service.createOrder({ buyerId: String(req.user._id), body: req.body }));
    } catch (e) { reply(res, e); }
  });
  api.get("/orders/:id", auth, async (req, res) => {
    try {
      res.json(await service.getOrder(String(req.user._id), req.params.id));
    } catch (e) { reply(res, e); }
  });
  // Ce routeur doit absolument etre monte AVANT express.json().
  webhook.post("/", express.raw({ type: "application/json", limit: "256kb" }), async (req, res) => {
    let event;
    try {
      event = verifyStripeEvent(stripe, req.body, req.get("stripe-signature"), env.STRIPE_V2_WEBHOOK_SECRET);
    } catch (_) {
      return res.status(400).json({ message: "Signature invalide." });
    }
    try {
      await ensureIndexes();
      await service.onEvent(event);
      res.json({ received: true });
    } catch (e) { reply(res, e); }
  });
  return { api, webhook };
}
module.exports = createPaymentRoutes;
