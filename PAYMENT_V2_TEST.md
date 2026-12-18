# Paiement v2 — validation en environnement isole

Ne pas fusionner cette branche tant que le parcours complet n'a pas ete valide.
Le paiement historique POST /payment renvoie 410 dans cette branche.
Le paiement v2 est desactive par defaut et refuse les cles Stripe live.
L'ancienne implementation Stripe reste dans index.js mais sa route est precedee
par un handler 410. Supprimer le code historique apres examen du point d'entree.

## Configuration privee de l'environnement de test (Render)

- Une nouvelle instance Render ou un environnement de previsualisation distinct.
- Une base MongoDB distincte dont le nom se termine par `_payment_test`.
- Configurer la connexion MongoDB existante pour cette base, sans copier de donnee
  personnelle de production. Creer une annonce et deux utilisateurs fictifs.
- PAYMENT_V2_DB_NAME : le nom exact de cette base.
- PAYMENT_V2_ENABLED=true uniquement dans cette instance isolee.
- STRIPE_V2_SECRET_KEY : une cle sk_test_ de ton sandbox Stripe.
- STRIPE_V2_WEBHOOK_SECRET : secret whsec_ du webhook du sandbox.
- CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET : les donnees
  du nouveau compte/jeu de cles, avec ancienne cle exposee revoquee.
- Autoriser l'origine frontend de previsualisation dans la configuration CORS.
- Webhook Stripe : POST https://<backend-test>/payment/v2/webhook.
  Selectionner payment_intent.succeeded.

Ne jamais transmettre les valeurs de ces variables ni de fichier .env.

## Contrats

POST /payment/v2/orders (Bearer token du compte fictif)
Body: { "offerId": "<ObjectId}" } uniquement.
GET /payment/v2/orders/:id (Bearer token du proprietaire de la commande).
Le prix doit venir de Mongo, non de l'interface.
Le webhook valide le corps brut, la signature, le mode test, la devise,
le montant, l'identifiant de commande et celui du PaymentIntent.
La confirmation apres un paiement accepte doit etre visible dans MongoDB.

## Avant toute fusion

- Verifier l'ordre des middlewares Express et que POST /payment rend 410.
- Tests MongoDB avec deux acheteurs concurrents pour la meme offre.
- Essais Stripe sandbox : succes, refus, 3-D Secure, webhook invalide,
  repetitions de webhook, double clic, retry apres coupure reseau.
- E2E avec le vrai backend de test, Chromium, WebKit et mobile.
- Tester l'upload d'images, la connexion et les inscriptions apres rotation.
- Verifier l'absence de regressions et d'alertes Dependabot.
- Verifier que les workflows ne deployent pas automatiquement une branche
  de test sur la production.

## Limites intentionnelles du prototype

Une commande reserve definitivement une annonce pour son acheteur.
Ne pas supprimer manuellement cette reservation sans annuler/reconcilier
le PaymentIntent Stripe et verifier son statut. Le traitement des abandons,
annulations/remboursements, litiges, limitations de debit et la livraison
ne sont pas implementes. Pas de Stripe Connect ni de transfert aux vendeurs.
Le hachage historique SHA256 reste a migrer vers Argon2id/scrypt; les anciens
tokens doivent etre revoques si les logs ont ete exposes.
Ce code n'est pas valide pour les encaissements reels.

## Compatibilite API Stripe Endive et ulterieures

Stripe ne permet plus l'envoi du parametre payment_method_types depuis
l'API 2026-09-30.endive. Cette implementation utilise allowed_payment_method_types
pour restreindre le paiement a la carte, et verifie la liste calculee en reponse.
Le champ payment_method_types est conserve uniquement en lecture.
Aucun autre moyen de paiement n'est active automatiquement par cette migration.
Le sandbox Stripe doit avoir le paiement par carte active.
