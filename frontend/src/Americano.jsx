// Americano du coach: inscriptions (ses joueurs, lien à partager, demandes de ses joueurs), confirmé à partir de
// 8 joueurs, puis le tournoi: à chaque tour les partenaires changent, chacun additionne ses points.
// La logique du tournoi (tours équilibrés, proposition selon la durée, classement) vient telle quelle d'Americano
// Treffel (americano/engine.js); ici, seulement les écrans, au style de Padel Boost.
import { useEffect, useState } from "react";
import { api, peek, tnd, toDate } from "./api.js";
import Icon from "./Icon.jsx";
import { confirmDialog, Modal, toast, toastError } from "./feedback.jsx";
import { Avatar, CategoryBadge, DateSelect, Loading, TimeSelect } from "./ui.jsx";
// "t" is the tournament object throughout this file, so the translation helper is imported as "tr"
import { t as tr, LOCALE, isEn } from "./i18n.js";
import {
  DURATION_OPTIONS, POINT_OPTIONS, autoPairs, courtsInPlay, generateRounds, isFixe, makeRound, progress, ranked, roundMinutes, standings, streak, suggestPlan, uid,
} from "./americano/engine.js";

const CATEGORIES = ["P25", "P50", "P100", "P250", "P500", "P1000"].flatMap((t) => [t + "-", t + "+"]);
const MAX_LEVELS = 4; // mélange de 4 niveaux au plus
const stepOf = (c) => Math.max(0, CATEGORIES.indexOf(c));
const levelOk = (a, cat) => !a.level_min || (stepOf(a.level_min) <= stepOf(cat) && stepOf(cat) <= stepOf(a.level_max));

// Format hommes / femmes / mixte (ou libre) et mode des équipes (partenaires tournants ou équipes fixes)
const GENDER_FORMATS = ["libre", "hommes", "femmes", "mixte"];
const GENDER_LABEL = { libre: "Libre", hommes: "Hommes", femmes: "Femmes", mixte: "Mixte" };
const GENDER_HELP = {
  libre: "Hommes et femmes, sans contrainte.",
  hommes: "Seuls les hommes peuvent s'inscrire.",
  femmes: "Seules les femmes peuvent s'inscrire.",
  mixte: "Autant d'hommes que de femmes (un de plus ou de moins si impair) : chaque équipe sur le terrain est un homme et une femme.",
};
const TEAM_HELP = {
  tournant: "Le partenaire change à chaque tour, chacun additionne ses points.",
  fixe: "Vous formez les équipes au lancement : elles jouent ensemble tout le tournoi, classement par équipe.",
};
const FORMAT_GENDER = { hommes: "M", femmes: "F" };
const genderFits = (fmt, g) => !FORMAT_GENDER[fmt] || g === FORMAT_GENDER[fmt];
const sexLetter = (g) => (g === "F" ? tr("F") : tr("H"));
// Invités envoyés au serveur: {name, gender} quand le genre est connu, sinon le nom seul
const guestsBody = (guests, fmt) => guests.map((g) => {
  const gender = FORMAT_GENDER[fmt] ?? g.gender ?? null;
  return gender ? { name: g.name, gender } : g.name;
});

// ---------- Scores du tournoi: envoyés au serveur, copie dans le téléphone (saisis sans réseau, envoyés au retour)
const PENDING = "americano.v2.pending";
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } };
let pending = read(PENDING, {}); // id -> tournoi pas encore envoyé
let syncing = false, warned = false;

function savePlay(t) {
  pending[t.id] = structuredClone(t);
  write(PENDING, pending);
  sync();
}
async function sync() {
  if (syncing) return;
  syncing = true;
  try {
    for (const [id, t] of Object.entries(pending)) {
      await api(`/americanos/${encodeURIComponent(id)}/play`, { method: "PUT", body: t });
      if (pending[id] === t) delete pending[id]; // sinon modifié entre-temps: renvoyé au tour suivant
      write(PENDING, pending);
    }
    warned = false;
  } catch (x) {
    if (x?.status && x.status < 500 && x.status !== 408) { pending = {}; write(PENDING, pending); toastError(x); } // refusé: inutile de réessayer
    else if (!warned) { warned = true; toast(tr("Hors ligne : les scores sont gardés sur ce téléphone et envoyés au retour du réseau"), { kind: "ko" }); }
  } finally {
    syncing = false;
  }
  if (Object.keys(pending).length && !warned) setTimeout(sync, 3000);
}
if (typeof window !== "undefined") window.addEventListener("online", () => { warned = false; sync(); });

