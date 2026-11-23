// Americano côté joueur: ceux de ses coachs dans « Quoi de neuf » (demander sa place, le coach confirme),
// et la page du lien partagé par un coach (/americano/<jeton>: rejoindre directement, compte créé d'abord au besoin).
import { useEffect, useState } from "react";
import { api, getRole, getToken, setNext, toDate } from "./api.js";
import Icon from "./Icon.jsx";
import { FeedbackHost, toast, toastError } from "./feedback.jsx";
import { t, tErr, LOCALE } from "./i18n.js";
import LangSwitch from "./LangSwitch.jsx";

const TZ = "Africa/Tunis";
const fmtWhen = (iso) => iso ? toDate(iso).toLocaleString(LOCALE, { timeZone: TZ, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : t("Date à préciser");
const short = (iso) => iso ? toDate(iso).toLocaleString(LOCALE, { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : t("Date à préciser");
const dur = (m) => (m % 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}` : `${m / 60}h`);

function Facts({ a }) {
  return (
    <div className="am-facts">
      <span className="cap1"><Icon name="calendar" size={14} /> {fmtWhen(a.start)} · {dur(a.minutes)}</span>
      {a.club && <span><Icon name="pin" size={14} /> {a.club}</span>}
      <span><Icon name="target" size={14} /> {a.level}</span>
      <span><Icon name="users" size={14} /> {t("{n} / {max} inscrits", { n: a.count, max: a.max_players })}{" · "}{a.confirmed ? t("confirmé") : t("confirmé dès {n}", { n: a.min_players })}</span>
    </div>
  );
}

// « Quoi de neuf »: les americanos de mes coachs
export function AmericanoNews() {
  const [list, setList] = useState([]);
  const load = () => api("/me/americanos").then(setList).catch(() => {});
  useEffect(() => { load(); }, []);
  const act = async (a, method) => {
    try {
      const r = await api(method === "DELETE" ? `/me/americanos/${a.id}/entry` : `/me/americanos/${a.id}/request`, { method });
      toast(method === "DELETE" ? t("C'est noté : vous ne participez plus") : r.status === "confirme" ? t("Vous êtes inscrit") : t("Demande envoyée : le coach vous confirme votre place"));
      load();
    } catch (x) { toastError(x); }
  };
  if (!list.length) return null;
  return list.map((a) => (
    <div key={a.id} className="feed t-am">
      <span className="feed-ico"><Icon name="trophy" size={18} /></span>
      <div className="feed-body">
        <div className="feed-head"><b>{a.name}</b>{a.my_status === "confirme" && <span className="am-badge done"><Icon name="check" size={12} /> {t("Inscrit")}</span>}</div>
        <span className="mut small-p">{t("Americano")} · {a.coach.name}</span>
        <div className="feed-chips">
          <span className="cap1"><Icon name="calendar" size={12} /> {short(a.start)}</span>
          {a.club && <span><Icon name="pin" size={12} /> {a.club}</span>}
          <span><Icon name="target" size={12} /> {a.level_min ? a.level : t("Libre")}</span>
        </div>
        <div className="feed-meter" aria-label={t("{n} inscrits sur {max}", { n: a.count, max: a.max_players })}><span style={{ width: `${Math.min(100, Math.round(100 * a.count / a.max_players))}%` }} /><small>{a.count}/{a.max_players}</small></div>
        {!a.my_status ? (
          <button className="small" disabled={a.count >= a.max_players} onClick={() => act(a, "POST")}>{a.count >= a.max_players ? t("Complet") : <><Icon name="send" size={14} /> {t("Demander ma place")}</>}</button>
        ) : a.my_status === "refuse" ? <span className="mut small-p">{t("Pas de place cette fois-ci.")}</span> : (
          <div className="feed-foot">
            <span className={a.my_status === "demande" ? "mut small-p" : "small-p am-ok"}>{a.my_status === "demande" ? t("En attente du coach") : t("Place validée")}</span>
            <button className="link small-p" onClick={() => act(a, "DELETE")}>{a.my_status === "demande" ? t("Annuler") : t("Me retirer")}</button>
          </div>
        )}
      </div>
    </div>
  ));
}

// Page du lien partagé par le coach
export function AmericanoLink({ token }) {
  const logged = !!getToken();
  const player = logged && getRole() === "player";
  const [a, setA] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    api(player ? `/me/americano/${token}` : `/public/americano/${token}`).then(setA).catch((x) => setErr(tErr(x.message)));
  }, [token]);
  const join = async () => {
    setBusy(true);
    try { await api(`/me/americano/${token}/join`, { method: "POST" }); setDone(true); toast(t("Vous êtes inscrit !")); } catch (x) { toastError(x); }
    setBusy(false);
  };
  const away = (href) => { setNext(location.pathname); location.href = href; };
  const ended = a && (a.cancelled || a.launched);
  const full = a && a.count >= a.max_players;
  const mine = done || a?.my_status === "confirme";
  return (
    <div className="page-wrap">
      <div className="page">
        <div className="page-top">
          <a href="/" className="page-brand"><img src="/logo.svg" alt="" width="28" height="28" /> Padel Boost</a>
          <span className="row g10">{logged && <a className="btnlink small" href="/">{t("Mon espace")}</a>}<LangSwitch compact /></span>
        </div>
        {err && <p className="err">{err}</p>}
        {!a && !err && <div className="skel" style={{ height: 220 }} />}
        {a && (
          <>
            <section className="hero am-hero">
              <div>
                <span className="pill">{t("Americano")}</span>
                <h1>{a.name}</h1>
                <p>{t("Organisé par {name}. Les partenaires changent à chaque tour, chacun additionne ses points.", { name: a.coach.name })}</p>
              </div>
              <Icon name="trophy" size={44} />
            </section>
            <div className="card"><Facts a={a} />
              {a.players?.length > 0 && <p className="mut small-p" style={{ margin: "8px 0 0" }}>{t("Déjà inscrits : {names}", { names: a.players.join(", ") })}</p>}
            </div>
            {mine ? (
              <div className="note ok" role="status"><Icon name="checkCircle" size={16} /> {t("C'est bon, vous êtes inscrit. {name} vous retrouvera dans ses joueurs.", { name: a.coach.name.split(" ")[0] })} <a className="link" href="/">{t("Ouvrir mon espace")}</a></div>
            ) : ended ? <p className="note">{a.cancelled ? t("Cet americano a été annulé.") : t("Le tournoi a déjà commencé.")}</p>
              : full ? <p className="note">{t("Cet americano est complet.")}</p>
                : player ? (
                  <button className="am-cta" disabled={busy} onClick={join}><Icon name="userPlus" size={18} /> {t("Rejoindre l'americano")}</button>
                ) : logged ? (
                  <p className="mut">{t("Vous êtes connecté avec un compte coach : ouvrez ce lien depuis un compte joueur pour vous inscrire.")}</p>
                ) : (
                  <div className="land-cta">
                    <button className="am-cta" onClick={() => away(a.signup_path)}><Icon name="userPlus" size={18} /> {t("Créer mon compte et rejoindre")}</button>
                    <button className="sec am-cta" onClick={() => away("/connexion")}>{t("J'ai déjà un compte : me connecter")}</button>
                  </div>
                )}
          </>
        )}
      </div>
      <FeedbackHost />
    </div>
  );
}
