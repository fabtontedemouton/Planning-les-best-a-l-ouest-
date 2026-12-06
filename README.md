# BEST À L'OUEST — Planning V2

Version indépendante de l'application historique. Identifiant Android : `fr.bestalouest.planning.v2`.

## Fonctionnement prévu

- Comptes créés à la première connexion avec nom + PIN de 4 chiffres.
- Connexion multi-téléphone : le PIN est vérifié côté serveur avec bcrypt ; aucun PIN en clair dans l'application ou dans les tables.
- Limitation à 5 tentatives par fenêtre de 15 minutes et par nom/adresse IP.
- Calendrier partagé : vert disponible, jaune M matin limité, jaune S soir limité, rouge indisponible, bleu pour les participants ayant accepté un chantier.
- Chaque tondeur modifie uniquement ses disponibilités ; chacun peut proposer un chantier et inviter plusieurs personnes.
- Pas d'administrateur, pas d'horaires de travail imposés.
- Les coordonnées saisies dans un commentaire ouvrent Google Maps ; aucune position n'est collectée automatiquement.

## Installation du nouveau projet Supabase

Le code est configuré pour le projet `best-a-l-ouest-v2` dans `config.js`. Le fichier contient uniquement la clé publishable, jamais la clé `service_role`.

1. Dans le **nouveau** projet Supabase, ouvrir `SQL Editor` et exécuter le contenu complet de `schema.sql`.
2. Dans `Authentication > Providers`, vérifier que le fournisseur Email est activé. Les comptes sont créés et confirmés par la fonction serveur ; aucun email utilisateur n'est envoyé.
3. Déployer la fonction Edge `member-access` depuis `supabase/functions/member-access/index.ts` avec Supabase CLI :
   ```bash
   supabase login
   supabase link --project-ref npkyrdjyeofrflqpxycg
   supabase functions deploy member-access --no-verify-jwt
   ```
4. Dans `Edge Functions > Secrets`, vérifier que `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` sont disponibles pour la fonction. La clé `service_role` doit rester exclusivement côté serveur et ne doit jamais être copiée dans `config.js`, GitHub ou le téléphone.
5. Tester deux comptes et deux téléphones avant de diffuser l'APK.

La fonction crée un compte Auth avec un mot de passe aléatoire interne, stocke uniquement le hash bcrypt du PIN, puis renvoie un jeton à usage de connexion. Le PIN de 4 chiffres reste moins robuste qu'un mot de passe long : ne le réutilise pas pour un compte bancaire ou un service sensible.

## Construire l'APK

Le workflow `.github/workflows/android-apk.yml` prépare le projet Android, compile et signe l'APK. Il exige les secrets de signature Android décrits dans GitHub Actions. Ne jamais perdre la clé de signature V2 : elle est nécessaire aux mises à jour de cette application.

Le dépôt source seul n'est pas un APK. Après installation, vérifier les invitations, les réponses, les couleurs du calendrier et la synchronisation sur les appareils des membres.
