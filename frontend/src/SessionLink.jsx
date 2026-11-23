import { useEffect, useState } from "react";
import { api, dayLabel, getRole, getToken, hhmm, setNext, tnd } from "./api.js";
import Icon from "./Icon.jsx";
import { CategoryBadge, KIND } from "./ui.jsx";
import { t } from "./i18n.js";

const STATE = { complete: t("Cette séance est complète."), passee: t("Cette séance est déjà passée."), annulee: t("Cette séance a été annulée.") };

// Lien d'invitation d'une séance (/seance/<jeton>), envoyé par le coach: le joueur voit la séance et demande à la
// rejoindre (demande normale, que le coach accepte). Visiteur: se connecter ou créer son compte, puis retour ici.
export default function SessionLink({ token }) {
  const role = getToken() ? getRole() : null;
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(""); // lien invalide
  const [bookErr, setBookErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null); // réponse de POST /me/book
  useEffect(() => {
    const url = role === "player" ? `/me/session-link/${token}` : `/public/session-link/${token}`;
    api(url).then(setInfo).catch((x) => setError(x.message));
  }, [token]);

  const go = (to) => { setNext(location.pathname); location.href = to; };
  async function book() {
    setBusy(true);
    setBookErr("");
    try {
      setDone(await api("/me/book", { method: "POST", body: { session_id: info.session_id } }));
    } catch (x) {
      setBookErr(x.message);
    }
    setBusy(false);
  }

  if (!info) return <div className="login-wrap"><div className="login card">{error ? <div className="err" role="alert">{error}</div> : <div className="skel" style={{ height: 180 }} />}</div></div>;
  const k = KIND[info.kind];
  const open = info.state === "ouverte";
  return (
    <div className="login-wrap">
      <div className="login card">
        <img className="logo" src="/logo.svg" alt="" width="54" height="54" />
        {done ? (
          <>
            <h1>{t(done.status === "en_attente" ? "Demande envoyée" : "C'est réservé !")}</h1>
            <p>{done.status === "en_attente" ? t("{name} va regarder votre demande : vous serez prévenu dès qu'il l'accepte.", { name: info.coach_name }) : t("La séance apparaît dans « Mes séances ».")}</p>
            <button style={{ width: "100%" }} onClick={() => (location.href = "/")}><Icon name="home" size={15} /> {t("Ouvrir mon espace")}</button>
          </>
        ) : (
          <>
            <h1>{t("Une séance pour vous")}</h1>
            <p className="mut">{t("{name} vous invite à rejoindre cette séance de padel.", { name: info.coach_name })}</p>
            <div className="card" style={{ background: "var(--soft)", boxShadow: "none" }}>
              <b className="cap1">{dayLabel(info.start)} · {hhmm(info.start)}</b>
              <div className="mut small-p">{k?.label} · {info.duration_min} min · {t("avec {name}", { name: info.coach_name })}</div>
              {info.club && <div className="where" style={{ marginTop: 4 }}><Icon name="pin" size={12} /> {info.club}</div>}
              {info.level && <div className="small-p" style={{ marginTop: 4 }}>{t("Niveau visé : {level}", { level: info.level })}</div>}
              {info.players.length > 0 && (
                <div className="small-p" style={{ marginTop: 6 }}>{t("Déjà inscrits :")} {info.players.map((p, i) => <span key={i} className="ptag" style={{ marginRight: 8 }}>{p.first_name} <CategoryBadge category={p.category} /></span>)}</div>
              )}
              {open && <div className="small-p" style={{ marginTop: 6 }}><Icon name="users" size={12} /> {t(info.spots_left > 1 ? "{n} places libres" : "{n} place libre", { n: info.spots_left })}</div>}
              {role === "player" && open && <div className="small-p" style={{ marginTop: 6 }}>{t("Prix pour vous :")} <b>{tnd(info.price_millimes)}</b></div>}
            </div>
            {!open && <div className="note" role="status" style={{ marginTop: 10 }}><Icon name="alert" size={14} /> {STATE[info.state]}</div>}
            {open && role === "player" && (info.already_in
              ? <div className="note ok" role="status" style={{ marginTop: 10 }}><Icon name="checkCircle" size={14} /> {t("Vous participez déjà à cette séance.")}</div>
              : <button style={{ width: "100%", marginTop: 10 }} disabled={busy} onClick={book}><Icon name="check" size={16} /> {t(busy ? "Envoi…" : "Demander à rejoindre")}</button>)}
            {open && !role && (
              <>
                <p className="small-p" style={{ marginTop: 10 }}>{t("Connectez-vous ou créez votre compte joueur pour demander à rejoindre : vous reviendrez ici ensuite.")}</p>
                <button style={{ width: "100%" }} onClick={() => go("/connexion")}>{t("Se connecter")}</button>
                <button className="sec" style={{ width: "100%", marginTop: 6 }} onClick={() => go("/inscription")}>{t("Créer mon compte")}</button>
              </>
            )}
            {role === "coach" && <p className="mut small-p" style={{ marginTop: 10 }}>{t("Vous êtes connecté en tant que coach : ce lien est à envoyer à un joueur.")}</p>}
            {bookErr && <div className="err" role="alert" style={{ marginTop: 8 }}>{bookErr}</div>}
            {role === "player" && <button className="link center" style={{ display: "block", width: "100%", marginTop: 10 }} onClick={() => (location.href = "/")}>{t("Retour à mon espace")}</button>}
          </>
        )}
      </div>
    </div>
  );
}
