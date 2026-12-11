# Mises en prod précédentes

## Mise en prod du 2026-12-02 (2) : prix de départ sur la page d'un coach, photo d'Omar
Ce qui change pour les utilisateurs :
- Page publique d'un coach (sans compte) : le prix « dès … / joueur » du premier jour (aujourd'hui) était trop haut (formules à deux et en groupe oubliées le jour même) ; il est maintenant le même que dans Réserver.
- Photo de profil d'Omar Ben Mansour : image de sa vidéo, recadrée en carré, posée une fois s'il n'en avait pas.
Tickets inclus : aucun (9603f27..)
Migrations de données : une fois au démarrage (photo_omar_v1) : photo du coach nommé Omar Ben Mansour, seulement s'il n'en a pas ; une photo choisie par le coach n'est jamais remplacée.
Risques et retour arrière : faible. Sauvegarde de la base et retour à 9603f27 gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (226 tests backend) ; sandbox : même prix de départ chaque jour pour le coach démo.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-12-02 : dictée des coachs, vidéos de Hatem et d'Omar
Ce qui change pour les utilisateurs :
- Coachs : dictée au micro dans les notes de séance, les notes sur un joueur et les retours de match (texte transcrit en direct, relu avant d'enregistrer). Le micro n'apparaît que si le service de dictée répond.
- Page de Hatem Zarrouk : nouvelle vidéo de présentation sous-titrée (remplace l'ancienne).
- Page d'Omar Ben Mansour : sa vidéo de présentation sous-titrée.
- Conditions d'utilisation (données personnelles) : dictée (audio transcrit par OpenAI, seul le texte est gardé) et Google Agenda (agenda propre à l'appli, le reste n'est pas lu).
Tickets inclus : aucun (88b242f..)
Migrations de données : une fois au démarrage (video_hatem_v2, video_omar_v1) : vidéo posée sur la fiche du coach nommé Hatem Zarrouk (si vide ou ancienne version) et Omar Ben Mansour (si vide) ; une vidéo choisie par le coach n'est jamais remplacée.
Risques et retour arrière : faible. Nouveau réglage DICTEE=1 : le déployeur ajoute un service de dictée privé au projet (réseau interne + sortie Internet vers OpenAI) seulement si la clé est dans /etc/usine-prod/services.env (usine à jour, PR #9). Sans clé : pas de micro, rien d'autre ne change. Vidéos : 4,7 Mo et 3,9 Mo (720p). Sauvegarde de la base et retour à 88b242f gérés par le déployeur.
Vérifications : usine tester OK ; tests de l'usine OK (déployeur avec dictée, docker simulé) ; sandbox : dictée en direct, vidéos lues.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-12-01 (2) : connexion à Google Agenda
Ce qui change pour les utilisateurs :
- Planning (joueur et coach) : « Ajouter à Google Agenda » › « Connecter Google Agenda » : écran de Google, puis un agenda « Padel Boost » est créé dans son compte Google et tenu à jour toutes les 5 minutes (séances, matchs, americanos ; non confirmées en gris, « À confirmer »). Déconnexion possible (l'agenda est retiré). L'export par lien (iPhone, Outlook) reste disponible.
Tickets inclus : aucun (1b07ff1..)
Migrations de données : aucune (colonnes déjà ajoutées par la mise en prod précédente).
Risques et retour arrière : faible. Nouveau réglage facultatif GOOGLE_CLIENT_SECRET (rempli par Mehdi) ; sans lui, l'option reste masquée. Droit Google limité aux agendas créés par l'appli (calendar.app.created, non sensible). Sauvegarde de la base et retour à 1b07ff1 gérés par le déployeur.
Vérifications : usine tester OK ; sandbox : connexion de Google Agenda, création de l'agenda et des événements vérifiées.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-12-01 : liens d'affiliation, flyers, matchs organisés, Google Agenda, tournois FTT par niveau
Ce qui change pour les utilisateurs :
- Liens d'affiliation : un joueur inscrit par le lien d'un coach ne voit que ce coach (Réserver, coachs, clubs) ; par le lien d'un club (/inscription/club/<nom>), seulement les coachs de ce club et ce club ; il entre dans la liste de joueurs de chacun d'eux. Un joueur déjà inscrit qui ouvre un autre lien confirme l'ajout (« déjà associé » si c'est le cas). Sans lien (lien public) : tous les coachs. Les comptes existants ne changent pas (tous les coachs).
- Administration : clubs ajoutés par un coach à confirmer (section « Clubs à confirmer », coach prévenu) ; un coach pas encore confirmé n'est jamais montré aux joueurs ; « Flyers et liens d'affiliation » : un flyer A5 avec QR code par coach, par club et pour le lien public (imprimer / PDF). Chaque coach : « Mon flyer (QR code) ».
- Réserver : choisir des coachs choisit leurs clubs, choisir des clubs ne garde que leurs coachs.
- Matchs organisés (coach) : bouton « Match » du planning ; 4 joueurs, 1 h 30, en parallèle de tout ; joueurs par niveau, genre ou librement, invitations et lien ; prix par joueur et prix du terrain, « payé » sur place ; Finance : détail Entraînements / Matchs organisés.
- Planning : entraînement pas encore confirmé hachuré (distinct des confirmés) ; coach qui joue aussi : un seul planning (séances de coach côté joueur, entraînements et matchs côté coach, chevauchements interdits des deux côtés) ; export vers l'agenda (adresse d'abonnement iCal : iPhone, Outlook, Google Agenda sur ordinateur). La connexion directe à Google Agenda reste masquée en prod (secret Google non configuré).
- Accueil joueur : tournois FTT seulement s'ils ont un tableau à son niveau (ou juste au-dessus), de son genre ou mixte (notification « Nouveau tournoi » aussi) ; inscriptions (americanos, matchs, tournois) dans une rangée à faire glisser ; classement FTT en pastille dans l'en-tête (▲ ▼ =) ; retours du coach qui disparaissent une fois vus. Le coach voit tous les tournois.
- Dictée des notes par le coach : code livré mais micro masqué en prod (pas de service de transcription côté prod).
- Page et photo de Hatem Zarrouk : sa vidéo de présentation (hébergée sur le site) et sa photo (image de la vidéo), posées une fois si absentes.
- Android : le planning du coach ne fait plus dézoomer la page.
Tickets inclus : aucun (e3e103e..)
Migrations de données : nouvelles colonnes ajoutées au démarrage (joueurs : accès par lien, agenda ; coachs : agenda ; clubs : statut ; americanos : type, prix ; inscriptions : payé). Clubs existants confirmés, joueurs existants « tous les coachs ». Une fois : vidéo (video_hatem_v1) et photo (photo_hatem_v1) de Hatem Zarrouk s'il n'en avait pas.
Risques et retour arrière : moyen (beaucoup de changements, règles de visibilité des coachs). Nouvelle dépendance Python : segno (QR codes). Nouvelles routes publiques : /ical/<jeton>.ics (adresse secrète, changeable), /flyer/... (liens d'inscription déjà publics). Lecture des tableaux des tournois sur fttlp.com une fois par jour en tâche de fond. Sauvegarde de la base et retour à e3e103e gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (225 tests backend) ; sandbox vérifié sur téléphone : planning (couleur à confirmer, planning commun du coach joueur), export d'agenda, flyers coach et club, formulaire de match, rangée de tournois, pastille FTT.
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

## Mise en prod du 2026-11-25 (5) : liens d'inscription des coachs, petite affiche A5
Ce qui change pour les utilisateurs :
- Lien d'inscription du coach lisible : padel-boost.net/inscription/<nom-du-coach> (ex. /inscription/hatem-zarrouk ; même nom : -2). Les anciens liens à jeton marchent toujours. Joueurs › « Mon lien d'inscription » montre le nouveau.
- Rattachement au coach corrigé : le coach du lien ou de la page coach est retenu 30 jours sur le téléphone, toute inscription faite ensuite (e-mail, Google, depuis « Réserver ») rattache le joueur à ce coach. Un joueur qui a déjà un compte et ouvre le lien (connecté, ou « J'ai déjà un compte ») devient l'élève du coach.
- Fiche déjà créée par le coach : l'inscription n'est plus refusée. Même e-mail : la fiche et son historique rejoignent le compte quand l'adresse est vérifiée (tout de suite avec Google). Même téléphone seulement : le coach reçoit un e-mail et une carte « Fusionner » dans Joueurs (le téléphone n'étant pas vérifié, c'est le coach qui confirme).
- Petite affiche A5 (et 2 par feuille A4) : /affiche-padel-boost-A5.pdf et /affiche-padel-boost-2xA5-sur-A4.pdf.
Tickets inclus : aucun (aba67fd..)
Migrations de données : colonnes coaches.link_slug et players.merge_into (NEW_COLUMNS) ; aucune donnée modifiée (les noms de lien sont créés à la première demande).
Risques et retour arrière : moyen (inscription). Sauvegarde de la base et retour à aba67fd gérés par le déployeur ; l'ancien code ignore les nouvelles colonnes, les liens /inscription/<nom> ne marcheraient plus après un retour arrière (les anciens liens à jeton, oui). Réglages de prod inchangés.
Vérifications : usine tester OK (196 tests backend, dont lien lisible, ancien lien, fiche existante par e-mail et par téléphone, compte existant) ; sandbox : inscription après passage sur la page d'un coach vérifiée sur téléphone.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-25 (4) : correctif, séance complétée à la main par le coach
Ce qui change pour les utilisateurs :
- Coachs : quand un joueur a réservé un duo ou un groupe « en attente d'un partenaire » et que le coach ajoute lui-même le partenaire (« Inscrire directement », fiche du joueur), la séance est confirmée et disparaît de « Groupes à compléter » (avant : restait à compléter, sans place libre). Le joueur qui attendait reçoit la confirmation.
- Les réservations déjà bloquées ainsi en prod sont réparées toutes seules dans les 5 minutes après la mise en prod (séance à venir : confirmée, joueur prévenu ; séance passée : confirmée sans message, pour qu'elle passe « effectuée » et soit payée avec les crédits).
Tickets inclus : aucun (1763d4a..)
Migrations de données : aucune (réparation automatique des réservations « en attente d'autres joueurs » dont la séance est complète).
Risques et retour arrière : faible. Sauvegarde de la base et retour à 1763d4a gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (193 tests backend, dont le cas reproduit : duo en attente complété par le coach, et la réparation) ; sandbox relancée.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-25 (3) : le coach modifie une séance (même complète)
Ce qui change pour les utilisateurs :
- Coachs : bouton « Modifier » sur chaque séance à venir, même complète et confirmée : formule (seul, à deux, en groupe), jour et heure, club et terrain, joueurs (retirer, ajouter n'importe lequel de ses joueurs). Nouvelle heure ou nouveau club : l'ancien terrain réservé à la main redevient libre, une demande par SMS est annulée auprès du club ; le nouveau terrain est « réservé » ou demandé au club par SMS. Nouvelle formule : prix de Réglages › Formules, réduction de la séance gardée, nombre de joueurs de la formule.
- Joueurs : prévenus (appli, téléphone, e-mail) quand ils sont retirés (crédits déjà débités rendus), ajoutés, ou quand leur séance change (nouvelle heure, lieu, formule, prix ; ancien horaire rappelé). Refusé si le coach ou un joueur a déjà quelque chose à la nouvelle heure.
Tickets inclus : aucun (f0c9ed0..3d9ba7a)
Migrations de données : aucune
Risques et retour arrière : moyen (terrains et SMS aux clubs quand l'heure ou le club change, prix quand la formule change). Sauvegarde de la base et retour à f0c9ed0 gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (192 tests backend dont 3 nouveaux, build du front) ; fenêtre « Modifier » vérifiée à l'écran dans la sandbox (pas de modification enregistrée sur les données de démo).
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-25 (2) : réserver sans compte jusqu'au dernier moment, inscription rapide
Ce qui change pour les utilisateurs :
- Accueil : bouton principal « Réservez votre prochain entraînement », connexion et inscription en haut à droite. Le visiteur ouvre l'écran de réservation (/reserver) et la page d'un coach sans compte : jours et plages libres, « dès X TND / joueur », groupes ouverts. Le compte n'est demandé qu'au moment de réserver.
- Inscription rapide : nom, téléphone, genre, niveau (et conditions). Le reste du profil (main, côté, objectifs) est demandé ensuite sur l'accueil du joueur (carte « Complétez votre profil »), aussi après une inscription avec Google.
Tickets inclus : aucun (e1b0645..89d8c7b)
Migrations de données : nouvelle colonne players.profile_done_at (NEW_COLUMNS) ; une seule fois, les comptes existants sont marqués « profil complet » (ils l'avaient donné à l'inscription).
Risques et retour arrière : faible à moyen (nouvelles pages publiques en lecture seule : disponibilités et prix des coachs, sans nom de joueur ; réserver demande toujours un compte). Sauvegarde de la base et retour à e1b0645 gérés par le déployeur ; l'ancien code ignore la nouvelle colonne. Réglages de prod inchangés.
Vérifications : usine tester OK (189 tests backend, build du front) ; sandbox vérifiée à l'écran (accueil, /reserver sans compte, page d'un coach, inscription rapide, carte « Complétez votre profil »).
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-25 : accueil joueurs, connexion avec Google, page des coachs, araignée
Ce qui change pour les utilisateurs :
- Accueil du site pour les joueurs seulement, simple : « Réservez votre séance de padel en quelques clics », « Créer mon compte gratuit », « Continuer avec Google », rangée des coachs. Plus de lien de création d'espace coach sur l'accueil ni sur la connexion ; les coachs ont leur page : padel-boost.net/coach. « Nos coachs » en cartes plus riches (début de présentation, vidéo).
- Connexion et inscription avec Google (joueurs ; coachs existants pour la connexion). Nouveau joueur : profil à compléter (téléphone tunisien, genre, niveau…, conditions), e-mail déjà vérifié. Un compte dont l'adresse n'avait jamais été vérifiée est sécurisé à la première connexion Google (ancien mot de passe annulé, autres sessions fermées, message à l'écran).
- Araignée : chaque note est enregistrée dès que le coach lâche la jauge (avant : perdue si on touchait « Enregistrer » au lieu de « Suivant ») ; le joueur est prévenu (appli et téléphone) quand un coach met à jour son araignée.
Tickets inclus : aucun (930318e..)
Migrations de données : colonnes coaches.sessions_since et players.sessions_since (NEW_COLUMNS) ; aucune donnée modifiée.
Risques et retour arrière : moyen (connexion). Google : ID client public dans le code, origines et adresses de retour padel-boost.net déclarées dans la console Google ; aucun réglage de prod à remplir. Les sessions déjà ouvertes restent valables. Sauvegarde de la base et retour à 930318e gérés par le déployeur.
Vérifications : usine tester OK (185 tests backend, build du front) ; sandbox vérifiée à l'écran (accueil, /coach, /coachs, bouton Google, notation de l'araignée dans le navigateur).
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-24 : administration des joueurs (suppression, doublons), prix par joueur, séances passées sur le planning
Ce qui change pour les utilisateurs :
- Administration › Joueurs : la suppression d'un joueur ne plante plus (erreur serveur quand il avait des notifications ou plusieurs fiches). Une carte par joueur avec ses fiches chez chaque coach ; corbeille = le joueur entier, croix = une fiche. « Doublon possible » + « Fusionner avec … » quand une fiche créée par un coach ressemble à un compte (historique gardé). Aucun rattachement automatique sur le téléphone (non vérifié).
- Planning du coach (vue Calendrier) : une séance faite ne disparaît plus quand aucun terrain n'avait été enregistré ; elle s'affiche comme toutes les séances faites. Les séances passées restent affichées, un peu plus pâles.
- Réglages du coach : « TND / joueur » à côté de chaque prix et encadré « Prix par joueur, pas pour toute la séance » avec un exemple ; « Prix VIP par joueur ».
Tickets inclus : aucun (3770b52..)
Migrations de données : aucune
Risques et retour arrière : faible ; suppression et fusion seulement par l'administrateur, après confirmation. Sauvegarde de la base et retour à 3770b52 gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (180 tests backend, build du front) ; suppression et fusion rejouées sur les comptes de la sandbox (transaction annulée) ; écrans vérifiés.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-23 : crédits payés après la séance, annulations à retirer, anglais
Ce qui change pour les utilisateurs :
- Joueurs : plus rien n'est débité des crédits à la confirmation d'une séance ; la séance passe « effectuée » 30 min après sa fin et c'est alors que les crédits la paient (un paiement sur place pendant ce délai s'ajoute aux crédits, qui paient ensuite la séance). Les réservations déjà débitées gardent leur débit.
- Coachs : chaque annulation de joueur dans Demandes a une petite croix pour la retirer.
- Toute l'interface (joueurs, coachs, pages publiques, administration, messages d'erreur) existe en anglais ; choix FR / EN sur l'accueil du site, la connexion, « Mon compte » du joueur et les Réglages du coach (anglais par défaut si le téléphone est en anglais). E-mails et notifications restent en français.
Tickets inclus : aucun (a68600f..)
Migrations de données : nouvelle colonne bookings.cancel_seen_at (NEW_COLUMNS) ; aucune donnée modifiée.
Risques et retour arrière : moyen (règle des crédits, beaucoup de textes touchés). Les séances terminées depuis moins de 30 min au moment de la mise en prod passeront « effectuées » 30 min après leur fin. Sauvegarde de la base et retour à a68600f gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (177 tests backend, build du front) ; sandbox relancée et vérifiée à l'écran en anglais et en français.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-22 : le coach inscrit directement ses joueurs
Ce qui change pour les utilisateurs : sur une séance à venir pas encore pleine, nouveau bouton « Inscrire directement · tous niveaux » : le coach choisit un ou plusieurs de ses joueurs, quel que soit leur niveau, inscrits tout de suite sans proposition à accepter. Le joueur est prévenu (notification dans l'appli, sur le téléphone s'il les a activées, et e-mail « Coach X vous a ajouté à une séance » avec le jour, l'heure, le club et la formule). Même message quand le coach ajoute un joueur depuis sa fiche. « Compléter la séance » (prévenir des joueurs de niveau compatible) ne change pas.
Tickets inclus : aucun (6fbfe7e..ae294e0)
Migrations de données : aucune
Risques et retour arrière : faible ; sauvegarde de la base et retour à 6fbfe7e gérés par le déployeur. Réglages de prod inchangés.
Vérifications : usine tester OK (176 tests backend, build du front) ; sandbox relancée et vérifiée à l'écran.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-21 (2) : plus de confirmation des joueurs par l'administrateur
Ce qui change pour les utilisateurs : un joueur qui crée son compte (lien public, lien général ou personnel d'un coach, remplacement) est validé tout de suite ; l'anti-robots à l'inscription et la confirmation de l'e-mail restent. Les administrateurs ne reçoivent plus d'e-mail « Inscription à confirmer » et la page Inscriptions ne liste plus que les coachs à confirmer. L'administrateur peut toujours fermer un compte joueur. Les nouveaux coachs restent à confirmer.
Tickets inclus : aucun
Migrations de données : au démarrage, les joueurs encore « à valider » passent « validés » (UPDATE players SET signup_status = 'validee' WHERE signup_status = 'a_valider').
Risques et retour arrière : faible ; sauvegarde de la base et retour à 13ed1af gérés par le déployeur (l'ancien code accepte le statut « validée »). Réglages de prod inchangés.
Vérifications : usine tester OK (175 tests backend, build du front) ; sandbox relancée.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-21 : site public, avis, americano, notifications, infos FTT
Ce qui change pour les utilisateurs :
- Site public : page d'accueil, liste des coachs (photo, club, avis) et page de chaque coach, conditions d'utilisation, FAQ, page Aide avec démos vidéo (voix et sous-titres).
- Joueurs : avis sur les coachs, liste d'attente des séances complètes, mot de passe oublié, suppression du compte, notifications sur le téléphone (carte « Activer » sur l'accueil), « Quoi de neuf » en couleurs avec les americanos des coachs et les infos de la fédération (prochain tournoi FTT, classement retrouvé par le nom ou le n° de licence).
- Coachs : photo et vidéo de présentation, Americano (inscriptions par ses joueurs, lien à partager, demandes à confirmer, niveau libre ou fourchette de 4 niveaux, tournoi avec le moteur d'Americano Treffel), lien d'invitation d'une séance, badge « Nouveau joueur », bouton « A ». Packs de crédits retirés (tout est gratuit).
- Anti-robots à l'inscription (case des conditions, champ piège, limites).
Tickets inclus : aucun (52bc038..e5cde0e)
Migrations de données : nouvelles colonnes ajoutées au démarrage (NEW_COLUMNS) et nouvelles tables créées (avis, liste d'attente, notifications du téléphone, réglages internes, americanos et inscrits) ; aucune donnée existante modifiée. Testé sur la sandbox (PostgreSQL).
Risques et retour arrière : moyen (gros lot). Le site appelle fttlp.com toutes les 6 h (lecture seule, sans bloquer si le site est indisponible). Sauvegarde de la base et retour à 52bc038 gérés par le déployeur ; l'ancien code ignore les nouvelles colonnes et tables. Réglages de prod (.env.prod.example) inchangés : rien à remplir ; APP_URL doit rester l'adresse du site (liens de mot de passe oublié).
Vérifications : usine tester OK (175 tests backend, build du front) ; sandbox relancée et vérifiée à l'écran ; tests GitHub (e2e compris) non vérifiés depuis le VPS.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)

## Mise en prod du 2026-11-17 : inscription par le lien général du coach sans attente de l'admin
Ce qui change pour les utilisateurs : un joueur qui crée son compte avec le lien d'inscription général d'un coach (Joueurs › « Mon lien d'inscription ») utilise l'application tout de suite, comme avec le lien personnel ; l'administrateur est toujours prévenu par e-mail et vérifie après coup dans Administration › Inscriptions (il peut encore refuser). Le lien public (« Joueur ? Créer mon compte », sans coach) attend toujours la confirmation de l'administrateur ; la confirmation de l'e-mail reste demandée avant de réserver.
Tickets inclus : aucun (1dc5ad5)
Migrations de données : aucune
Risques et retour arrière : faible (une seule règle, signups.player_pending) ; les joueurs déjà inscrits par le lien général et encore en attente accèdent à l'application dès la mise en prod. Sauvegarde de la base et retour à dad91e9 gérés par le déployeur. Réglages de prod (.env.prod.example) inchangés : rien à remplir.
Vérifications : usine tester OK (162 tests backend, build du front) ; sandbox relancée ; tests GitHub (e2e compris) non vérifiés depuis le VPS.
Domaine : padel-boost.net (enregistrement A vers 141.95.86.176)
