// Fédération tunisienne de padel (fttlp.com) dans « Quoi de neuf »: prochain match dans un tournoi en cours ou
// imminent (score en direct pendant le match), dernier résultat, pour le coach les matchs de ses joueurs, tournois FTT à faire glisser (joueur: ceux de son niveau), classement par n° de licence et son évolution (▲ / ▼ / =).
// Joueur: GET / PUT /me/ftt; coach: GET / PUT /coach/ftt (même carte). Données gardées par le serveur.
import { useEffect, useState } from "react";
import { api, dayLabel, hhmm, peek } from "./api.js";
import Icon from "./Icon.jsx";
import { Modal, toast, toastError } from "./feedback.jsx";
import { t, LOCALE } from "./i18n.js";

const day = (iso) => new Date(iso + "T12:00:00").toLocaleDateString(LOCALE, { day: "numeric", month: "short" });
const range = (x) => (x.start === x.end ? t("Le {day}", { day: day(x.start) }) : t("Du {start} au {end}", { start: day(x.start), end: day(x.end) }));
// heure du match (heure de Tunis, UTC+1 sans heure d'été)
export const matchStart = (m) => `${m.date}T${m.time}:00+01:00`;
export const courtNo = (c) => (c || "").match(/\d+/)?.[0] ?? c;

// Prochain match (ou inscription sans match programmé)
// « Omar Ben Mansour » -> « O. Ben Mansour »; « 39ème Etape FTT - Spiga Padel Cup » -> « Spiga Padel Cup »
const shortName = (n) => { const [f, ...r] = (n || "").split(" "); return r.length ? `${f[0]}. ${r.join(" ")}` : n; };
const shortTournament = (n) => (n || "").replace(/^.*?\bFTT\s*[-–]\s*/i, "");
const shortLabel = (l) => (l || "").replace(" · Qualifications", " · qualifs").replace(" · Tableau final", "");

// Score « 6-1 3-5 » (jeux du joueur d'abord)
export const score = (sets) => (sets ?? []).map(([a, b]) => `${a}-${b}`).join(" ");

export function NextMatch({ m }) {
  if (!m) return null;
  const vs = (m.opponents ?? []).map(shortName).join(" & ");
  const winner = m.winner_of?.length === 2 ? m.winner_of.map((x) => x.map(shortName).join(" & ")) : null;
  return (
    <a className={"ftt-match" + (m.live ? " live" : "")} href={m.live?.url || m.url} target="_blank" rel="noopener noreferrer">
      <span className="ftt-match-ico"><Icon name="trophy" size={18} /></span>
      <span className="ftt-match-body">
        <small>{m.live ? t("En direct") : t("Prochain match")} · {shortTournament(m.tournament)}</small>
        {m.live ? <b>{score(m.live.sets) || t("Match en cours")} · {t("Court {n}", { n: courtNo(m.court) })}</b>
          : m.date ? <b className="cap1">{t("{day} à {time}", { day: dayLabel(matchStart(m)), time: hhmm(matchStart(m)) })} · {t("Court {n}", { n: courtNo(m.court) })}</b>
          : <b>{t("Horaire à venir")}</b>}
        {vs ? <span>{t("Contre {names}", { names: vs })}</span> : winner ? <span>{t("Contre le gagnant de {a} / {b}", { a: winner[0], b: winner[1] })}</span> : null}
        <span className="mut">{[shortLabel(m.label), m.partner && t("avec {name}", { name: shortName(m.partner) })].filter(Boolean).join(" · ")}</span>
      </span>
      <Icon name="link" size={14} />
    </a>
  );
}

// Dernier match joué (2 jours): victoire ou défaite, score, adversaires
export function LastResult({ r }) {
  if (!r) return null;
  const vs = (r.opponents ?? []).map(shortName).join(" & ");
  const res = r.won ? (r.walkover ? t("Victoire par forfait") : t("Victoire {score}", { score: score(r.sets) }))
    : r.walkover ? t("Défaite par forfait") : t("Défaite {score}", { score: score(r.sets) });
  return (
    <a className={"ftt-result " + (r.won ? "won" : "lost")} href={r.url} target="_blank" rel="noopener noreferrer">
      <span className="ftt-match-body">
        <small>{t("Dernier match")} · {shortTournament(r.tournament)}</small>
        <b>{res}</b>
        {vs && <span>{t("Contre {names}", { names: vs })}</span>}
        <span className="mut">{[r.label, r.round, r.partner && t("avec {name}", { name: shortName(r.partner) })].filter(Boolean).join(" · ")}</span>
      </span>
      <Icon name="link" size={14} />
    </a>
  );
}

