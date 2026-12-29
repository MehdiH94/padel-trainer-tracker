## Mise en prod du 2026-12-29 : vidéo de Hatem Zarrouk remise, Réglages réparés pour les coachs dont la vidéo est sur le site
Ce qui change pour les utilisateurs :
- Page de Hatem Zarrouk : sa vidéo de présentation sous-titrée est de retour.
- Réglages des coachs : une vidéo hébergée sur le site (Hatem, Omar Ben Mansour) n'empêche plus d'enregistrer, et une page Réglages restée ouverte n'efface plus la vidéo.
Tickets inclus : aucun
Migrations de données : une fois au démarrage (video_hatem_v3) : vidéo remise sur la fiche du coach nommé Hatem Zarrouk si le champ est vide ; une vidéo choisie par le coach n'est jamais remplacée.
Risques et retour arrière : très faible. Sauvegarde de la base et retour au commit précédent gérés par le déployeur.
Vérifications : 241 tests backend, build du front, parcours navigateur des Réglages (échoue sur l'ancien code, passe sur le nouveau).

## Mise en prod du 2026-12-29 : retour en arrière avant la connexion et dans l'appli iPhone
Ce qui change pour les utilisateurs :
- Un bouton « Retour » sur la connexion, « Mot de passe oublié », la création de compte (joueur et coach), la page des coachs, l'annuaire, la page d'un coach et Réserver sans compte. Page ouverte directement par un lien : il mène à l'accueil.
- Appli iPhone : glisser le doigt depuis le bord gauche revient à l'écran précédent, partout dans l'appli. Pas besoin d'une nouvelle version sur l'App Store.
- iPhone : le haut des écrans de connexion et d'inscription ne passe plus sous l'heure et la batterie.
Tickets inclus : aucun
Migrations de données : aucune.
Risques et retour arrière : très faible, écrans seulement. Sauvegarde de la base et retour au commit précédent gérés par le déployeur.
Vérifications : build du front, 3 nouveaux parcours de bout en bout. À vérifier sur un vrai iPhone : le geste.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-12-18 (soir) : menu ☰ à gauche, barre du haut accessible dans l'appli iPhone
Ce qui change pour les utilisateurs :
- Coachs et joueurs : les petits boutons ronds en haut à droite sont remplacés par un bouton ☰ en haut à gauche qui ouvre un menu latéral (coach : Administration, Americano, mode joueur, rechercher un joueur, Réglages, Aide, Se déconnecter ; joueur : mode coach, Mon compte, Aide, Se déconnecter). La cloche des notifications du joueur reste en haut à droite.
- Appli iPhone (TestFlight) : la barre du haut (mode joueur, aide, réglages, déconnexion) et le haut des pages ne passent plus sous l'heure et la batterie (marge `env(safe-area-inset-top)`). Rien ne change dans le navigateur ni sur Android.
Tickets inclus : aucun
Migrations de données : aucune.
Risques et retour arrière : très faible, CSS seulement. Sauvegarde de la base et retour au commit précédent gérés par le déployeur.
Vérifications : build du front. À vérifier sur l'iPhone de Mehdi (appli TestFlight) : boutons du haut cliquables.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-12-18 : matchs de tournoi FTT, résultats et matchs des joueurs pour les coachs
Ce qui change pour les utilisateurs :
- Joueurs et coachs licenciés : un match terminé ne reste plus affiché comme « prochain match » ; éliminé, plus de « Horaire à venir ». Pendant le match : score en direct (relu toutes les 3 min).
- Coachs : sur l'accueil, menu déroulant « Matchs de mes joueurs » (prochain match, en direct ou dernier résultat de chacun : « Victoire 6-0 6-0 » / « Défaite 1-6 5-7 », 2 jours, à retirer d'une croix) et un e-mail + notification du téléphone à chaque nouveau match programmé d'un de leurs joueurs.
Tickets inclus : aucun (772ba7b..)
Migrations de données : aucune.
Risques et retour arrière : faible. Lecture seule de fttlp.com : un petit appel « résultats » par jour du tournoi et par joueur inscrit (13 Ko, jours passés lus une seule fois). Nouveaux e-mails aux coachs (un par match programmé d'un joueur). Sauvegarde de la base et retour à 772ba7b gérés par le déployeur.
Vérifications : 239 tests backend (dont résultats réels du Championnat de Tunisie : victoire, forfait, défaite, match resté « En cours »), build du front.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-12-14 : horaire du prochain match FTT lu aussi dans l'ordre de jeu PDF
Ce qui change pour les utilisateurs :
- Carte « Prochain match » (joueurs et coachs licenciés) : l'horaire s'affiche aussi quand la fédération ne publie l'ordre de jeu qu'en PDF (cas du Championnat de Tunisie reporté au 15/12), au lieu de « Horaire à venir ». Contre un adversaire pas encore connu : « Contre le gagnant de A / B ».
- L'ordre de jeu est relu toutes les 30 min (au lieu de 2 h) pendant un tournoi.
Tickets inclus : PR #64 (c2619fc..)
Migrations de données : aucune.
Risques et retour arrière : faible. Lecture seule de fttlp.com (un PDF d'une page en plus par jour sans ordre de jeu en ligne, toutes les 30 min au plus). PDF illisible = journalisé, rien ne casse. Sauvegarde de la base et retour à c2619fc gérés par le déployeur.
Vérifications : 236 tests backend (dont lecture d'un ordre de jeu PDF et cas du report). À vérifier en sandbox : la carte FTT de Mehdi affiche « mardi 15 déc. à 22:00 · Court 3 ».
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-12-11 : signalement des avis, page de suppression de compte complète
Ce qui change pour les utilisateurs :
- Chaque avis d'un joueur sur un coach a un bouton « Signaler » (ouvert à tous) : les administrateurs reçoivent l'avis par e-mail.
- Administration : nouvel onglet « Avis » pour supprimer un avis abusif.
- Page `/confidentialite` : procédure détaillée de suppression de compte, données supprimées et conservées (exigé par Google Play).
- Conditions : une phrase sur le signalement des avis.
Tickets inclus : aucun (6d21d47..)
Migrations de données : aucune.
Risques et retour arrière : faible. Le signalement n'efface rien : seul un administrateur supprime un avis (définitif). E-mails envoyés aux administrateurs (au plus 10 signalements par heure et par adresse IP). Sauvegarde de la base et retour à d6b341f gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (234 tests backend, build du front), dont signalement et suppression d'un avis.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-12-10 : éditeur et contact dans les conditions, comptes de démonstration invisibles du public
Ce qui change pour les utilisateurs :
- Conditions d'utilisation et politique de confidentialité : nom de l'éditeur et adresse e-mail de contact.
Tickets inclus : aucun (6d21d47..)
Migrations de données : aucune.
Risques et retour arrière : faible. Nouveau réglage de prod posé par root : `TEST_ACCOUNT_EMAILS` (comptes de démonstration des boutiques d'applications : un coach et un joueur, invisibles des vrais utilisateurs, jamais dans l'annuaire). Sauvegarde de la base et retour à 6d21d47 gérés par le déployeur.
Vérifications : usine tester OK (233 tests backend, build du front).
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-12-09 (2) : notifications natives des applications activées
Ce qui change pour les utilisateurs :
- Les applications Android et iOS reçoivent maintenant les notifications (confirmations, places libérées, rappels). Rien ne change pour le site dans un navigateur.
Tickets inclus : aucun (5d83fec..)
Migrations de données : aucune.
Risques et retour arrière : faible. Même code que la mise en prod précédente ; seul changement : la clé Firebase vient d'être ajoutée aux réglages de prod par root (`FIREBASE_SERVICE_ACCOUNT_JSON`), lue au redémarrage. Sauvegarde de la base et retour à 5d83fec gérés par le déployeur.
Vérifications : mêmes tests que la version précédente (aucun code changé) ; en sandbox, notification Firebase reçue sur un téléphone Android avec la même clé.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-12-09 : applications Android et iOS (notifications natives), suppression de compte coach, politique de confidentialité
Ce qui change pour les utilisateurs :
- Coachs : bouton « Supprimer mon compte » en bas de Réglages (mot de passe demandé ; refusé s'il reste des séances à venir ou pour un administrateur). Efface leurs joueurs, séances, terrains, paiements et réglages.
- Page publique « Politique de confidentialité » (`/confidentialite`), exigée par Google Play et l'App Store.
- Dans les applications Android et iOS (à venir sur les boutiques) : notifications natives et connexion par e-mail seulement (le bouton Google et la connexion Google Agenda y sont masqués). Le site web ne change pas pour ceux qui l'utilisent dans un navigateur.
Tickets inclus : aucun (a52b26f..)
Migrations de données : aucune ; une nouvelle table `device_tokens` (jetons des téléphones) est créée au démarrage.
Risques et retour arrière : faible. Suppression d'un compte coach : irréversible une fois confirmée (mot de passe). Les notifications natives n'envoient rien tant que `FIREBASE_SERVICE_ACCOUNT_JSON` n'est pas dans les réglages de prod (root) : sans elle, rien d'autre ne change. Sauvegarde de la base et retour à a52b26f gérés par le déployeur.
Vérifications : usine tester OK (233 tests backend, build du front) ; sandbox : notification Firebase reçue sur un téléphone Android avec l'APK de test, jeton d'appareil enregistré.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-12-07 : place libérée proposée, tableaux FTT en PDF, dépendances figées
Ce qui change pour les utilisateurs :
- Joueur qui annule sa place dans une séance à deux ou en groupe où d'autres restent : les joueurs du coach de niveau compatible (avec compte, libres à ce moment-là, 15 au plus, déjà entraînés chez lui d'abord) reçoivent une proposition dans l'appli et un e-mail ; le premier qui accepte prend la place. Le coach en est informé dans le message d'annulation.
- Prochain match FTT : les tableaux publiés seulement en PDF sont lus (tableau, partenaire, premier adversaire, exemptions comprises) ; carte « Prochain match » en lignes courtes (nom court du tournoi, noms abrégés).
Tickets inclus : aucun (42aad93..)
Migrations de données : aucune.
Risques et retour arrière : moyen. Versions des dépendances Python figées (une nouvelle version d'opentelemetry-api cassait FastAPI au démarrage) ; nouvelle dépendance pdfplumber (lecture des PDF de la fédération, relus seulement s'ils changent). E-mails envoyés à des joueurs quand une place se libère (15 au plus par annulation). Sauvegarde de la base et retour à 42aad93 gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (231 tests backend) ; sandbox : tableaux de la 39e étape lus (17 tableaux), prochain match d'un joueur retrouvé par son nom, place libérée proposée et acceptée (test).
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-12-04 : prix des séances réservées (VIP, solo devenu duo)
Ce qui change pour les utilisateurs :
- Coach qui ajoute un joueur à sa liste VIP (ou l'en retire) : ses séances déjà réservées et pas encore jouées prennent le prix VIP (ou standard), dans la Finance et dans sa réservation ; ses demandes en attente aussi. Déjà payé avec les crédits : différence rendue ou débitée.
- Séance réservée seul (en acceptant aussi à deux) que le coach complète avec un autre joueur : chacun doit le prix « à deux » dans la Finance (avant : le prix seul, pour chacun). Remises de réservation et prix VIP gardés.
Tickets inclus : aucun (8a85578..)
Migrations de données : aucune. Les séances déjà réservées ne sont recalculées qu'au prochain changement (joueur ajouté, liste VIP modifiée).
Risques et retour arrière : moyen (calcul des montants dus). Seules les séances pas encore jouées sont recalculées ; les séances effectuées et les paiements ne changent pas. Sauvegarde de la base et retour à 8a85578 gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (228 tests backend, dont les deux cas) ; sandbox relancée.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)
