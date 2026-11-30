// Traductions anglaises des messages du serveur (erreurs, libellés renvoyés par l'API).
// Clé = texte français exact; `patterns` = [motif, traduction] pour les messages avec des variables.
const T = {
  // --- Messages built in the front (api.js)
  "Pas de connexion internet. Réessayez une fois connecté.": "No internet connection. Try again once you're back online.",
  "Demande incorrecte. Vérifiez les informations saisies.": "Invalid request. Please check the details you entered.",
  "Identifiants incorrects ou session expirée. Reconnectez-vous.": "Incorrect login details or session expired. Please log in again.",
  "Vous n'avez pas le droit de faire cette action.": "You're not allowed to do this.",
  "Élément introuvable : il a peut-être été supprimé. Rechargez la page.": "Not found: it may have been deleted. Please reload the page.",
  "Cette action n'est plus possible : les informations ont changé entre-temps. Rechargez la page.": "This is no longer possible: the details have changed in the meantime. Please reload the page.",
  "Fichier ou texte trop volumineux.": "File or text too large.",
  "Certaines informations sont invalides. Vérifiez le formulaire.": "Some details are invalid. Please check the form.",
  "Trop de tentatives. Patientez une minute puis réessayez.": "Too many attempts. Wait a minute and try again.",
  "Le serveur a rencontré un problème. Réessayez dans un instant ; si cela continue, prévenez l'administrateur.": "The server ran into a problem. Try again in a moment; if it keeps happening, let the administrator know.",
  "Action impossible pour le moment. Réessayez.": "This can't be done right now. Please try again.",
  "Adresse e-mail invalide : elle doit être de la forme nom@exemple.com.": "Invalid email address: it should look like name@example.com.",
  "Notifications refusées : autorisez-les dans les réglages du téléphone.": "Notifications blocked: allow them in your phone's settings.",

  "Ce numéro a déjà un compte chez ce coach : connectez-vous (ou « Mot de passe oublié »).": "This number already has an account with this coach: log in (or use “Forgot password”).",
  "Ce joueur ne vous doit rien.": "This player doesn't owe you anything.",
  "Ce profil n'est pas dans votre famille.": "This profile isn't in your family.",
  "Indiquez le prénom et le nom de l'enfant.": "Enter the child's first and last name.",
  "Profil enfant jusqu'à 16 ans : à partir de 16 ans, il crée son propre compte.": "Child profiles are for under-16s: from 16, they create their own account.",
  "Genre : choisissez Garçon ou Fille.": "Gender: choose Boy or Girl.",
  "Seul le parent peut ajouter un enfant.": "Only the parent can add a child.",
  "Indiquez votre genre et votre niveau de joueur.": "Enter your gender and player level.",
  "Vérifiez d'abord l'e-mail de votre compte coach (lien reçu par e-mail).": "Verify your coach account's email first (link sent by email).",
  "Rien n'a été enregistré : réessayez.": "Nothing was recorded: try again.",
  "Dictée trop longue : 3 minutes au plus.": "Dictation too long: 3 minutes at most.",
  "Dictée incompréhensible : réessayez, plus près du téléphone.": "Dictation not understood: try again, closer to the phone.",
  "Seule une séance à venir peut être modifiée.": "Only an upcoming session can be edited.",
  "Choisissez une heure à venir.": "Choose a time in the future.",

  // --- Authentication
  "Non authentifié": "Not logged in",
  "Jeton invalide": "Invalid token",
  "Votre compte coach attend encore la vérification de votre e-mail ou la confirmation d'un administrateur.": "Your coach account is still waiting for your email to be verified or for an administrator to confirm it.",
  "Votre compte attend la confirmation d'un administrateur.": "Your account is waiting for an administrator to confirm it.",
  "Identifiants incorrects": "Incorrect login details",
  "Session expirée : reconnectez-vous.": "Session expired: please log in again.",
  "Un e-mail vient d'être envoyé. Patientez une minute avant d'en demander un autre.": "An email has just been sent. Wait a minute before asking for another one.",
  "Accès administrateur limité à 12 h": "Administrator access is limited to 12 hours",
  "Invitation invalide ou déjà utilisée": "Invalid or already used invitation",
  "Ce lien d'inscription n'est plus valide.": "This sign-up link is no longer valid.",
  "Lien invalide ou déjà utilisé. Demandez un nouveau lien depuis l'application.": "Invalid or already used link. Request a new link from the app.",
  "Ce lien n'est plus valable : redemandez un nouveau mot de passe.": "This link has expired: request a new password again.",
  "Mot de passe incorrect.": "Incorrect password.",
  "Trop de tentatives depuis cet appareil : réessayez dans quelques minutes.": "Too many attempts from this device: try again in a few minutes.",
  "Inscription refusée.": "Sign-up refused.",
  "Pour créer votre compte, acceptez les conditions d'utilisation.": "To create your account, please accept the terms of use.",

  // --- Form fields (errors.py, schemas.py)
  "Nom : ce champ est obligatoire.": "Name: this field is required.",
  "E-mail : ce champ est obligatoire.": "Email: this field is required.",
  "Mot de passe : ce champ est obligatoire.": "Password: this field is required.",
  "Mot de passe trop court : 6 caractères minimum.": "Password too short: 6 characters minimum.",
  "Mot de passe de 6 caractères minimum": "Password must be at least 6 characters",
  "Les données envoyées sont illisibles. Rechargez la page et réessayez.": "The data sent couldn't be read. Reload the page and try again.",
  "Numéro tunisien uniquement : il faut 8 chiffres (ex. 22 123 456), éventuellement précédés de +216.": "Tunisian numbers only: 8 digits (e.g. 22 123 456), optionally preceded by +216.",
  "Numéro tunisien uniquement : il faut 8 chiffres (ex. 22 123 456).": "Tunisian numbers only: 8 digits (e.g. 22 123 456).",
  "Moyen de contact invalide": "Invalid contact method",
  "Moyen de contact invalide.": "Invalid contact method.",
  "Genre invalide": "Invalid gender",
  "Genre invalide.": "Invalid gender.",
  "Niveau invalide : choisissez un niveau de P25- à P1000+": "Invalid level: choose a level from P25- to P1000+.",
  "Niveau invalide : choisissez un niveau de P25- à P1000+.": "Invalid level: choose a level from P25- to P1000+.",
  "Adresse e-mail invalide : elle doit contenir un @ (ex. nom@gmail.com)": "Invalid email address: it must contain an @ (e.g. name@gmail.com).",
  "Adresse e-mail invalide : elle doit contenir un @ (ex. nom@gmail.com).": "Invalid email address: it must contain an @ (e.g. name@gmail.com).",
  "Choisissez au moins un thème valide": "Choose at least one valid theme",
  "Choisissez au moins un thème valide.": "Choose at least one valid theme.",
  "Genre : choisissez Homme ou Dame.": "Gender: choose Man or Woman.",
  "Niveau invalide": "Invalid level",
  "Genre ou niveau invalide": "Invalid gender or level",
  "Main forte ou côté de jeu invalide.": "Invalid strong hand or playing side.",
  "Indiquez votre numéro de téléphone tunisien : 8 chiffres (ex. 22 123 456).": "Enter your Tunisian phone number: 8 digits (e.g. 22 123 456).",

  // --- Accounts, players, coaches
  "Cette adresse e-mail a déjà un compte : connectez-vous, ou utilisez une autre adresse.": "This email address already has an account: log in, or use another address.",
  "Cette adresse e-mail est déjà utilisée par un autre compte. Utilisez-en une autre, ou connectez-vous avec ce compte.": "This email address is already used by another account. Use a different one, or log in with that account.",
  "Cette adresse e-mail est déjà celle d'un compte coach.": "This email address already belongs to a coach account.",
  "Cette adresse e-mail est déjà utilisée par un autre compte joueur.": "This email address is already used by another player account.",
  "Ce numéro est déjà celui d'un élève de ce coach : demandez-lui votre lien personnel.": "This number already belongs to one of this coach's players: ask the coach for your personal link.",
  "Cet e-mail est déjà utilisé": "This email is already in use",
  "Cet e-mail est déjà utilisé par un autre joueur": "This email is already used by another player",
  "Cet email est déjà utilisé par un autre joueur": "This email is already used by another player",
  "Cet e-mail a déjà un compte : connectez-vous pour prendre la place.": "This email already has an account: log in to take the spot.",
  "Vous avez encore des séances ou des demandes à venir : annulez-les d'abord, puis supprimez votre compte.": "You still have upcoming sessions or requests: cancel them first, then delete your account.",
  "Il reste des séances ou des demandes à venir : annulez-les d'abord, puis supprimez le compte.": "There are still upcoming sessions or requests: cancel them first, then delete the account.",
  "Il reste des séances ou des demandes à venir : annulez-les d'abord, puis supprimez son profil.": "There are still upcoming sessions or requests: cancel them first, then delete the profile.",
  "Ajoutez d'abord le profil d'un enfant.": "Add a child's profile first.",
  "Réservé à l'administrateur": "Administrators only",
  "Réservé à l'administrateur.": "Administrators only.",
  "Inscription introuvable": "Registration not found",
  "Coach introuvable": "Coach not found",
  "Joueur introuvable": "Player not found",
  "Cet administrateur est fixé dans la configuration du serveur (ADMIN_EMAILS) : il le reste.": "This administrator is set in the server configuration (ADMIN_EMAILS): they stay an administrator.",
  "Vous ne pouvez pas retirer vos propres droits d'administrateur.": "You can't remove your own administrator rights.",
  "Vous ne pouvez pas supprimer votre propre compte": "You can't delete your own account",
  "Ce joueur n'a pas encore de compte": "This player doesn't have an account yet",
  "Ce joueur a déjà un compte": "This player already has an account",
  "Indiquez un montant (positif pour ajouter, négatif pour retirer).": "Enter an amount (positive to add, negative to remove).",
  "Montant invalide : indiquez un montant supérieur à 0, payé en espèces ou par virement.": "Invalid amount: enter an amount above 0, paid in cash or by bank transfer.",
  "Ce joueur n'a pas participé à cette séance": "This player didn't take part in this session",
  "N° de licence invalide (lettres et chiffres, par ex. ELM1132Q).": "Invalid licence number (letters and digits, e.g. ELM1132Q).",
  "Vérifiez d'abord votre adresse e-mail (lien reçu par e-mail) pour pouvoir réserver.": "Verify your email address first (link sent by email) to be able to book.",
  "Adresse de notification non reconnue.": "Notification address not recognised.",

  // --- Clubs and courts
  "Club introuvable": "Club not found",
  "Nom du club requis": "Club name required",
  "Ce club existe déjà": "This club already exists",
  "Un autre club porte déjà ce nom": "Another club already has this name",
  "Ce club n'a pas de numéro de téléphone": "This club has no phone number",
  "Durée ou répétition invalide": "Invalid duration or repetition",
  "Prix du terrain invalide.": "Invalid court price.",
  "Date de fin invalide (six mois au plus)": "Invalid end date (six months at most)",
  "Jours invalides": "Invalid days",
  "Aucun nouveau terrain : ces créneaux sont passés, déjà saisis, ou vous avez déjà un terrain à ces heures-là.": "No new court: these slots are in the past, already entered, or you already have a court at those times.",
  "Demande introuvable": "Request not found",
  "Statut invalide": "Invalid status",
  "Seul un terrain libre saisi à la main peut être supprimé": "Only a free court entered manually can be deleted",
  "Secret invalide": "Invalid secret",
  "Terrain introuvable": "Court not found",
  "Ce terrain n'est plus libre": "This court is no longer free",
  "Cette réservation n'attend pas de terrain": "This booking isn't waiting for a court",

  // --- Booking settings and pricing
  "Réglages invalides": "Invalid settings",
  "Heures creuses : indiquez la réduction en dinars (plus de 0).": "Off-peak hours: enter the discount in dinars (more than 0).",
  "Durée invalide": "Invalid duration",
  "Durée invalide.": "Invalid duration.",
  "Plage horaire invalide": "Invalid time range",
  "Mode de réservation invalide": "Invalid booking mode",
  "Limite de réservation : de 1 semaine à 3 mois.": "Booking limit: from 1 week to 3 months.",
  "Photo : une image JPEG, PNG ou WebP, pas trop lourde.": "Photo: a JPEG, PNG or WebP image, not too large.",
  "Vidéo : collez un lien YouTube, Instagram, TikTok, Facebook ou Vimeo.": "Video: paste a YouTube, Instagram, TikTok, Facebook or Vimeo link.",
  "Formules : durées de 1 h ou 1 h 30.": "Formats: durations of 1h or 1h30.",
  "Formules : le prix d'une séance ne peut pas être inférieur à 20 TND. Pour ne pas la proposer, décochez sa durée.": "Formats: a session can't cost less than 20 TND. To stop offering it, untick its duration.",
  "Formules : proposez au moins une formule et une durée à vos joueurs.": "Formats: offer your players at least one format and one duration.",
  "Indiquez la réduction en dinars (plus de 0).": "Enter the discount in dinars (more than 0).",
  "Promotion introuvable": "Promotion not found",
  "Réduction invalide.": "Invalid discount.",
  "Promotion : entre 0 et 90 %.": "Promotion: between 0 and 90%.",
  "Le prix d'une séance ne peut pas être inférieur à 20 TND : choisissez une réduction plus petite.": "A session can't cost less than 20 TND: choose a smaller discount.",
  "Période invalide.": "Invalid period.",

  // --- Sessions and bookings
  "Séance introuvable": "Session not found",
  "Séance ou joueur introuvable": "Session or player not found",
  "Plus de place dans cette séance": "No spots left in this session",
  "Proposition déjà envoyée": "Offer already sent",
  "Proposition introuvable": "Offer not found",
  "Annulation introuvable": "Cancellation not found",
  "Réservation introuvable": "Booking not found",
  "Cette réservation ne peut plus être cédée": "This booking can no longer be handed over",
  "Choisissez d'abord un coach.": "Choose a coach first.",
  "Choisissez une séance ou un créneau": "Choose a session or a time slot",
  "Type de séance invalide": "Invalid session type",
  "Invitation introuvable": "Invitation not found",
  "Invitation introuvable.": "Invitation not found.",
  "Seul l'organisateur peut faire cela.": "Only the organiser can do this.",
  "Cette demande n'est plus ouverte : le coach l'a déjà traitée.": "This request is no longer open: the coach has already handled it.",
  "Vous faites déjà partie de cette demande.": "You're already part of this request.",
  "Votre classement n'est pas compatible avec les joueurs de cette demande.": "Your ranking isn't compatible with the players in this request.",
  "Aucune formule ni durée en commun avec cette demande.": "No format or duration in common with this request.",
  "price_mode doit être par_joueur ou groupe": "price_mode must be par_joueur or groupe",
  "repeat_weeks doit être entre 1 et 52": "repeat_weeks must be between 1 and 52",
  "Durée de la séance : 1 h ou 1 h 30.": "Session length: 1h or 1h30.",
  "Pour prévenir des joueurs, créez une seule séance (sans répétition).": "To notify players, create a single session (no repetition).",
  "La séance est déjà complète : il n'y a plus de place pour les joueurs prévenus.": "The session is already full: there's no room left for the players you notified.",
  "On ne peut ajouter un joueur qu'à une séance prévue": "Players can only be added to a scheduled session",
  "Ce joueur participe déjà à cette séance": "This player is already in this session",
  "Cette séance est complète": "This session is full",
  "Cette séance est complète.": "This session is full.",
  "Seule une séance effectuée peut être remboursée à un absent.": "Only a completed session can be refunded to an absent player.",
  "Ce joueur n'est pas dans cette séance": "This player isn't in this session",
  "Ce joueur a déjà été remboursé pour cette séance.": "This player has already been refunded for this session.",
  "Un paiement a été encaissé pour cette séance : elle ne peut plus être annulée.": "A payment has been received for this session: it can no longer be cancelled.",
  "Cette séance n'est plus disponible": "This session is no longer available",
  "Vous êtes déjà inscrit à cette séance": "You're already booked on this session",
  "Cette séance ne correspond pas aux formules que vous avez choisies": "This session doesn't match the formats you chose",
  "Votre classement n'est pas compatible avec les joueurs de cette séance": "Your ranking isn't compatible with the players in this session",
  "Pour ouvrir une séance à deux ou en groupe, elle doit avoir lieu dans plus de 24 h (le temps de compléter le groupe)": "To open a duo or group session, it must take place more than 24 hours from now (time to fill the group)",
  "Ce créneau n'est plus disponible": "This time slot is no longer available",
  "Demande déjà traitée": "Request already handled",
  "Le joueur n'a pas accepté cette durée.": "The player didn't accept this duration.",
  "Formule invalide": "Invalid format",
  "Cette réservation ne peut plus être modifiée": "This booking can no longer be changed",
  "Cette formule n'est pas compatible avec les autres joueurs de la séance": "This format isn't compatible with the other players in the session",
  "Cette réservation ne peut plus être annulée": "This booking can no longer be cancelled",
  "Cette séance est déjà passée": "This session is already over",
  "Cette place n'est plus disponible": "This spot is no longer available",
  "Cette séance a déjà commencé": "This session has already started",
  "C'est votre propre réservation": "This is your own booking",
  "Votre niveau n'est pas compatible avec celui des autres joueurs de cette séance": "Your level isn't compatible with the other players in this session",
  "Seule une demande de nouvelle séance pas encore traitée peut recevoir un autre horaire.": "Only a new session request that hasn't been handled yet can be offered another time.",
  "Proposez un horaire à venir.": "Suggest a time in the future.",
  "Cette proposition n'est plus d'actualité.": "This offer is no longer valid.",
  "Cette place n'est plus disponible (déjà reprise, annulée ou séance passée).": "This spot is no longer available (already taken, cancelled or the session is over).",
  "Seule une séance à venir peut être partagée.": "Only an upcoming session can be shared.",
  "Ce lien n'existe pas ou n'est plus valable.": "This link doesn't exist or is no longer valid.",

  // --- Group training
  "Une réservation en groupe se joue à deux ou en groupe : choisissez au moins une de ces formules.": "A group booking is played as a duo or a group: choose at least one of these formats.",
  "Cet entraînement n'est plus d'actualité.": "This training session is no longer on.",
  "Vous faites déjà partie de cet entraînement.": "You're already part of this training session.",
  "Cet entraînement est déjà complet.": "This training session is already full.",
  "Votre classement n'est pas compatible avec les joueurs de cet entraînement.": "Your ranking isn't compatible with the players in this training session.",
  "Le coach a déjà accepté cet entraînement : annulez votre place depuis votre planning.": "The coach has already accepted this training session: cancel your spot from your schedule.",

  // --- Americano
  "Americano introuvable": "Americano not found",
  "Cet americano est complet.": "This americano is full.",
  "Niveau : choisissez le plus bas et le plus haut, ou « Libre ».": "Level: choose the lowest and the highest, or “Open”.",
  "Il y a déjà plus d'inscrits que ce nombre maximum.": "There are already more registrations than this maximum.",
  "Le tournoi a déjà commencé.": "The tournament has already started.",
  "Tournoi invalide": "Invalid tournament",
  "Joueurs invalides": "Invalid players",
  "Tournoi trop grand": "Tournament too large",
  "Tours invalides": "Invalid rounds",
  "Cet americano a été annulé.": "This americano has been cancelled.",
  "Cet americano est déjà passé.": "This americano is already over.",
  "Libre (tous niveaux)": "Open (all levels)",

  // --- Planning, events, profile, community
  "Donnez un nom à cet événement (ex. Tournoi, Rendez-vous).": "Give this event a name (e.g. Tournament, Appointment).",
  "L'heure de fin doit être après l'heure de début.": "The end time must be after the start time.",
  "Événement introuvable": "Event not found",
  "Note de 1 à 5.": "Rating from 1 to 5.",
  "Note de 0 à 10.": "Score from 0 to 10.",
  "Vous pourrez laisser un avis après votre première séance avec ce coach.": "You'll be able to leave a review after your first session with this coach.",
  "Pas de photo": "No photo",
  "Type ou résultat invalide.": "Invalid type or result.",
  "Dites ce que c'est (ex. kiné, séance physique).": "Say what it is (e.g. physio, fitness session).",
  "Choisissez un de vos coachs.": "Choose one of your coaches.",
  "Match introuvable": "Match not found",
  "Exercice invalide (nom, 1 à 4 joueurs, 5 à 90 min)": "Invalid exercise (name, 1 to 4 players, 5 to 90 min)",
  "Exercice introuvable (les exercices de l'application ne sont pas modifiables)": "Exercise not found (the app's built-in exercises can't be edited)",
  "12 critères au plus.": "12 criteria at most.",
  "Gardez au moins 3 critères pour dessiner l'araignée.": "Keep at least 3 criteria to draw the spider chart.",
  "Critère ou note invalide (de 0 à 10).": "Invalid criterion or score (0 to 10).",
  "Relance invalide": "Invalid reminder",
  "La date de fin doit être après la date de début.": "The end date must be after the start date.",
  "Une absence dure au plus un an.": "An absence can last one year at most.",
  "Absence introuvable": "Absence not found",
  "Connexion Google impossible : réessayez.": "Google sign-in failed: please try again.",
  "Votre adresse Google n'est pas vérifiée.": "Your Google address is not verified.",
  "Ce compte a été fermé.": "This account has been closed.",
  "Inscription expirée : recommencez avec Google.": "Sign-up expired: please start again with Google.",
  "Indiquez votre nom.": "Please enter your name.",
  "Cette adresse e-mail a déjà un compte : connectez-vous avec Google.": "This e-mail already has an account: sign in with Google.",
  "Cette fiche a déjà un compte : connectez-vous.": "This record already has an account: please sign in.",
  "Ce numéro est déjà celui d'un autre élève de ce coach.": "This number already belongs to another of this coach's players.",
};

