// Pages publiques (sans connexion): conditions d'utilisation, FAQ, aide avec les démos en vidéo.
// Ouvertes depuis la page de connexion, l'inscription et les en-têtes de l'appli (/conditions, /faq, /aide).
import { useState } from "react";
import Icon from "./Icon.jsx";
import { t } from "./i18n.js";

function Layout({ title, children }) {
  const back = () => (history.length > 1 ? history.back() : (location.href = "/"));
  return (
    <div className="page-wrap">
      <div className="page">
        <div className="page-top">
          <button className="small sec" onClick={back}><Icon name="chevL" size={15} /> {t("Retour")}</button>
          <a href="/" className="page-brand"><img src="/logo.svg" alt="" width="28" height="28" /> Padel Boost</a>
        </div>
        <h1>{title}</h1>
        {children}
        <div className="page-links" role="navigation" aria-label={t("Pages d'aide")}>
          <a href="/aide">{t("Aide et démos")}</a><a href="/faq">{t("Questions fréquentes")}</a><a href="/conditions">{t("Conditions d'utilisation")}</a>
        </div>
      </div>
    </div>
  );
}

// Liens en bas de la page de connexion et des inscriptions
export function PageLinks() {
  return (
    <div className="page-links small" role="navigation" aria-label={t("Pages d'aide")}>
      <a href="/aide">{t("Aide et démos")}</a><a href="/faq">{t("FAQ")}</a><a href="/conditions">{t("Conditions")}</a>
    </div>
  );
}

// Case à cocher des inscriptions (+ champ piège anti-robots, invisible pour une personne)
export function TermsCheck({ checked, onChange, trap, onTrap }) {
  return (
    <>
      <label className="check terms">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} required />
        <span>{t("J'accepte les")} <a href="/conditions" target="_blank" rel="noreferrer">{t("conditions d'utilisation")}</a> {t("et la politique de confidentialité.")}</span>
      </label>
      <input className="trap" tabIndex={-1} autoComplete="off" aria-hidden="true" name="website" value={trap} onChange={(e) => onTrap(e.target.value)} />
    </>
  );
}

const CONTACT = "mohamedmehdihaddad@gmail.com"; // éditeur (conditions, politique de confidentialité, boutiques)
const UPDATED = "18 novembre 2026";

// Ce que l'application fait des données personnelles (conditions, § 7, et page /confidentialite exigée par les boutiques)
function PrivacyList() {
  return (
    <ul>
          <li><b>{t("Ce que nous enregistrons")}</b>{t(" : nom, téléphone, e-mail, genre, niveau, main forte, côté de jeu, objectifs, vos séances et réservations, vos paiements et crédits, et les retours et notes de vos coachs.")}</li>
          <li><b>{t("Pourquoi")}</b>{t(" : faire fonctionner le service (réservations, rappels, suivi de progression, comptes avec vos coachs). Pas de publicité, pas de revente.")}</li>
          <li><b>{t("Qui les voit")}</b>{t(" : vos coachs (seulement leurs propres joueurs) et les administrateurs du service. Les autres joueurs ne voient que votre prénom et votre niveau dans les séances partagées.")}</li>
          <li><b>{t("Où")}</b>{t(" : sur un serveur hébergé chez OVH (Europe). Les e-mails passent par un service d'envoi (Brevo).")}</li>
          <li><b>{t("Dictée des coachs")}</b>{t(" : quand un coach dicte une note au micro, l'enregistrement est envoyé à OpenAI pour être transcrit en texte. Padel Boost ne garde pas l'enregistrement, seulement le texte, que le coach relit avant d'enregistrer.")}</li>
          <li><b>{t("Google Agenda")}</b>{t(" : si vous connectez Google Agenda, Padel Boost crée son propre agenda « Padel Boost » dans votre compte Google et y écrit votre planning. Il ne lit pas le reste de votre agenda. Vous pouvez le déconnecter à tout moment depuis le planning.")}</li>
          <li><b>{t("Combien de temps")}</b>{t(" : tant que votre compte existe ; il peut ensuite être supprimé avec son historique.")}</li>
          <li><b>{t("Vos droits")}</b>{t(" : accès, correction et suppression de vos données, conformément à la loi organique n° 2004-63 du 27 juillet 2004 sur la protection des données à caractère personnel. Écrivez-nous à l'adresse de contact ci-dessus.")}</li>
          <li><b>{t("Stockage sur votre téléphone")}</b>{t(" : l'application garde votre connexion et quelques préférences d'affichage dans votre navigateur. Aucun cookie publicitaire.")}</li>
        </ul>
  );
}

