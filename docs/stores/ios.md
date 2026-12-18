# Publier l'application iOS (App Store)

L'appli iOS est la même coquille Capacitor que l'Android (`mobile/`), qui ouvre https://padel-boost.net.
Identifiant : `net.padelboost.app`. Textes de la fiche : `docs/stores/fiches.md`.
**Pas besoin de Mac** : l'appli est construite sur un Mac de GitHub (`.github/workflows/ios.yml`) et envoyée sur TestFlight.

## Déjà en place (18/12/2026)
- Apple : identifiant `net.padelboost.app` (Push Notifications), clé APNs (Key ID `NQ5R93X9QV`, Team `RNB8DNSVFD`),
  clé API d'équipe « GitHub build » (Key ID `749R9KXTU9`, Admin), app « Padel Boost » dans App Store Connect.
- Firebase : app iOS ajoutée au projet `padel-boost-161dc`; `mobile/ios/App/App/GoogleService-Info.plist` dans le dépôt
  (valeurs publiques, comme `google-services.json` pour Android).
- Projet Xcode : paquet FirebaseMessaging (SPM), droits push, mode arrière-plan, schéma partagé « App ».
  `AppDelegate.swift` transmet à Capacitor le jeton FCM (et non le jeton APNs).

## À faire une fois (Mehdi)
1. **Firebase › Paramètres du projet › Cloud Messaging › Configuration de l'application Apple** :
   « Clé d'authentification APNs » → Importer le fichier `.p8` de la clé APNs, Key ID `NQ5R93X9QV`, Team ID `RNB8DNSVFD`.
2. **GitHub › dépôt › Settings › Secrets and variables › Actions › New repository secret** :
   nom `APP_STORE_API_KEY`, valeur = tout le contenu du fichier `.p8` de la clé « GitHub build »
   (ouvrir avec le Bloc-notes, copier tout, y compris `-----BEGIN PRIVATE KEY-----` et `-----END PRIVATE KEY-----`).
   Les fichiers `.p8` ne vont jamais dans le dépôt ni dans un chat.

## Construire et envoyer sur TestFlight
1. GitHub › onglet **Actions** › **iOS TestFlight** › **Run workflow** (15 à 25 minutes).
   Le numéro de build = numéro du lancement (toujours croissant, comme Apple l'exige).
2. App Store Connect › l'app › **TestFlight** : le build apparaît après 10 à 30 minutes de traitement.
   Ajouter un groupe de testeurs internes (toi), installer l'appli **TestFlight** sur l'iPhone, puis Padel Boost.
3. Vérifier : connexion, réservation, activer les notifications (Mon compte) et en recevoir une.

## Soumettre à Apple : valeurs à saisir (App Store Connect › Padel Boost › Distribution › iOS 1.0)
- **Captures iPhone 6,9"** (1320 × 2868, 8 images prêtes dans les fichiers du projet : `stores/app-store-6.9/`) :
  glisser les 8 fichiers dans « Aperçus et captures d'écran » (iPhone 6,9"). Apple réduit seul pour les autres tailles.
- **Texte promotionnel, description, mots-clés** : `fiches.md` (section Français ; ajouter la langue English plus tard).
- **URL d'assistance** : https://padel-boost.net/faq — **URL marketing** : https://padel-boost.net
- **Version** 1.0, **Copyright** : 2026 Mohamed Mehdi Haddad.
- **Build** : choisir le dernier build envoyé par le workflow (bouton « Ajouter un build »).
- **Informations sur l'app** (menu de gauche) : sous-titre « Réservez votre coach de padel », catégorie principale Sports,
  catégorie secondaire Santé et forme (facultatif), **Classification par âge** : répondre « Non / Aucun » partout sauf
  « contenu généré par les utilisateurs » = Oui (avis, signalement possible) → 4+ (ou 9+ selon le nouveau questionnaire).
  URL de la politique de confidentialité : https://padel-boost.net/confidentialite
- **Confidentialité de l'app** : réponses dans `fiches.md` (aucun suivi ; coordonnées, contenu, identifiants,
  historique d'utilisation, tous liés à l'utilisateur, finalité « Fonctionnalités de l'app »).
- **Tarifs et disponibilité** : gratuit, pays Tunisie (+ France / Allemagne si souhaité).
- **Informations pour la vérification de l'app** : identifiants du compte de démo **joueur** (celui de `TEST_ACCOUNT_EMAILS`),
  et dans les notes : le compte coach de démo + le texte « Notes pour l'équipe de relecture » de `fiches.md`.
  Contact : nom, téléphone, e-mail de Mehdi.
- Puis **Ajouter pour vérification** › **Soumettre pour vérification**.

## Soumettre à Apple
Onglet **Distribution** : textes de `fiches.md`, captures iPhone 6,9" (1320 × 2868), URL de confidentialité
(`/confidentialite`) et d'assistance (`/aide`), « Confidentialité de l'app » (réponses dans `fiches.md`),
classification d'âge, comptes de démo dans « Informations pour la vérification de l'app », choisir le build →
**Soumettre pour vérification**.

## Nouvelle version
Le contenu de l'appli (le site) se met à jour sans nouvelle version. Pour une nouvelle version visible : augmenter
`MARKETING_VERSION` (1.0.1…) dans `project.pbxproj`, puis relancer le workflow.
