import { useEffect, useMemo, useState } from "react";
import { api, dayKey, hhmm, peek, useLive } from "./api.js";
import Icon from "./Icon.jsx";
import { t, LOCALE } from "./i18n.js";
import CourtCalendar, { offOn } from "./CourtCalendar.jsx";
import CalendarExport from "./CalendarExport.jsx";
import { ManualForm } from "./Courts.jsx";
import InvitePlayers from "./InvitePlayers.jsx";
import { confirmDialog, toast, toastError } from "./feedback.jsx";
import SessionCard from "./SessionCard.jsx";
import SessionForm from "./SessionForm.jsx";
import DonePanel, { ToRate } from "./DonePanel.jsx";
import { PaySummary } from "./SessionPayments.jsx";
import { duplicateNextWeek, sessionStatus } from "./sessionActions.js";
import { DateSelect, KIND, Loading, PlayerTags, swipe, TimeSelect } from "./ui.jsx";

const TZ = "Africa/Tunis";
const ymd = (d) => d.toLocaleDateString("fr-CA", { timeZone: TZ });
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);
const mondayOf = (d) => addDays(d, -((new Date(ymd(d) + "T12:00:00Z").getUTCDay() + 6) % 7));
const MAX_WEEKS = 13; // on peut regarder jusqu'à 3 mois à l'avance

// Absence du coach (vacances, jour non travaillé): aucun créneau n'est proposé aux joueurs ces jours-là
function TimeOffForm({ onCancel, onDone }) {
  const today = ymd(new Date());
  const [f, setF] = useState({ start_date: today, end_date: today, reason: "" });
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api("/time-off", { method: "POST", body: { ...f, end_date: f.end_date < f.start_date ? f.start_date : f.end_date } });
      toast(r.sessions_during ? t(r.sessions_during > 1 ? "Absence ajoutée. Attention : {n} séances déjà prévues pendant ces jours." : "Absence ajoutée. Attention : {n} séance déjà prévue pendant ces jours.", { n: r.sessions_during }) : t("Absence ajoutée : aucun créneau ne sera proposé ces jours-là"));
      onDone();
    } catch (x) {
      toastError(x);
      setBusy(false);
    }
  };
  return (
    <form className="card" onSubmit={save}>
      <h3 style={{ margin: "0 0 10px" }}>{t("Absence")}</h3>
      <div className="grid">
        <label className="field"><span className="mut">{t("Du")}</span><DateSelect label={t("Premier jour")} value={f.start_date} to={365} onChange={(v) => setF({ ...f, start_date: v, end_date: f.end_date < v ? v : f.end_date })} /></label>
        <label className="field"><span className="mut">{t("Au (inclus)")}</span><DateSelect label={t("Dernier jour")} value={f.end_date} to={365} onChange={(v) => setF({ ...f, end_date: v })} /></label>
      </div>
      <label className="field"><span className="mut">{t("Raison (facultatif)")}</span><input value={f.reason} maxLength={120} placeholder={t("ex. Vacances, tournoi, formation…")} onChange={(e) => setF({ ...f, reason: e.target.value })} /></label>
      <p className="mut small-p">{t("Ces jours-là, vos joueurs ne verront aucun créneau pour réserver.")}</p>
      <div className="actions"><button className="sec" type="button" onClick={onCancel}>{t("Annuler")}</button><button disabled={busy}>{t("Enregistrer l'absence")}</button></div>
    </form>
  );
}

