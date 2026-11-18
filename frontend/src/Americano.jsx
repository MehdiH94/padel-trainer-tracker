// Americano du coach: à chaque tour les partenaires changent; on additionne ses points.
// La logique (tours équilibrés, proposition selon la durée, classement) vient telle quelle d'Americano Treffel
// (americano/engine.js); ici, seulement les écrans, au style de Padel Boost.
import { useEffect, useState } from "react";
import { api } from "./api.js";
import Icon from "./Icon.jsx";
import { confirmDialog, Modal, toast, toastError } from "./feedback.jsx";
import { Avatar, Loading } from "./ui.jsx";
import {
  DURATION_OPTIONS, POINT_OPTIONS, courtsInPlay, generateRounds, makeRound, progress, ranked, roundMinutes, standings, streak, suggestPlan, uid,
} from "./americano/engine.js";

// ---------- Enregistrement: le serveur, avec une copie dans le téléphone (scores saisis sans réseau envoyés au retour)
const CACHE = "americano.v1";
const PENDING = "americano.v1.pending";
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } };

let store = read(CACHE, []);
let pending = read(PENDING, {}); // id -> version pas encore envoyée
let listeners = [];
let syncing = false, warned = false;
const emit = () => { write(CACHE, store); listeners.forEach((l) => l(store)); };

function useTournaments() {
  const [list, setList] = useState(store);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    listeners.push(setList);
    sync().then(() => api("/americanos")).then((remote) => {
      // les modifications pas encore envoyées gardent la priorité
      store = remote.filter((t) => !(t.id in pending)).concat(store.filter((t) => t.id in pending));
      emit();
    }).catch(() => {}).finally(() => setLoaded(true));
    window.addEventListener("online", sync);
    return () => { listeners = listeners.filter((l) => l !== setList); window.removeEventListener("online", sync); };
  }, []);
  return [list, loaded];
}

function persist(id) {
  pending[id] = Date.now() + Math.random();
  write(PENDING, pending);
  emit();
  sync();
}
function save(t) {
  const copy = structuredClone(t);
  const i = store.findIndex((x) => x.id === t.id);
  store = i >= 0 ? store.map((x) => (x.id === t.id ? copy : x)) : [...store, copy];
  persist(t.id);
}
function remove(t) {
  store = store.filter((x) => x.id !== t.id);
  persist(t.id);
}
async function sync() {
  if (syncing) return;
  syncing = true;
  let ok = true;
  try {
    for (const [id, version] of Object.entries(pending)) {
      const t = store.find((x) => x.id === id);
      await api(`/americanos/${encodeURIComponent(id)}`, t ? { method: "PUT", body: t } : { method: "DELETE" });
      if (pending[id] === version) delete pending[id]; // sinon modifié entre-temps: renvoyé au tour suivant
      write(PENDING, pending);
    }
    warned = false;
  } catch {
    ok = false;
    if (!warned) { warned = true; toast("Hors ligne : les scores sont gardés sur ce téléphone et envoyés au retour du réseau", { kind: "ko" }); }
  } finally {
    syncing = false;
  }
  if (ok && Object.keys(pending).length) return sync();
}

// ---------- Petits outils
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const fmtDate = (iso) => new Date(iso + "T12:00").toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
const plural = (n, w) => `${n} ${w}${n > 1 ? "s" : ""}`;
const fmtDuration = (min) => { const h = Math.floor(min / 60), m = min % 60; return h ? `${h}h${m ? String(m).padStart(2, "0") : ""}` : `${m} min`; };
const nameOf = (t, id) => (t.players.find((p) => p.id === id) || { name: "?" }).name;
const first = (n) => n.split(" ")[0];
const norm = (s) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export default function Americano({ sub, go }) {
  const [list, loaded] = useTournaments();
  if (sub === "nouveau") return <NewTournament go={go} />;
  if (sub) {
    const t = list.find((x) => x.id === sub);
    if (t) return <Tournament key={t.id} t={structuredClone(t)} go={go} />;
    if (!loaded) return <Loading />;
  }
  return <TournamentList list={list} loaded={loaded} go={go} />;
}

function Back({ onClick, label = "Retour" }) {
  return <button className="small sec" onClick={onClick}><Icon name="chevL" size={15} /> {label}</button>;
}

