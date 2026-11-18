// Americano du coach: inscriptions (ses joueurs, lien à partager, demandes de ses joueurs), confirmé à partir de
// 8 joueurs, puis le tournoi: à chaque tour les partenaires changent, chacun additionne ses points.
// La logique du tournoi (tours équilibrés, proposition selon la durée, classement) vient telle quelle d'Americano
// Treffel (americano/engine.js); ici, seulement les écrans, au style de Padel Boost.
import { useEffect, useState } from "react";
import { api, peek, toDate } from "./api.js";
import Icon from "./Icon.jsx";
import { confirmDialog, Modal, toast, toastError } from "./feedback.jsx";
import { Avatar, CategoryBadge, DateSelect, Loading, TimeSelect } from "./ui.jsx";
import {
  DURATION_OPTIONS, POINT_OPTIONS, courtsInPlay, generateRounds, makeRound, progress, ranked, roundMinutes, standings, streak, suggestPlan, uid,
} from "./americano/engine.js";

const CATEGORIES = ["P25", "P50", "P100", "P250", "P500", "P1000"].flatMap((t) => [t + "-", t + "+"]);
const MAX_LEVELS = 4; // mélange de 4 niveaux au plus
const stepOf = (c) => Math.max(0, CATEGORIES.indexOf(c));
const levelOk = (a, cat) => !a.level_min || (stepOf(a.level_min) <= stepOf(cat) && stepOf(cat) <= stepOf(a.level_max));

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
    else if (!warned) { warned = true; toast("Hors ligne : les scores sont gardés sur ce téléphone et envoyés au retour du réseau", { kind: "ko" }); }
  } finally {
    syncing = false;
  }
  if (Object.keys(pending).length && !warned) setTimeout(sync, 3000);
}
if (typeof window !== "undefined") window.addEventListener("online", () => { warned = false; sync(); });

