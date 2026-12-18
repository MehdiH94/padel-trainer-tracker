# Publier l'application iOS (App Store)

Pas-à-pas pour Mehdi, sur le Mac. L'appli iOS est la même coquille Capacitor que l'Android (`mobile/`), qui ouvre
https://padel-boost.net. Identifiant : `net.padelboost.app`. Textes de la fiche : `docs/stores/fiches.md`.

## 1. Côté Apple, dans le navigateur (une fois)
1. **Clé APNs** (notifications) : https://developer.apple.com/account/resources/authkeys/list → « + » → nom
   `Padel Boost APNs`, cocher **Apple Push Notifications service (APNs)** → Continuer → Enregistrer → **Télécharger**
   le fichier `AuthKey_XXXXXXXXXX.p8` (téléchargeable une seule fois, le garder précieusement, ne pas l'envoyer dans un chat).
   Noter le **Key ID** (10 caractères) et le **Team ID** (en haut à droite de la page, sous ton nom).
2. **App Store Connect** : https://appstoreconnect.apple.com → Apps → « + » → Nouvelle app : plateforme iOS, nom
   `Padel Boost`, langue principale Français, identifiant de lot `net.padelboost.app` (s'il n'est pas dans la liste,
   le créer d'abord sur https://developer.apple.com/account/resources/identifiers/list avec **Push Notifications** coché),
   SKU `padelboost`, accès complet.

## 2. Côté Firebase (même projet que l'Android)
1. https://console.firebase.google.com → projet Padel Boost → roue crantée › **Paramètres du projet** › Général →
   **Ajouter une application** → iOS → identifiant `net.padelboost.app`, surnom `Padel Boost iOS` → Enregistrer.
2. **Télécharger `GoogleService-Info.plist`** (on l'ajoute dans Xcode à l'étape 3). Ignorer les étapes « SDK » et
   « code d'initialisation » de l'assistant : c'est déjà fait dans `AppDelegate.swift`.
3. Paramètres du projet › **Cloud Messaging** → Configuration de l'application Apple → **Clé d'authentification APNs** →
   Importer : le fichier `.p8`, le Key ID et le Team ID.

## 3. Sur le Mac (une fois)
1. Installer **Xcode** (App Store), l'ouvrir une fois, accepter, installer la plateforme iOS proposée.
2. Installer **Node.js LTS** : https://nodejs.org (fichier `.pkg`).
3. Terminal :
   ```bash
   xcode-select --install          # outils en ligne de commande (git), si demandé
   git clone https://github.com/MehdiH94/padel-trainer-tracker.git
   cd padel-trainer-tracker/mobile
   npm ci
   npx cap sync ios
   npx cap open ios                # ouvre le projet dans Xcode
   ```
4. Dans Xcode :
   - Glisser `GoogleService-Info.plist` dans le dossier **App › App** (à côté d'`AppDelegate.swift`) ; cocher
     « Copy items if needed » et la cible **App**.
   - **File › Add Package Dependencies…** → coller `https://github.com/firebase/firebase-ios-sdk` → Add Package →
     ne cocher que **FirebaseMessaging**, cible **App** → Add Package.
   - Cliquer sur le projet **App** (icône bleue en haut à gauche) › cible **App** › onglet **Signing & Capabilities** :
     cocher **Automatically manage signing**, Team = ton compte développeur. « Push Notifications » doit apparaître
     (sinon « + Capability » › Push Notifications).

## 4. Essayer sur ton iPhone
1. Brancher l'iPhone, l'autoriser. Sur l'iPhone : Réglages › Confidentialité et sécurité › **Mode développeur** → activer.
2. En haut de Xcode, choisir ton iPhone, puis ▶ (Run). L'appli s'installe et s'ouvre.
3. Se connecter, activer les notifications (Mon compte), vérifier qu'une notification arrive (par ex. demande de séance).

## 5. Envoyer sur TestFlight, puis à Apple
1. En haut de Xcode, destination **Any iOS Device (arm64)** → **Product › Archive**.
2. Fenêtre Organizer → **Distribute App** → **App Store Connect** → Upload (laisser les options par défaut).
3. App Store Connect › l'app › **TestFlight** : la version apparaît après 10 à 30 minutes de traitement. Ajouter un
   groupe de testeurs internes (toi) → installer l'appli **TestFlight** sur l'iPhone.
4. Onglet **Distribution** (fiche App Store) : textes de `fiches.md`, captures iPhone 6,9" (1320 × 2868), URL de
   confidentialité et d'assistance, « Confidentialité de l'app » (réponses dans `fiches.md`), classification d'âge,
   comptes de démo dans « Informations pour la vérification de l'app », choisir le build → **Soumettre pour vérification**.

## Pour chaque nouvelle version
Augmenter **Build** (cible App › General › Identity, 2, 3…) et, pour une version visible, **Version** (1.0.1…), puis
refaire l'étape 5. Le contenu de l'appli (le site) se met à jour sans nouvelle version.