// Autre chose qu'une séance sur le planning (rendez-vous, tournoi, réunion…): date, début, fin; créneau bloqué
const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const plusHour = (t) => { const x = Math.min(toMin(t) + 60, 23 * 60 + 30); return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };
function EventForm({ initial, onCancel, onDone }) {
  const [f, setF] = useState({ title: "", date: initial?.date ?? ymd(new Date()), time: initial?.time ?? "12:00", end: plusHour(initial?.time ?? "12:00"), note: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    const minutes = toMin(f.end) - toMin(f.time);
    if (minutes <= 0) return setErr(t("L'heure de fin doit être après l'heure de début."));
    setBusy(true);
    try {
      await api("/coach-events", { method: "POST", body: { title: f.title, start: `${f.date}T${f.time}:00+01:00`, duration_min: minutes, note: f.note } });
      toast(t("Ajouté au planning : aucune séance ne sera proposée à ce moment-là"));
      onDone();
    } catch (x) {
      setErr(x.message);
      setBusy(false);
    }
  };
  return (
    <form className="card" onSubmit={save}>
      <h3 style={{ margin: "0 0 10px" }}>{t("Autre chose sur mon planning")}</h3>
      <label className="field"><span className="mut">{t("Quoi")}</span><input required maxLength={120} placeholder={t("ex. Tournoi, rendez-vous, réunion du club…")} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
      <label className="field"><span className="mut">{t("Date")}</span><DateSelect label={t("Date")} value={f.date} to={365} onChange={(v) => setF({ ...f, date: v })} /></label>
      <div className="grid">
        <label className="field"><span className="mut">{t("Début")}</span><TimeSelect label={t("Début")} value={f.time} onChange={(v) => setF({ ...f, time: v, end: toMin(f.end) > toMin(v) ? f.end : plusHour(v) })} /></label>
        <label className="field"><span className="mut">{t("Fin")}</span><TimeSelect label={t("Fin")} value={f.end} onChange={(v) => setF({ ...f, end: v })} /></label>
      </div>
      <label className="field"><span className="mut">{t("Note (facultatif)")}</span><input maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      <p className="mut small-p">{t("Vos joueurs ne pourront pas réserver à ce moment-là.")}</p>
      {err && <div className="err" role="alert">{err}</div>}
      <div className="actions"><button className="sec" type="button" onClick={onCancel}>{t("Annuler")}</button><button disabled={busy}>{t("Ajouter au planning")}</button></div>
    </form>
  );
}

export default function Planning({ go, summary }) {
  // dernières données connues tout de suite (peek, voir api.js), mises à jour dès que les nouvelles arrivent
  const [sessions, setSessions] = useState(() => peek("/sessions") ?? null);
  const [players, setPlayers] = useState(() => peek("/players") ?? []);
  const [adding, setAdding] = useState(false);
  const [monday, setMonday] = useState(mondayOf(new Date()));
  const [sel, setSel] = useState(ymd(new Date()));
  const [openDone, setOpenDone] = useState(null);
  const [openRate, setOpenRate] = useState(null); // séance à noter ouverte depuis le bandeau du haut
  const [strokes, setStrokes] = useState(() => peek("/criteria")?.names ?? []);
  const [view, setView] = useState(location.hash.includes("jour") ? "liste" : "calendrier"); // le calendrier est la vue par défaut
  // Calendrier de la semaine: séances et terrains ensemble
  const [courts, setCourts] = useState(() => peek("/court-bookings") ?? []);
  const [clubs, setClubs] = useState(() => peek("/clubs") ?? []);
  const [promos, setPromos] = useState(() => peek("/promotions")?.items ?? []);
  const [offs, setOffs] = useState(() => peek("/time-off") ?? []); // absences du coach
  const [addingOff, setAddingOff] = useState(false);
  const [events, setEvents] = useState(() => peek("/coach-events") ?? []); // autres choses sur le planning
  const [americanos, setAmericanos] = useState(() => peek("/americanos") ?? []); // ses americanos, dans le planning aussi
  const [playing, setPlaying] = useState(() => peek("/player-agenda") ?? []); // coach joueur: ce qu'il fait comme joueur
  const [addingEvent, setAddingEvent] = useState(null); // null, ou { date, time } (formulaire ouvert)
  const [inviteFor, setInviteFor] = useState(null); // séance qui vient d'être créée: inviter des joueurs
  const [addingCourt, setAddingCourt] = useState(false);
  const [prefill, setPrefill] = useState(null); // « Créer une séance sur ce terrain »
  const [courtAt, setCourtAt] = useState(null); // case vide touchée: nouveau terrain à ce jour et cette heure
  const load = () => {
    api("/sessions").then(setSessions);
    api("/players").then(setPlayers);
    api("/court-bookings").then(setCourts).catch(() => {});
    api("/clubs").then(setClubs).catch(() => {});
    api("/promotions").then((r) => setPromos(r.items)).catch(() => {});
    api("/time-off").then(setOffs).catch(() => {});
    api("/coach-events").then(setEvents).catch(() => {});
    api("/americanos").then(setAmericanos).catch(() => {});
    api("/player-agenda").then(setPlaying).catch(() => {});
  };
  // Organiser un americano depuis le planning: jour et heure déjà remplis dans le formulaire
  const newAmericano = (at, match) => {
    try { sessionStorage.setItem("americano-prefill", JSON.stringify(at ?? { date: sel })); } catch { /* stockage indisponible */ }
    go(match ? "americano/nouveau-match" : "americano/nouveau");
  };
  const amOf = (k) => americanos.filter((a) => a.start && !a.cancelled && dayKey(a.start) === k);
  const removeEvent = async (ev) => {
    if (!(await confirmDialog({ title: t("Supprimer « {title} » ?", { title: ev.title }), message: t("Ce créneau pourra de nouveau être proposé à vos joueurs."), confirm: t("Supprimer"), danger: true }))) return;
    api(`/coach-events/${ev.id}`, { method: "DELETE" }).then(() => { toast(t("Supprimé du planning")); load(); }).catch(toastError);
  };
  const removeOff = async (o) => {
    if (!(await confirmDialog({ title: t("Supprimer cette absence ?"), message: t("Vos joueurs pourront de nouveau réserver ces jours-là."), confirm: t("Supprimer"), danger: true }))) return;
    api(`/time-off/${o.id}`, { method: "DELETE" }).then(() => { toast(t("Absence supprimée")); load(); }).catch(toastError);
  };
  // Séance créée: avec des places ouvertes, on propose tout de suite d'inviter des joueurs (message à personnaliser)
  const created = (s) => {
    setAdding(false);
    setPrefill(null);
    load();
    if (s && s.open && s.kind !== "individuel" && s.player_ids.length < s.max_players && !s.invited?.length) setInviteFor(s.id); // déjà prévenus: rien à proposer
  };
  const stopPromo = (p) => api(`/promotions/${p.id}`, { method: "DELETE" }).then(() => { toast(t("Promotion arrêtée")); load(); }).catch(toastError);
  const removeCourt = async (cb) => {
    if (!(await confirmDialog({ title: t("Supprimer ce terrain ?"), message: t("Il ne sera plus proposé pour les réservations."), confirm: t("Supprimer"), danger: true }))) return;
    api(`/court-bookings/${cb.id}`, { method: "DELETE" }).then(() => { toast(t("Terrain supprimé")); load(); }).catch(toastError);
  };
  const createAt = (cb) => {
    const d = new Date(cb.start.endsWith("Z") || /[+-]\d\d:\d\d$/.test(cb.start) ? cb.start : cb.start + "Z");
    setPrefill({ date: ymd(d), time: hhmm(cb.start), club_id: String(cb.club_id), court_booked: true, court: cb.court_label || "" });
    setAdding(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  useEffect(() => { load(); api("/criteria").then((c) => setStrokes(c.names)).catch(() => {}); }, []);
  useLive(load);

  const byId = (id) => players.find((p) => p.id === id);
  const name = (id) => byId(id)?.name ?? "?";
  const byDay = useMemo(() => {
    const m = {};
    (sessions ?? []).forEach((s) => (m[dayKey(s.start)] ||= []).push(s));
    return m;
  }, [sessions]);
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const today = ymd(new Date());
  const list = byDay[sel] || [];
  const active = list.filter((s) => s.status !== "effectuee");
  const done = list.filter((s) => s.status === "effectuee"); // affichées en liste compacte
  // toutes les séances effectuées sans retour, quel que soit le jour (l'accueil ne montre que celles du jour)
  const toRate = (sessions ?? []).filter((s) => s.status === "effectuee" && s.feedback_missing).sort((a, b) => (a.start < b.start ? 1 : -1));
  const setStatus = sessionStatus(sessions ?? [], load);
  const duplicate = (s) => duplicateNextWeek(s, load);
  const maxMonday = addDays(mondayOf(new Date()), MAX_WEEKS * 7);
  const shift = (n) => {
    const m = addDays(monday, n * 7);
    if (n > 0 && ymd(m) > ymd(maxMonday)) return; // dates comparées sans l'heure
    setMonday(m);
    setSel(ymd(m));
  };
  const fmtDay = (d, opt) => d.toLocaleDateString(LOCALE, { timeZone: TZ, ...opt });
  const sameMonth = fmtDay(week[0], { month: "long" }) === fmtDay(week[6], { month: "long" });
  const weekRange = `${fmtDay(week[0], { day: "numeric", ...(sameMonth ? {} : { month: "short" }) })} – ${fmtDay(week[6], { day: "numeric", month: "long" })}`;
  const isThisWeek = ymd(monday) === ymd(mondayOf(new Date()));
  const swipeWeek = swipe(() => shift(1), () => shift(-1)); // glisser: semaine suivante / précédente

  return (
    <>
      <h1 style={{ margin: 0 }}>{t("Planning")}</h1>
      <div className="plan-tools">
        <div className="plan-tools-in">
          <button className="small sec" onClick={() => go("americano")}><Icon name="trophy" size={15} /> {t("Americano")}</button>
          <button className="small sec" onClick={() => go("exercises")}><Icon name="ball" size={15} /> {t("Exercices")}</button>
          <button className="small sec" onClick={() => go("courts")}>
            <Icon name="pin" size={15} /> {t("Mes terrains")}{summary?.waiting_court > 0 && <b className="pillcount" aria-label={t("{n} en attente", { n: summary.waiting_court })}>{summary.waiting_court}</b>}
          </button>
        </div>
      </div>

      {/* Séances passées encore sans retour (tous les jours): point rouge, chacune s'ouvre ici */}
      <ToRate list={toRate} openId={openRate} setOpen={setOpenRate} name={name} />
      {openRate && toRate.find((s) => s.id === openRate) && (
        <DonePanel s={toRate.find((s) => s.id === openRate)} name={name} byId={byId} strokes={strokes} onSaved={load} onClose={() => setOpenRate(null)} />
      )}

      <div className="seg mini" role="tablist" aria-label={t("Affichage")} style={{ margin: "10px 0" }}>
        <button role="tab" aria-selected={view === "calendrier"} className={view === "calendrier" ? "on" : ""} onClick={() => setView("calendrier")}><Icon name="calendar" size={14} /> {t("Calendrier")}</button>
        <button role="tab" aria-selected={view === "liste"} className={view === "liste" ? "on" : ""} onClick={() => setView("liste")}><Icon name="list" size={14} /> {t("Jour par jour")}</button>
      </div>

      <div className="row" style={{ justifyContent: "flex-end", marginBottom: 8 }}><CalendarExport coach /></div>

      {/* Semaine affichée: flèches de part et d'autre, ou glisser le doigt sur le planning */}
      <div className="weekbar">
        <button className="small sec iconbtn" aria-label={t("Semaine précédente")} onClick={() => shift(-1)}><Icon name="chevL" size={18} /></button>
        <div className="weekbar-label">
          <b>{weekRange}</b>
          {isThisWeek ? <small>{t("Cette semaine")}</small> : <button className="link small-p" onClick={() => { setMonday(mondayOf(new Date())); setSel(today); }}>{t("Aujourd'hui")}</button>}
        </div>
        <button className="small sec iconbtn" aria-label={t("Semaine suivante")} disabled={ymd(monday) >= ymd(maxMonday)} onClick={() => shift(1)}><Icon name="chevR" size={18} /></button>
      </div>

      {view === "calendrier" && (
        <>
          <div className="plan-add">{/* ajouter au planning: 2 par ligne sur un téléphone, jamais plus large que l'écran */}
            <button className="small sec" onClick={() => { setAddingCourt(!addingCourt); setAddingOff(false); }}><Icon name="plus" size={15} /> {t("Terrain")}</button>
            <button className="small sec" onClick={() => { setAddingOff(!addingOff); setAddingCourt(false); setAddingEvent(null); }}><Icon name="sun" size={15} /> {t("Absence")}</button>
            <button className="small sec" onClick={() => { setAddingEvent(addingEvent ? null : {}); setAddingCourt(false); setAddingOff(false); }}><Icon name="plus" size={15} /> {t("Autre")}</button>
            <button className="small sec" onClick={() => newAmericano()}><Icon name="trophy" size={15} /> {t("Americano")}</button>
            <button className="small sec" onClick={() => newAmericano(null, true)}><Icon name="swords" size={15} /> {t("Match")}</button>
          </div>
          {addingEvent && <EventForm key={JSON.stringify(addingEvent)} initial={addingEvent} onCancel={() => setAddingEvent(null)} onDone={() => { setAddingEvent(null); load(); }} />}
          {addingCourt && <ManualForm key={JSON.stringify(courtAt)} initial={courtAt} clubs={clubs} onCancel={() => { setAddingCourt(false); setCourtAt(null); }} onDone={() => { setAddingCourt(false); setCourtAt(null); load(); }} />}
          {addingOff && <TimeOffForm onCancel={() => setAddingOff(false)} onDone={() => { setAddingOff(false); load(); }} />}
          {adding && <SessionForm key={JSON.stringify(prefill)} initial={prefill} players={players} onDone={created} />}
          {sessions === null ? <Loading rows={2} /> : (
            <CourtCalendar list={courts} promos={promos} sessions={sessions} offs={offs} events={events} americanos={americanos} playing={playing} onOpenAmericano={(id) => go(`americano/${id}`)} onRemoveEvent={removeEvent} monday={monday} onWeek={setMonday} maxMonday={maxMonday}
              cardProps={{ byId, name, onStatus: setStatus, onDuplicate: duplicate, onPrepare: (x) => go(`session/${x.id}`), onChanged: load,
                // séance effectuée: noter, encaisser, rembourser un absent, annuler (même panneau que l'accueil)
                renderDone: (s, close) => (
                  <DonePanel s={s} name={name} byId={byId} strokes={strokes} onSaved={load} scroll={false}>
                    <div className="actions" style={{ marginTop: 10 }}>
                      <button className="small sec" onClick={() => { close(); duplicate(s); }}><Icon name="copy" size={14} /> {t("Copier à la semaine suivante")}</button>
                      <button className="small sec" onClick={() => { close(); setStatus(s.id, "annulee"); }}>{t("Pas eu lieu ? Annuler")}</button>
                    </div>
                  </DonePanel>
                ) }}
              onRemove={removeCourt} onStopPromo={stopPromo} onChanged={load} onCreateAt={createAt} onRemoveOff={removeOff}
              onAddAt={(what, at) => { // case vide touchée dans le calendrier
                setAddingOff(false);
                if (what === "americano" || what === "match") return newAmericano(at, what === "match");
                setAddingEvent(what === "event" ? at : null);
                if (what === "event") { setAddingCourt(false); setAdding(false); } else if (what === "court") { setCourtAt(at); setAddingCourt(true); setAdding(false); } else { setPrefill({ date: at.date, time: at.time }); setAdding(true); setAddingCourt(false); }
                window.scrollTo({ top: 0, behavior: "smooth" });
              }} />
          )}
        </>
      )}

      {view === "liste" && <>
      <div className="weekstrip" {...swipeWeek}>
        {week.map((d) => {
          const k = ymd(d);
          const items = [...(byDay[k] || []).filter((s) => s.status !== "annulee"), ...amOf(k).map(() => ({ kind: "americano" }))];
          return (
            <button key={k} className={"day" + (k === sel ? " on" : "") + (k === today ? " today" : "")} onClick={() => setSel(k)}>
              <span className="dn">{d.toLocaleDateString(LOCALE, { weekday: "short", timeZone: TZ }).replace(".", "")}</span>
              <span className="dd">{d.toLocaleDateString(LOCALE, { day: "numeric", timeZone: TZ })}</span>
              <span className="dots">{items.slice(0, 4).map((s, i) => <i key={i} style={{ background: s.kind === "americano" ? "var(--brand)" : s.status === "effectuee" && s.feedback_missing ? "var(--red)" : KIND[s.kind]?.color }} />)}</span>
            </button>
          );
        })}
      </div>

      <div className="legend">
        {Object.values(KIND).map((k) => <span key={k.label}><i style={{ background: k.color }} />{k.label}</span>)}
      </div>

      {adding && <SessionForm players={players} onDone={created} />}
      {offOn(offs, sel) && <div className="note warn" style={{ marginBottom: 8 }}><Icon name="sun" size={15} /> {t("Absent ce jour-là")}{offOn(offs, sel).reason && ` · ${offOn(offs, sel).reason}`} : {t("aucun créneau n'est proposé aux joueurs.")}</div>}

      {sessions === null && <Loading rows={2} />}
      {events.filter((e) => dayKey(e.start) === sel).map((e) => (
        <div key={"e" + e.id} className="card sess ev-card">
          <div className="row">
            <div><div className="time">{hhmm(e.start)} <span className="mut">→ {hhmm(new Date(new Date(e.start.endsWith("Z") || /[+-]\d\d:\d\d$/.test(e.start) ? e.start : e.start + "Z").getTime() + e.duration_min * 60000).toISOString())}</span></div><b>{e.title}</b>{e.note && <div className="mut small-p">{e.note}</div>}</div>
            <button className="small sec iconbtn" aria-label={t("Supprimer {title}", { title: e.title })} onClick={() => removeEvent(e)}><Icon name="trash" size={15} /></button>
          </div>
        </div>
      ))}
      {playing.filter((p) => dayKey(p.start) === sel).map((p) => (
        <div key={"j" + p.uid} className="card sess ev-card playing-card">
          <div className="time">{hhmm(p.start)} <span className="mut">· {p.duration_min} min</span></div>
          <b>{p.title}</b>
          <div className="mut small-p">{t(p.confirmed ? "Je joue" : "Je joue · à confirmer")}{p.place && ` · ${p.place}`}</div>
        </div>
      ))}
      {amOf(sel).map((a) => (
        <button key={"a" + a.id} className={"card sess am-plan-card" + (a.confirmed ? "" : " pending")} onClick={() => go(`americano/${a.id}`)}>
          <div className="row">
            <div><div className="time">{hhmm(a.start)} <span className="mut">→ {hhmm(new Date(new Date(a.start.endsWith("Z") || /[+-]\d\d:\d\d$/.test(a.start) ? a.start : a.start + "Z").getTime() + (a.minutes || 120) * 60000).toISOString())}</span></div>
              <b><Icon name={a.kind === "match" ? "swords" : "trophy"} size={15} /> {a.name}</b>
              <div className="mut small-p">{a.kind === "match" ? t("Match organisé") : t("Americano")}{a.club ? ` · ${a.club}` : ""} · {t("{n} / {max} inscrits", { n: a.count, max: a.max_players })}{a.launched ? ` · ${t("En cours")}` : a.confirmed ? ` · ${t("confirmé")}` : ` · ${t("en préparation")}`}</div></div>
            <Icon name="chevR" size={16} />
          </div>
        </button>
      ))}
      {active.map((s) => <SessionCard key={s.id} s={s} name={name} byId={byId} onStatus={setStatus} onDuplicate={duplicate} onPrepare={(x) => go(`session/${x.id}`)} onChanged={load} />)}

      {done.length > 0 && (
        <>
          <h2>{t("Séances effectuées ({n})", { n: done.length })}</h2>
          <div className="donelist">
            {done.map((s) => (
              <div key={s.id} className={"donerow" + (openDone === s.id ? " on" : "")}>
                <button className="donerow-head" aria-expanded={openDone === s.id} onClick={() => setOpenDone(openDone === s.id ? null : s.id)}>
                  {s.feedback_missing ? <i className="todo-dot" title={t("À noter")} /> : <i style={{ background: KIND[s.kind]?.color }} />}
                  <b>{hhmm(s.start)}</b>
                  <span className="donerow-names"><PlayerTags ids={s.player_ids} byId={byId} first empty={t("Sans joueur")} /></span>
                  <PaySummary s={s} />
                  <Icon name={openDone === s.id ? "chevD" : "chevR"} size={15} />
                </button>
                {openDone === s.id && (
                  <DonePanel s={s} name={name} byId={byId} strokes={strokes} onSaved={load} scroll={false}>
                    <div className="actions" style={{ marginTop: 10 }}>
                      <button className="small sec" onClick={() => duplicate(s)}><Icon name="copy" size={14} /> {t("Copier à la semaine suivante")}</button>
                      <button className="small sec" onClick={() => setStatus(s.id, "annulee")}>{t("Pas eu lieu ? Annuler")}</button>
                    </div>
                  </DonePanel>
                )}
              </div>
            ))}
          </div>
        </>
      )}
      {sessions !== null && list.length === 0 && !adding && !events.some((e) => dayKey(e.start) === sel) && !amOf(sel).length && (
        <div className="card empty">
          <Icon name="sun" size={32} />
          <b>{t("Journée libre")}</b>
          <div className="mut">{t("Aucune séance ce jour-là.")}</div>
        </div>
      )}
      </>}
      {inviteFor && <InvitePlayers sessionId={inviteFor} onClose={() => setInviteFor(null)} onDone={() => { setInviteFor(null); load(); }} />}
      <button className="fab" onClick={() => setAdding(!adding)}>{adding ? <><Icon name="x" size={18} /> {t("Fermer")}</> : <><Icon name="plus" size={18} /> {t("Séance")}</>}</button>
    </>
  );
}