// ---------- Petits outils
const TZ = "Africa/Tunis";
const plural = (n, w) => `${n} ${w}${n > 1 ? "s" : ""}`;
const fmtDuration = (min) => { const h = Math.floor(min / 60), m = min % 60; return h ? `${h}h${m ? String(m).padStart(2, "0") : ""}` : `${m} min`; };
const fmtWhen = (iso) => iso ? toDate(iso).toLocaleString("fr-FR", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(":", " h ") : "Date à préciser";
const ymd = (iso) => toDate(iso).toLocaleDateString("fr-CA", { timeZone: TZ });
const hm = (iso) => toDate(iso).toLocaleTimeString("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const nameOf = (t, id) => (t.players.find((p) => p.id === id) || { name: "?" }).name;
const first = (n) => n.split(" ")[0];
const norm = (s) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export async function copyLink(path, text) {
  const url = location.origin + path;
  try { await navigator.clipboard.writeText(url); toast(text ?? "Lien copié : envoyez-le à qui vous voulez"); } catch { window.prompt?.("Copiez ce lien", url); }
}

export default function Americano({ sub, go }) {
  if (sub === "nouveau") return <AmericanoForm go={go} />;
  if (sub) return <AmericanoPage key={sub} id={sub} go={go} />;
  return <AmericanoList go={go} />;
}

function Back({ onClick, label = "Retour" }) {
  return <button className="small sec" onClick={onClick}><Icon name="chevL" size={15} /> {label}</button>;
}

// Petit compteur −/+: pas de zéro à effacer, un toucher suffit
function Stepper({ value, onChange, min = 1, max = 64, label }) {
  const set = (v) => onChange(Math.max(min, Math.min(max, v)));
  return (
    <div className="am-stepper" role="group" aria-label={label}>
      <button type="button" aria-label={`${label} : moins`} onClick={() => set(value - 1)} disabled={value <= min}>−</button>
      <input type="number" inputMode="numeric" aria-label={label} value={value} onFocus={(e) => e.target.select()}
        onChange={(e) => { const v = parseInt(e.target.value, 10); if (!Number.isNaN(v)) set(v); }} />
      <button type="button" aria-label={`${label} : plus`} onClick={() => set(value + 1)} disabled={value >= max}>+</button>
    </div>
  );
}

function Status({ a }) {
  if (a.cancelled) return <span className="am-badge off">Annulé</span>;
  if (a.launched) return <span className="am-badge done"><Icon name="ball" size={13} /> Tournoi lancé</span>;
  if (a.confirmed) return <span className="am-badge done"><Icon name="check" size={13} /> Confirmé · {a.count}/{a.max_players}</span>;
  return <span className="am-badge">{a.count}/{a.min_players} inscrits</span>;
}

// ---------- Liste
function AmericanoList({ go }) {
  const [list, setList] = useState(() => peek("/americanos") ?? null);
  useEffect(() => { api("/americanos").then(setList).catch((x) => { setList((l) => l ?? []); toastError(x); }); }, []);
  return (
    <>
      <Back onClick={() => go("planning")} label="Planning" />
      <section className="hero am-hero">
        <div>
          <span className="pill">Tournoi</span>
          <h1>Americano</h1>
          <p>Invitez vos joueurs ou partagez un lien : confirmé dès 8 inscrits. Le jour J, tours, terrains et classement sont faits pour vous.</p>
        </div>
        <Icon name="trophy" size={44} />
      </section>
      <button className="am-cta" onClick={() => go("americano/nouveau")}><Icon name="plus" size={18} /> Organiser un americano</button>
      {list === null && <Loading rows={2} />}
      {list?.length > 0 && <h2>Mes americanos</h2>}
      {list?.map((a) => (
        <button key={a.id} className="card am-card" onClick={() => go(`americano/${a.id}`)}>
          <span className="am-card-txt">
            <b>{a.name}</b>
            <span className="mut small-p cap1">{fmtWhen(a.start)}{a.club ? ` · ${a.club}` : ""}</span>
            <span className="mut small-p">{a.level}{a.requests > 0 && <b className="am-req"> · {plural(a.requests, "demande")}</b>}</span>
          </span>
          <Status a={a} />
        </button>
      ))}
      {list?.length === 0 && <p className="mut center" style={{ marginTop: 18 }}>Aucun americano pour l'instant : organisez le premier avec vos joueurs.</p>}
    </>
  );
}

// ---------- Création / modification
function AmericanoForm({ go, a }) {
  const today = new Date().toLocaleDateString("fr-CA", { timeZone: TZ });
  const [f, setF] = useState(() => ({
    name: a?.name ?? "Americano", date: a?.start ? ymd(a.start) : today, time: a?.start ? hm(a.start) : "18:00", club: a?.club ?? "",
    courts: a?.courts ?? 2, minutes: a?.minutes ?? 120, mode: a?.level_min ? "niveau" : "libre",
    level_min: a?.level_min ?? "P250-", level_max: a?.level_max ?? "P500+", min_players: a?.min_players ?? 8,
    max_players: a?.max_players ?? 8, announce: true,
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
  const levelErr = f.mode === "niveau" && (span < 0 ? "Le niveau le plus bas doit être sous le plus haut." : span > MAX_LEVELS - 1 ? `${MAX_LEVELS} niveaux au plus (par exemple de P250- à P500+).` : "");
  const range = f.mode === "niveau" ? CATEGORIES.slice(stepOf(f.level_min), stepOf(f.level_max) + 1) : [];

  async function submit(e) {
    e.preventDefault();
    if (levelErr) return toast(levelErr, { kind: "ko" });
    setBusy(true);
    const body = {
      name: f.name, start: `${f.date}T${f.time}:00+01:00`, club: f.club, courts: f.courts, minutes: f.minutes,
      level_min: f.mode === "niveau" ? f.level_min : null, level_max: f.mode === "niveau" ? f.level_max : null,
      min_players: f.min_players, max_players: f.max_players,
      ...(a ? {} : { player_ids: picked.map((p) => p.id), guests, announce: f.announce }),
    };
    try {
      const r = await api(a ? `/americanos/${a.id}` : "/americanos", { method: a ? "PUT" : "POST", body });
      toast(a ? "Americano modifié" : f.announce ? "Americano créé : vos joueurs sont prévenus" : "Americano créé");
      go(`americano/${r.id}`);
      if (a) location.reload();
    } catch (x) { toastError(x); setBusy(false); }
  }

  return (
    <form onSubmit={submit} noValidate>
      <Back onClick={() => go(a ? `americano/${a.id}` : "americano")} />
      <h1 style={{ marginTop: 10 }}>{a ? "Modifier l'americano" : "Nouvel americano"}</h1>
      <div className="card">
        <label className="field"><span className="mut">Nom</span><input value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <div className="grid2">
          <label className="field"><span className="mut">Jour</span><DateSelect label="Jour" value={f.date} onChange={(v) => set({ date: v })} /></label>
          <label className="field"><span className="mut">Heure</span><TimeSelect label="Heure" value={f.time} onChange={(v) => set({ time: v })} /></label>
        </div>
        <ClubField value={f.club} onChange={(v) => set({ club: v })} />
      </div>

      <h2>Format</h2>
      <div className="card">
        <div className="am-line"><span>Terrains</span><Stepper label="Terrains" value={f.courts} min={1} max={20} onChange={(v) => set({ courts: v })} /></div>
        <div className="field"><span className="mut">Durée</span>
          <div className="seg mini">{DURATION_OPTIONS.map((v) => <button type="button" key={v} className={v === f.minutes ? "on" : ""} onClick={() => set({ minutes: v })}>{fmtDuration(v)}</button>)}</div>
        </div>
        <div className="am-line"><span>Confirmé à partir de<small className="mut"> joueurs</small></span><Stepper label="Minimum de joueurs" value={f.min_players} min={4} max={64} onChange={(v) => set({ min_players: v })} /></div>
        <div className="am-line"><span>Places<small className="mut"> au plus</small></span><Stepper label="Places" value={f.max_players} min={f.min_players} max={64} onChange={(v) => { setMaxTouched(true); set({ max_players: v }); }} /></div>
      </div>

      <h2>Niveau</h2>
      <div className="card">
        <div className="seg mini">
          <button type="button" className={f.mode === "libre" ? "on" : ""} onClick={() => set({ mode: "libre" })}>Libre</button>
          <button type="button" className={f.mode === "niveau" ? "on" : ""} onClick={() => set({ mode: "niveau" })}>Niveau visé</button>
        </div>
        {f.mode === "libre" ? <p className="mut small-p">Tous les niveaux : vous choisissez qui vous invitez.</p> : (
          <>
            <div className="grid2" style={{ marginTop: 10 }}>
              <label className="field"><span className="mut">De</span>
                <select value={f.level_min} onChange={(e) => set({ level_min: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
              <label className="field"><span className="mut">À</span>
                <select value={f.level_max} onChange={(e) => set({ level_max: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
            </div>
            {levelErr ? <div className="err">{levelErr}</div>
              : <p className="mut small-p">Ensemble : {range.join(", ")}. {MAX_LEVELS} niveaux au plus. Seuls ces joueurs sont prévenus et peuvent s'inscrire.</p>}
          </>
        )}
      </div>

      {!a && (
        <>
          <h2>Joueurs <span className="am-count">{picked.length + guests.length}</span></h2>
          <div className="card">
            <PlayerPicker picked={picked} setPicked={setPicked} guests={guests} setGuests={setGuests} fits={(p) => f.mode === "libre" || levelOk(f, p.category)} />
          </div>
          <label className="check" style={{ margin: "10px 2px" }}>
            <input type="checkbox" checked={f.announce} onChange={(e) => set({ announce: e.target.checked })} />
            Prévenir mes autres joueurs{f.mode === "niveau" ? " de ce niveau" : ""} (notification dans l'appli : ils demandent leur place, vous confirmez)
          </label>
          <p className="mut small-p">Après la création : un lien à partager à n'importe qui pour rejoindre directement.</p>
        </>
      )}
      <button className="am-cta" disabled={busy || !!levelErr}><Icon name={a ? "check" : "sparkles"} size={18} /> {a ? "Enregistrer" : "Créer l'americano"}</button>
    </form>
  );
}

function ClubField({ value, onChange }) {
  const [clubs, setClubs] = useState(() => peek("/clubs") ?? []);
  useEffect(() => { api("/clubs").then(setClubs).catch(() => {}); }, []);
  const names = [...new Set((clubs ?? []).map((c) => c.name).filter(Boolean))];
  return (
    <label className="field"><span className="mut">Club</span>
      <input list="am-clubs" value={value} placeholder="Ex. Gammarth Padel" onChange={(e) => onChange(e.target.value)} />
      <datalist id="am-clubs">{names.map((n) => <option key={n} value={n} />)}</datalist>
    </label>
  );
}

// Joueurs du coach (déjà entraînés chez lui, inscrits par son lien, venus d'un americano) + invités sans compte
function PlayerPicker({ picked, setPicked, guests, setGuests, fits = () => true, exclude = new Set() }) {
  const [roster, setRoster] = useState(() => peek("/players") ?? null);
  const [q, setQ] = useState("");
  const [guest, setGuest] = useState("");
  useEffect(() => { api("/players").then(setRoster).catch(() => setRoster((r) => r ?? [])); }, []);
  const on = (p) => picked.some((x) => x.id === p.id);
  const toggle = (p) => setPicked(on(p) ? picked.filter((x) => x.id !== p.id) : [...picked, p]);
  const addGuests = (raw) => {
    const names = raw.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
    const known = new Set([...guests, ...picked.map((p) => p.name)].map(norm));
    const add = names.filter((s) => { if (known.has(norm(s))) { toast(`${s} est déjà dans la liste`, { kind: "ko" }); return false; } known.add(norm(s)); return true; });
    setGuests([...guests, ...add]);
  };
  const list = (roster ?? []).filter((p) => !exclude.has(p.id) && norm(p.name).includes(norm(q)));
  const good = list.filter(fits), other = list.filter((p) => !fits(p));
  const Pick = ({ p }) => (
    <button type="button" className={"am-pick" + (on(p) ? " on" : "")} aria-pressed={on(p)} onClick={() => toggle(p)}>
      <Avatar name={p.name} size={28} /><span className="am-pick-name">{p.name}</span><CategoryBadge category={p.category} />{on(p) && <Icon name="check" size={16} />}
    </button>
  );
  return (
    <>
      {(picked.length > 0 || guests.length > 0) && (
        <div className="chips am-chips">
          {picked.map((p) => <span key={p.id} className="am-chip">{p.name}<button type="button" aria-label={`Retirer ${p.name}`} onClick={() => toggle(p)}><Icon name="x" size={12} /></button></span>)}
          {guests.map((g, i) => <span key={g} className="am-chip guest">{g}<button type="button" aria-label={`Retirer ${g}`} onClick={() => setGuests(guests.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button></span>)}
        </div>
      )}
      <span className="mut small-p">Mes joueurs</span>
      {roster?.length > 6 && <div className="searchbox" style={{ margin: "6px 0" }}><Icon name="search" size={16} /><input placeholder="Rechercher…" aria-label="Rechercher un joueur" value={q} onChange={(e) => setQ(e.target.value)} /></div>}
      {roster === null ? <div className="skel" style={{ height: 44 }} /> : (
        <div className="am-roster">
          {good.map((p) => <Pick key={p.id} p={p} />)}
          {!list.length && <p className="mut small-p">Pas de joueur ici : ajoutez des invités ou partagez le lien.</p>}
        </div>
      )}
      {other.length > 0 && <details className="am-other"><summary className="mut small-p">{plural(other.length, "autre joueur")} hors du niveau visé</summary><div className="am-roster">{other.map((p) => <Pick key={p.id} p={p} />)}</div></details>}
      <label className="field" style={{ marginTop: 10 }}><span className="mut">Invité sans compte (nom seul)</span>
        <div className="am-add">
          <input placeholder="Nom du joueur" value={guest} enterKeyHint="enter" autoComplete="off" onChange={(e) => setGuest(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addGuests(guest); setGuest(""); } }}
            onPaste={(e) => { const txt = e.clipboardData.getData("text"); if (/[\n,;]/.test(txt)) { e.preventDefault(); addGuests(txt); } }} />
          <button type="button" className="sec" onClick={() => { addGuests(guest); setGuest(""); }}>Ajouter</button>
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
  const load = () => api(`/americanos/${id}`).then(setA).catch((x) => setErr(x.message));
  useEffect(() => { load(); }, [id]);
  if (err && !a) return <><Back onClick={() => go("americano")} /><p className="err">{err}</p></>;
  if (!a) return <Loading />;
  if (edit) return <AmericanoForm a={a} go={(to) => { setEdit(false); go(to); }} />;
  const play = pending[a.id] ?? a.data; // scores pas encore envoyés: ceux du téléphone
  if (play?.rounds?.length) return <Tournament t={structuredClone(play)} a={a} go={go} />;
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
  const VIA = { coach: "ajouté par vous", lien: "par le lien", demande: "a demandé" };
  return (
    <>
      <Back onClick={() => go("americano")} />
      <h1 style={{ marginTop: 10, marginBottom: 2 }}>{a.name}</h1>
      <p className="mut small-p cap1" style={{ marginTop: 0 }}>{fmtWhen(a.start)} · {fmtDuration(a.minutes)}{a.club ? ` · ${a.club}` : ""} · {plural(a.courts, "terrain")}</p>
      <div className="row" style={{ gap: 6, justifyContent: "flex-start", flexWrap: "wrap", margin: "6px 0 12px" }}>
        <span className="am-badge lvl">{a.level}</span><Status a={a} />
      </div>
      {a.cancelled && <div className="note">Cet americano est annulé : les inscrits ont été prévenus.</div>}

      <div className="card am-progress">
        <span><b>{confirmed.length}</b> / {a.max_players} inscrits {a.confirmed ? <span className="am-ok"> · confirmé</span> : <span className="mut"> · confirmé dès {a.min_players}{missing ? ` (encore ${missing})` : ""}</span>}</span>
        <div className="am-bar"><span style={{ width: `${Math.min(100, Math.round(100 * confirmed.length / a.max_players))}%` }} /><i style={{ left: `${Math.round(100 * a.min_players / a.max_players)}%` }} /></div>
      </div>

      {!a.cancelled && (
        <div className="am-share card">
          <div><b>Lien pour rejoindre</b><span className="mut small-p">Envoyez-le à n'importe qui : il rejoint directement (et crée son compte s'il n'en a pas). Il devient l'un de vos joueurs.</span></div>
          <div className="am-share-btns">
            <button className="small" onClick={() => copyLink(a.join_path)}><Icon name="copy" size={15} /> Copier le lien</button>
            <a className="btnlink small sec" target="_blank" rel="noreferrer"
              href={`https://wa.me/?text=${encodeURIComponent(`J'organise un americano de padel « ${a.name} » (${fmtWhen(a.start)}${a.club ? `, ${a.club}` : ""}). Inscris-toi ici : ${location.origin}${a.join_path}`)}`}>
              <Icon name="whatsapp" size={15} /> WhatsApp</a>
          </div>
        </div>
      )}

      {requests.length > 0 && (
        <>
          <h2 className="red-h"><span className="dot" /> Demandes à confirmer</h2>
          {requests.map((e) => (
            <div key={e.id} className="card am-entry">
              <Avatar name={e.name} size={36} /><span className="am-entry-name"><b>{e.name}</b> <CategoryBadge category={e.category} /></span>
              <div className="am-entry-act">
                <button className="small" onClick={() => act(`/entries/${e.id}/accept`, undefined, `${first(e.name)} est inscrit et prévenu`)}><Icon name="check" size={15} /> Confirmer</button>
                <button className="small sec danger" onClick={() => act(`/entries/${e.id}/refuse`, undefined, "Demande refusée")} aria-label={`Refuser ${e.name}`}><Icon name="x" size={15} /></button>
              </div>
            </div>
          ))}
        </>
      )}

      <div className="row"><h2>Inscrits</h2>{!a.cancelled && confirmed.length < a.max_players && <button className="small sec" onClick={() => setAdding(true)}><Icon name="userPlus" size={15} /> Ajouter</button>}</div>
      {!confirmed.length && <p className="mut small-p">Personne pour l'instant : ajoutez vos joueurs ou partagez le lien.</p>}
      <div className="am-entries">
        {confirmed.map((e) => (
          <div key={e.id} className="am-entry-row">
            <Avatar name={e.name} size={30} />
            <span className="am-entry-name"><b>{e.name}</b> {e.category ? <CategoryBadge category={e.category} /> : <span className="am-tag">invité</span>}<small className="mut"> {VIA[e.via]}</small></span>
            {!a.cancelled && <button className="link small-p" aria-label={`Retirer ${e.name}`} onClick={async () => (await confirmDialog({ title: `Retirer ${e.name} ?`, confirm: "Retirer", danger: true })) && act(`/entries/${e.id}`, { method: "DELETE" })}><Icon name="x" size={15} /></button>}
          </div>
        ))}
      </div>

      {!a.cancelled && (
        <>
          <button className="am-cta" disabled={confirmed.length < 4} onClick={() => setLaunch(true)}><Icon name="ball" size={18} /> Lancer le tournoi</button>
          {confirmed.length < 4 && <p className="mut small-p center">Il faut au moins 4 inscrits pour lancer le tournoi.</p>}
          <div className="am-menu" style={{ marginTop: 14 }}>
            <button className="sec" onClick={onEdit}><Icon name="edit" size={16} /> Modifier (date, format, niveau)</button>
            <button className="sec danger" onClick={async () => (await confirmDialog({ title: `Annuler « ${a.name} » ?`, message: "Les inscrits seront prévenus.", confirm: "Annuler l'americano", cancel: "Retour", danger: true })) && act("/cancel", undefined, "Americano annulé, inscrits prévenus")}><Icon name="x" size={16} /> Annuler l'americano</button>
          </div>
        </>
      )}
      {a.cancelled && <button className="sec danger am-cta" onClick={async () => { if (await confirmDialog({ title: "Supprimer définitivement ?", confirm: "Supprimer", danger: true })) { await api(`/americanos/${a.id}`, { method: "DELETE" }); go("americano"); } }}><Icon name="trash" size={16} /> Supprimer</button>}

      {adding && <AddPlayers a={a} onClose={() => setAdding(false)} onDone={(x) => { setA(x); setAdding(false); }} />}
      {launch && <LaunchSheet a={a} players={confirmed} onClose={() => setLaunch(false)} onLaunched={(t) => { savePlay(t); setA({ ...a, data: t, launched: true }); }} />}
    </>
  );
}

function AddPlayers({ a, onClose, onDone }) {
  const [picked, setPicked] = useState([]);
  const [guests, setGuests] = useState([]);
  const exclude = new Set(a.entries.filter((e) => e.player_id && e.status === "confirme").map((e) => e.player_id));
  const save = async () => {
    try { onDone(await api(`/americanos/${a.id}/entries`, { method: "POST", body: { player_ids: picked.map((p) => p.id), guests } })); toast("Joueurs inscrits et prévenus"); } catch (x) { toastError(x); }
  };
  return (
    <Modal onClose={onClose} label="Ajouter des joueurs">
      <b className="sheet-title">Ajouter des joueurs</b>
      <PlayerPicker picked={picked} setPicked={setPicked} guests={guests} setGuests={setGuests} exclude={exclude} fits={(p) => levelOk(a, p.category)} />
      <div className="actions"><button type="button" className="sec" onClick={onClose}>Annuler</button><button disabled={!picked.length && !guests.length} onClick={save}>Inscrire</button></div>
    </Modal>
  );
}

// Lancer: tours et points proposés pour la durée (ou au choix), puis génération des matchs (moteur d'origine)
function LaunchSheet({ a, players, onClose, onLaunched }) {
  const n = players.length;
  const [courts, setCourts] = useState(Math.max(1, Math.min(a.courts, Math.floor(n / 4))));
  const [mode, setMode] = useState("auto");
  const [rounds, setRounds] = useState(7);
  const [pts, setPts] = useState(24);
  const c = Math.min(courts, Math.floor(n / 4));
  const rest = n - 4 * c;
  const plan = mode === "auto" ? suggestPlan(n, c, a.minutes) : null;
  const r = plan ? plan.rounds : rounds;
  const p = plan ? plan.pts : pts;
  const go = () => {
    const t = {
      id: a.id, name: a.name, date: a.start ? ymd(a.start) : new Date().toISOString().slice(0, 10), pointsPerMatch: p, courts: c,
      players: players.map((e) => ({ id: uid(), name: e.name, ...(e.player_id ? { player_id: e.player_id } : {}) })),
      rounds: [], createdAt: Date.now(),
    };
    generateRounds(t, Math.min(40, Math.max(1, r)));
    onLaunched(t);
    toast("Matchs générés : bon tournoi !");
  };
  return (
    <Modal onClose={onClose} label="Lancer le tournoi">
      <b className="sheet-title">Lancer le tournoi · {plural(n, "joueur")}</b>
      {n < a.min_players && <div className="note">Seulement {n} inscrits sur les {a.min_players} prévus : vous pouvez lancer quand même.</div>}
      <div className="am-line"><span>Terrains</span><Stepper label="Terrains" value={courts} min={1} max={Math.max(1, Math.floor(n / 4))} onChange={setCourts} /></div>
      <div className="seg mini" style={{ margin: "8px 0" }}>
        <button type="button" className={mode === "auto" ? "on" : ""} onClick={() => setMode("auto")}>Proposition idéale</button>
        <button type="button" className={mode === "manual" ? "on" : ""} onClick={() => { if (plan) { setRounds(plan.rounds); setPts(plan.pts); } setMode("manual"); }}>Je choisis</button>
      </div>
      {plan && (
        <div className="am-plan">
          <b>{plural(plan.rounds, "tour")} de {plan.pts} points</b>
          <span>≈ {fmtDuration(Math.round(plan.total))} au total ({fmtDuration(a.minutes)} prévues) · {Math.round(roundMinutes(plan.pts))} min par tour</span>
          {plan.fair && <span className="am-ok"><Icon name="check" size={13} /> {rest ? "Tout le monde se repose autant de fois"
            : `Chacun joue ${plan.rounds === n - 1 ? "une fois" : `${plan.rounds / (n - 1)} fois`} avec chaque partenaire`}</span>}
        </div>
      )}
      {mode === "manual" && (
        <>
          <div className="am-line"><span>Tours</span><Stepper label="Tours" value={rounds} min={1} max={40} onChange={setRounds} /></div>
          <div className="field"><span className="mut">Points par match</span>
            <div className="am-pts">{POINT_OPTIONS.map((v) => <button type="button" key={v} className={v === pts ? "on" : ""} onClick={() => setPts(v)}>{v}</button>)}</div>
            {(() => { const total = Math.round(rounds * roundMinutes(pts)); return <small className="mut">Durée estimée : {fmtDuration(total)}{total > a.minutes ? `, soit ${fmtDuration(total - a.minutes)} de plus que prévu.` : "."}</small>; })()}
          </div>
        </>
      )}
      <p className="mut small-p">{plural(c, "terrain")} · {rest ? `${rest} au repos à chaque tour · ` : ""}{plural(r * c, "match")} au total.</p>
      <div className="actions"><button type="button" className="sec" onClick={onClose}>Annuler</button><button onClick={go}><Icon name="sparkles" size={16} /> Générer les matchs</button></div>
    </Modal>
  );
}

// ---------- Tournoi lancé
function Tournament({ t, a, go }) {
  const [, refresh] = useState(0);
  const [tab, setTab] = useState("matches");
  const [score, setScore] = useState(null); // [tour, match]
  const [menu, setMenu] = useState(false);
  const [edit, setEdit] = useState(false);
  const commit = (msg) => { savePlay(t); refresh((x) => x + 1); if (msg) toast(msg); };
  const addRound = () => {
    t.rounds.push(makeRound(t));
    commit(`Tour ${t.rounds.length} ajouté`);
    setTimeout(() => document.getElementById(`round-${t.rounds.length - 1}`)?.scrollIntoView({ behavior: "smooth" }), 50);
  };
  return (
    <>
      <Back onClick={() => go("americano")} />
      <h1 style={{ marginTop: 10, marginBottom: 2 }}>{t.name}</h1>
      <div className="row am-sub">
        <p className="mut small-p cap1">{fmtWhen(a.start)} · {plural(t.players.length, "joueur")} · {plural(courtsInPlay(t), "terrain")} · matchs en {t.pointsPerMatch} points</p>
        <button className="small sec" onClick={() => setMenu(true)}><Icon name="sliders" size={15} /> Options</button>
      </div>
      <div className="seg" role="tablist" aria-label="Affichage" style={{ margin: "10px 0 14px" }}>
        <button role="tab" aria-selected={tab === "matches"} className={tab === "matches" ? "on" : ""} onClick={() => setTab("matches")}><Icon name="ball" size={15} /> Matchs</button>
        <button role="tab" aria-selected={tab === "ranking"} className={tab === "ranking" ? "on" : ""} onClick={() => setTab("ranking")}><Icon name="trophy" size={15} /> Classement</button>
      </div>
      {tab === "matches" ? <Matches t={t} onScore={(ri, mi) => setScore([ri, mi])} onAddRound={addRound} /> : <Ranking t={t} />}
      {score && <ScoreSheet t={t} ri={score[0]} mi={score[1]} onClose={() => setScore(null)} onSave={(done) => {
        setScore(null);
        const { done: d, total } = progress(t);
        commit(done && d === total ? "Tournoi terminé ! Regardez le classement" : "");
      }} />}
      {menu && <Menu t={t} onClose={() => setMenu(false)} onAction={async (x) => {
        setMenu(false);
        if (x === "share") shareRanking(t);
        if (x === "add") addRound();
        if (x === "remove") { t.rounds.pop(); commit("Dernier tour supprimé"); }
        if (x === "players") setEdit(true);
        if (x === "restart" && await confirmDialog({ title: "Revenir aux inscriptions ?", message: "Les matchs et les scores de ce tournoi seront effacés.", confirm: "Effacer les matchs", danger: true })) {
          t.rounds = []; commit("Matchs effacés"); location.reload();
        }
      }} />}
      {edit && <PlayersSheet t={t} onClose={() => setEdit(false)} onSave={(names) => {
        t.players.forEach((p) => { if (names[p.id]?.trim()) p.name = names[p.id].trim(); });
        commit("Noms enregistrés"); setEdit(false);
      }} />}
    </>
  );
}

function Matches({ t, onScore, onAddRound }) {
  const current = t.rounds.findIndex((r) => r.matches.some((m) => m.sa == null));
  useEffect(() => { if (current > 0) document.getElementById(`round-${current}`)?.scrollIntoView(); }, []);
  const nm = (id) => nameOf(t, id);
  return (
    <>
      {t.rounds.map((r, ri) => {
        const done = r.matches.filter((m) => m.sa != null).length;
        const finished = done === r.matches.length;
        return (
          <section key={ri} id={`round-${ri}`} className={"am-round" + (finished ? " done" : "")}>
            <div className="row am-round-head">
              <h2>Tour {ri + 1}{ri === current && <span className="am-live">En cours</span>}</h2>
              <span className="mut small-p">{finished ? <><Icon name="checkCircle" size={13} /> Terminé</> : `${done}/${r.matches.length}`}</span>
            </div>
            {r.matches.map((m, mi) => {
              const has = m.sa != null;
              return (
                <button key={mi} className="card am-match" onClick={() => onScore(ri, mi)} aria-label={`Terrain ${m.court} : ${nm(m.a[0])} et ${nm(m.a[1])} contre ${nm(m.b[0])} et ${nm(m.b[1])}${has ? `, ${m.sa} à ${m.sb}` : ", saisir le score"}`}>
                  <span className="am-court">Terrain {m.court}</span>
                  <span className={"am-team" + (has && m.sa > m.sb ? " win" : "")}>{nm(m.a[0])}<br />{nm(m.a[1])}</span>
                  <span className={"am-score" + (has ? "" : " todo")}>{has ? <>{m.sa}<i>–</i>{m.sb}</> : "Saisir"}</span>
                  <span className={"am-team right" + (has && m.sb > m.sa ? " win" : "")}>{nm(m.b[0])}<br />{nm(m.b[1])}</span>
                </button>
              );
            })}
            {r.rest.length > 0 && <p className="mut small-p am-rest">Au repos : {r.rest.map(nm).join(", ")}</p>}
          </section>
        );
      })}
      <button className="sec am-cta" onClick={onAddRound}><Icon name="plus" size={16} /> Ajouter un tour</button>
    </>
  );
}

function Ranking({ t }) {
  const [rankMode, setRankMode] = useState("total");
  const list = standings(t);
  const uneven = new Set(list.map((x) => x.played)).size > 1;
  const mode = uneven ? rankMode : "total";
  const board = ranked(t, mode);
  const started = board.some((x) => x.played);
  const lastRank = board[board.length - 1].rank;
  const score = (x) => (mode === "avg" ? `${x.avg.toFixed(1)} / match` : `${x.pf} pts`);
  const { done, total } = progress(t);
  const winners = board.filter((x) => x.rank === 1).map((x) => x.name).join(" et ");

  return (
    <>
      {!started ? <p className="mut center" style={{ margin: "24px 0" }}><Icon name="trophy" size={28} /><br />Le classement apparaît après le premier score.</p>
        : done === total ? (
          <div className="hero am-banner"><Icon name="trophy" size={30} /><div><b>Tournoi terminé !</b><span>Bravo {winners} !</span></div></div>
        ) : (
          <div className="card am-progress"><span><b>{done}</b> / {total} matchs joués</span><div className="am-bar"><span style={{ width: `${Math.round(100 * done / total)}%` }} /></div></div>
        )}
      {started && (
        <div className="am-podium">
          {[1, 0, 2].map((i) => board[i]).filter(Boolean).map((x) => (
            <div key={x.id} className={`am-step r${Math.min(x.rank, 4)}`}>
              <Avatar name={x.name} size={x.rank === 1 ? 46 : 38} />
              <b>{first(x.name)}</b>
              <span>{score(x)}</span>
              <div className="am-block">{x.rank}</div>
            </div>
          ))}
        </div>
      )}
      {uneven && (
        <div className="seg mini" style={{ marginBottom: 12 }}>
          <button className={mode === "total" ? "on" : ""} onClick={() => setRankMode("total")}>Total des points</button>
          <button className={mode === "avg" ? "on" : ""} onClick={() => setRankMode("avg")}>Moyenne par match</button>
        </div>
      )}
      <div className="card am-table-wrap">
        <table className="am-table">
          <thead><tr><th>#</th><th className="name">Joueur</th><th>J</th><th>V</th><th>+/-</th>{uneven && <th>Moy.</th>}<th>Pts</th></tr></thead>
          <tbody>
            {board.map((x) => {
              const s = streak(x.form);
              return (
                <tr key={x.id} className={x.rank === 1 && x.played ? "leader" : ""}>
                  <td><span className={`am-pos${x.played && x.rank <= 3 ? ` r${x.rank}` : ""}`}>{x.rank}</span></td>
                  <td className="name">
                    {x.name}
                    {x.played > 0 && s >= 2 && <span className="am-tag hot">{s} victoires</span>}
                    {x.played > 0 && s <= -3 && <span className="am-tag cold">en difficulté</span>}
                    {x.played > 0 && x.rank === lastRank && lastRank > 3 && <span className="am-tag">bonne chance !</span>}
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
      <p className="mut small-p">Pastilles : les 5 derniers matchs (vert victoire, rouge défaite). J : joués · V : victoires · +/- : points marqués moins encaissés. Égalité départagée aux victoires puis au +/-.</p>
      <button className="sec am-cta" onClick={() => shareRanking(t)}><Icon name="send" size={16} /> Partager le classement</button>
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
    <Modal onClose={onClose} label={`Score du tour ${ri + 1}, terrain ${m.court}`}>
      <form onSubmit={(e) => { e.preventDefault(); m.sa = clamp(Math.round(+a) || 0); m.sb = total ? total - m.sa : clamp(Math.round(+b) || 0); onSave(true); }} noValidate>
        <b className="sheet-title">Tour {ri + 1} · Terrain {m.court}</b>
        {[["a", a], ["b", b]].map(([s, v]) => (
          <div key={s} className="am-score-row">
            <div className="am-names">{nm(m[s][0])}<br />{nm(m[s][1])}</div>
            <div className="am-stepper">
              <button type="button" aria-label="Moins" onClick={() => set(s, +v - 1)}>−</button>
              <input type="number" inputMode="numeric" min="0" max={total || undefined} aria-label="Score" value={v}
                onFocus={(e) => e.target.select()} onChange={(e) => type(s, e.target.value)} onBlur={(e) => set(s, e.target.value)} />
              <button type="button" aria-label="Plus" onClick={() => set(s, +v + 1)}>+</button>
            </div>
          </div>
        ))}
        <p className="mut small-p">Match en {total} points : le score de l'autre équipe se calcule tout seul.</p>
        <div className="actions">
          {m.sa != null && <button type="button" className="sec" onClick={() => { m.sa = m.sb = null; onSave(false); }}>Effacer</button>}
          <button type="button" className="sec" onClick={onClose}>Annuler</button>
          <button>Valider</button>
        </div>
      </form>
    </Modal>
  );
}

function Menu({ t, onClose, onAction }) {
  const last = t.rounds[t.rounds.length - 1];
  const canRemove = t.rounds.length > 1 && last.matches.every((m) => m.sa == null);
  const items = [["share", "send", "Partager le classement"], ["add", "plus", "Ajouter un tour"],
    ...(canRemove ? [["remove", "x", "Supprimer le dernier tour"]] : []),
    ["players", "users", "Modifier les noms des joueurs"], ["restart", "repeat", "Revenir aux inscriptions"]];
  return (
    <Modal onClose={onClose} label="Options du tournoi">
      <b className="sheet-title">{t.name}</b>
      <div className="am-menu">
        {items.map(([a, i, label]) => <button key={a} className={"sec" + (a === "restart" ? " danger" : "")} onClick={() => onAction(a)}><Icon name={i} size={16} /> {label}</button>)}
      </div>
      <button className="link center" style={{ width: "100%", marginTop: 8 }} onClick={onClose}>Fermer</button>
    </Modal>
  );
}

function PlayersSheet({ t, onClose, onSave }) {
  const [names, setNames] = useState(() => Object.fromEntries(t.players.map((p) => [p.id, p.name])));
  return (
    <Modal onClose={onClose} label="Noms des joueurs">
      <form onSubmit={(e) => { e.preventDefault(); onSave(names); }}>
        <b className="sheet-title">Noms des joueurs</b>
        {t.players.map((p) => <label key={p.id} className="field"><input aria-label={`Nom de ${p.name}`} value={names[p.id]} onChange={(e) => setNames({ ...names, [p.id]: e.target.value })} /></label>)}
        <div className="actions"><button type="button" className="sec" onClick={onClose}>Annuler</button><button>Enregistrer</button></div>
      </form>
    </Modal>
  );
}

async function shareRanking(t) {
  const MEDALS = ["🥇", "🥈", "🥉"];
  const text = `🎾 ${t.name} – classement\n\n`
    + ranked(t, "total").map((x) => `${MEDALS[x.rank - 1] || `${x.rank}.`} ${x.name} – ${x.pf} pts (${plural(x.won, "victoire")})`
      + (streak(x.form) >= 2 ? " 🔥" : "")).join("\n")
    + "\n\nPadel Boost";
  try {
    if (navigator.share) { await navigator.share({ text }); return; }
    await navigator.clipboard.writeText(text);
    toast("Classement copié : collez-le dans WhatsApp");
  } catch (err) {
    if (err.name !== "AbortError") toastError(new Error("Partage impossible sur cet appareil"));
  }
}
