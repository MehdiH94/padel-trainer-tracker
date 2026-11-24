// Pages publiques (sans connexion): page d'accueil du site, annuaire des coachs, page d'un coach, nouveau mot de passe.
import { useEffect, useState } from "react";
import { api, getToken } from "./api.js";
import Icon from "./Icon.jsx";
import { PageLinks } from "./Pages.jsx";
import LangSwitch from "./LangSwitch.jsx";
import { isEn, LOCALE, t } from "./i18n.js";

const dec = (v) => (isEn ? String(v) : String(v).replace(".", ",")); // note: virgule décimale en français


// Étoiles de la note (lecture): pleines jusqu'à la note arrondie
export function Stars({ value, size = 14 }) {
  const n = Math.round(value || 0);
  return (
    <span className="stars" aria-label={value ? t("{v} sur 5", { v: dec(value) }) : t("Pas encore d'avis")}>
      {[1, 2, 3, 4, 5].map((i) => <Icon key={i} name="star" size={size} className={i <= n ? "on" : ""} />)}
    </span>
  );
}

export function RatingLine({ rating, count }) {
  if (!count) return <span className="mut small-p">{t("Pas encore d'avis")}</span>;
  return <span className="rating-line"><Stars value={rating} /> <b>{dec(rating)}</b> <span className="mut">· {count > 1 ? t("{n} avis", { n: count }) : t("1 avis")}</span></span>;
}

export function ReviewList({ reviews }) {
  if (!reviews?.length) return <p className="mut small-p">{t("Pas encore d'avis : ils apparaissent après les premières séances.")}</p>;
  return (
    <div className="reviews">
      {reviews.map((r) => (
        <div key={r.id} className="review">
          <div className="row"><b>{r.author}</b><Stars value={r.rating} size={12} /></div>
          {r.comment && <p>{r.comment}</p>}
          <small className="mut">{new Date(r.date).toLocaleDateString(LOCALE, { day: "numeric", month: "long", year: "numeric" })}</small>
        </div>
      ))}
    </div>
  );
}

function Shell({ children }) {
  return (
    <div className="page-wrap">
      <div className="page">
        <div className="page-top">
          <a href="/" className="page-brand"><img src="/logo.svg" alt="" width="28" height="28" /> Padel Boost</a>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <LangSwitch compact />
            {getToken() ? <a className="btnlink small" href="/">{t("Mon espace")}</a> : <a className="btnlink small" href="/connexion">{t("Se connecter")}</a>}
          </span>
        </div>
        {children}
        <PageLinks />
      </div>
    </div>
  );
}

// Photo du coach (ou ses initiales)
export function CoachPhoto({ c, size = 64 }) {
  const initials = c.name.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase();
  return c.photo_url
    ? <img className="coach-photo" src={c.photo_url} alt={t("Photo de {name}", { name: c.name })} width={size} height={size} style={{ width: size, height: size }} />
    : <span className="coach-photo initials" style={{ width: size, height: size, fontSize: size / 2.6 }} aria-hidden="true">{initials}</span>;
}

// Petite vidéo de présentation: YouTube dans la page, les autres sites en lien
export function CoachVideo({ c }) {
  if (!c.video_url) return null;
  if (c.youtube_id) {
    return (
      <div className="coach-video">
        <iframe src={`https://www.youtube-nocookie.com/embed/${c.youtube_id}`} title={t("Présentation de {name}", { name: c.name })} loading="lazy"
          allow="accelerometer; encrypted-media; gyroscope; picture-in-picture" allowFullScreen />
      </div>
    );
  }
  return <a className="btnlink sec" href={c.video_url} target="_blank" rel="noreferrer"><Icon name="arrowR" size={15} /> {t("Voir sa vidéo de présentation")}</a>;
}

function CoachCard({ c }) {
  return (
    <a className="coach-feature card" href={`/coachs/${c.id}`}>
      <span className="coach-feature-top">
        <CoachPhoto c={c} size={72} />
        <span className="coach-card-txt">
          <b>{c.name}</b>
          {c.clubs.length > 0 && <span className="mut small-p"><Icon name="pin" size={12} /> {c.clubs.join(", ")}</span>}
          {c.reviews_count > 0 ? <RatingLine rating={c.rating} count={c.reviews_count} /> : <span className="coach-new">{t("Nouveau sur Padel Boost")}</span>}
        </span>
      </span>
      {c.bio_short && <span className="coach-feature-bio">{c.bio_short}</span>}
      <span className="coach-feature-foot">
        {c.has_video && <span className="coach-chip"><Icon name="sparkles" size={12} /> {t("Vidéo de présentation")}</span>}
        <span className="coach-feature-go">{t("Voir sa page")} <Icon name="arrowR" size={14} /></span>
      </span>
    </a>
  );
}

