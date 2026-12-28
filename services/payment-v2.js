"use strict";

const PROTECTION = 400;
const SHIPPING = 800;
const objectId = (value) => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);

class PaymentError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function calculatePrice(price) {
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
    throw new PaymentError(422, "Prix de l'annonce invalide.");
  }
  const cents = Math.round(price * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(cents - price * 100) > 0.000001 ||
      cents < 1 || cents + PROTECTION + SHIPPING > 99999999) {
    throw new PaymentError(422, "Prix de l'annonce invalide.");
  }
  return { itemCents: cents, protectionCents: PROTECTION, shippingCents: SHIPPING,
    amountCents: cents + PROTECTION + SHIPPING, currency: "eur" };
}

function checkIntent(intent, order) {
  return intent && intent.livemode === false &&
    intent.metadata?.orderId === String(order._id) &&
    intent.amount === order.amountCents && intent.currency === order.currency &&
    Array.isArray(intent.payment_method_types) &&
    intent.payment_method_types.length === 1 && intent.payment_method_types[0] === "card";
}

function publicOrder(order) {
  return {
    orderId: String(order._id), offerId: String(order.offer),
    title: order.title, itemCents: order.itemCents,
    protectionCents: order.protectionCents, shippingCents: order.shippingCents,
    amountCents: order.amountCents, currency: order.currency, status: order.status,
  };
}

// La couche store est injectee: les tests unitaires ne contactent ni Mongo ni Stripe.
function makePaymentService({ store, stripe, now = () => Date.now() }) {
  async function createOrder({ buyerId, body }) {
    if (!objectId(buyerId)) throw new PaymentError(401, "Connexion requise.");
    // Refuser tout champ inattendu, notamment amount, price, title et stripeToken.
    if (!body || Object.keys(body).length !== 1 || !objectId(body.offerId)) {
      throw new PaymentError(400, "Seul offerId est accepte.");
    }
    const offerId = body.offerId;
    let order = await store.findByOffer(offerId);
    if (!order) {
      const offer = await store.getOffer(offerId);
      if (!offer || !offer.owner) throw new PaymentError(404, "Annonce indisponible.");
      if (String(offer.owner) === buyerId) throw new PaymentError(403, "Achat de sa propre annonce interdit.");
      const prices = calculatePrice(offer.product_price);
      order = await store.reserve({
        offer: offerId, buyer: buyerId, title: String(offer.product_name || "Annonce"),
        ...prices, status: "pending", createdAt: new Date(now()),
      });
    }
    if (String(order.buyer) !== buyerId) throw new PaymentError(409, "Annonce reservee ou vendue.");
    if (order.status === "paid") return publicOrder(order);
    let intent;
    if (order.paymentIntentId) {
      intent = await stripe.paymentIntents.retrieve(order.paymentIntentId);
      if (intent.id !== order.paymentIntentId) throw new PaymentError(503, "Paiement a verifier.");
    } else {
      // Ne pas reutiliser une cle Stripe potentiellement expiree apres une reponse perdue.
      if (now() - new Date(order.createdAt).getTime() >= 23 * 60 * 60 * 1000) {
        throw new PaymentError(409, "Commande a reconcilier manuellement.");
      }
      intent = await stripe.paymentIntents.create({
        amount: order.amountCents, currency: order.currency,
        allowed_payment_method_types: ["card"],
        metadata: { orderId: String(order._id) },
      }, { idempotencyKey: "vinted-test-order-" + String(order._id) });
      if (!checkIntent(intent, order)) throw new PaymentError(503, "Paiement a verifier.");
      order = await store.attachIntent(String(order._id), intent.id);
      if (!order || order.paymentIntentId !== intent.id) throw new PaymentError(503, "Paiement a verifier.");
    }
    if (!checkIntent(intent, order)) throw new PaymentError(503, "Paiement a verifier.");
    if (order.status === "paid") return publicOrder(order);
    if (intent.status === "succeeded" || intent.status === "processing") {
      return { ...publicOrder(order), status: "processing" };
    }
    if (!["requires_payment_method", "requires_confirmation", "requires_action"].includes(intent.status) ||
        typeof intent.client_secret !== "string") {
      throw new PaymentError(409, "Commande a reconcilier manuellement.");
    }
    return { ...publicOrder(order), clientSecret: intent.client_secret };
  }

  async function getOrder(buyerId, orderId) {
    if (!objectId(buyerId)) throw new PaymentError(401, "Connexion requise.");
    if (!objectId(orderId)) throw new PaymentError(404, "Commande introuvable.");
    const order = await store.findById(orderId);
    if (!order || String(order.buyer) !== buyerId) throw new PaymentError(404, "Commande introuvable.");
    return publicOrder(order);
  }

  async function onEvent(event) {
    if (event.livemode !== false) throw new PaymentError(400, "Mode test requis.");
    if (event.type !== "payment_intent.succeeded") return;
    const intent = event.data?.object;
    const id = intent?.metadata?.orderId;
    // Ignore external Stripe payments unrelated to this application.
    if (!objectId(id)) return;
    const order = await store.findById(id);
    if (!order) return;
    if (!order.paymentIntentId) throw new PaymentError(503, "Reessayer.");
    if (order.paymentIntentId !== intent.id || !checkIntent(intent, order) ||
        intent.status !== "succeeded" || intent.amount_received !== order.amountCents) {
      throw new PaymentError(409, "Paiement non concordant.");
    }
    // Une mise a jour conditionnelle rend les repetitions inoffensives.
    await store.markPaid(id, intent.id);
  }

  return { createOrder, getOrder, onEvent };
}

function verifyStripeEvent(stripe, body, signature, secret) {
  if (!Buffer.isBuffer(body) || typeof signature !== "string" || !signature || !secret) {
    throw new PaymentError(400, "Signature invalide.");
  }
  return stripe.webhooks.constructEvent(body, signature, secret);
}

module.exports = { makePaymentService, calculatePrice, PaymentError, verifyStripeEvent };
