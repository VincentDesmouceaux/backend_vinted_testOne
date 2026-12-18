const { test } = require("node:test");
const assert = require("node:assert/strict");
const { makePaymentService, calculatePrice, verifyStripeEvent } = require("../services/payment-v2");
const buyer = "a".repeat(24), seller = "b".repeat(24), offerId = "c".repeat(24), orderId = "d".repeat(24);
function fixture({ price = 10.99, offerOwner = seller, offerExists = true } = {}) {
  let order, intent, calls = 0, paid = 0, clock = Date.now();
  const store = {
    getOffer: async () => offerExists ? { product_price: price, product_name: "Vinyl", owner: offerOwner } : null,
    findByOffer: async () => order,
    findById: async () => order,
    reserve: async (fields) => order ||= { ...fields, _id: orderId },
    attachIntent: async (_id, id) => (order.paymentIntentId = id, order),
    markPaid: async () => { if (order.status === "pending") { order.status = "paid"; paid++; } },
  };
  const stripe = { paymentIntents: {
    create: async (params, options) => {
      calls++;
      assert.equal(options.idempotencyKey, "vinted-test-order-" + orderId);
      assert.deepEqual(params.allowed_payment_method_types, ["card"]);
      assert.equal(Object.hasOwn(params, "payment_method_types"), false);
      return intent ||= { ...params, payment_method_types: ["card"], id: "pi_test", livemode: false, status: "requires_payment_method", client_secret: "mock_secret" };
    },
    retrieve: async () => intent,
  } };
  const svc = makePaymentService({ store, stripe, now: () => clock });
  const create = (body = { offerId }, who = buyer) => svc.createOrder({ buyerId: who, body });
  const event = (overrides = {}) => ({ livemode: false, type: "payment_intent.succeeded",
    data: { object: { ...intent, status: "succeeded", amount_received: intent?.amount, ...overrides } } });
  return { svc, create, event, get calls() { return calls; }, get paid() { return paid; },
    get intent() { return intent; }, get order() { return order; },
    advance: (ms) => { clock += ms; } };
}
test("calcul exact en centimes", () => assert.equal(calculatePrice(10.99).amountCents, 2299));
test("prix non entier en centimes, negatif, chaine ou NaN refuses", () => {
  for (const price of [0, -1, "10", NaN, Infinity, 10.001]) assert.throws(() => calculatePrice(price));
});
test("prix Mongo uniquement", async () => {
  const f = fixture();
  const result = await f.create();
  assert.equal(result.amountCents, 2299); assert.equal(f.intent.amount, 2299);
});
test("montant et titre falsifies rejetes avant Stripe", async () => {
  const f = fixture();
  for (const body of [{ offerId, amount: 1 }, { offerId, title: "x" }, { offerId: { $ne: null } }])
    await assert.rejects(f.create(body), { status: 400 });
  assert.equal(f.calls, 0);
});
test("authentification obligatoire", async () => assert.rejects(fixture().create({ offerId }, ""), { status: 401 }));
test("acheteur ne peut acheter sa propre annonce", async () => assert.rejects(fixture({ offerOwner: buyer }).create(), { status: 403 }));
test("annonce absente", async () => assert.rejects(fixture({ offerExists: false }).create(), { status: 404 }));
test("doublon: meme commande et meme PaymentIntent", async () => {
  const f = fixture(); const a = await f.create(), b = await f.create();
  assert.equal(a.orderId, b.orderId); assert.equal(a.clientSecret, b.clientSecret); assert.equal(f.calls, 1);
});
test("autre acheteur refuse et commande non divulguee", async () => {
  const f = fixture(); await f.create();
  await assert.rejects(f.create({ offerId }, "e".repeat(24)), { status: 409 });
  await assert.rejects(f.svc.getOrder("e".repeat(24), orderId), { status: 404 });
});
test("refus carte laisse la commande en attente et permet une nouvelle tentative", async () => {
  const f = fixture(); await f.create();
  const failed = { ...f.event(), type: "payment_intent.payment_failed" };
  await f.svc.onEvent(failed);
  assert.equal(f.order.status, "pending"); assert.equal((await f.create()).orderId, orderId);
  assert.equal(f.calls, 1);
});
test("succes navigateur non suffisant; webhook valide confirme", async () => {
  const f = fixture(); await f.create(); f.intent.status = "succeeded";
  assert.equal((await f.create()).status, "processing");
  assert.equal((await f.svc.getOrder(buyer, orderId)).status, "pending");
  await f.svc.onEvent(f.event()); await f.svc.onEvent(f.event());
  assert.equal(f.paid, 1); assert.equal(f.order.status, "paid");
  assert.equal((await f.create()).clientSecret, undefined);
});
test("webhook montant, devise, compte ou identifiant non concordant", async () => {
  const f = fixture(); await f.create();
  for (const changes of [{ amount_received: 1 }, { currency: "usd" }, { id: "pi_other" }, { livemode: true }])
    await assert.rejects(f.svc.onEvent(f.event(changes)), { status: 409 });
  assert.equal(f.paid, 0);
});
test("evenement live refuse", async () => {
  const f = fixture(); await f.create();
  await assert.rejects(f.svc.onEvent({ ...f.event(), livemode: true }), { status: 400 });
});
test("idempotence expiree avec intent inconnu: pas de nouvel encaissement", async () => {
  const f = fixture(); await f.create();
  delete f.order.paymentIntentId; f.advance(24 * 60 * 60 * 1000);
  await assert.rejects(f.create(), { status: 409 }); assert.equal(f.calls, 1);
});

test("webhook: body brut obligatoire et signature transmise au SDK", () => {
  const mock = { webhooks: { constructEvent: (body, signature, secret) => {
    assert.equal(body.toString(), "{}"); assert.equal(signature, "test-signature");
    assert.equal(secret, "mock"); return { type: "test" };
  } } };
  assert.throws(() => verifyStripeEvent(mock, {}, "test-signature", "mock"), { status: 400 });
  assert.throws(() => verifyStripeEvent(mock, Buffer.from("{}"), undefined, "mock"), { status: 400 });
  assert.equal(verifyStripeEvent(mock, Buffer.from("{}"), "test-signature", "mock").type, "test");
});

test("concurrence simulee: deux acheteurs, une seule reservation", async () => {
  const f = fixture();
  const results = await Promise.allSettled([f.create(), f.create({ offerId }, "e".repeat(24))]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(results.filter(r => r.status === "rejected")[0].reason.status, 409);
  assert.equal(f.calls, 1);
});
test("concurrence simulee: deux appels du meme acheteur, meme intent", async () => {
  const f = fixture();
  const results = await Promise.all([f.create(), f.create()]);
  assert.equal(results[0].orderId, results[1].orderId);
  assert.equal(results[0].clientSecret, results[1].clientSecret);
});

test("Stripe ne doit pas elargir la liste des moyens de paiement", async () => {
  const f = fixture();
  await f.create();
  f.intent.payment_method_types = ["card", "link"];
  await assert.rejects(f.create(), { status: 503 });
});
test("Webhook ne doit pas valider un intent utilisant un moyen non autorise", async () => {
  const f = fixture();
  await f.create();
  await assert.rejects(f.svc.onEvent(f.event({ payment_method_types: ["sepa_debit"] })), { status: 409 });
  assert.equal(f.paid, 0);
});