// Coach: « Matchs de mes joueurs », menu déroulant; chaque joueur s'ouvre sur son match (ou son dernier résultat).
// Un résultat se retire d'une croix (mémorisé sur l'appareil); sinon il disparaît seul au bout de 2 jours.
const DISMISS_KEY = "ftt-results-dismissed";
const resultKey = (x) => x.last_result && `${x.player_id}:${x.last_result.slug}:${x.last_result.date}:${x.last_result.round}`;
const dismissed = () => { try { return JSON.parse(localStorage.getItem(DISMISS_KEY) || "[]"); } catch { return []; } };

function PlayersMatches() {
  const [list, setList] = useState(() => peek("/coach/ftt/players") ?? null);
  const [open, setOpen] = useState(null);
  const [hidden, setHidden] = useState(dismissed);
  useEffect(() => { api("/coach/ftt/players").then(setList).catch(() => {}); }, []);
  const hide = (x) => {
    const next = [...hidden.filter((k) => k !== resultKey(x)), resultKey(x)].slice(-100);
    setHidden(next);
    try { localStorage.setItem(DISMISS_KEY, JSON.stringify(next)); } catch { /* stockage indisponible */ }
  };
  // résultat retiré: plus montré; joueur sans prochain match: plus listé
  const rows = (list ?? []).map((x) => (hidden.includes(resultKey(x)) ? { ...x, last_result: null } : x)).filter((x) => x.next_match || x.last_result);
  if (!rows.length) return null;
  const line = (x) => {
    const m = x.next_match, r = x.last_result;
    if (m?.live) return t("En direct") + (score(m.live.sets) ? ` · ${score(m.live.sets)}` : "");
    if (m?.date) return `${dayLabel(matchStart(m))} · ${hhmm(matchStart(m))} · ${t("Court {n}", { n: courtNo(m.court) })}`;
    if (r && !m) return r.won ? t("Gagné {score}", { score: score(r.sets) }) : t("Perdu {score}", { score: score(r.sets) });
    return t("Horaire à venir");
  };
  return (
    <details className="ftt-players card">
      <summary><Icon name="trophy" size={16} /> <b>{t("Matchs de mes joueurs")}</b> <span className="badge">{rows.length}</span></summary>
      <ul>
        {rows.map((x) => (
          <li key={x.player_id}>
            <div className="ftt-player-line">
              <button className="ftt-player-row" aria-expanded={open === x.player_id} onClick={() => setOpen(open === x.player_id ? null : x.player_id)}>
                <b>{x.name}</b>
                <span className={"cap1 small-p" + (x.next_match?.live ? " ftt-live-txt" : " mut")}>{line(x)}</span>
                <Icon name={open === x.player_id ? "chevD" : "chevR"} size={14} />
              </button>
              {x.last_result && !x.next_match && (
                <button className="small sec iconbtn" aria-label={t("Retirer ce résultat")} title={t("Retirer")} onClick={() => hide(x)}><Icon name="x" size={14} /></button>
              )}
            </div>
            {open === x.player_id && (
              <div className="ftt-player-detail">
                <NextMatch m={x.next_match} />
                {x.last_result && (
                  <div className="ftt-result-line">
                    <LastResult r={x.last_result} />
                    {x.next_match && <button className="small sec iconbtn" aria-label={t("Retirer ce résultat")} title={t("Retirer")} onClick={() => hide(x)}><Icon name="x" size={14} /></button>}
                  </div>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

// Évolution du rang comme un cours de bourse: ▲ places gagnées (vert), ▼ perdues (rouge), = inchangé
function Trend({ trend }) {
  if (!trend) return null;
  const c = trend.change ?? 0;
  if (c > 0) return <span className="ftt-trend up" title={t("Rang précédent : {n}", { n: trend.prev_rank })}>▲ {c}</span>;
  if (c < 0) return <span className="ftt-trend down" title={t("Rang précédent : {n}", { n: trend.prev_rank })}>▼ {-c}</span>;
  return <span className="ftt-trend same" title={t("Rang inchangé")}>=</span>;
}

function Ranking({ data, endpoint, onSaved }) {
  const [edit, setEdit] = useState(false);
  const [value, setValue] = useState(data.licence ?? "");
  const [busy, setBusy] = useState(false);
  const save = (e) => {
    e.preventDefault();
    setBusy(true);
    api(endpoint, { method: "PUT", body: { licence: value } })
      .then((r) => { onSaved(r); setEdit(false); if (r.licence) toast(t("Licence enregistrée")); })
      .catch(toastError).finally(() => setBusy(false));
  };
  const r = data.ranking;
  if (edit || !r) {
    return (
      <form onSubmit={save} className="ftt-licence">
        <label className="mut small-p" htmlFor={"ftt-licence-" + data.uid}>{data.licence && !r ? t("Licence {licence} introuvable.", { licence: data.licence }) + " " : ""}{t("Votre classement FTT : n° de licence")}</label>
        <div className="row g10">
          <input id={"ftt-licence-" + data.uid} value={value} onChange={(e) => setValue(e.target.value)} placeholder={t("ex. ELM1132Q")} autoCapitalize="characters" style={{ margin: 0, flex: 1 }} />
          <button className="small" disabled={busy || !value.trim()}>OK</button>
        </div>
      </form>
    );
  }
  return (
    <div className="ftt-rank">
      <span className="ftt-rank-n"><small>{t("Rang")}</small>{r.rank ?? "–"}</span>
      <span className="ftt-rank-txt">
        <span className="ftt-rank-line"><b>{r.points != null ? t("{n} points", { n: r.points }) : t("Non classé")}</b>{r.rank != null && <Trend trend={data.trend} />}</span>
        <span className="mut small-p">{r.name} · {r.licence}</span>
      </span>
      <button className="small sec iconbtn" aria-label={data.auto ? t("Ce n'est pas moi : entrer mon n° de licence") : t("Modifier le n° de licence")} title={data.auto ? t("Ce n'est pas vous ?") : t("Modifier")} onClick={() => setEdit(true)}><Icon name="edit" size={14} /></button>
    </div>
  );
}

// Classement FTT en petit (en-tête de l'accueil): rang et évolution depuis la dernière fois (▲ mieux, ▼ moins bien, = pareil).
// Toucher: points, nom, licence, et changer de n° de licence. Sans classement trouvé: « Mon classement FTT ».
export function FttRankChip({ endpoint = "/me/ftt", onDark = false }) {
  const [data, setData] = useState(() => peek(endpoint) ?? null);
  const [open, setOpen] = useState(false);
  useEffect(() => { api(endpoint).then(setData).catch(() => {}); }, [endpoint]);
  if (!data) return null;
  const r = data.ranking;
  return (
    <>
      <button className={"ftt-chip" + (onDark ? " dark" : "")} onClick={() => setOpen(true)} aria-label={t("Classement FTT")}>
        <span className="ftt-chip-k">FTT</span>
        {r?.rank != null ? <><b>{t("{n}e", { n: r.rank })}</b><Trend trend={data.trend} /></> : <span>{t("Mon classement")}</span>}
      </button>
      {open && (
        <Modal onClose={() => setOpen(false)} label={t("Classement FTT")}>
          <div className="row"><b className="sheet-title">{t("Classement FTT")}</b><button className="small sec iconbtn" aria-label={t("Fermer")} onClick={() => setOpen(false)}><Icon name="x" size={15} /></button></div>
          <Ranking data={data} endpoint={endpoint} onSaved={setData} />
          {r?.rank != null && <p className="mut small-p">{data.trend?.prev_rank ? t("Rang précédent : {n}", { n: data.trend.prev_rank }) : t("L'évolution s'affichera au prochain changement du classement.")}</p>}
        </Modal>
      )}
    </>
  );
}

export function FttCard({ heading, endpoint = "/me/ftt", lead = null, rank = false }) {
  const [data, setData] = useState(() => peek(endpoint) ?? null);
  useEffect(() => { api(endpoint).then(setData).catch(() => {}); }, [endpoint]);
  const list = data?.next_tournaments ?? [];
  return (
    <>
      {heading && <h2 className="accent-h"><Icon name="sparkles" size={16} /> {t("Quoi de neuf")}</h2>}
      {data && <NextMatch m={data.next_match} />}
      {endpoint === "/coach/ftt" && <PlayersMatches />}
      {/* Inscriptions: americanos et matchs de ses coachs, puis tournois FTT (joueur: ceux de son niveau), à faire glisser */}
      <div className="swipe-row" aria-label={t("Tournois et inscriptions")}>
        {lead}
        {list.map((x, i) => (
          <div key={x.slug} className="feed t-ftt">
            <span className="feed-ico"><Icon name="ball" size={18} /></span>
            <div className="feed-body">
              <span className="mut small-p">{t(i === 0 ? "Prochain tournoi FTT" : "Tournoi FTT")}</span>
              <a className="feed-title" href={x.url} target="_blank" rel="noopener noreferrer"><b>{x.name}</b> <Icon name="link" size={13} /></a>
              <div className="feed-chips">
                <span><Icon name="calendar" size={12} /> {range(x)}</span>
                {x.club && <span><Icon name="pin" size={12} /> {x.club}</span>}
              </div>
              {x.tables?.length > 0 && <span className="mut small-p">{t(endpoint === "/me/ftt" ? "Pour vous : {tables}" : "Tableaux : {tables}", { tables: x.tables.join(" · ") })}</span>}
            </div>
          </div>
        ))}
      </div>
      {rank && <div className="ftt-chip-line"><FttRankChip endpoint={endpoint} /></div>}
    </>
  );
}

// Accueil du coach: la même carte (il est souvent licencié lui aussi)
export function CoachFttCard() {
  return <FttCard endpoint="/coach/ftt" rank />;
}