export default T;

// --- Variable parts of the messages
const DAYS = { lundi: "Monday", mardi: "Tuesday", mercredi: "Wednesday", jeudi: "Thursday", vendredi: "Friday", samedi: "Saturday", dimanche: "Sunday" };
const MONTHS = {
  janvier: "January", "février": "February", mars: "March", avril: "April", mai: "May", juin: "June", juillet: "July",
  "août": "August", septembre: "September", octobre: "October", novembre: "November", "décembre": "December",
};
// "12h", "12h30" -> "12:00", "12:30"
const hour = (h) => h.replace(/^(\d+)h(\d*)$/, (_, a, b) => `${a.padStart(2, "0")}:${b || "00"}`);
// services/common.quand: "mercredi 4 novembre, de 12h à 13h" or "mercredi 4 novembre à 12h"
const WHEN = String.raw`\S+ \d+ \S+(?:, de \S+ à \S+| à \S+)`;
const when = (s) => {
  const m = s.match(/^(\S+) (\d+) (\S+)(?:, de (\S+) à (\S+)| à (\S+))$/);
  if (!m) return s;
  const day = `${DAYS[m[1]] ?? m[1]} ${m[2]} ${MONTHS[m[3]] ?? m[3]}`;
  return m[4] ? `${day}, ${hour(m[4])}–${hour(m[5])}` : `${day} at ${hour(m[6])}`;
};
const dur = (d) => ({ "1 h": "1h", "1 h 30": "1h30", "2 h": "2h" })[d] ?? d;
const KIND = { individuel: "individual", duo: "duo", groupe: "group" };
const KIND_FR = { seul: "solo", "à deux": "duo", "en groupe": "group" };
const HORIZON = { "1 semaine": "1 week", "2 semaines": "2 weeks", "3 semaines": "3 weeks", "1 mois": "1 month", "2 mois": "2 months", "3 mois": "3 months" };
const horizon = (h) => HORIZON[h] ?? h.replace(/ jours$/, " days");
const level = (l) => (l === "Libre (tous niveaux)" ? "Open (all levels)" : l.replace(" à ", " to "));
// services/booking.player_busy labels
const coach = (c) => (c === "un coach" ? "a coach" : c);
const busy = (l) => {
  let m;
  if ((m = l.match(/^une séance avec (.+)$/))) return `a session with ${coach(m[1])}`;
  if ((m = l.match(/^une demande de séance avec (.+)$/))) return `a session request with ${coach(m[1])}`;
  if ((m = l.match(/^« (.+) »$/))) return `“${m[1]}”`;
  return { "un match": "a match", "un tournoi": "a tournament", "autre chose": "something else" }[l] ?? l;
};
// errors.LABELS (form field names)
const FIELD = {
  Nom: "Name", "Téléphone": "Phone", "E-mail": "Email", "Mot de passe": "Password", Genre: "Gender", Niveau: "Level",
  "Date et heure": "Date and time", "Durée": "Duration", Formule: "Format", Prix: "Price", Montant: "Amount", Club: "Club",
  Coach: "Coach", Joueur: "Player", Joueurs: "Players", Message: "Message", Remise: "Discount", "Réduction": "Discount",
  Terrain: "Court", "Date de fin": "End date", "Heure de début": "Start time", "Heure de fin": "End time",
  "Durée d'une séance": "Session length", "Moyen de contact": "Contact method", "Donnée": "Data",
};
const FIELD_ERR = {
  "ce champ est obligatoire.": "this field is required.", "un nombre est attendu.": "a number is expected.",
  "date ou heure invalide.": "invalid date or time.", "trop court.": "too short.", "trop long.": "too long.",
  "valeur oui/non attendue.": "yes/no value expected.", "valeur invalide.": "invalid value.",
};

