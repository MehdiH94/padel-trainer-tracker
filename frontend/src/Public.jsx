// Pages publiques (sans connexion): page d'accueil du site, annuaire des coachs, page d'un coach, nouveau mot de passe.
import { useEffect, useState } from "react";
import { api, getToken, linkPath, rememberCoach, toDate, viaCoach } from "./api.js";
import { BackButton } from "./Back.jsx";
import Icon from "./Icon.jsx";
import { confirmDialog, Modal, toast, toastError } from "./feedback.jsx";
import { PageLinks } from "./Pages.jsx";
import { GoogleButton, GoogleProfile } from "./GoogleSignIn.jsx";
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

// « Signaler » un avis abusif: les administrateurs sont prévenus par e-mail (exigé pour le contenu des utilisateurs)
async function reportReview(id) {
  if (!(await confirmDialog({ title: t("Signaler cet avis ?"), message: t("Un administrateur le relira et le supprimera s'il est abusif."), confirm: t("Signaler") }))) return;
  try { await api(`/public/reviews/${id}/report`, { method: "POST", body: {} }); toast(t("Merci : l'avis a été signalé.")); } catch (x) { toastError(x); }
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
          {" · "}<button type="button" className="link small-p" onClick={() => reportReview(r.id)}>{t("Signaler")}</button>
        </div>
      ))}
    </div>
  );
}

// home = page d'accueil du site: pas de bouton retour
export function Shell({ children, home }) {
  return (
    <div className="page-wrap">
      <div className="page">
        <div className="page-top">
          <a href="/" className="page-brand"><img src="/logo.svg" alt="" width="28" height="28" /> Padel Boost</a>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <LangSwitch compact />
            {getToken() ? <a className="btnlink small" href="/">{t("Mon espace")}</a> : (
              <>
                <a className="top-login" href="/connexion">{t("Se connecter")}</a>
                <a className="btnlink small" href="/inscription">{t("Créer un compte")}</a>
              </>
            )}
          </span>
        </div>
        {!home && <BackButton />}
        {children}
        <PageLinks />
      </div>
    </div>
  );
}

