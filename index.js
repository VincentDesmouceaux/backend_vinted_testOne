// Force rebuild / variables d'environnement
require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const stripe = require("stripe")(process.env.STRIPE_KEY);

const app = express();

// Middlewares globaux
app.use(cors());
const paymentV2 = require("./routes/payment-v2")();
app.use("/payment/v2/webhook", paymentV2.webhook);
app.use(express.json());

// Préparation au changement de Mongoose 7 (supprime le warning)
mongoose.set("strictQuery", false);

// Connexion MongoDB
mongoose
  .connect(process.env.MONGODB_URI)
  .then(() => {
    console.log("✅ MongoDB connecté");
  })
  .catch((error) => {
    console.error("❌ Erreur de connexion MongoDB :", error.message);
  });

// Routes
const userRoutes = require("./routes/user");
const offerRoutes = require("./routes/offer");

// On peut mettre user puis offer (ordre plus logique, mais pas obligatoire)
app.use(userRoutes);
app.use(offerRoutes);

// Route paiement Stripe
app.use("/payment/v2", paymentV2.api);
app.post("/payment", (_req, res) => res.status(410).json({ message: "Ancien paiement desactive." }));

app.post("/payment", async (req, res) => {
  try {


    const { amount, currency, description, stripeToken } = req.body;

    const amountInCents = Math.round(Number(amount) * 100);

    if (
      typeof amount !== "number" ||
      !Number.isFinite(amount) ||
      !Number.isSafeInteger(amountInCents) ||
      amountInCents < 50 ||
      amountInCents > 99999999
    ) {
      return res.status(400).json({
        message: "Invalid payment amount"
      });
    }

    if (currency && currency !== "eur") {
      return res.status(400).json({
        message: "Unsupported currency"
      });
    }


    const response = await stripe.charges.create({
      amount: amountInCents,
      currency: currency || "eur",
      description,
      source: stripeToken,
    });

    console.log("STRIPE RESPONSE:", response);

    res.json(response.status);
  } catch (error) {
    console.error("PAYMENT ERROR:", error.message);
    res.status(400).json({ message: error.message });
  }
});

// Catch-all pour les routes inconnues
app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok" });
});

app.all("/{*splat}", (req, res) => {
  res.status(404).json({ message: "This route doesn't exist" });
});

// Démarrage du serveur
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`🚀 Server started on port ${PORT}`);
});