// Page d'accueil du site: pour les joueurs (les coachs ont leur propre page, /coach, envoyée directement)
export function Landing() {
  const [coaches, setCoaches] = useState(null);
  useEffect(() => { api("/public/coaches").then(setCoaches).catch(() => setCoaches([])); }, []);
  return (
    <Shell>
      <section className="land-hero">
        <span className="land-kicker">{t("Gratuit · tous niveaux")}</span>
        <h1>{t("Réservez votre séance de padel en quelques clics")}</h1>
        <p>{t("Débutant ou compétiteur, choisissez votre coach, le jour et l'heure : c'est réservé. Seul, à deux ou en groupe avec des joueurs de votre niveau.")}</p>
        <div className="land-cta">
          <a className="btnlink big" href="/coachs"><Icon name="users" size={18} /> {t("Découvrir nos coachs")}</a>
          <a className="btnlink big light" href="/inscription">{t("Créer mon compte joueur")}</a>
        </div>
        <a className="link light" href="/connexion">{t("J'ai déjà un compte")}</a>
      </section>

      <section className="land-steps">
        {[["users", t("Choisissez votre coach"), t("Sa photo, son club, sa vidéo et les avis des joueurs.")],
          ["calendar", t("Le jour et l'heure"), t("Seul, à deux ou en groupe : vous voyez ses créneaux libres.")],
          ["activity", t("Jouez et progressez"), t("Après chaque séance, les retours de votre coach et votre araignée de progression.")]].map(([i, title, d], k) => (
          <div key={title} className="land-step"><span className="land-step-n">{k + 1}</span><Icon name={i} size={20} /><b>{title}</b><span className="mut small-p">{d}</span></div>
        ))}
      </section>

      <section>
        <div className="row"><h2>{t("Nos coachs")}</h2><a className="link" href="/coachs">{t("Tout voir")}</a></div>
        {coaches === null ? <div className="skel" style={{ height: 160 }} /> : coaches.length === 0 ? <p className="mut">{t("Les premiers coachs arrivent bientôt.")}</p> : (
          <div className="coach-strip">{coaches.slice(0, 8).map((c) => <CoachCard key={c.id} c={c} />)}</div>
        )}
        {coaches?.length > 0 && <a className="btnlink sec" href="/coachs" style={{ display: "block", textAlign: "center", marginTop: 8 }}>{t("Voir tous les coachs et leurs avis")}</a>}
      </section>

      <section className="land-levels card">
        <b>{t("Quel que soit votre niveau")}</b>
        <span className="mut small-p">{t("De P25 à P1000 : pour les séances à plusieurs, vous jouez avec des joueurs de votre niveau.")}</span>
        <div className="land-level-row">{["P25", "P50", "P100", "P250", "P500", "P1000"].map((l) => <span key={l}>{l}</span>)}</div>
      </section>

      <section className="land-points">
        {[["trophy", t("Americanos"), t("Inscrivez-vous aux americanos organisés par vos coachs.")],
          ["target", t("Tournois FTT"), t("Les prochains tournois de la fédération et votre classement.")],
          ["bell", t("Rappels"), t("Confirmation et rappel avant chaque séance, sur votre téléphone.")]].map(([i, title, d]) => (
          <div key={title} className="card land-point"><Icon name={i} size={22} /><b>{title}</b><span className="mut small-p">{d}</span></div>
        ))}
      </section>

      <section className="land-final">
        <b>{t("Prêt à jouer ?")}</b>
        <a className="btnlink big" href="/inscription">{t("Créer mon compte joueur")}</a>
        <span className="small-p"><a className="link" href="/aide">{t("Voir les démos")}</a> · <a className="link" href="/faq">{t("Questions fréquentes")}</a></span>
      </section>
    </Shell>
  );
}