const single = [
  // Form errors (errors.explain): "<Field> : <problem>"
  [/^(.+?) : (ce champ est obligatoire\.|un nombre est attendu\.|date ou heure invalide\.|trop court\.|trop long\.|valeur oui\/non attendue\.|valeur invalide\.)$/,
    (f, e) => `${FIELD[f] ?? f}: ${FIELD_ERR[e]}`],
  [/^Niveau : (\d+) niveaux au plus \(par exemple de P250- à P500\+\)\.$/,
    (n) => `Level: ${n} levels at most (e.g. from P250- to P500+).`],
  [/^Votre niveau \((.+?)\) ne correspond pas à cet americano \((.+)\)\.$/,
    (c, l) => `Your level (${c}) doesn't match this americano (${level(l)}).`],
  [/^(P\d+[+-]?) à (P\d+[+-]?)$/, (a, b) => `${a} to ${b}`], // americano level_label
  [/^Prix VIP (seul|à deux|en groupe) (1 h 30|1 h) : au moins 20 TND \(laissez vide pour le prix standard\)\.$/,
    (k, d) => `VIP price ${KIND_FR[k]} ${dur(d)}: at least 20 TND (leave empty for the standard price).`],
  [/^Prix VIP (seul|à deux|en groupe) (1 h 30|1 h) : il ne peut pas être plus cher que le prix standard \((\d+) TND\)\.$/,
    (k, d, p) => `VIP price ${KIND_FR[k]} ${dur(d)}: it can't be higher than the standard price (${p} TND).`],
  [/^Vous n'avez pas fixé le prix d'une séance (seul|à deux|en groupe) de (1 h 30|1 h) : Réglages › Formules\.$/,
    (k, d) => `You haven't set the price of a ${KIND_FR[k]} ${dur(d)} session: Settings › Formats.`],
  [/^Une séance (\S+) accepte (\d+) joueur\(s\) maximum$/,
    (k, n) => `A ${KIND[k] ?? k} session takes ${n} player${n === "1" ? "" : "s"} at most`],
  [new RegExp(String.raw`^Vous avez déjà une séance à ce moment-là \((${WHEN})(?:, avec (.+))?\)\. Choisissez une autre heure\.$`),
    (w, who) => `You already have a session at that time (${when(w)}${who ? `, with ${who}` : ""}). Choose another time.`],
  [new RegExp(String.raw`^(.+) a déjà une autre séance avec vous (${WHEN}) : choisissez une autre heure\.$`),
    (who, w) => `${who} already has another session with you (${when(w)}): choose another time.`],
  [new RegExp(String.raw`^(.+) a déjà (.+) (${WHEN}) : choisissez une autre heure\.$`),
    (who, what, w) => `${who} is already busy (${when(w)}): choose another time.`],
  [/^Une séance (seul|à deux|en groupe) accepte (\d+) joueurs? au plus : retirez des joueurs\.$/,
    (k, n) => `A ${KIND_FR[k]} session takes ${n} player${n === "1" ? "" : "s"} at most: remove some players.`],
  [/^Cette séance accepte (\d+) joueurs? au plus\.$/, (n) => `This session takes ${n} player${n === "1" ? "" : "s"} at most.`],
  [new RegExp(String.raw`^Vous avez déjà une séance à ce moment-là \((${WHEN})\)\.$`),
    (w) => `You already have a session at that time (${when(w)}).`],
  [new RegExp(String.raw`^Vous avez l'americano « (.+) » à ce moment-là \((${WHEN})\)\. Choisissez une autre heure\.$`),
    (n, w) => `You have the americano “${n}” at that time (${when(w)}). Choose another time.`],
  [new RegExp(String.raw`^Vous avez déjà « (.+) » à ce moment-là \((${WHEN})\)\.$`),
    (t, w) => `You already have “${t}” at that time (${when(w)}).`],
  [new RegExp(String.raw`^Vous avez « (.+) » à ce moment-là \((${WHEN})\)\. Choisissez une autre heure\.$`),
    (t, w) => `You have “${t}” at that time (${when(w)}). Choose another time.`],
  [new RegExp(String.raw`^Vous avez déjà (une séance sur un terrain|un terrain) à ce moment-là \((.+), (${WHEN})\)\. Un coach n'a qu'un terrain à la fois : choisissez une autre heure\.$`),
    (what, club, w) => `You already have ${what === "un terrain" ? "a court" : "a session on a court"} at that time (${club}, ${when(w)}). A coach only has one court at a time: choose another time.`],
  [new RegExp(String.raw`^Vous avez déjà (.+) (${WHEN}) : impossible de réserver à ce moment-là\.$`),
    (l, w) => `You already have ${busy(l)} on ${when(w)}: you can't book at that time.`],
  [new RegExp(String.raw`^Ce créneau est déjà pris par une autre séance \((${WHEN}), (.+)\) qui ne lui convient pas : refusez cette demande ou proposez-lui un autre horaire\.$`),
    (w, names) => `This slot is already taken by another session (${when(w)}, ${names === "sans joueur" ? "no players" : names}) that doesn't suit this player: decline the request or suggest another time.`],
  [/^(.+) ouvre ses réservations (.+) à l'avance au plus : choisissez une date plus proche\.$/,
    (c, h) => `${c} opens bookings ${horizon(h)} in advance at most: choose a closer date.`],
  [/^(.+) ne propose pas ces durées \(il propose : (.+)\)\.$/,
    (c, o) => `${c} doesn't offer these durations (available: ${o.split(", ").map((x) => {
      const m = x.match(/^(seul|à deux|en groupe) (.+)$/);
      return m ? `${KIND_FR[m[1]]} ${m[2].split(" ou ").map(dur).join(" or ")}` : x;
    }).join(", ")}).`],
  [/^(.+) ne propose pas ces durées pour ces formules\.$/,
    (c) => `${c} doesn't offer these durations for these formats.`],
  [/^Trop tard pour annuler \(au plus tard (\d+) h avant\)\. Envoyez le lien de la séance à un joueur qui peut vous remplacer\.$/,
    (h) => `Too late to cancel (${h} hours before at the latest). Send the session link to a player who can take your place.`],
  [/^Cette séance dure (\d+) min : ce n'est pas la durée que vous avez choisie$/,
    (n) => `This session lasts ${n} min: that's not the duration you chose`],
  [/^Cette adresse e-mail est déjà celle de (.+) dans vos joueurs\.$/,
    (n) => `This email address already belongs to ${n} in your players.`],
  [/^Ce numéro est déjà celui de (.+) dans vos joueurs\.$/,
    (n) => `This number already belongs to ${n} in your players.`],
];

// One sentence: exact message, then the patterns above
function one(s) {
  if (T[s]) return T[s];
  for (const [re, out] of single) {
    const m = s.match(re);
    if (m) return out(...m.slice(1));
  }
  return s;
}

export const patterns = [
  ...single,
  // Several form errors joined by a space (errors.validation_handler): translate each sentence
  [/^(.+?\.(?: [A-ZÉÀÈ].+?\.)+)$/, (all) => all.split(/(?<=\.) (?=[A-ZÉÀÈ])/).map(one).join(" ")],
];