export function Privacy() {
  return (
    <Layout title={t("Politique de confidentialité")}>
      <section className="legal">
        <PrivacyList />
        <h2 id="suppression">{t("Supprimer votre compte")}</h2>
        <p>{t("Application : Padel Boost (éditeur : Mohamed Mehdi Haddad). Vous pouvez supprimer votre compte et vos données personnelles à tout moment.")}</p>
        <ol>
          <li>{t("Joueur : ouvrez l'application, touchez l'icône de votre profil › « Supprimer mon compte », saisissez votre mot de passe et confirmez.")}</li>
          <li>{t("Coach : Réglages › tout en bas « Supprimer mon compte », saisissez votre mot de passe et confirmez (annulez d'abord vos séances à venir).")}</li>
          <li>{t("Sans accès à l'application : écrivez-nous depuis l'adresse e-mail du compte, à l'adresse de contact ci-dessous. Nous répondons sous 30 jours.")}</li>
        </ol>
        <ul>
          <li><b>{t("Supprimé tout de suite")}</b>{t(" : nom, e-mail, téléphone, objectifs, préférences, planning personnel, avis, notifications, jetons de notification des appareils. Vous ne pouvez plus vous connecter. Pour un coach : aussi ses joueurs, séances, terrains, clubs, paiements et réglages.")}</li>
          <li><b>{t("Conservé")}</b>{t(" : l'historique des séances chez vos coachs, sans votre nom (« Joueur supprimé »), car il sert à leur comptabilité. Des sauvegardes techniques du serveur, utilisées seulement pour rétablir le service après une panne, peuvent contenir vos données jusqu'à leur remplacement.")}</li>
        </ul>
        <p>{t("Contact :")} <a href={`mailto:${CONTACT}`}>{CONTACT}</a> · <a href="/conditions">{t("Conditions d'utilisation")}</a></p>
      </section>
    </Layout>
  );
}

export function Terms() {
  return (
    <Layout title={t("Conditions d'utilisation")}>
      <p className="mut">{t("Version du {date}. En créant un compte, vous acceptez ces conditions.", { date: t(UPDATED) })}</p>
      <section className="legal">
        <h2>{t("1. Le service")}</h2>
        <p>{t("Padel Boost (padel-boost.net) met en relation des coachs de padel et leurs joueurs : réservation de séances, suivi des séances, des crédits et de la progression. Padel Boost est un outil : les séances sont données par les coachs, sous leur responsabilité.")}</p>
        <p>{t("Éditeur du service : Mohamed Mehdi Haddad (Tunisie).")} {t("Contact :")} <a href={`mailto:${CONTACT}`}>{CONTACT}</a></p>

        <h2>{t("2. Votre compte")}</h2>
        <ul>
          <li>{t("Un compte par personne, avec des informations exactes : nom, numéro de téléphone tunisien, adresse e-mail que vous consultez.")}</li>
          <li>{t("Vous confirmez votre adresse e-mail avant de réserver. Gardez votre mot de passe pour vous.")}</li>
          <li>{t("Un administrateur peut vérifier une inscription (niveau, doublons) et fermer un compte faux, en double ou utilisé de façon abusive.")}</li>
        </ul>

        <h2>{t("3. Réservations et annulations")}</h2>
        <ul>
          <li>{t("Une demande de réservation est validée par le coach (ou automatiquement s'il l'a choisi). Vous êtes prévenu par e-mail et dans l'application.")}</li>
          <li>{t("Annulation : jusqu'à 24 h avant une séance seul, 48 h avant une séance à deux ou en groupe ; vos crédits vous sont rendus. Après ce délai, vous pouvez proposer un remplaçant.")}</li>
          <li>{t("Les prix sont fixés par chaque coach (au moins 20 TND par séance). Le prix d'une séance à plusieurs dépend du nombre final de joueurs.")}</li>
        </ul>

        <h2>{t("4. Paiements et crédits")}</h2>
        <p>{t("Vous payez votre coach directement (espèces ou virement). Padel Boost n'encaisse aucun paiement : l'application tient seulement le compte, chez chaque coach, de ce que vous avez versé et de ce que vous devez (un seul solde par coach).")}</p>

        <h2>{t("5. Bon usage")}</h2>
        <p>{t("Pas de faux comptes, de messages abusifs, d'envois automatisés ni de tentative de contourner le fonctionnement du site. Les comptes concernés peuvent être fermés.")} {t("Un avis abusif se signale avec le bouton « Signaler » : un administrateur le relit et peut le supprimer.")}</p>

        <h2>{t("6. Disponibilité")}</h2>
        <p>{t("Nous faisons de notre mieux pour que le service fonctionne en continu, sans pouvoir le garantir. Il peut évoluer ou être interrompu pour maintenance.")}</p>

        <h2 id="confidentialite">{t("7. Vos données personnelles")}</h2>
        <PrivacyList />

        <h2>{t("8. Modifications et droit applicable")}</h2>
        <p>{t("Ces conditions peuvent évoluer ; la version en vigueur est toujours sur cette page. Elles sont soumises au droit tunisien.")}</p>
      </section>
    </Layout>
  );
}

