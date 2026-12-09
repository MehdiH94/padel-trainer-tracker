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
