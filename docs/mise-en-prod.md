## Mise en prod du 2026-11-30 : vidéo et photo de Hatem Zarrouk
Ce qui change pour les utilisateurs :
- Page de Hatem Zarrouk (/coachs/<id>) : sa vidéo de présentation (24 s, verticale), hébergée sur le site, dans un lecteur dans la page.
- Photo de profil de Hatem Zarrouk : image de sa vidéo (bouche fermée, face caméra), recadrée en carré 512 px, à la place de ses initiales (page coach, liste des coachs, accueil).
- Coachs : le champ « vidéo de présentation » accepte aussi une vidéo hébergée sur le site (/videos/<nom>.mp4), en plus de YouTube, Instagram, etc.
Tickets inclus : aucun (e3e103e..)
Migrations de données : une fois au démarrage (réglage interne video_hatem_v1) : le coach nommé Hatem Zarrouk reçoit /videos/hatem-zarrouk.mp4 comme vidéo, seulement s'il n'en avait pas déjà une ; de même (photo_hatem_v1) sa photo, seulement s'il n'en avait pas.
Risques et retour arrière : faible. Fichier vidéo de 5,3 Mo (compressé depuis l'original du Drive, 720p, lecture par morceaux vérifiée). Sauvegarde de la base et retour à e3e103e gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (217 tests backend) ; sandbox : lecteur affiché et vidéo lue sur la page d'un coach (téléphone).
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-29 : americano, coachs qui jouent
Ce qui change pour les utilisateurs :
- Coach connecté qui ouvre le lien d'un americano : « Passer en mode joueur et rejoindre » (même compte ; genre et niveau la première fois), retour sur l'americano pour s'inscrire (avant : bloqué, « ouvrez ce lien depuis un compte joueur »).
- Coach qui organise : « Ajouter des joueurs » propose aussi « Autres coachs (ils jouent aussi) » (coachs ayant un profil joueur) ; inscrit, le coach-joueur est prévenu et devient l'un de ses joueurs.
Tickets inclus : aucun (12a63b1..)
Migrations de données : aucune
Risques et retour arrière : faible. Nouvelle route /americanos/coach-players (coach connecté ; nom, niveau et genre des coachs qui jouent, même monde test/réel). Sauvegarde de la base et retour à 12a63b1 gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (216 tests backend) ; sandbox : coach qui ouvre un lien d'americano, passage en mode joueur et retour sur l'americano vérifiés sur téléphone.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-28 (2) : correctif, profil joueur des coachs
Ce qui change pour les utilisateurs :
- Coach en mode joueur : son profil joueur n'est plus une fiche chez lui-même (il n'apparaît plus dans ses propres joueurs) ; ses americanos restent visibles en mode joueur et il s'y inscrit directement (organisateur).
- Administration : modifier la fiche joueur d'un coach ne bloque plus sur « adresse déjà celle d'un compte coach » ; e-mail et mot de passe restent ceux du compte coach.
Tickets inclus : aucun (e056ece..)
Migrations de données : au démarrage, la fiche d'un coach chez lui-même (créée par la version précédente) est retirée si elle n'a ni séance, ni réservation, ni crédit, ni paiement ; ses inscriptions aux americanos passent sur son profil joueur. Sans effet sur l'appli si une erreur survient (journalisée, démarrage normal).
Risques et retour arrière : faible. Sauvegarde de la base et retour à e056ece gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (215 tests backend, dont le nettoyage) ; sandbox relancée, coach démo absent de ses propres joueurs.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-28 : profils enfants, fédération, réservation simplifiée, clubs, americano, araignée, mode joueur des coachs
Ce qui change pour les utilisateurs :
- Familles : un parent gère les profils de ses enfants (moins de 16 ans) avec un seul compte ; choix du profil dans le bandeau d'accueil ; messages des enfants envoyés au parent (prénom en tête) ; crédits par enfant et cagnotte de la famille (bloc « La famille » dans Crédits). Inscription : lien discret « Compte parent » (pour mes enfants / pour moi et mes enfants) ; parent qui ne joue pas absent des joueurs des coachs ; suppression d'un profil enfant ou du compte entier.
- Fédération (fttlp.com) : prochain match de tournoi du joueur (carte d'accueil, planning, notification et e-mail une fois), tendance du classement (▲ ▼ =), carte FTT sur l'accueil du coach (tournois, son classement), × pour masquer un tournoi ; bilan des tournois et matchs en gagnés / perdus.
- Réservation (joueur) : une carte compacte (menu des coachs, présélection de ses coachs, jour sur une ligne avec demain par défaut, période), cartes de couleur des formules, durées fixes (seul 1 h, à deux 1 h ou 1 h 30, en groupe 1 h 30), plus de liste d'attente, 3 propositions par liste. Le joueur ne voit plus l'état du terrain (« À confirmer par le coach »).
- Accueil joueur : impayé sur une petite ligne ; « Nouveau retour de votre coach » disparaît une fois ouvert.
- Clubs : noms standard (majuscule à chaque mot), même club écrit autrement réuni ; une fois au démarrage, les clubs de Gammarth deviennent « Club De Gammarth » ; Administration › Clubs signale les doublons possibles (« Réunir sous ce nom »).
- Americano : visible dans le planning (gris en préparation, couleur une fois confirmé), organisé depuis une case vide, bloque séances et créneaux ; onglet « Americanos » dans Demandes ; formats Hommes / Femmes / Mixte (inscriptions équilibrées, équipes homme + femme) et Équipes fixes (classement par équipe).
- Araignée : critères standards Coup droit, Revers, Sortie de vitre, Volée coup droit, Volée revers, Balles hautes, Smash (coachs avec critères personnalisés inchangés ; anciennes notes gardées).
- Coachs : mode joueur avec le même compte (e-mail vérifié), retour d'un toucher.
Tickets inclus : aucun (773121a..)
Migrations de données : nouvelles colonnes (NEW_COLUMNS) players.guardian_id, birth_year, plays ; americanos.gender_format, team_mode ; americano_entries.guest_gender ; coaches.player_id. Une fois au démarrage (réglage interne clubs_standard_v1) : noms de clubs standardisés et doublons évidents réunis (séances, americanos, clubs favoris suivent).
Risques et retour arrière : moyen à élevé (gros lot). Normalisation des clubs non réversible par un simple retour de code (les noms renommés restent) : vérifier Administration › Clubs juste après. Lecture de fttlp.com toutes les 30 min pendant les tournois (sans bloquer si le site ne répond pas). Sauvegarde de la base et retour à 773121a gérés par le déployeur ; l'ancien code ignore les nouvelles colonnes. Réglages de prod inchangés.
Vérifications : usine tester OK (214 tests backend, build du front) ; 2870 vérifications du moteur d'americano ; sandbox vérifiée à l'écran (profils et famille, réservation, accueil coach FTT, formulaire americano, Demandes › Americanos, mode joueur). Tests e2e GitHub (Playwright) de la page de réservation pas encore mis à jour.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-26 : durée d'une séance modifiable
Ce qui change pour les utilisateurs :
- Coachs : « Modifier » une séance à venir permet aussi de changer sa durée (1 h ou 1 h 30). Prix de la formule pour cette durée (Réglages › Formules), réduction gardée. Terrain : « Réservé » = son terrain réservé à la main suit la séance (heure, durée), « Le demander au club » = SMS au club, l'ancienne demande annulée ; un terrain libre qui couvre le créneau est utilisé. Chevauchement refusé ; joueurs prévenus (ancien horaire rappelé).
- Correctif : rallonger une séance dont le terrain était réservé à la main n'est plus refusé (« vous avez déjà un terrain à ce moment-là »).
Tickets inclus : aucun (ee3ddb0..)
Migrations de données : aucune
Risques et retour arrière : faible. Sauvegarde de la base et retour à ee3ddb0 gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (201 tests backend, dont durée, prix, terrain qui suit, chevauchement) ; fenêtre « Modifier » vérifiée à l'écran dans la sandbox.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-25 (7) : joueur absent, effacement de dette (geste commercial)
Ce qui change pour les utilisateurs :
- Coachs : un joueur absent (remboursé) n'est plus à noter ; la séance sort de « séances à noter » quand les autres ont leur retour, et le panneau indique qu'il n'y a ni retour ni araignée à remplir pour lui.
- Coachs : fiche joueur › Finances › « Effacer sa dette (geste commercial) », tout ou partie. Pas un paiement : rien d'encaissé, montant retiré de « Gagné » dans Finance (mention et section « Gestes commerciaux »), impayé soldé. Fiche : « Versé + Offert − Séances » et liste des gestes.
Tickets inclus : aucun (6da6473..)
Migrations de données : aucune (geste enregistré comme paiement de type « geste », ou mouvement de crédits « geste » pour un solde négatif).
Risques et retour arrière : faible à moyen (calculs de Finance). Retour arrière : l'ancien code compterait un geste déjà saisi comme non réglé (impayé qui réapparaît) ; sauvegarde de la base et retour à 6da6473 gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (200 tests backend, dont absent, geste sur séances et sur solde négatif, Finance) ; fenêtre « Effacer sa dette » vérifiée à l'écran dans la sandbox.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-25 (6) : americano, scores enregistrés et vue des joueurs
Ce qui change pour les utilisateurs :
- Coachs : un score saisi dans un americano lancé ne s'efface plus (avant : l'écran repartait de la version chargée à l'ouverture et le score disparaissait au rafraîchissement suivant).
- Joueurs inscrits avec un compte : carte « En cours » dans « Quoi de neuf » quand le tournoi est lancé, « Mes matchs et le classement » en lecture seule : mon prochain match (tour, terrain, partenaire, adversaires, ou au repos), tous les matchs avec les scores (les siens en avant), classement (sa ligne en avant), mis à jour toutes les 20 s. Visible jusqu'à 2 jours après la date.
Tickets inclus : aucun (8392f4d..)
Migrations de données : aucune
Risques et retour arrière : faible. Nouvelle route en lecture seule /me/americanos/{id}/live (joueur inscrit et confirmé seulement). Sauvegarde de la base et retour à 8392f4d gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (197 tests backend, dont la vue joueur) ; sandbox : tournoi lancé, scores saisis gardés après retour et rechargement, vue joueur vérifiée sur téléphone.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

Notes plus anciennes : docs/mise-en-prod-archive.md