const FAQ = [
  [t("Joueurs"), [
    [t("Comment créer mon compte ?"), t("Avec le lien envoyé par votre coach, ou sur padel-boost.net avec « Joueur ? Créer mon compte ». Il faut un numéro de téléphone tunisien et une adresse e-mail. Vous utilisez l'application tout de suite.")],
    [t("Je n'ai pas reçu l'e-mail de confirmation."), t("Regardez dans les spams. Sinon, touchez « Renvoyer le lien » dans l'application (une fois par minute au plus). Tant que l'adresse n'est pas confirmée, vous pouvez tout voir mais pas réserver.")],
    [t("Comment réserver une séance ?"), t("Onglet « Réserver » : choisissez votre coach (ou plusieurs), le jour, comment vous voulez jouer (seul, à deux, en groupe) et la durée, puis l'heure. Touchez « Réserver ce créneau ».")],
    [t("Ma séance est-elle confirmée ?"), t("Votre demande part chez le coach. Dès qu'il la valide, vous êtes prévenu par e-mail et dans l'application (cloche en haut).")],
    [t("Pourquoi un jour est grisé ?"), t("« Complet » : le coach n'a plus d'heure libre ce jour-là. « Absent » : il a déclaré une absence. Choisissez un autre jour ou un autre coach.")],
    [t("Pourquoi certaines heures ne me sont pas proposées ?"), t("Vous avez déjà quelque chose à ce moment-là : une autre séance (même chez un autre coach), une demande en cours, ou un élément de votre planning (kiné, match…). Réserver vous le rappelle.")],
    [t("Comment je paie ?"), t("Directement à votre coach. L'application affiche un seul solde par coach : en vert, vos crédits d'avance ; en rouge, ce que vous lui devez.")],
    [t("Je ne peux plus venir."), t("Annulez depuis votre planning : jusqu'à 24 h avant une séance seul, 48 h avant à deux ou en groupe, vos crédits sont rendus. Après, envoyez le lien « remplacez-moi » à un autre joueur.")],
    [t("Qu'est-ce qu'un « tarif privilégié » ?"), t("Votre coach vous a mis dans sa liste de joueurs privilégiés : les prix affichés sont déjà vos prix.")],
    [t("Comment installer l'application ?"), t("iPhone : dans Safari, bouton Partager puis « Sur l'écran d'accueil ». Android : touchez « Installer » dans l'application. Voir la page Aide et démos.")],
  ]],
  [t("Coachs"), [
    [t("Comment ajouter un joueur ?"), t("Onglet Joueurs, bouton « + Joueur » : nom et niveau suffisent (téléphone facultatif). Envoyez-lui ensuite son lien pour qu'il crée son compte, ou partagez « Mon lien d'inscription », le même pour tous.")],
    [t("Comment créer une séance ?"), t("Planning, bouton « + Séance » : formule, date, heure, durée (1 h ou 1 h 30). Inscrivez vos joueurs (séance confirmée tout de suite) ou prévenez-en certains, qui répondent dans l'application.")],
    [t("Mes réglages sont-ils enregistrés ?"), t("Oui, automatiquement : une pastille en bas de l'écran le confirme, et la section modifiée affiche « Enregistré ».")],
    [t("Quels prix puis-je mettre ?"), t("Pour chaque formule et durée, au moins 20 TND par joueur. Vos prix VIP ne peuvent pas être plus chers que vos prix standards.")],
    [t("Comment bloquer un créneau ou des vacances ?"), t("Planning : « Absence » pour des jours entiers, « Autre » pour un rendez-vous ou un tournoi. Vos joueurs ne peuvent pas réserver à ces moments-là.")],
    [t("Où voir ce que je gagne ?"), t("Onglet Finance : séances effectuées moins les terrains que vous avez payés, argent reçu, impayés et crédits de vos joueurs.")],
  ]],
];