// Page pour les coachs (lien envoyé directement aux coachs, pas affiché sur l'accueil des joueurs)
export function CoachLanding() {
  return (
    <Shell>
      <section className="land-hero">
        <span className="land-kicker">{t("Pour les coachs · gratuit")}</span>
        <h1>{t("Remplissez vos créneaux, sans passer vos soirées sur WhatsApp")}</h1>
        <p>{t("Vos joueurs réservent seuls vos créneaux libres. Vous gérez planning, terrains, joueurs, prix et suivi au même endroit.")}</p>
        <div className="land-cta">
          <a className="btnlink big" href="/connexion#coach">{t("Créer mon espace coach")}</a>
        </div>
        <a className="link light" href="/connexion">{t("J'ai déjà un compte")}</a>
      </section>
      <section className="land-points">
        {[["calendar", t("Planning et terrains"), t("Vos séances, vos terrains réservés et vos absences, sur un seul calendrier.")],
          ["inbox", t("Réservations"), t("Les joueurs demandent, vous acceptez en un geste (ou automatiquement).")],
          ["users", t("Vos joueurs"), t("Fiches, niveaux, araignée de progression, retours de séance.")],
          ["wallet", t("Finances"), t("Crédits, paiements et impayés de chaque joueur, sans calcul.")],
          ["trophy", t("Americanos"), t("Inscriptions, lien à partager, tours et classement générés pour vous.")],
          ["star", t("Votre page publique"), t("Photo, vidéo et avis : les joueurs vous découvrent et réservent.")]].map(([i, title, d]) => (
          <div key={title} className="card land-point"><Icon name={i} size={22} /><b>{title}</b><span className="mut small-p">{d}</span></div>
        ))}
      </section>
      <section className="land-final">
        <a className="btnlink big" href="/connexion#coach">{t("Créer mon espace coach")}</a>
        <span className="small-p"><a className="link" href="/aide">{t("Voir les démos")}</a></span>
      </section>
    </Shell>
  );
}

// Annuaire des coachs
export function Coaches() {
  const [coaches, setCoaches] = useState(null);
  const [q, setQ] = useState("");
  useEffect(() => { api("/public/coaches").then(setCoaches).catch(() => setCoaches([])); }, []);
  const shown = (coaches ?? []).filter((c) => `${c.name} ${c.clubs.join(" ")}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Shell>
      <h1>{t("Nos coachs")}</h1>
      <p className="mut" style={{ marginTop: -6 }}>{t("Découvrez leur présentation et les avis des joueurs, puis réservez votre séance.")}</p>
      <div className="searchbox"><Icon name="search" size={16} /><input placeholder={t("Nom ou club…")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("Rechercher un coach")} /></div>
      {coaches === null && <div className="skel" style={{ height: 160 }} />}
      {coaches && !shown.length && <p className="mut">{t("Aucun coach trouvé.")}</p>}
      <div className="coach-grid">{shown.map((c) => <CoachCard key={c.id} c={c} />)}</div>
    </Shell>
  );
}

// Page publique d'un coach (lien à partager sur Instagram, WhatsApp…)
export function CoachPublic({ id }) {
  const [c, setC] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { api(`/public/coaches/${id}`).then(setC).catch((x) => setErr(x.message)); }, [id]);
  if (err) return <Shell><p className="err">{err}</p><a className="link" href="/coachs">{t("Voir les coachs")}</a></Shell>;
  if (!c) return <Shell><div className="skel" style={{ height: 200 }} /></Shell>;
  return (
    <Shell>
      <div className="coach-head">
        <CoachPhoto c={c} size={96} />
        <div>
          <h1>{c.name}</h1>
          {c.clubs.length > 0 && <p className="mut"><Icon name="pin" size={14} /> {c.clubs.join(", ")}</p>}
          {c.reviews_count > 0 && <RatingLine rating={c.rating} count={c.reviews_count} />}
        </div>
      </div>
      {c.bio && <p className="coach-bio">{c.bio}</p>}
      <CoachVideo c={c} />
      <div className="land-cta">
        <a className="btnlink big" href={c.join_path}>{t("Réserver avec {name}", { name: c.name.split(" ")[0] })}</a>
        {!getToken() && <a className="link" href="/connexion">{t("J'ai déjà un compte")}</a>}
      </div>
      {c.reviews.length > 0 && <><h2>{t("Avis des joueurs")}</h2><ReviewList reviews={c.reviews} /></>}
    </Shell>
  );
}

// Nouveau mot de passe (lien reçu par e-mail)
export function ResetPassword({ token }) {
  const [pw, setPw] = useState("");
  const [done, setDone] = useState(false);
  const [err, setErr] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setErr("");
    try { await api("/auth/password/reset", { method: "POST", body: { token, password: pw } }); setDone(true); } catch (x) { setErr(x.message); }
  };
  return (
    <div className="login-wrap">
      <form className="login card" onSubmit={submit}>
        <img className="logo" src="/logo.svg" alt="" width="54" height="54" />
        <h1>{t("Nouveau mot de passe")}</h1>
        {done ? (
          <><p>{t("C'est fait : votre mot de passe est changé.")}</p><a className="btnlink" href="/connexion">{t("Se connecter")}</a></>
        ) : (
          <>
            <label className="field"><span className="mut">{t("Nouveau mot de passe (6 caractères minimum)")}</span><input type="password" autoComplete="new-password" minLength={6} required value={pw} onChange={(e) => setPw(e.target.value)} /></label>
            {err && <div className="err" role="alert">{err}</div>}
            <button style={{ width: "100%" }}>{t("Enregistrer")}</button>
          </>
        )}
      </form>
    </div>
  );
}