// ---------- Petits outils
const TZ = "Africa/Tunis";
const plural = (n, one, many) => tr((isEn ? n !== 1 : n > 1) ? many : one, { n }); // two keys: "{n} terrain" / "{n} terrains"
const fmtDuration = (min) => { const h = Math.floor(min / 60), m = min % 60; return h ? `${h}h${m ? String(m).padStart(2, "0") : ""}` : `${m} min`; };
const fmtWhen = (iso) => {
  if (!iso) return tr("Date à préciser");
  const s = toDate(iso).toLocaleString(LOCALE, { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return isEn ? s : s.replace(":", " h ");
};
const ymd = (iso) => toDate(iso).toLocaleDateString("fr-CA", { timeZone: TZ });
const hm = (iso) => toDate(iso).toLocaleTimeString("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const nameOf = (t, id) => (t.players.find((p) => p.id === id) || { name: "?" }).name;
const first = (n) => n.split(" ")[0];
const norm = (s) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export async function copyLink(path, text) {
  const url = location.origin + path;
  try { await navigator.clipboard.writeText(url); toast(text ?? tr("Lien copié : envoyez-le à qui vous voulez")); } catch { window.prompt?.(tr("Copiez ce lien"), url); }
}

export default function Americano({ sub, go }) {
  if (sub === "nouveau") return <AmericanoForm go={go} />;
  if (sub === "nouveau-match") return <AmericanoForm go={go} match />;
  if (sub) return <AmericanoPage key={sub} id={sub} go={go} />;
  return <AmericanoList go={go} />;
}

function Back({ onClick, label = tr("Retour") }) {
  return <button className="small sec" onClick={onClick}><Icon name="chevL" size={15} /> {label}</button>;
}

// Petit compteur −/+: pas de zéro à effacer, un toucher suffit
function Stepper({ value, onChange, min = 1, max = 64, label }) {
  const set = (v) => onChange(Math.max(min, Math.min(max, v)));
  return (
    <div className="am-stepper" role="group" aria-label={label}>
      <button type="button" aria-label={tr("{label} : moins", { label })} onClick={() => set(value - 1)} disabled={value <= min}>−</button>
      <input type="number" inputMode="numeric" aria-label={label} value={value} onFocus={(e) => e.target.select()}
        onChange={(e) => { const v = parseInt(e.target.value, 10); if (!Number.isNaN(v)) set(v); }} />
      <button type="button" aria-label={tr("{label} : plus", { label })} onClick={() => set(value + 1)} disabled={value >= max}>+</button>
    </div>
  );
}

function Status({ a }) {
  if (a.cancelled) return <span className="am-badge off">{tr("Annulé")}</span>;
  if (a.launched) return <span className="am-badge done"><Icon name="ball" size={13} /> {tr("Tournoi lancé")}</span>;
  if (a.confirmed) return <span className="am-badge done"><Icon name="check" size={13} /> {tr("Confirmé")} · {a.count}/{a.max_players}</span>;
  return <span className="am-badge">{tr("{count}/{min} inscrits", { count: a.count, min: a.min_players })}</span>;
}

// ---------- Liste
function AmericanoList({ go }) {
  const [list, setList] = useState(() => peek("/americanos") ?? null);
  useEffect(() => { api("/americanos").then(setList).catch((x) => { setList((l) => l ?? []); toastError(x); }); }, []);
  return (
    <>
      <Back onClick={() => go("planning")} label={tr("Planning")} />
      <section className="hero am-hero">
        <div>
          <span className="pill">{tr("Tournoi")}</span>
          <h1>{tr("Americano")}</h1>
          <p>{tr("Invitez vos joueurs ou partagez un lien : confirmé dès 8 inscrits. Le jour J, tours, terrains et classement sont faits pour vous.")}</p>
        </div>
        <Icon name="trophy" size={44} />
      </section>
      <button className="am-cta" onClick={() => go("americano/nouveau")}><Icon name="plus" size={18} /> {tr("Organiser un americano")}</button>
      {list === null && <Loading rows={2} />}
      {list?.length > 0 && <h2>{tr("Mes americanos")}</h2>}
      {list?.map((a) => (
        <button key={a.id} className="card am-card" onClick={() => go(`americano/${a.id}`)}>
          <span className="am-card-txt">
            <b>{a.kind === "match" && <span className="am-tag">{tr("Match")}</span>} {a.name}</b>
            <span className="mut small-p cap1">{fmtWhen(a.start)}{a.club ? ` · ${a.club}` : ""}</span>
            <span className="mut small-p">{a.level}{a.requests > 0 && <b className="am-req"> · {plural(a.requests, "{n} demande", "{n} demandes")}</b>}</span>
          </span>
          <Status a={a} />
        </button>
      ))}
      {list?.length === 0 && <p className="mut center" style={{ marginTop: 18 }}>{tr("Aucun americano pour l'instant : organisez le premier avec vos joueurs.")}</p>}
    </>
  );
}

// ---------- Création / modification
// Prix saisi en dinars (« 25 » ou « 25,5 »), envoyé en millimes
const toMillimes = (v) => Math.round(parseFloat(String(v).replace(",", ".")) * 1000) || 0;
const dinars = (m) => (m ? String(m / 1000).replace(".", ",") : "");

function AmericanoForm({ go, a, match: asMatch }) {
  const match = a ? a.kind === "match" : !!asMatch; // match organisé: inscriptions sans tournoi, prix par joueur et terrain
  const today = new Date().toLocaleDateString("fr-CA", { timeZone: TZ });
  const [prefill] = useState(() => { // ouvert depuis le planning: jour et heure choisis là
    try { const v = JSON.parse(sessionStorage.getItem("americano-prefill") || "{}"); sessionStorage.removeItem("americano-prefill"); return a ? {} : v; } catch { return {}; }
  });
  const [f, setF] = useState(() => ({
    name: a?.name ?? (match ? tr("Match") : tr("Americano")), date: a?.start ? ymd(a.start) : prefill.date ?? today, time: a?.start ? hm(a.start) : prefill.time ?? "18:00", club: a?.club ?? "",
    courts: a?.courts ?? (match ? 1 : 2), minutes: a?.minutes ?? (match ? 90 : 120), mode: a?.level_min ? "niveau" : "libre",
    level_min: a?.level_min ?? "P250-", level_max: a?.level_max ?? "P500+", min_players: a?.min_players ?? (match ? 4 : 8),
    max_players: a?.max_players ?? (match ? 4 : 8), announce: true,
    price: dinars(a?.price_millimes), court: dinars(a?.court_cost_millimes),
    gender_format: a?.gender_format ?? "libre", team_mode: a?.team_mode ?? "tournant",
  }));
  const [maxTouched, setMaxTouched] = useState(!!a);
  const [picked, setPicked] = useState([]); // joueurs du coach inscrits d'office
  const [guests, setGuests] = useState([]);
  const [busy, setBusy] = useState(false);
  const set = (patch) => setF((x) => {
    const n = { ...x, ...patch };
    if (!maxTouched && "courts" in patch) n.max_players = Math.max(n.min_players, 4 * n.courts);
    if (n.max_players < n.min_players) n.max_players = n.min_players;
    return n;
  });
  const span = stepOf(f.level_max) - stepOf(f.level_min);
  const levelErr = f.mode === "niveau" && (span < 0 ? tr("Le niveau le plus bas doit être sous le plus haut.") : span > MAX_LEVELS - 1 ? tr("{n} niveaux au plus (par exemple de P250- à P500+).", { n: MAX_LEVELS }) : "");
  const range = f.mode === "niveau" ? CATEGORIES.slice(stepOf(f.level_min), stepOf(f.level_max) + 1) : [];

  async function submit(e) {
    e.preventDefault();
    if (levelErr) return toast(levelErr, { kind: "ko" });
    if (f.gender_format === "mixte" && guests.some((g) => !g.gender)) return toast(tr("Format mixte : indiquez H ou F pour chaque invité."), { kind: "ko" });
    if (match && picked.length + guests.length > 4) return toast(tr("Un match, c'est 4 joueurs : retirez-en {n}.", { n: picked.length + guests.length - 4 }), { kind: "ko" });
    setBusy(true);
    const body = {
      name: f.name, start: `${f.date}T${f.time}:00+01:00`, club: f.club, courts: f.courts, minutes: f.minutes,
      level_min: f.mode === "niveau" ? f.level_min : null, level_max: f.mode === "niveau" ? f.level_max : null,
      min_players: f.min_players, max_players: f.max_players, gender_format: f.gender_format, team_mode: f.team_mode,
      ...(match ? { kind: "match", price_millimes: toMillimes(f.price), court_cost_millimes: toMillimes(f.court) } : {}),
      ...(a ? {} : { player_ids: picked.map((p) => p.id), guests: guestsBody(guests, f.gender_format), announce: f.announce }),
    };
    try {
      const r = await api(a ? `/americanos/${a.id}` : "/americanos", { method: a ? "PUT" : "POST", body });
      toast(match ? tr(a ? "Match modifié" : f.announce ? "Match créé : vos joueurs sont prévenus" : "Match créé")
        : tr(a ? "Americano modifié" : f.announce ? "Americano créé : vos joueurs sont prévenus" : "Americano créé"));
      go(`americano/${r.id}`);
      if (a) location.reload();
    } catch (x) { toastError(x); setBusy(false); }
  }

  return (
    <form onSubmit={submit} noValidate>
      <Back onClick={() => go(a ? `americano/${a.id}` : "americano")} />
      <h1 style={{ marginTop: 10 }}>{match ? tr(a ? "Modifier le match" : "Nouveau match") : tr(a ? "Modifier l'americano" : "Nouvel americano")}</h1>
      {match && !a && <p className="mut small-p" style={{ marginTop: -6 }}>{tr("Un match entre vos joueurs : vous réservez le terrain, chacun paie sa place sur place.")}</p>}
      <div className="card">
        <label className="field"><span className="mut">{tr("Nom")}</span><input value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <div className="grid2">
          <label className="field"><span className="mut">{tr("Jour")}</span><DateSelect label={tr("Jour")} value={f.date} onChange={(v) => set({ date: v })} /></label>
          <label className="field"><span className="mut">{tr("Heure")}</span><TimeSelect label={tr("Heure")} value={f.time} onChange={(v) => set({ time: v })} /></label>
        </div>
        <ClubField value={f.club} onChange={(v) => set({ club: v })} />
      </div>

      <h2>{tr("Format")}</h2>
      <div className="card">
        {!match && <div className="am-line"><span>{tr("Terrains")}</span><Stepper label={tr("Terrains")} value={f.courts} min={1} max={20} onChange={(v) => set({ courts: v })} /></div>}
        {match ? <p className="mut small-p" style={{ marginTop: 0 }}>{tr("4 joueurs · 1 h 30. Il peut avoir lieu en même temps que vos séances ou d'autres matchs.")}</p> : (
        <div className="field"><span className="mut">{tr("Durée")}</span>
          <div className="seg mini">{DURATION_OPTIONS.map((v) => <button type="button" key={v} className={v === f.minutes ? "on" : ""} onClick={() => set({ minutes: v })}>{fmtDuration(v)}</button>)}</div>
        </div>)}
        {match ? null : <>
        <div className="am-line"><span>{tr("Confirmé à partir de")}<small className="mut"> {tr("joueurs")}</small></span><Stepper label={tr("Minimum de joueurs")} value={f.min_players} min={4} max={64} onChange={(v) => set({ min_players: v })} /></div>
        <div className="am-line"><span>{tr("Places")}<small className="mut"> {tr("au plus")}</small></span><Stepper label={tr("Places")} value={f.max_players} min={f.min_players} max={64} onChange={(v) => { setMaxTouched(true); set({ max_players: v }); }} /></div></>}
        <div className="field am-choice"><span className="mut">{tr("Format")}</span>
          <div className="seg mini" role="group" aria-label={tr("Format")}>
            {GENDER_FORMATS.map((g) => <button type="button" key={g} aria-pressed={f.gender_format === g} className={f.gender_format === g ? "on" : ""}
              onClick={() => { set({ gender_format: g }); setPicked((l) => l.filter((p) => genderFits(g, p.gender))); }}>{tr(GENDER_LABEL[g])}</button>)}
          </div>
          <small className="mut">{tr(GENDER_HELP[f.gender_format])}</small>
        </div>
        {!match && <div className="field am-choice"><span className="mut">{tr("Équipes")}</span>
          <div className="seg mini" role="group" aria-label={tr("Équipes")}>
            <button type="button" aria-pressed={f.team_mode === "tournant"} className={f.team_mode === "tournant" ? "on" : ""} onClick={() => set({ team_mode: "tournant" })}>{tr("Partenaires tournants")}</button>
            <button type="button" aria-pressed={f.team_mode === "fixe"} className={f.team_mode === "fixe" ? "on" : ""} onClick={() => set({ team_mode: "fixe" })}>{tr("Équipes fixes")}</button>
          </div>
          <small className="mut">{tr(TEAM_HELP[f.team_mode])}</small>
        </div>}
      </div>

      {match && (
        <>
          <h2>{tr("Prix")}</h2>
          <div className="card">
            <div className="grid2">
              <label className="field"><span className="mut">{tr("Prix par joueur (TND)")}</span><input inputMode="decimal" value={f.price} placeholder="25" onChange={(e) => set({ price: e.target.value })} /></label>
              <label className="field"><span className="mut">{tr("Prix du terrain (TND)")}</span><input inputMode="decimal" value={f.court} placeholder="60" onChange={(e) => set({ court: e.target.value })} /></label>
            </div>
            <p className="small-p" style={{ margin: 0 }}>{tr("Vous gagnez {net} ({n} × {price} − terrain {court})", { net: tnd(4 * toMillimes(f.price) - toMillimes(f.court)), n: 4, price: tnd(toMillimes(f.price)), court: tnd(toMillimes(f.court)) })}</p>
          </div>
        </>
      )}

      <h2>{tr("Niveau")}</h2>
      <div className="card">
        <div className="seg mini">
          <button type="button" className={f.mode === "libre" ? "on" : ""} onClick={() => set({ mode: "libre" })}>{tr("Libre")}</button>
          <button type="button" className={f.mode === "niveau" ? "on" : ""} onClick={() => set({ mode: "niveau" })}>{tr("Niveau visé")}</button>
        </div>
        {f.mode === "libre" ? <p className="mut small-p">{tr("Tous les niveaux : vous choisissez qui vous invitez.")}</p> : (
          <>
            <div className="grid2" style={{ marginTop: 10 }}>
              <label className="field"><span className="mut">{tr("De")}</span>
                <select value={f.level_min} onChange={(e) => set({ level_min: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
              <label className="field"><span className="mut">{tr("À")}</span>
                <select value={f.level_max} onChange={(e) => set({ level_max: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
            </div>
            {levelErr ? <div className="err">{levelErr}</div>
              : <p className="mut small-p">{tr("Ensemble : {levels}. {n} niveaux au plus. Seuls ces joueurs sont prévenus et peuvent s'inscrire.", { levels: range.join(", "), n: MAX_LEVELS })}</p>}
          </>
        )}
      </div>

      {!a && (
        <>
          <h2>{tr("Joueurs")} <span className="am-count">{picked.length + guests.length}</span></h2>
          <div className="card">
            <PlayerPicker picked={picked} setPicked={setPicked} guests={guests} setGuests={setGuests} format={f.gender_format} fits={(p) => f.mode === "libre" || levelOk(f, p.category)} />
          </div>
          <label className="check" style={{ margin: "10px 2px" }}>
            <input type="checkbox" checked={f.announce} onChange={(e) => set({ announce: e.target.checked })} />
            {tr(f.mode === "niveau" ? "Prévenir mes autres joueurs de ce niveau (notification dans l'appli : ils demandent leur place, vous confirmez)" : "Prévenir mes autres joueurs (notification dans l'appli : ils demandent leur place, vous confirmez)")}
          </label>
          <p className="mut small-p">{tr("Après la création : un lien à partager à n'importe qui pour rejoindre directement.")}</p>
        </>
      )}
      <button className="am-cta" disabled={busy || !!levelErr}><Icon name={a ? "check" : "sparkles"} size={18} /> {tr(a ? "Enregistrer" : match ? "Créer le match" : "Créer l'americano")}</button>
    </form>
  );
}

function ClubField({ value, onChange }) {
  const [clubs, setClubs] = useState(() => peek("/clubs") ?? []);
  useEffect(() => { api("/clubs").then(setClubs).catch(() => {}); }, []);
  const names = [...new Set((clubs ?? []).map((c) => c.name).filter(Boolean))];
  return (
    <label className="field"><span className="mut">{tr("Club")}</span>
      <input list="am-clubs" value={value} placeholder={tr("Ex. Gammarth Padel")} onChange={(e) => onChange(e.target.value)} />
      <datalist id="am-clubs">{names.map((n) => <option key={n} value={n} />)}</datalist>
    </label>
  );
}

// Homme / femme d'un invité (format mixte)
function GenderToggle({ value, onChange, name }) {
  return (
    <span className="am-sex" role="group" aria-label={tr("Genre de {name}", { name })}>
      {[["M", tr("H"), tr("Homme")], ["F", tr("F"), tr("Femme")]].map(([g, txt, full]) => (
        <button type="button" key={g} className={value === g ? "on" : ""} aria-pressed={value === g} aria-label={full} onClick={() => onChange(g)}>{txt}</button>
      ))}
    </span>
  );
}

// Joueurs du coach (déjà entraînés chez lui, inscrits par son lien, venus d'un americano) + invités sans compte.
// Invités: [{name, gender}]; en hommes / femmes, seuls les joueurs de ce genre sont proposés.
function PlayerPicker({ picked, setPicked, guests, setGuests, fits = () => true, exclude = new Set(), format = "libre" }) {
  const mixte = format === "mixte";
  const [roster, setRoster] = useState(() => peek("/players") ?? null);
  const [q, setQ] = useState("");
  const [guest, setGuest] = useState("");
  const [coaches, setCoaches] = useState([]); // autres coachs qui jouent aussi (mode joueur)
  useEffect(() => {
    api("/players").then(setRoster).catch(() => setRoster((r) => r ?? []));
    api("/americanos/coach-players").then(setCoaches).catch(() => {});
  }, []);
  const on = (p) => picked.some((x) => x.id === p.id);
  const toggle = (p) => setPicked(on(p) ? picked.filter((x) => x.id !== p.id) : [...picked, p]);
  const addGuests = (raw) => {
    const names = raw.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
    const known = new Set([...guests.map((g) => g.name), ...picked.map((p) => p.name)].map(norm));
    const add = names.filter((s) => { if (known.has(norm(s))) { toast(tr("{name} est déjà dans la liste", { name: s }), { kind: "ko" }); return false; } known.add(norm(s)); return true; });
    setGuests([...guests, ...add.map((name) => ({ name, gender: FORMAT_GENDER[format] ?? null }))]);
  };
  const list = (roster ?? []).filter((p) => !exclude.has(p.id) && genderFits(format, p.gender) && norm(p.name).includes(norm(q)));
  const count = (g) => picked.filter((p) => p.gender === g).length + guests.filter((x) => x.gender === g).length;
  const good = list.filter(fits), other = list.filter((p) => !fits(p));
  const Pick = ({ p }) => (
    <button type="button" className={"am-pick" + (on(p) ? " on" : "")} aria-pressed={on(p)} onClick={() => toggle(p)}>
      <Avatar name={p.name} size={28} /><span className="am-pick-name">{p.name}</span>{mixte && p.gender && <span className="am-tag">{sexLetter(p.gender)}</span>}<CategoryBadge category={p.category} />{on(p) && <Icon name="check" size={16} />}
    </button>
  );
  return (
    <>
      {(picked.length > 0 || guests.length > 0) && (
        <div className="chips am-chips">
          {picked.map((p) => <span key={p.id} className="am-chip">{p.name}<button type="button" aria-label={tr("Retirer {name}", { name: p.name })} onClick={() => toggle(p)}><Icon name="x" size={12} /></button></span>)}
          {guests.map((g, i) => (
            <span key={g.name} className={"am-chip guest" + (mixte && !g.gender ? " todo" : "")}>{g.name}
              {mixte && <GenderToggle name={g.name} value={g.gender} onChange={(v) => setGuests(guests.map((x, j) => (j === i ? { ...x, gender: v } : x)))} />}
              <button type="button" aria-label={tr("Retirer {name}", { name: g.name })} onClick={() => setGuests(guests.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button>
            </span>
          ))}
        </div>
      )}
      {mixte && (picked.length > 0 || guests.length > 0) && (
        <p className="mut small-p am-mix-line">{tr("{m} H · {f} F", { m: count("M"), f: count("F") })}{guests.some((g) => !g.gender) ? ` · ${tr("touchez H ou F pour chaque invité")}` : ""}</p>
      )}
      <span className="mut small-p">{tr("Mes joueurs")}</span>
      {roster?.length > 6 && <div className="searchbox" style={{ margin: "6px 0" }}><Icon name="search" size={16} /><input placeholder={tr("Rechercher…")} aria-label={tr("Rechercher un joueur")} value={q} onChange={(e) => setQ(e.target.value)} /></div>}
      {roster === null ? <div className="skel" style={{ height: 44 }} /> : (
        <div className="am-roster">
          {good.map((p) => <Pick key={p.id} p={p} />)}
          {!list.length && <p className="mut small-p">{tr("Pas de joueur ici : ajoutez des invités ou partagez le lien.")}</p>}
        </div>
      )}
      {coaches.filter((p) => !exclude.has(p.id) && genderFits(format, p.gender) && norm(p.name).includes(norm(q))).length > 0 && (
        <>
          <span className="mut small-p" style={{ display: "block", marginTop: 8 }}>{tr("Autres coachs (ils jouent aussi)")}</span>
          <div className="am-roster">{coaches.filter((p) => !exclude.has(p.id) && genderFits(format, p.gender) && norm(p.name).includes(norm(q))).map((p) => <Pick key={"c" + p.id} p={p} />)}</div>
        </>
      )}
      {other.length > 0 && <details className="am-other"><summary className="mut small-p">{plural(other.length, "{n} autre joueur hors du niveau visé", "{n} autres joueurs hors du niveau visé")}</summary><div className="am-roster">{other.map((p) => <Pick key={p.id} p={p} />)}</div></details>}
      <label className="field" style={{ marginTop: 10 }}><span className="mut">{tr("Invité sans compte (nom seul)")}</span>
        <div className="am-add">
          <input placeholder={tr("Nom du joueur")} value={guest} enterKeyHint="enter" autoComplete="off" onChange={(e) => setGuest(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addGuests(guest); setGuest(""); } }}
            onPaste={(e) => { const txt = e.clipboardData.getData("text"); if (/[\n,;]/.test(txt)) { e.preventDefault(); addGuests(txt); } }} />
          <button type="button" className="sec" onClick={() => { addGuests(guest); setGuest(""); }}>{tr("Ajouter")}</button>
        </div>
      </label>
    </>
  );
}

// ---------- Un americano: inscriptions, puis le tournoi
function AmericanoPage({ id, go }) {
  const [a, setA] = useState(() => peek(`/americanos/${id}`) ?? null);
  const [err, setErr] = useState("");
  const [edit, setEdit] = useState(false);
  const [fresh, setFresh] = useState(false); // version du serveur chargée (pas seulement celle gardée du dernier passage)
  const load = () => api(`/americanos/${id}`).then((x) => { setA(x); setFresh(true); }).catch((x) => setErr(x.message));
  useEffect(() => { load(); }, [id]);
  if (err && !a) return <><Back onClick={() => go("americano")} /><p className="err">{err}</p></>;
  if (!a) return <Loading />;
  if (edit) return <AmericanoForm a={a} go={(to) => { setEdit(false); go(to); }} />;
  const play = pending[a.id] ?? a.data; // scores pas encore envoyés: ceux du téléphone
  // Le tournoi garde son propre état: avant, chaque nouvel affichage de cette page repartait de la version chargée
  // au départ (sans les scores saisis depuis), et le score tout juste saisi disparaissait.
  if (play?.rounds?.length) return fresh || pending[a.id] ? <Tournament key={a.id} initial={play} a={a} go={go} /> : <Loading />;
  return <Registrations a={a} setA={setA} go={go} onEdit={() => setEdit(true)} />;
}

function Registrations({ a, setA, go, onEdit }) {
  const [adding, setAdding] = useState(false);
  const [launch, setLaunch] = useState(false);
  const act = async (path, opts = { method: "POST" }, msg) => {
    try { setA(await api(`/americanos/${a.id}${path}`, opts)); if (msg) toast(msg); } catch (x) { toastError(x); }
  };
  const requests = a.entries.filter((e) => e.status === "demande");
  const confirmed = a.entries.filter((e) => e.status === "confirme");
  const missing = Math.max(0, a.min_players - confirmed.length);
  const VIA = { coach: tr("ajouté par vous"), lien: tr("par le lien"), demande: tr("a demandé") };
  const match = a.kind === "match";
  return (
    <>
      <Back onClick={() => go(match ? "planning" : "americano")} />
      <h1 style={{ marginTop: 10, marginBottom: 2 }}>{match && <span className="am-badge lvl" style={{ verticalAlign: "middle", marginRight: 6 }}>{tr("Match organisé")}</span>}{a.name}</h1>
      <p className="mut small-p cap1" style={{ marginTop: 0 }}>{fmtWhen(a.start)} · {fmtDuration(a.minutes)}{a.club ? ` · ${a.club}` : ""}{match ? "" : ` · ${plural(a.courts, "{n} terrain", "{n} terrains")}`}</p>
      <div className="row" style={{ gap: 6, justifyContent: "flex-start", flexWrap: "wrap", margin: "6px 0 12px" }}>
        <span className="am-badge lvl">{a.level}</span>
        {a.gender_format && a.gender_format !== "libre" && <span className="am-badge lvl">{tr(GENDER_LABEL[a.gender_format])}</span>}
        {a.team_mode === "fixe" && <span className="am-badge lvl">{tr("Équipes fixes")}</span>}
        <Status a={a} />
      </div>
      {a.cancelled && <div className="note">{tr(match ? "Ce match est annulé : les inscrits ont été prévenus." : "Cet americano est annulé : les inscrits ont été prévenus.")}</div>}
      {match && a.money && (
        <div className="card am-money">
          <div><span className="mut small-p">{tr("Places")}</span><b>{tnd(a.money.expected_millimes)}</b><small className="mut">{a.money.players} × {tnd(a.price_millimes)}</small></div>
          <div><span className="mut small-p">{tr("Terrain")}</span><b>− {tnd(a.money.court_cost_millimes)}</b></div>
          <div><span className="mut small-p">{tr("Gagné")}</span><b className="am-ok">{tnd(a.money.net_millimes)}</b><small className="mut">{tr("{n}/{t} ont payé", { n: a.money.paid_players, t: a.money.players })}</small></div>
        </div>
      )}

      <div className="card am-progress">
        {a.gender_format === "mixte" && <span className="am-mix">{tr("{m} H · {f} F", { m: a.gender_counts?.M ?? confirmed.filter((e) => e.gender === "M").length, f: a.gender_counts?.F ?? confirmed.filter((e) => e.gender === "F").length })}</span>}
        <span><b>{confirmed.length}</b> / {a.max_players} {tr("inscrits")} {a.confirmed ? <span className="am-ok"> · {tr("confirmé")}</span> : <span className="mut"> · {tr("confirmé dès {n}", { n: a.min_players })}{missing ? ` ${tr("(encore {n})", { n: missing })}` : ""}</span>}</span>
        <div className="am-bar"><span style={{ width: `${Math.min(100, Math.round(100 * confirmed.length / a.max_players))}%` }} /><i style={{ left: `${Math.round(100 * a.min_players / a.max_players)}%` }} /></div>
      </div>

      {!a.cancelled && (
        <div className="am-share card">
          <div><b>{tr("Lien pour rejoindre")}</b><span className="mut small-p">{tr("Envoyez-le à n'importe qui : il rejoint directement (et crée son compte s'il n'en a pas). Il devient l'un de vos joueurs.")}</span></div>
          <div className="am-share-btns">
            <button className="small" onClick={() => copyLink(a.join_path)}><Icon name="copy" size={15} /> {tr("Copier le lien")}</button>
            <a className="btnlink small sec" target="_blank" rel="noreferrer"
              href={`https://wa.me/?text=${encodeURIComponent(tr(match ? "J'organise un match de padel « {name} » ({when}). Inscris-toi ici : {url}" : "J'organise un americano de padel « {name} » ({when}). Inscris-toi ici : {url}", { name: a.name, when: `${fmtWhen(a.start)}${a.club ? `, ${a.club}` : ""}`, url: `${location.origin}${a.join_path}` }))}`}>
              <Icon name="whatsapp" size={15} /> WhatsApp</a>
          </div>
        </div>
      )}

      {requests.length > 0 && (
        <>
          <h2 className="red-h"><span className="dot" /> {tr("Demandes à confirmer")}</h2>
          {requests.map((e) => (
            <div key={e.id} className="card am-entry">
              <Avatar name={e.name} size={36} /><span className="am-entry-name"><b>{e.name}</b> <CategoryBadge category={e.category} /></span>
              <div className="am-entry-act">
                <button className="small" onClick={() => act(`/entries/${e.id}/accept`, undefined, tr("{name} est inscrit et prévenu", { name: first(e.name) }))}><Icon name="check" size={15} /> {tr("Confirmer")}</button>
                <button className="small sec danger" onClick={() => act(`/entries/${e.id}/refuse`, undefined, tr("Demande refusée"))} aria-label={tr("Refuser {name}", { name: e.name })}><Icon name="x" size={15} /></button>
              </div>
            </div>
          ))}
        </>
      )}

      <div className="row"><h2>{tr("Inscrits")}</h2>{!a.cancelled && confirmed.length < a.max_players && <button className="small sec" onClick={() => setAdding(true)}><Icon name="userPlus" size={15} /> {tr("Ajouter")}</button>}</div>
      {!confirmed.length && <p className="mut small-p">{tr("Personne pour l'instant : ajoutez vos joueurs ou partagez le lien.")}</p>}
      <div className="am-entries">
        {confirmed.map((e) => (
          <div key={e.id} className="am-entry-row">
            <Avatar name={e.name} size={30} />
            <span className="am-entry-name"><b>{e.name}</b> {a.gender_format === "mixte" && e.gender && <span className="am-tag">{sexLetter(e.gender)}</span>}{e.category ? <CategoryBadge category={e.category} /> : <span className="am-tag">{tr("invité")}</span>}<small className="mut"> {VIA[e.via]}</small></span>
            {match && !a.cancelled && <button className={"small " + (e.paid ? "" : "sec")} aria-pressed={e.paid} onClick={() => act(`/entries/${e.id}/paid`, { method: "POST", body: { paid: !e.paid } })}>{e.paid ? <><Icon name="check" size={14} /> {tr("Payé")}</> : tr("Pas payé")}</button>}
            {!a.cancelled && <button className="link small-p" aria-label={tr("Retirer {name}", { name: e.name })} onClick={async () => (await confirmDialog({ title: tr("Retirer {name} ?", { name: e.name }), confirm: tr("Retirer"), danger: true })) && act(`/entries/${e.id}`, { method: "DELETE" })}><Icon name="x" size={15} /></button>}
          </div>
        ))}
      </div>

      {!a.cancelled && (
        <>
          {!match && <button className="am-cta" disabled={confirmed.length < 4} onClick={() => setLaunch(true)}><Icon name="ball" size={18} /> {tr("Lancer le tournoi")}</button>}
          {!match && confirmed.length < 4 && <p className="mut small-p center">{tr("Il faut au moins 4 inscrits pour lancer le tournoi.")}</p>}
          <div className="am-menu" style={{ marginTop: 14 }}>
            <button className="sec" onClick={onEdit}><Icon name="edit" size={16} /> {tr(match ? "Modifier (date, prix, niveau)" : "Modifier (date, format, niveau)")}</button>
            <button className="sec danger" onClick={async () => (await confirmDialog({ title: tr("Annuler « {name} » ?", { name: a.name }), message: tr("Les inscrits seront prévenus."), confirm: tr(match ? "Annuler le match" : "Annuler l'americano"), cancel: tr("Retour"), danger: true })) && act("/cancel", undefined, tr(match ? "Match annulé, inscrits prévenus" : "Americano annulé, inscrits prévenus"))}><Icon name="x" size={16} /> {tr(match ? "Annuler le match" : "Annuler l'americano")}</button>
          </div>
        </>
      )}
      {a.cancelled && <button className="sec danger am-cta" onClick={async () => { if (await confirmDialog({ title: tr("Supprimer définitivement ?"), confirm: tr("Supprimer"), danger: true })) { await api(`/americanos/${a.id}`, { method: "DELETE" }); go("americano"); } }}><Icon name="trash" size={16} /> {tr("Supprimer")}</button>}

      {adding && <AddPlayers a={a} onClose={() => setAdding(false)} onDone={(x) => { setA(x); setAdding(false); }} />}
      {launch && <LaunchSheet a={a} players={confirmed} onClose={() => setLaunch(false)} onLaunched={(t) => { savePlay(t); setA({ ...a, data: t, launched: true }); }} />}
    </>
  );
}

function AddPlayers({ a, onClose, onDone }) {
  const [picked, setPicked] = useState([]);
  const [guests, setGuests] = useState([]);
  const exclude = new Set(a.entries.filter((e) => e.player_id && e.status === "confirme").map((e) => e.player_id));
  const fmt = a.gender_format || "libre";
  const save = async () => {
    if (fmt === "mixte" && guests.some((g) => !g.gender)) return toast(tr("Format mixte : indiquez H ou F pour chaque invité."), { kind: "ko" });
    try { onDone(await api(`/americanos/${a.id}/entries`, { method: "POST", body: { player_ids: picked.map((p) => p.id), guests: guestsBody(guests, fmt) } })); toast(tr("Joueurs inscrits et prévenus")); } catch (x) { toastError(x); }
  };
  return (
    <Modal onClose={onClose} label={tr("Ajouter des joueurs")}>
      <b className="sheet-title">{tr("Ajouter des joueurs")}</b>
      <PlayerPicker picked={picked} setPicked={setPicked} guests={guests} setGuests={setGuests} exclude={exclude} format={fmt} fits={(p) => levelOk(a, p.category)} />
      <div className="actions"><button type="button" className="sec" onClick={onClose}>{tr("Annuler")}</button><button disabled={!picked.length && !guests.length} onClick={save}>{tr("Inscrire")}</button></div>
    </Modal>
  );
}

// Lancer: tours et points proposés pour la durée (ou au choix), puis génération des matchs (moteur d'origine).
// Mixte: chaque équipe sur le terrain = un homme + une femme. Équipes fixes: le coach forme les équipes ici.
function LaunchSheet({ a, players, onClose, onLaunched }) {
  const fmt = a.gender_format || "libre";
  const mixte = fmt === "mixte";
  const fixe = a.team_mode === "fixe";
  const n = players.length;
  const [genders, setGenders] = useState(() => Object.fromEntries(players.map((e) => [e.id, e.gender ?? FORMAT_GENDER[fmt] ?? null])));
  const auto = () => autoPairs(players.map((e) => ({ id: e.id, gender: genders[e.id], level: e.category ? stepOf(e.category) : null })), mixte);
  const [pairs, setPairs] = useState(() => (fixe ? auto() : []));
  const men = players.filter((e) => genders[e.id] === "M").length;
  const women = players.filter((e) => genders[e.id] === "F").length;
  const ungendered = mixte ? players.filter((e) => !genders[e.id]) : [];
  const complete = pairs.filter(([x, y]) => x != null && y != null);
  const T = complete.length;
  const badPair = mixte && complete.some(([x, y]) => !genders[x] || genders[x] === genders[y]);
  const maxCourts = fixe ? Math.floor(T / 2) : mixte ? Math.min(Math.floor(men / 2), Math.floor(women / 2)) : Math.floor(n / 4);
  const [courts, setCourts] = useState(Math.max(1, Math.min(a.courts, maxCourts)));
  const [mode, setMode] = useState("auto");
  const [rounds, setRounds] = useState(7);
  const [pts, setPts] = useState(24);
  const c = Math.min(courts, maxCourts);
  const rest = fixe ? 2 * (T - 2 * c) : n - 4 * c;
  // Cycle complet et planning équitable selon le mode
  const restTeams = T - 2 * c, restM = men - 2 * c, restF = women - 2 * c;
  const cycle = fixe ? (T % 2 ? T : T - 1) : mixte ? Math.max(men, women) : n - 1;
  const opts = fixe ? { cycle, fair: (r) => (restTeams === 0 ? r % cycle === 0 : (restTeams * r) % T === 0) }
    : mixte ? { cycle, fair: (r) => (restM || restF ? (restM * r) % men === 0 && (restF * r) % women === 0 : r % cycle === 0) } : {};
  const plan = mode === "auto" && c > 0 ? suggestPlan(fixe ? T : n, c, a.minutes, opts) : null;
  const r = plan ? plan.rounds : rounds;
  const p = plan ? plan.pts : pts;
  const blocker = ungendered.length ? tr("Format mixte : indiquez H ou F pour chaque joueur ci-dessous.")
    : fixe && T < 2 ? tr("Formez au moins 2 équipes.")
      : badPair ? tr("Format mixte : chaque équipe doit être un homme et une femme.")
        : c < 1 ? (mixte ? tr("Format mixte : il faut au moins 2 hommes et 2 femmes.") : tr("Il faut au moins 4 joueurs.")) : "";
  const fairText = !plan?.fair ? "" : rest ? (fixe ? tr("Chaque équipe se repose autant de fois") : mixte ? tr("Repos répartis équitablement") : tr("Tout le monde se repose autant de fois"))
    : fixe ? (plan.rounds === cycle ? tr("Chaque équipe rencontre une fois toutes les autres") : tr("Chaque équipe rencontre {k} fois toutes les autres", { k: plan.rounds / cycle }))
      : plan.rounds === cycle ? tr("Chacun joue une fois avec chaque partenaire") : tr("Chacun joue {k} fois avec chaque partenaire", { k: plan.rounds / cycle });
  const go = () => {
    if (blocker) return toast(blocker, { kind: "ko" });
    const inTeam = new Set(complete.flat());
    const roster = fixe ? players.filter((e) => inTeam.has(e.id)) : players;
    const pid = {};
    const t = {
      id: a.id, name: a.name, date: a.start ? ymd(a.start) : new Date().toISOString().slice(0, 10), pointsPerMatch: p, courts: c,
      gender_format: fmt, mode: fixe ? "fixe" : "tournant",
      players: roster.map((e) => {
        pid[e.id] = uid();
        return { id: pid[e.id], name: e.name, ...(genders[e.id] ? { gender: genders[e.id] } : {}), ...(e.player_id ? { player_id: e.player_id } : {}) };
      }),
      ...(fixe ? { teams: complete.map(([x, y]) => ({ id: uid(), players: [pid[x], pid[y]] })) } : {}),
      rounds: [], createdAt: Date.now(),
    };
    generateRounds(t, Math.min(40, Math.max(1, r)));
    onLaunched(t);
    toast(tr("Matchs générés : bon tournoi !"));
  };
  return (
    <Modal onClose={onClose} label={tr("Lancer le tournoi")}>
      <b className="sheet-title">{tr("Lancer le tournoi")} · {plural(n, "{n} joueur", "{n} joueurs")}{mixte ? ` · ${tr("{m} H · {f} F", { m: men, f: women })}` : ""}</b>
      {n < a.min_players && <div className="note">{tr("Seulement {n} inscrits sur les {min} prévus : vous pouvez lancer quand même.", { n, min: a.min_players })}</div>}
      {mixte && men !== women && !ungendered.length && <p className="mut small-p">{tr("Pas autant d'hommes que de femmes : ceux en surnombre se reposent à tour de rôle.")}</p>}
      {ungendered.length > 0 && (
        <div className="am-pairs">
          {ungendered.map((e) => <div key={e.id} className="am-line"><span>{e.name}</span><GenderToggle name={e.name} value={genders[e.id]} onChange={(v) => setGenders({ ...genders, [e.id]: v })} /></div>)}
        </div>
      )}
      {fixe && <PairsEditor players={players} pairs={pairs} setPairs={setPairs} genders={genders} mixte={mixte} onAuto={() => setPairs(auto())} />}
      <div className="am-line"><span>{tr("Terrains")}</span><Stepper label={tr("Terrains")} value={Math.max(1, c)} min={1} max={Math.max(1, maxCourts)} onChange={setCourts} /></div>
      <div className="seg mini" style={{ margin: "8px 0" }}>
        <button type="button" className={mode === "auto" ? "on" : ""} onClick={() => setMode("auto")}>{tr("Proposition idéale")}</button>
        <button type="button" className={mode === "manual" ? "on" : ""} onClick={() => { if (plan) { setRounds(plan.rounds); setPts(plan.pts); } setMode("manual"); }}>{tr("Je choisis")}</button>
      </div>
      {plan && (
        <div className="am-plan">
          <b>{tr(plan.rounds > 1 ? "{n} tours de {pts} points" : "{n} tour de {pts} points", { n: plan.rounds, pts: plan.pts })}</b>
          <span>{tr("≈ {total} au total ({planned} prévues) · {min} min par tour", { total: fmtDuration(Math.round(plan.total)), planned: fmtDuration(a.minutes), min: Math.round(roundMinutes(plan.pts)) })}</span>
          {fairText && <span className="am-ok"><Icon name="check" size={13} /> {fairText}</span>}
        </div>
      )}
      {mode === "manual" && (
        <>
          <div className="am-line"><span>{tr("Tours")}</span><Stepper label={tr("Tours")} value={rounds} min={1} max={40} onChange={setRounds} /></div>
          <div className="field"><span className="mut">{tr("Points par match")}</span>
            <div className="am-pts">{POINT_OPTIONS.map((v) => <button type="button" key={v} className={v === pts ? "on" : ""} onClick={() => setPts(v)}>{v}</button>)}</div>
            {(() => { const total = Math.round(rounds * roundMinutes(pts)); return <small className="mut">{tr("Durée estimée : {d}", { d: fmtDuration(total) })}{total > a.minutes ? tr(", soit {d} de plus que prévu.", { d: fmtDuration(total - a.minutes) }) : "."}</small>; })()}
          </div>
        </>
      )}
      <p className="mut small-p">{plural(c, "{n} terrain", "{n} terrains")} · {rest ? tr("{n} au repos à chaque tour", { n: rest }) + " · " : ""}{plural(r * c, "{n} match au total.", "{n} matchs au total.")}</p>
      {blocker && <div className="err">{blocker}</div>}
      <div className="actions"><button type="button" className="sec" onClick={onClose}>{tr("Annuler")}</button><button onClick={go} disabled={!!blocker}><Icon name="sparkles" size={16} /> {tr("Générer les matchs")}</button></div>
    </Modal>
  );
}

// Équipes fixes: une ligne par équipe (deux joueurs à choisir), « Auto » les forme d'un coup
function PairsEditor({ players, pairs, setPairs, genders, mixte, onAuto }) {
  const used = new Set(pairs.flat().filter((x) => x != null));
  const free = players.filter((e) => !used.has(e.id));
  const label = (e) => e.name + (mixte && genders[e.id] ? ` (${sexLetter(genders[e.id])})` : "");
  const setAt = (i, j, v) => {
    const id = players.find((e) => String(e.id) === v)?.id ?? null;
    setPairs(pairs.map((pr, k) => (k === i ? (j ? [pr[0], id] : [id, pr[1]]) : pr)));
  };
  const complete = pairs.filter(([x, y]) => x != null && y != null).length;
  return (
    <div className="am-pairs">
      <div className="row"><b>{tr("Équipes")} <span className="am-count">{complete}</span></b>
        <button type="button" className="small sec" onClick={onAuto}><Icon name="sparkles" size={14} /> {tr("Auto")}</button></div>
      {pairs.map((pr, i) => {
        const bad = mixte && pr[0] != null && pr[1] != null && genders[pr[0]] === genders[pr[1]];
        return (
          <div key={i} className={"am-pair" + (bad ? " bad" : "")}>
            <span className="am-pair-n">{i + 1}</span>
            {[0, 1].map((j) => (
              <select key={j} aria-label={tr("Équipe {n}, joueur {k}", { n: i + 1, k: j + 1 })} value={pr[j] ?? ""} onChange={(e) => setAt(i, j, e.target.value)}>
                <option value="">—</option>
                {players.filter((e) => e.id === pr[j] || !used.has(e.id)).map((e) => <option key={e.id} value={e.id}>{label(e)}</option>)}
              </select>
            ))}
            <button type="button" className="link" aria-label={tr("Retirer l'équipe {n}", { n: i + 1 })} onClick={() => setPairs(pairs.filter((_, k) => k !== i))}><Icon name="x" size={15} /></button>
          </div>
        );
      })}
      {free.length > 0 && (
        <p className="mut small-p">{tr("Sans équipe (ne jouent pas) : {names}", { names: free.map((e) => e.name).join(", ") })}
          {" "}<button type="button" className="link small-p" onClick={() => setPairs([...pairs, [null, null]])}><Icon name="plus" size={13} /> {tr("Ajouter une équipe")}</button></p>
      )}
    </div>
  );
}

// ---------- Tournoi lancé
function Tournament({ initial, a, go }) {
  const [t] = useState(() => structuredClone(initial));
  const [, refresh] = useState(0);
  const [tab, setTab] = useState("matches");
  const [score, setScore] = useState(null); // [tour, match]
  const [menu, setMenu] = useState(false);
  const [edit, setEdit] = useState(false);
  const commit = (msg) => { savePlay(t); refresh((x) => x + 1); if (msg) toast(msg); };
  const addRound = () => {
    t.rounds.push(makeRound(t));
    commit(tr("Tour {n} ajouté", { n: t.rounds.length }));
    setTimeout(() => document.getElementById(`round-${t.rounds.length - 1}`)?.scrollIntoView({ behavior: "smooth" }), 50);
  };
  return (
    <>
      <Back onClick={() => go("americano")} />
      <h1 style={{ marginTop: 10, marginBottom: 2 }}>{t.name}</h1>
      <div className="row am-sub">
        <p className="mut small-p cap1">{fmtWhen(a.start)} · {plural(t.players.length, "{n} joueur", "{n} joueurs")} · {plural(courtsInPlay(t), "{n} terrain", "{n} terrains")} · {tr("matchs en {n} points", { n: t.pointsPerMatch })}{t.gender_format === "mixte" ? ` · ${tr("mixte")}` : ""}{isFixe(t) ? ` · ${tr("équipes fixes")}` : ""}</p>
        <button className="small sec" onClick={() => setMenu(true)}><Icon name="sliders" size={15} /> {tr("Options")}</button>
      </div>
      <div className="seg" role="tablist" aria-label={tr("Affichage")} style={{ margin: "10px 0 14px" }}>
        <button role="tab" aria-selected={tab === "matches"} className={tab === "matches" ? "on" : ""} onClick={() => setTab("matches")}><Icon name="ball" size={15} /> {tr("Matchs")}</button>
        <button role="tab" aria-selected={tab === "ranking"} className={tab === "ranking" ? "on" : ""} onClick={() => setTab("ranking")}><Icon name="trophy" size={15} /> {tr("Classement")}</button>
      </div>
      {tab === "matches" ? <Matches t={t} onScore={(ri, mi) => setScore([ri, mi])} onAddRound={addRound} /> : <Ranking t={t} />}
      {score && <ScoreSheet t={t} ri={score[0]} mi={score[1]} onClose={() => setScore(null)} onSave={(done) => {
        setScore(null);
        const { done: d, total } = progress(t);
        commit(done && d === total ? tr("Tournoi terminé ! Regardez le classement") : "");
      }} />}
      {menu && <Menu t={t} onClose={() => setMenu(false)} onAction={async (x) => {
        setMenu(false);
        if (x === "share") shareRanking(t);
        if (x === "add") addRound();
        if (x === "remove") { t.rounds.pop(); commit(tr("Dernier tour supprimé")); }
        if (x === "players") setEdit(true);
        if (x === "restart" && await confirmDialog({ title: tr("Revenir aux inscriptions ?"), message: tr("Les matchs et les scores de ce tournoi seront effacés."), confirm: tr("Effacer les matchs"), danger: true })) {
          t.rounds = []; commit(tr("Matchs effacés")); location.reload();
        }
      }} />}
      {edit && <PlayersSheet t={t} onClose={() => setEdit(false)} onSave={(names) => {
        t.players.forEach((p) => { if (names[p.id]?.trim()) p.name = names[p.id].trim(); });
        commit(tr("Noms enregistrés")); setEdit(false);
      }} />}
    </>
  );
}

export function Matches({ t, onScore, onAddRound, me = [], autoScroll = true }) {
  const mine = (m) => me.length && [...m.a, ...m.b].some((x) => me.includes(x));
  const current = t.rounds.findIndex((r) => r.matches.some((m) => m.sa == null));
  useEffect(() => { if (autoScroll && current > 0) document.getElementById(`round-${current}`)?.scrollIntoView(); }, []);
  const nm = (id) => nameOf(t, id);
  return (
    <>
      {t.rounds.map((r, ri) => {
        const done = r.matches.filter((m) => m.sa != null).length;
        const finished = done === r.matches.length;
        return (
          <section key={ri} id={`round-${ri}`} className={"am-round" + (finished ? " done" : "")}>
            <div className="row am-round-head">
              <h2>{tr("Tour {n}", { n: ri + 1 })}{ri === current && <span className="am-live">{tr("En cours")}</span>}</h2>
              <span className="mut small-p">{finished ? <><Icon name="checkCircle" size={13} /> {tr("Terminé")}</> : `${done}/${r.matches.length}`}</span>
            </div>
            {r.matches.map((m, mi) => {
              const has = m.sa != null;
              return (
                <button key={mi} className={"card am-match" + (mine(m) ? " mine" : "")} disabled={!onScore} onClick={() => onScore?.(ri, mi)} aria-label={tr("Terrain {court} : {a1} et {a2} contre {b1} et {b2}", { court: m.court, a1: nm(m.a[0]), a2: nm(m.a[1]), b1: nm(m.b[0]), b2: nm(m.b[1]) }) + (has ? tr(", {sa} à {sb}", { sa: m.sa, sb: m.sb }) : tr(", saisir le score"))}>
                  <span className="am-court">{tr("Terrain {n}", { n: m.court })}</span>
                  <span className={"am-team" + (has && m.sa > m.sb ? " win" : "")}>{nm(m.a[0])}<br />{nm(m.a[1])}</span>
                  <span className={"am-score" + (has ? "" : " todo")}>{has ? <>{m.sa}<i>–</i>{m.sb}</> : onScore ? tr("Saisir") : "–"}</span>
                  <span className={"am-team right" + (has && m.sb > m.sa ? " win" : "")}>{nm(m.b[0])}<br />{nm(m.b[1])}</span>
                </button>
              );
            })}
            {r.rest.length > 0 && <p className="mut small-p am-rest">{tr("Au repos :")} {r.rest.map(nm).join(", ")}</p>}
          </section>
        );
      })}
      {onAddRound && <button className="sec am-cta" onClick={onAddRound}><Icon name="plus" size={16} /> {tr("Ajouter un tour")}</button>}
    </>
  );
}

// Classement: une ligne par joueur, ou par équipe en équipes fixes (« A & B »)
export function Ranking({ t, me = [], readOnly = false }) {
  const [rankMode, setRankMode] = useState("total");
  const fixe = isFixe(t);
  const isMe = (x) => (x.players ?? [x.id]).some((id) => me.includes(id));
  const list = standings(t);
  const uneven = new Set(list.map((x) => x.played)).size > 1;
  const mode = uneven ? rankMode : "total";
  const board = ranked(t, mode);
  const started = board.some((x) => x.played);
  const lastRank = board[board.length - 1].rank;
  const score = (x) => (mode === "avg" ? tr("{v} / match", { v: x.avg.toFixed(1) }) : tr("{v} pts", { v: x.pf }));
  const { done, total } = progress(t);
  const winners = board.filter((x) => x.rank === 1).map((x) => x.name).join(tr(" et "));

  return (
    <>
      {!started ? <p className="mut center" style={{ margin: "24px 0" }}><Icon name="trophy" size={28} /><br />{tr("Le classement apparaît après le premier score.")}</p>
        : done === total ? (
          <div className="hero am-banner"><Icon name="trophy" size={30} /><div><b>{tr("Tournoi terminé !")}</b><span>{tr("Bravo {names} !", { names: winners })}</span></div></div>
        ) : (
          <div className="card am-progress"><span><b>{done}</b> / {total} {tr("matchs joués")}</span><div className="am-bar"><span style={{ width: `${Math.round(100 * done / total)}%` }} /></div></div>
        )}
      {started && (
        <div className="am-podium">
          {[1, 0, 2].map((i) => board[i]).filter(Boolean).map((x) => (
            <div key={x.id} className={`am-step r${Math.min(x.rank, 4)}`}>
              <Avatar name={x.name} size={x.rank === 1 ? 46 : 38} />
              <b>{x.short ?? first(x.name)}</b>
              <span>{score(x)}</span>
              <div className="am-block">{x.rank}</div>
            </div>
          ))}
        </div>
      )}
      {uneven && (
        <div className="seg mini" style={{ marginBottom: 12 }}>
          <button className={mode === "total" ? "on" : ""} onClick={() => setRankMode("total")}>{tr("Total des points")}</button>
          <button className={mode === "avg" ? "on" : ""} onClick={() => setRankMode("avg")}>{tr("Moyenne par match")}</button>
        </div>
      )}
      <div className="card am-table-wrap">
        <table className="am-table">
          <thead><tr><th>#</th><th className="name">{tr(fixe ? "Équipe" : "Joueur")}</th><th>{tr("J")}</th><th>{tr("V")}</th><th>+/-</th>{uneven && <th>{tr("Moy.")}</th>}<th>{tr("Pts")}</th></tr></thead>
          <tbody>
            {board.map((x) => {
              const s = streak(x.form);
              return (
                <tr key={x.id} className={(x.rank === 1 && x.played ? "leader" : "") + (isMe(x) ? " me" : "")}>
                  <td><span className={`am-pos${x.played && x.rank <= 3 ? ` r${x.rank}` : ""}`}>{x.rank}</span></td>
                  <td className="name">
                    {x.name}
                    {x.played > 0 && s >= 2 && <span className="am-tag hot">{tr("{n} victoires", { n: s })}</span>}
                    {x.played > 0 && s <= -3 && <span className="am-tag cold">{tr("en difficulté")}</span>}
                    {x.played > 0 && x.rank === lastRank && lastRank > 3 && <span className="am-tag">{tr("bonne chance !")}</span>}
                    {x.form.length > 0 && <div className="am-form">{x.form.slice(-5).map((f, i) => <i key={i} className={f} />)}</div>}
                  </td>
                  <td>{x.played}</td><td>{x.won}</td><td>{x.diff > 0 ? "+" : ""}{x.diff}</td>
                  {uneven && <td>{x.avg.toFixed(1)}</td>}
                  <td className="pts">{x.pf}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mut small-p">{tr("Pastilles : les 5 derniers matchs (vert victoire, rouge défaite). J : joués · V : victoires · +/- : points marqués moins encaissés. Égalité départagée aux victoires puis au +/-.")}</p>
      {!readOnly && <button className="sec am-cta" onClick={() => shareRanking(t)}><Icon name="send" size={16} /> {tr("Partager le classement")}</button>}
    </>
  );
}

function ScoreSheet({ t, ri, mi, onClose, onSave }) {
  const m = t.rounds[ri].matches[mi];
  const total = t.pointsPerMatch;
  const start = m.sa ?? Math.floor(total / 2);
  const [a, setA] = useState(String(start));
  const [b, setB] = useState(String(m.sb ?? total - start));
  const clamp = (v) => Math.max(0, total ? Math.min(total, v) : v);
  const set = (side, v) => {
    v = clamp(Math.round(+v) || 0);
    if (side === "a") { setA(String(v)); if (total) setB(String(total - v)); } else { setB(String(v)); if (total) setA(String(total - v)); }
  };
  const type = (side, raw) => {
    (side === "a" ? setA : setB)(raw);
    if (total && raw !== "") (side === "a" ? setB : setA)(String(total - clamp(Math.round(+raw))));
  };
  const nm = (id) => nameOf(t, id);
  return (
    <Modal onClose={onClose} label={tr("Score du tour {r}, terrain {c}", { r: ri + 1, c: m.court })}>
      <form onSubmit={(e) => { e.preventDefault(); m.sa = clamp(Math.round(+a) || 0); m.sb = total ? total - m.sa : clamp(Math.round(+b) || 0); onSave(true); }} noValidate>
        <b className="sheet-title">{tr("Tour {n}", { n: ri + 1 })} · {tr("Terrain {n}", { n: m.court })}</b>
        {[["a", a], ["b", b]].map(([s, v]) => (
          <div key={s} className="am-score-row">
            <div className="am-names">{nm(m[s][0])}<br />{nm(m[s][1])}</div>
            <div className="am-stepper">
              <button type="button" aria-label={tr("Moins")} onClick={() => set(s, +v - 1)}>−</button>
              <input type="number" inputMode="numeric" min="0" max={total || undefined} aria-label={tr("Score")} value={v}
                onFocus={(e) => e.target.select()} onChange={(e) => type(s, e.target.value)} onBlur={(e) => set(s, e.target.value)} />
              <button type="button" aria-label={tr("Plus")} onClick={() => set(s, +v + 1)}>+</button>
            </div>
          </div>
        ))}
        <p className="mut small-p">{tr("Match en {n} points : le score de l'autre équipe se calcule tout seul.", { n: total })}</p>
        <div className="actions">
          {m.sa != null && <button type="button" className="sec" onClick={() => { m.sa = m.sb = null; onSave(false); }}>{tr("Effacer")}</button>}
          <button type="button" className="sec" onClick={onClose}>{tr("Annuler")}</button>
          <button>{tr("Valider")}</button>
        </div>
      </form>
    </Modal>
  );
}

function Menu({ t, onClose, onAction }) {
  const last = t.rounds[t.rounds.length - 1];
  const canRemove = t.rounds.length > 1 && last.matches.every((m) => m.sa == null);
  const items = [["share", "send", tr("Partager le classement")], ["add", "plus", tr("Ajouter un tour")],
    ...(canRemove ? [["remove", "x", tr("Supprimer le dernier tour")]] : []),
    ["players", "users", tr("Modifier les noms des joueurs")], ["restart", "repeat", tr("Revenir aux inscriptions")]];
  return (
    <Modal onClose={onClose} label={tr("Options du tournoi")}>
      <b className="sheet-title">{t.name}</b>
      <div className="am-menu">
        {items.map(([a, i, label]) => <button key={a} className={"sec" + (a === "restart" ? " danger" : "")} onClick={() => onAction(a)}><Icon name={i} size={16} /> {label}</button>)}
      </div>
      <button className="link center" style={{ width: "100%", marginTop: 8 }} onClick={onClose}>{tr("Fermer")}</button>
    </Modal>
  );
}

function PlayersSheet({ t, onClose, onSave }) {
  const [names, setNames] = useState(() => Object.fromEntries(t.players.map((p) => [p.id, p.name])));
  return (
    <Modal onClose={onClose} label={tr("Noms des joueurs")}>
      <form onSubmit={(e) => { e.preventDefault(); onSave(names); }}>
        <b className="sheet-title">{tr("Noms des joueurs")}</b>
        {t.players.map((p) => <label key={p.id} className="field"><input aria-label={tr("Nom de {name}", { name: p.name })} value={names[p.id]} onChange={(e) => setNames({ ...names, [p.id]: e.target.value })} /></label>)}
        <div className="actions"><button type="button" className="sec" onClick={onClose}>{tr("Annuler")}</button><button>{tr("Enregistrer")}</button></div>
      </form>
    </Modal>
  );
}

async function shareRanking(t) {
  const MEDALS = ["🥇", "🥈", "🥉"];
  const text = `🎾 ${t.name} – ${tr("classement")}\n\n`
    + ranked(t, "total").map((x) => `${MEDALS[x.rank - 1] || `${x.rank}.`} ${x.name} – ${tr("{v} pts", { v: x.pf })} (${plural(x.won, "{n} victoire", "{n} victoires")})`
      + (streak(x.form) >= 2 ? " 🔥" : "")).join("\n")
    + "\n\nPadel Boost";
  try {
    if (navigator.share) { await navigator.share({ text }); return; }
    await navigator.clipboard.writeText(text);
    toast(tr("Classement copié : collez-le dans WhatsApp"));
  } catch (err) {
    if (err.name !== "AbortError") toastError(new Error(tr("Partage impossible sur cet appareil")));
  }
}