// ---------- Liste des tournois
function TournamentList({ list, loaded, go }) {
  const sorted = list.slice().sort((a, b) => b.createdAt - a.createdAt);
  return (
    <>
      <Back onClick={() => go("planning")} label="Planning" />
      <section className="hero am-hero">
        <div>
          <span className="pill">Tournoi</span>
          <h1>Americano</h1>
          <p>Les partenaires changent à chaque tour, chacun additionne ses points. Tours, terrains et classement sont faits pour vous.</p>
        </div>
        <Icon name="trophy" size={44} />
      </section>
      <button className="am-cta" onClick={() => go("americano/nouveau")}><Icon name="plus" size={18} /> Organiser un americano</button>
      {!loaded && !list.length && <Loading rows={2} />}
      {sorted.length > 0 && <h2>Mes tournois</h2>}
      {sorted.map((t) => {
        const { done, total } = progress(t);
        const finished = total > 0 && done === total;
        return (
          <button key={t.id} className="card am-card" onClick={() => go(`americano/${t.id}`)}>
            <span className="am-card-txt">
              <b>{t.name}</b>
              <span className="mut small-p"><Icon name="calendar" size={12} /> {fmtDate(t.date)} · <Icon name="users" size={12} /> {t.players.length} · {t.pointsPerMatch} pts</span>
            </span>
            <span className={"am-badge" + (finished ? " done" : "")}>{finished ? <><Icon name="trophy" size={13} /> Terminé</> : `${done}/${total} matchs`}</span>
          </button>
        );
      })}
      {loaded && !list.length && <p className="mut center" style={{ marginTop: 18 }}>Aucun americano pour l'instant : organisez le premier avec vos joueurs.</p>}
    </>
  );
}

// ---------- Création
function NewTournament({ go }) {
  const [name, setName] = useState(`Americano du ${fmtDate(today())}`);
  const [date, setDate] = useState(today());
  const [players, setPlayers] = useState([]); // [{ name, player_id? }]
  const [roster, setRoster] = useState(null); // joueurs du coach
  const [q, setQ] = useState("");
  const [guest, setGuest] = useState("");
  const [courts, setCourts] = useState(1);
  const [courtsTouched, setCourtsTouched] = useState(false);
  const [minutes, setMinutes] = useState(120);
  const [mode, setMode] = useState("auto");
  const [rounds, setRounds] = useState(7);
  const [pts, setPts] = useState(24);
  useEffect(() => { api("/players").then(setRoster).catch(() => setRoster([])); }, []);

  const n = players.length;
  const shownCourts = courtsTouched ? courts : Math.max(1, Math.floor(n / 4));
  const c = Math.min(shownCourts || 1, Math.floor(n / 4));
  const rest = n - 4 * c;
  const plan = n >= 4 && mode === "auto" ? suggestPlan(n, c, minutes) : null;
  const r = plan ? plan.rounds : rounds;
  const p = plan ? plan.pts : pts;

  const has = (nm) => players.some((x) => norm(x.name) === norm(nm));
  const toggle = (pl) => setPlayers(players.some((x) => x.player_id === pl.id) ? players.filter((x) => x.player_id !== pl.id)
    : has(pl.name) ? (toast(`${pl.name} est déjà dans la liste`, { kind: "ko" }), players) : [...players, { name: pl.name, player_id: pl.id }]);
  const addGuests = (raw) => {
    const names = raw.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
    const add = [];
    names.forEach((s) => { if (has(s) || add.some((x) => norm(x.name) === norm(s))) toast(`${s} est déjà dans la liste`, { kind: "ko" }); else add.push({ name: s }); });
    setPlayers([...players, ...add]);
  };
  const shown = (roster ?? []).filter((x) => norm(x.name).includes(norm(q)));

  function submit(e) {
    e.preventDefault();
    let list = players;
    if (guest.trim()) { addGuests(guest); setGuest(""); return; }
    if (list.length < 4) return toast("Il faut au moins 4 joueurs", { kind: "ko" });
    const t = {
      id: uid(), name: name.trim() || "Americano", date: date || today(), pointsPerMatch: p,
      courts: Math.max(1, Math.round(shownCourts) || 1),
      players: list.map((x) => ({ id: uid(), name: x.name, ...(x.player_id ? { player_id: x.player_id } : {}) })),
      rounds: [], createdAt: Date.now(),
    };
    generateRounds(t, Math.min(40, Math.max(1, Math.round(r) || 1)));
    save(t);
    go(`americano/${t.id}`);
  }

  return (
    <form onSubmit={submit} noValidate>
      <Back onClick={() => go("americano")} />
      <h1 style={{ marginTop: 10 }}>Nouvel americano</h1>
      <div className="card">
        <label className="field"><span className="mut">Nom du tournoi</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field"><span className="mut">Date</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </div>

      <h2>Joueurs <span className="am-count">{n}</span></h2>
      <div className="card">
        {n > 0 && (
          <div className="chips am-chips">
            {players.map((x, i) => (
              <span key={x.name} className="am-chip">{x.name}
                <button type="button" aria-label={`Retirer ${x.name}`} onClick={() => setPlayers(players.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button>
              </span>
            ))}
          </div>
        )}
        <span className="mut small-p">Mes joueurs</span>
        {roster && roster.length > 6 && <div className="searchbox" style={{ margin: "6px 0" }}><Icon name="search" size={16} /><input placeholder="Rechercher…" aria-label="Rechercher un joueur" value={q} onChange={(e) => setQ(e.target.value)} /></div>}
        {roster === null ? <div className="skel" style={{ height: 44 }} /> : (
          <div className="am-roster">
            {shown.map((pl) => {
              const on = players.some((x) => x.player_id === pl.id);
              return (
                <button type="button" key={pl.id} className={"am-pick" + (on ? " on" : "")} aria-pressed={on} onClick={() => toggle(pl)}>
                  <Avatar name={pl.name} size={28} /><span>{pl.name}</span>{on && <Icon name="check" size={16} />}
                </button>
              );
            })}
            {!roster.length && <p className="mut small-p">Pas encore de joueurs : ajoutez des invités ci-dessous.</p>}
          </div>
        )}
        <label className="field" style={{ marginTop: 10 }}><span className="mut">Invité (pas encore dans mes joueurs)</span>
          <div className="am-add">
            <input placeholder="Nom du joueur" value={guest} enterKeyHint="enter" autoComplete="off"
              onChange={(e) => setGuest(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addGuests(guest); setGuest(""); } }}
              onPaste={(e) => { const txt = e.clipboardData.getData("text"); if (/[\n,;]/.test(txt)) { e.preventDefault(); addGuests(txt); } }} />
            <button type="button" className="sec" onClick={() => { addGuests(guest); setGuest(""); }}>Ajouter</button>
          </div>
        </label>
        <small className="mut">Astuce : collez une liste de noms (un par ligne) pour les ajouter d'un coup.</small>
      </div>

      <h2>Format</h2>
      <div className="card">
        <label className="field"><span className="mut">Terrains</span>
          <input type="number" min="1" max="20" inputMode="numeric" value={shownCourts} onChange={(e) => { setCourtsTouched(true); setCourts(+e.target.value); }} /></label>
        <div className="field"><span className="mut">Durée du tournoi</span>
          <div className="seg mini">{DURATION_OPTIONS.map((v) => <button type="button" key={v} className={v === minutes ? "on" : ""} onClick={() => setMinutes(v)}>{fmtDuration(v)}</button>)}</div>
        </div>
        <div className="field"><span className="mut">Tours et points par match</span>
          <div className="seg mini">
            <button type="button" className={mode === "auto" ? "on" : ""} onClick={() => setMode("auto")}>Proposition idéale</button>
            <button type="button" className={mode === "manual" ? "on" : ""} onClick={() => { if (plan) { setRounds(plan.rounds); setPts(plan.pts); } setMode("manual"); }}>Je choisis</button>
          </div>
        </div>
        {plan && (
          <div className="am-plan">
            <b>{plural(plan.rounds, "tour")} de {plan.pts} points</b>
            <span>≈ {fmtDuration(Math.round(plan.total))} au total · {Math.round(roundMinutes(plan.pts))} min par tour</span>
            {plan.fair && <span className="am-ok"><Icon name="check" size={13} /> {rest ? "Tout le monde se repose autant de fois"
              : `Chacun joue ${plan.rounds === n - 1 ? "une fois" : `${plan.rounds / (n - 1)} fois`} avec chaque partenaire`}</span>}
          </div>
        )}
        {mode === "manual" && (
          <>
            <label className="field"><span className="mut">Tours</span><input type="number" min="1" max="40" inputMode="numeric" value={rounds} onChange={(e) => setRounds(+e.target.value)} /></label>
            <div className="field"><span className="mut">Points par match</span>
              <div className="am-pts">{POINT_OPTIONS.map((v) => <button type="button" key={v} className={v === pts ? "on" : ""} onClick={() => setPts(v)}>{v}</button>)}</div>
              {(() => { const total = Math.round((rounds || 0) * roundMinutes(pts)); return <small className="mut">Durée estimée : {fmtDuration(total)}{total > minutes ? `, soit ${fmtDuration(total - minutes)} de plus que prévu.` : "."}</small>; })()}
            </div>
          </>
        )}
      </div>
      <p className="mut small-p center">
        {n < 4 ? `Ajoutez au moins ${plural(4 - n, "joueur")}.`
          : `${plural(c, "terrain")} utilisé${c > 1 ? "s" : ""} · ${rest ? `${rest} au repos à chaque tour · ` : ""}${plural(r * c, "match")} au total.`
            + (mode === "manual" && rest === 0 && r === n - 1 ? " Chacun jouera une fois avec chaque partenaire." : "")}
      </p>
      <button className="am-cta" disabled={n < 4 && !guest.trim()}><Icon name="sparkles" size={18} /> Créer et générer les matchs</button>
    </form>
  );
}

// ---------- Tournoi
function Tournament({ t, go }) {
  const [tab, setTab] = useState("matches");
  const [score, setScore] = useState(null); // [tour, match]
  const [menu, setMenu] = useState(false);
  const [edit, setEdit] = useState(null); // "players" | "rename"
  const commit = (msg) => { save(t); if (msg) toast(msg); };
  const addRound = () => {
    t.rounds.push(makeRound(t));
    commit(`Tour ${t.rounds.length} ajouté`);
    setTimeout(() => document.getElementById(`round-${t.rounds.length - 1}`)?.scrollIntoView({ behavior: "smooth" }), 50);
  };
  return (
    <>
      <div className="row">
        <Back onClick={() => go("americano")} />
        <button className="small sec iconbtn" aria-label="Options du tournoi" onClick={() => setMenu(true)}><Icon name="sliders" size={16} /></button>
      </div>
      <h1 style={{ marginTop: 10, marginBottom: 2 }}>{t.name}</h1>
      <p className="mut small-p" style={{ marginTop: 0 }}>{fmtDate(t.date)} · {plural(t.players.length, "joueur")} · {plural(courtsInPlay(t), "terrain")} · matchs en {t.pointsPerMatch} points</p>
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
      {menu && <Menu t={t} onClose={() => setMenu(false)} onAction={async (a) => {
        setMenu(false);
        if (a === "share") shareRanking(t);
        if (a === "add") addRound();
        if (a === "remove") { t.rounds.pop(); commit("Dernier tour supprimé"); }
        if (a === "players" || a === "rename") setEdit(a);
        if (a === "delete" && await confirmDialog({ title: `Supprimer « ${t.name} » ?`, message: "Tous ses scores seront effacés.", confirm: "Supprimer", danger: true })) {
          remove(t);
          go("americano");
        }
      }} />}
      {edit === "rename" && <RenameSheet t={t} onClose={() => setEdit(null)} onSave={(nm) => { t.name = nm; commit(); setEdit(null); }} />}
      {edit === "players" && <PlayersSheet t={t} onClose={() => setEdit(null)} onSave={(names) => {
        t.players.forEach((p) => { if (names[p.id]?.trim()) p.name = names[p.id].trim(); });
        commit("Noms enregistrés"); setEdit(null);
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
    ["players", "users", "Modifier les noms des joueurs"], ["rename", "edit", "Renommer le tournoi"], ["delete", "trash", "Supprimer le tournoi"]];
  return (
    <Modal onClose={onClose} label="Options du tournoi">
      <b className="sheet-title">{t.name}</b>
      <div className="am-menu">
        {items.map(([a, i, label]) => <button key={a} className={"sec" + (a === "delete" ? " danger" : "")} onClick={() => onAction(a)}><Icon name={i} size={16} /> {label}</button>)}
      </div>
      <button className="link center" style={{ width: "100%", marginTop: 8 }} onClick={onClose}>Fermer</button>
    </Modal>
  );
}

function RenameSheet({ t, onClose, onSave }) {
  const [v, setV] = useState(t.name);
  return (
    <Modal onClose={onClose} label="Renommer le tournoi">
      <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onSave(v.trim()); }}>
        <b className="sheet-title">Renommer le tournoi</b>
        <label className="field"><span className="mut">Nom</span><input value={v} onChange={(e) => setV(e.target.value)} /></label>
        <div className="actions"><button type="button" className="sec" onClick={onClose}>Annuler</button><button>Enregistrer</button></div>
      </form>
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
