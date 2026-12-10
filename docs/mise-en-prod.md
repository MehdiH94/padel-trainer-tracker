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
