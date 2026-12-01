// Americano côté joueur: ceux de ses coachs dans « Quoi de neuf » (demander sa place, le coach confirme),
// et la page du lien partagé par un coach (/americano/<jeton>: rejoindre directement, compte créé d'abord au besoin).
import { useEffect, useState } from "react";
import { Matches, Ranking } from "./Americano.jsx";
import { api, enterPlayerMode, getRole, getToken, setNext, tnd, toDate } from "./api.js";
import { QuickFields } from "./PlayerSetup.jsx";
import Icon from "./Icon.jsx";
import { FeedbackHost, Modal, toast, toastError } from "./feedback.jsx";
import { t, tErr, LOCALE } from "./i18n.js";
import LangSwitch from "./LangSwitch.jsx";

const TZ = "Africa/Tunis";
const fmtWhen = (iso) => iso ? toDate(iso).toLocaleString(LOCALE, { timeZone: TZ, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : t("Date à préciser");
const short = (iso) => iso ? toDate(iso).toLocaleString(LOCALE, { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : t("Date à préciser");
const FORMAT = { hommes: "Hommes", femmes: "Femmes", mixte: "Mixte" };
// « Mixte · Équipes fixes »: format de l'americano quand il n'est pas libre / partenaires tournants
const formatLabel = (a) => [FORMAT[a.gender_format] && t(FORMAT[a.gender_format]), a.team_mode === "fixe" && t("Équipes fixes")].filter(Boolean).join(" · ");
const dur = (m) => (m % 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}` : `${m / 60}h`);

function Facts({ a }) {
  return (
    <div className="am-facts">
      <span className="cap1"><Icon name="calendar" size={14} /> {fmtWhen(a.start)} · {dur(a.minutes)}</span>
      {a.club && <span><Icon name="pin" size={14} /> {a.club}</span>}
      <span><Icon name="target" size={14} /> {a.level}</span>
      {formatLabel(a) && <span><Icon name="users" size={14} /> {formatLabel(a)}</span>}
      <span><Icon name="users" size={14} /> {t("{n} / {max} inscrits", { n: a.count, max: a.max_players })}{" · "}{a.confirmed ? t("confirmé") : t("confirmé dès {n}", { n: a.min_players })}</span>
    </div>
  );
}

// « Quoi de neuf »: les americanos de mes coachs
export function AmericanoNews() {
  const [list, setList] = useState([]);
  const [live, setLive] = useState(null); // tournoi lancé ouvert en lecture seule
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
  return <>{live && <LiveAmericano a={live} onClose={() => setLive(null)} />}{list.map((a) => a.launched ? (
    <div key={a.id} className="feed t-am">
      <span className="feed-ico"><Icon name="trophy" size={18} /></span>
      <div className="feed-body">
        <div className="feed-head"><b>{a.name}</b><span className="am-badge live">{t("En cours")}</span></div>
        <span className="mut small-p">{a.kind === "match" ? t("Match organisé") : t("Americano")} · {a.coach.name}{a.club ? ` · ${a.club}` : ""}</span>
        <button className="small" style={{ marginTop: 8 }} onClick={() => setLive(a)}><Icon name="ball" size={14} /> {t("Mes matchs et le classement")}</button>
      </div>
    </div>
  ) : (
    <div key={a.id} className="feed t-am">
      <span className="feed-ico"><Icon name="trophy" size={18} /></span>
      <div className="feed-body">
        <div className="feed-head"><b>{a.name}</b>{a.my_status === "confirme" && <span className="am-badge done"><Icon name="check" size={12} /> {t("Inscrit")}</span>}</div>
        <span className="mut small-p">{a.kind === "match" ? t("Match organisé") : t("Americano")} · {a.coach.name}{a.kind === "match" && a.price_millimes ? ` · ${tnd(a.price_millimes)}` : ""}</span>
        <div className="feed-chips">
          <span className="cap1"><Icon name="calendar" size={12} /> {short(a.start)}</span>
          {a.club && <span><Icon name="pin" size={12} /> {a.club}</span>}
          <span><Icon name="target" size={12} /> {a.level_min ? a.level : t("Libre")}</span>
          {formatLabel(a) && <span><Icon name="users" size={12} /> {formatLabel(a)}</span>}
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
  ))}</>;
}

const nameIn = (d, id) => (d.players.find((p) => p.id === id) || { name: "?" }).name;

// Mon prochain match: tour, terrain, partenaire, adversaires (ou au repos)
function NextMatch({ d, me }) {
  for (let ri = 0; ri < d.rounds.length; ri++) {
    const r = d.rounds[ri];
    if (r.matches.every((m) => m.sa != null)) continue; // tour terminé
    const m = r.matches.find((x) => [...x.a, ...x.b].some((id) => me.includes(id)));
    if (m && m.sa != null) continue; // mon match de ce tour est déjà joué
    if (!m) return <div className="card am-next"><b>{t("Tour {n}", { n: ri + 1 })}</b><span>{t("Vous êtes au repos pendant ce tour.")}</span></div>;
    const mineA = m.a.some((id) => me.includes(id));
    const [mate] = (mineA ? m.a : m.b).filter((id) => !me.includes(id));
    const vs = mineA ? m.b : m.a;
    return (
      <div className="card am-next">
        <span className="pill">{t("Mon prochain match")}</span>
        <b>{t("Tour {n}", { n: ri + 1 })} · {t("Terrain {n}", { n: m.court })}</b>
        <span>{t("Avec {name}", { name: nameIn(d, mate) })}</span>
        <span>{t("Contre {a} et {b}", { a: nameIn(d, vs[0]), b: nameIn(d, vs[1]) })}</span>
      </div>
    );
  }
  return <div className="card am-next"><b>{t("Tous vos matchs sont joués.")}</b><span>{t("Regardez le classement !")}</span></div>;
}

// Tournoi lancé, en lecture seule pour le joueur: son prochain match, tous les matchs, le classement (mis à jour)
function LiveAmericano({ a, onClose }) {
  const [v, setV] = useState(null);
  const [tab, setTab] = useState("matches");
  useEffect(() => {
    const load = () => api(`/me/americanos/${a.id}/live`).then(setV).catch(() => {});
    load();
    const it = setInterval(load, 20000); // scores saisis par le coach: mis à jour toutes les 20 s
    return () => clearInterval(it);
  }, [a.id]);
  const d = v?.data;
  return (
    <Modal onClose={onClose} label={a.name}>
      <div className="row"><b className="sheet-title">{a.name}</b><button className="iconbtn sec small" aria-label={t("Fermer")} onClick={onClose}><Icon name="x" size={16} /></button></div>
      {!v ? <div className="skel" style={{ height: 160 }} /> : !d ? <p className="mut">{t("Le coach n'a pas encore lancé le tournoi.")}</p> : (
        <div className="am-live-view">
          <NextMatch d={d} me={v.me} />
          <div className="seg" role="tablist" style={{ margin: "10px 0" }}>
            <button role="tab" aria-selected={tab === "matches"} className={tab === "matches" ? "on" : ""} onClick={() => setTab("matches")}><Icon name="ball" size={15} /> {t("Matchs")}</button>
            <button role="tab" aria-selected={tab === "ranking"} className={tab === "ranking" ? "on" : ""} onClick={() => setTab("ranking")}><Icon name="trophy" size={15} /> {t("Classement")}</button>
          </div>
          {tab === "matches" ? <Matches t={d} me={v.me} autoScroll={false} /> : <Ranking t={d} me={v.me} readOnly />}
        </div>
      )}
    </Modal>
  );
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
                <span className="pill">{a.kind === "match" ? t("Match organisé") : t("Americano")}</span>
                <h1>{a.name}</h1>
                <p>{a.kind === "match" ? t("Organisé par {name}. Prix : {price} par joueur, à régler sur place.", { name: a.coach.name, price: tnd(a.price_millimes) }) : a.team_mode === "fixe"
                  ? t("Organisé par {name}. Équipes fixes : vous jouez avec le même partenaire tout le tournoi, classement par équipe.", { name: a.coach.name })
                  : t("Organisé par {name}. Les partenaires changent à chaque tour, chacun additionne ses points.", { name: a.coach.name })}
                  {a.gender_format === "mixte" && ` ${t("Format mixte : chaque équipe est un homme et une femme.")}`}</p>
              </div>
              <Icon name="trophy" size={44} />
            </section>
            <div className="card"><Facts a={a} />
              {a.players?.length > 0 && <p className="mut small-p" style={{ margin: "8px 0 0" }}>{t("Déjà inscrits : {names}", { names: a.players.join(", ") })}</p>}
            </div>
            {mine ? (
              <div className="note ok" role="status"><Icon name="checkCircle" size={16} /> {t("C'est bon, vous êtes inscrit. {name} vous retrouvera dans ses joueurs.", { name: a.coach.name.split(" ")[0] })} <a className="link" href="/">{t("Ouvrir mon espace")}</a></div>
            ) : ended ? <p className="note">{a.cancelled ? t(a.kind === "match" ? "Ce match a été annulé." : "Cet americano a été annulé.") : t(a.kind === "match" ? "Le match a déjà commencé." : "Le tournoi a déjà commencé.")}</p>
              : full ? <p className="note">{t(a.kind === "match" ? "Ce match est complet." : "Cet americano est complet.")}</p>
                : player ? (
                  <button className="am-cta" disabled={busy} onClick={join}><Icon name="userPlus" size={18} /> {t(a.kind === "match" ? "Rejoindre le match" : "Rejoindre l'americano")}</button>
                ) : logged ? (
                  <CoachJoin />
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

// Coach connecté qui ouvre le lien d'un americano: il passe en mode joueur (même compte) et revient ici pour s'inscrire
function CoachJoin() {
  const [info, setInfo] = useState(null);
  const [f, setF] = useState({ gender: "M", category: "P100-" });
  const [busy, setBusy] = useState(false);
  useEffect(() => { api("/auth/player-mode").then(setInfo).catch(() => setInfo({ exists: false })); }, []);
  const go = async () => {
    setBusy(true);
    try {
      const r = await api("/auth/player-mode", { method: "POST", body: info?.exists ? {} : f });
      setNext(location.pathname); // retour sur ce lien, en mode joueur
      enterPlayerMode(r);
    } catch (x) { toastError(x); setBusy(false); }
  };
  return (
    <div className="card">
      <p className="small-p">{t("Vous êtes connecté en mode coach. Pour jouer cet americano, passez en mode joueur (même compte) : vous revenez ici pour vous inscrire.")}</p>
      {info && !info.exists && <QuickFields f={f} setF={setF} />}
      <button className="am-cta" disabled={!info || busy} onClick={go}><Icon name="user" size={18} /> {t("Passer en mode joueur et rejoindre")}</button>
    </div>
  );
}
