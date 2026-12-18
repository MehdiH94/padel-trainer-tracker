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

## Soumettre à Apple
Onglet **Distribution** : textes de `fiches.md`, captures iPhone 6,9" (1320 × 2868), URL de confidentialité
(`/confidentialite`) et d'assistance (`/aide`), « Confidentialité de l'app » (réponses dans `fiches.md`),
classification d'âge, comptes de démo dans « Informations pour la vérification de l'app », choisir le build →
**Soumettre pour vérification**.

## Nouvelle version
Le contenu de l'appli (le site) se met à jour sans nouvelle version. Pour une nouvelle version visible : augmenter
`MARKETING_VERSION` (1.0.1…) dans `project.pbxproj`, puis relancer le workflow.