// Réserver demande un compte: Google, e-mail, ou se connecter. Après, retour sur Réserver (setNext fait par l'appelant).
export function AccountAsk({ onClose, onGoogle, coachToken }) {
  const [err, setErr] = useState("");
  return (
    <Modal onClose={onClose} label={t("Créez votre compte pour réserver")}>
      <b className="sheet-title">{t("Encore une étape pour réserver")}</b>
      <p className="mut small-p">{t("Connectez-vous ou créez votre compte (gratuit, en quelques secondes) : vous revenez ensuite sur votre créneau.")}</p>
      <GoogleButton coachToken={coachToken} onProfile={(d) => { onClose(); onGoogle(d); }} onError={setErr} />
      {err && <div className="err" role="alert">{err}</div>}
      <a className="btnlink big" style={{ marginTop: 8 }} href={(coachToken || viaCoach()) ? linkPath(coachToken || viaCoach()) : "/inscription"}>{t("Créer mon compte avec mon e-mail")}</a>
      <a className="btnlink big sec" style={{ marginTop: 8 }} href="/connexion">{t("Se connecter")}</a>
    </Modal>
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
  if (/^\/videos\/[a-z0-9-]+\.mp4$/.test(c.video_url)) { // vidéo hébergée sur le site: lecteur dans la page
    return (
      <div className="coach-video file">
        <video src={c.video_url} controls playsInline preload="metadata" aria-label={t("Présentation de {name}", { name: c.name })} />
      </div>
    );
  }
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

// Page d'accueil du site: pour les joueurs, simple. Le bouton principal ouvre Réserver sans compte (/reserver);
// le compte n'est demandé qu'au moment de réserver (« Se connecter » / « Créer un compte » restent en haut à droite)
// (les coachs ont leur propre page, /coach, envoyée directement)
export function Landing() {
  const [coaches, setCoaches] = useState(null);
  useEffect(() => { api("/public/coaches").then(setCoaches).catch(() => setCoaches([])); }, []);
  return (
    <Shell home>
      <section className="land-hero">
        <h1>{t("Réservez votre séance de padel en quelques clics")}</h1>
        <p>{t("Choisissez votre coach et l'heure : c'est réservé.")}</p>
        <ul className="land-ticks">
          {[t("Gratuit"), t("Tous niveaux"), t("Seul, à deux ou en groupe")].map((x) => <li key={x}><Icon name="check" size={15} /> {x}</li>)}
        </ul>
        <div className="land-cta">
          <a className="btnlink big land-go" href="/reserver"><Icon name="calendar" size={18} /> {t("Réservez votre prochain entraînement")}</a>
        </div>
      </section>

      {coaches?.length > 0 && (
        <section className="land-coaches">
          <div className="row"><h2>{t("Nos coachs")}</h2><a className="link" href="/coachs">{t("Tout voir")}</a></div>
          <div className="coach-faces">
            {coaches.slice(0, 10).map((c) => (
              <a key={c.id} className="coach-face" href={`/coachs/${c.id}`}>
                <CoachPhoto c={c} size={64} />
                <b>{c.name.split(" ")[0]}</b>
                {c.clubs[0] && <span className="mut">{c.clubs[0]}</span>}
              </a>
            ))}
          </div>
        </section>
      )}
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

// Aperçu sans compte, simple: pour chaque jour, les plages où le coach est disponible (« de 9 h 30 à 12 h ») et le
// prix le plus bas par joueur. Le détail (formule, heure exacte) se voit dans Réserver, avec un compte: toucher une
// plage prépare Réserver sur ce coach, ce jour et cette heure (filtres « book-filters », comme l'écran Réserver).
const tnd0 = (m) => `${Math.round(m / 1000)} TND`;

function CoachSlots({ c }) {
  const [data, setData] = useState(null);
  const [day, setDay] = useState(null);
  useEffect(() => { api(`/public/coaches/${c.id}/slots`).then((d) => { setData(d); setDay(d.days[0]?.day ?? null); }).catch(() => setData({ days: [] })); }, [c.id]);
  if (!data) return <div className="skel" style={{ height: 120, margin: "12px 0" }} />;
  if (!data.days.length) return null;
  const cur = data.days.find((d) => d.day === day) ?? data.days[0];
  const hm = (iso) => {
    const x = toDate(iso).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Tunis" });
    return isEn ? x : x.replace(":", " h ").replace(" h 00", " h").replace(/^0/, "");
  };
  const book = (w) => {
    const h = +toDate(w.start).toLocaleString("en-GB", { timeZone: "Africa/Tunis", hour: "2-digit", hour12: false });
    try { sessionStorage.setItem("book-filters", JSON.stringify({ coachIds: [c.id], places: [], day: cur.day, period: "", hour: String(h) })); } catch { /* stockage indisponible */ }
    location.href = getToken() ? "/#/book" : "/reserver"; // visiteur: Réserver sans compte, le compte au moment de réserver
  };
  return (
    <section className="coach-slots">
      <h2>{t("Ses disponibilités")}</h2>
      <div className="slot-days">
        {data.days.map((d) => {
          const dt = new Date(d.day + "T12:00:00Z");
          return (
            <button key={d.day} type="button" className={"slot-day" + (d.day === cur.day ? " on" : "")} onClick={() => setDay(d.day)}>
              <span>{dt.toLocaleDateString(LOCALE, { weekday: "short", timeZone: "UTC" })}</span><b>{dt.getUTCDate()}</b>
            </button>
          );
        })}
      </div>
      <div className="slot-windows">
        {cur.windows.map((w) => (
          <button key={w.start} type="button" className="slot-window" onClick={() => book(w)}>
            <span>{t("De {a} à {b}", { a: hm(w.start), b: hm(w.end) })}</span>
            <Icon name="chevR" size={16} />
          </button>
        ))}
        <p className="slot-price">{t("dès {price}", { price: tnd0(cur.price_from) })}{t(" / joueur")}</p>
      </div>
    </section>
  );
}

// Page publique d'un coach (lien à partager sur Instagram, WhatsApp…)
export function CoachPublic({ id }) {
  const [c, setC] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { api(`/public/coaches/${id}`).then((x) => { setC(x); rememberCoach(x.join_path?.split("/")[2]); }).catch((x) => setErr(x.message)); }, [id]);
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
      <CoachSlots c={c} />
      <div className="land-cta">
        <button className="btnlink big" onClick={() => { try { sessionStorage.setItem("book-filters", JSON.stringify({ coachIds: [c.id], places: [] })); } catch { /* stockage indisponible */ } location.href = getToken() ? "/#/book" : "/reserver"; }}>
          {t("Réserver avec {name}", { name: c.name.split(" ")[0] })}</button>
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