export function Faq() {
  const [open, setOpen] = useState(null);
  return (
    <Layout title={t("Questions fréquentes")}>
      {FAQ.map(([group, items]) => (
        <section key={group} className="faq">
          <h2>{group}</h2>
          {items.map(([q, a]) => {
            const id = group + q;
            return (
              <div key={q} className={"faq-item" + (open === id ? " on" : "")}>
                <button className="faq-q" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>
                  <span>{q}</span><Icon name={open === id ? "chevD" : "chevR"} size={16} />
                </button>
                {open === id && <p className="faq-a">{a}</p>}
              </div>
            );
          })}
        </section>
      ))}
      <p className="mut small-p">{t("Une autre question ? Demandez à votre coach, ou consultez")} <a href="/aide">{t("les démos en vidéo")}</a>.</p>
    </Layout>
  );
}

const DEMOS = [
  [t("Joueurs"), [
    ["inscription", t("Créer son compte"), [t("Ouvrez padel-boost.net et touchez « Joueur ? Créer mon compte »."), t("Nom, téléphone tunisien, genre et niveau."), t("Main forte, côté de jeu et objectifs."), t("E-mail et mot de passe, puis confirmez votre adresse par e-mail.")]],
    ["reserver", t("Réserver une séance"), [t("Onglet Réserver : votre coach, le club."), t("Le jour et le moment."), t("Seul, à deux ou en groupe, et la durée."), t("Rejoignez une séance ou choisissez une heure libre, puis « Réserver ce créneau ».")]],
    ["installer-iphone", t("Installer l'appli sur iPhone"), [t("Dans Safari, bouton Partager."), t("« Sur l'écran d'accueil », puis « Ajouter ».")]],
    ["installer-android", t("Installer l'appli sur Android"), [t("Touchez « Installer » dans l'application."), t("Confirmez : l'icône arrive sur votre écran d'accueil.")]],
  ]],
  [t("Coachs"), [
    ["coach-joueur", t("Ajouter un joueur"), [t("Joueurs, « + Joueur »."), t("Nom et niveau (téléphone facultatif)."), t("Envoyez-lui son lien pour qu'il crée son compte.")]],
    ["coach-seance", t("Créer une séance"), [t("Planning, « + Séance »."), t("Formule, date, heure et durée."), t("Inscrivez vos joueurs, confirmez le terrain et son prix, puis enregistrez.")]],
  ]],
];

export function Help() {
  return (
    <Layout title={t("Aide et démos")}>
      <p className="mut">{t("De courtes vidéos pour prendre l'application en main. Touchez une vidéo pour la lancer.")}</p>
      {DEMOS.map(([group, items]) => (
        <section key={group}>
          <h2>{group}</h2>
          <div className="demo-grid">
            {items.map(([file, title, steps]) => (
              <figure key={file} className="demo card">
                <video src={`/demos/${file}.mp4?v=2`} poster={`/demos/${file}.jpg`} controls playsInline preload="none">
                  <track kind="subtitles" src={`/demos/${file}.vtt?v=2`} srcLang="fr" label="Français" default />
                </video>
                <figcaption>
                  <b>{title}</b>
                  <ol>{steps.map((s) => <li key={s}>{s}</li>)}</ol>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      ))}
      <p className="mut small-p">{t("Encore une question ? Voir les")} <a href="/faq">{t("questions fréquentes")}</a>.</p>
    </Layout>
  );
}
