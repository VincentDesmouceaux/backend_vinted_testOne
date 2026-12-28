const { test } = require("node:test");
const assert = require("node:assert/strict");
const Stripe = require("stripe");
const { verifyStripeEvent } = require("../services/payment-v2");

// Signature generee localement par le SDK; aucun acces reseau.
test("signature Stripe valide, corps modifie et signature incorrecte refuses", () => {
  const stripe = new Stripe("sk_test_mock_not_a_real_key");
  const secret = "whsec_mock_not_a_real_secret";
  const payload = JSON.stringify({ id: "evt_test", type: "payment_intent.succeeded", livemode: false });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
  assert.equal(verifyStripeEvent(stripe, Buffer.from(payload), header, secret).id, "evt_test");
  assert.throws(() => verifyStripeEvent(stripe, Buffer.from(payload + " "), header, secret));
  assert.throws(() => verifyStripeEvent(stripe, Buffer.from(payload), "invalid", secret));
});
