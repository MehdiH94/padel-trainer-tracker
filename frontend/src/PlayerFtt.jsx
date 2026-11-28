// Fédération tunisienne de padel (fttlp.com) dans « Quoi de neuf »: prochain match dans un tournoi en cours ou
// imminent, prochain tournoi FTT (masquable), classement par n° de licence et son évolution (▲ / ▼ / =).
// Joueur: GET / PUT /me/ftt; coach: GET / PUT /coach/ftt (même carte). Données gardées par le serveur.
import { useEffect, useState } from "react";
import { api, dayLabel, hhmm, peek } from "./api.js";
import Icon from "./Icon.jsx";
import { toast, toastError } from "./feedback.jsx";
import { t, LOCALE } from "./i18n.js";

const day = (iso) => new Date(iso + "T12:00:00").toLocaleDateString(LOCALE, { day: "numeric", month: "short" });
const range = (x) => (x.start === x.end ? t("Le {day}", { day: day(x.start) }) : t("Du {start} au {end}", { start: day(x.start), end: day(x.end) }));
// heure du match (heure de Tunis, UTC+1 sans heure d'été)
export const matchStart = (m) => `${m.date}T${m.time}:00+01:00`;
export const courtNo = (c) => (c || "").match(/\d+/)?.[0] ?? c;

// Tournois masqués par l'utilisateur (×), par compte et par tournoi
const hiddenKey = (uid) => `ftt-hidden:${uid}`;
function readHidden(uid) {
  try { return JSON.parse(localStorage.getItem(hiddenKey(uid)) || "[]"); } catch { return []; }
}
function writeHidden(uid, list) {
  try { localStorage.setItem(hiddenKey(uid), JSON.stringify(list.slice(-50))); } catch { /* stockage indisponible */ }
}

// Prochain match (ou inscription sans match programmé)
export function NextMatch({ m }) {
  if (!m) return null;
  const vs = m.opponents?.length ? m.opponents.join(" & ") : "";
  return (
    <a className="ftt-match" href={m.url} target="_blank" rel="noopener noreferrer">
      <span className="ftt-match-ico"><Icon name="trophy" size={18} /></span>
      <span className="ftt-match-body">
        <small>{m.date ? t("Prochain match") : t("Inscrit au tournoi")}</small>
        <b>{m.tournament}</b>
        {m.date ? (
          <>
            <span className="ftt-match-when cap1">{t("{day} à {time}", { day: dayLabel(matchStart(m)), time: hhmm(matchStart(m)) })} · {t("Court {n}", { n: courtNo(m.court) })}</span>
            <span>
              {m.partner && t("avec {name}", { name: m.partner })}
              {m.partner && vs && " "}
              {vs && t("contre {names}", { names: vs })}
            </span>
          </>
        ) : (
          <span>{[m.label, m.partner && t("avec {name}", { name: m.partner })].filter(Boolean).join(" · ")} · {t("horaire pas encore publié")}</span>
        )}
        {m.date && m.label && <span className="ftt-match-tag">{m.label}</span>}
      </span>
      <Icon name="link" size={14} />
    </a>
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

export function FttCard({ heading, endpoint = "/me/ftt" }) {
  const [data, setData] = useState(() => peek(endpoint) ?? null);
  const [hidden, setHidden] = useState([]);
  useEffect(() => { api(endpoint).then(setData).catch(() => {}); }, [endpoint]);
  useEffect(() => { if (data?.uid) setHidden(readHidden(data.uid)); }, [data?.uid]);
  if (!data) return null;
  const shown = (data.next_tournaments ?? []).filter((x) => !hidden.includes(x.slug));
  const [next, ...later] = shown;
  const hide = (slug) => { const list = [...hidden, slug]; setHidden(list); writeHidden(data.uid, list); };
  return (
    <>
      {heading && <h2 className="accent-h"><Icon name="sparkles" size={16} /> {t("Quoi de neuf")}</h2>}
      <NextMatch m={data.next_match} />
      <div className="feed t-ftt">
        <span className="feed-ico"><Icon name="ball" size={18} /></span>
        <div className="feed-body">
          {next && (
            <div className="ftt-next">
              <button className="ftt-close" aria-label={t("Masquer ce tournoi")} title={t("Masquer")} onClick={() => hide(next.slug)}><Icon name="x" size={14} /></button>
              <span className="mut small-p">{t("Prochain tournoi FTT")}</span>
              <a className="feed-title" href={next.url} target="_blank" rel="noopener noreferrer"><b>{next.name}</b> <Icon name="link" size={13} /></a>
              <div className="feed-chips">
                <span><Icon name="calendar" size={12} /> {range(next)}</span>
                {next.club && <span><Icon name="pin" size={12} /> {next.club}</span>}
              </div>
              {later.length > 0 && <span className="mut small-p">{t("Puis :")} {later.map((x) => `${x.club || x.name} (${day(x.start)})`).join(" · ")}</span>}
            </div>
          )}
          <Ranking data={data} endpoint={endpoint} onSaved={setData} />
        </div>
      </div>
    </>
  );
}

// Accueil du coach: la même carte (il est souvent licencié lui aussi)
export function CoachFttCard() {
  return <FttCard endpoint="/coach/ftt" />;
}
