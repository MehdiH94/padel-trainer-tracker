import { useEffect, useState } from "react";
import { api, peek, dayLabel, hhmm, useLive } from "./api.js";
import Icon from "./Icon.jsx";
import { confirmDialog, Modal, toast, toastError } from "./feedback.jsx";
import InvitePlayers from "./InvitePlayers.jsx";
import { isEn, LOCALE, t } from "./i18n.js";
import { COURT_STATUS, DateSelect, dinars, Loading, MoneyInput, OFFS, reduction, TimeSelect } from "./ui.jsx";

// « 18:30 » ↔ minutes; heure de fin proposée: une heure après le début (23 h 30 au plus)
const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const addHour = (t) => { const x = Math.min(toMin(t) + 60, 23 * 60 + 30); return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };

const PLACEHOLDERS = "{date} {debut} {fin} {duree} {joueurs} {coach} {club}";
const toDate = (iso) => new Date(iso + (iso.endsWith("Z") || /[+-]\d\d:\d\d$/.test(iso) ? "" : "Z"));
const endTime = (cb) => hhmm(new Date(toDate(cb.start).getTime() + cb.duration_min * 60000).toISOString());

function ClubForm({ club, onDone }) {
  const [f, setF] = useState(club ?? { name: "", phone: "", sms_template: "", auto_send: true });
  const [err, setErr] = useState("");
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save(e) {
    e.preventDefault();
    try {
      await api(club ? `/clubs/${club.id}` : "/clubs", { method: club ? "PUT" : "POST", body: f });
      onDone();
    } catch (x) {
      setErr(x.message);
    }
  }
  return (
    <form className="card" onSubmit={save}>
      <label className="field"><span className="mut">{t("Nom du club")}</span><input value={f.name} onChange={set("name")} required /></label>
      <label className="field"><span className="mut">{t("Téléphone du club (reçoit le SMS)")}</span><input inputMode="tel" placeholder="71 123 456" value={f.phone} onChange={set("phone")} /></label>
      <label className="field"><span className="mut">{t("Modèle de message (vide = modèle par défaut)")}</span>
        <textarea className="msg" rows={4} value={f.sms_template} onChange={set("sms_template")} placeholder={club?.default_template ?? t("Bonjour, je souhaiterais réserver un terrain le {date} de {debut} à {fin}…")} />
      </label>
      <div className="mut" style={{ marginTop: -4, marginBottom: 8 }}>{t("Variables :")} {PLACEHOLDERS}</div>
      <label className="check"><input type="checkbox" checked={f.auto_send} onChange={(e) => setF({ ...f, auto_send: e.target.checked })} />{t("Envoyer le SMS automatiquement à la création d'une séance")}</label>
      {err && <div className="err">{err}</div>}
      <button style={{ width: "100%" }}>{club ? t("Enregistrer") : t("Ajouter le club")}</button>
    </form>
  );
}

const WEEKDAYS = isEn ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] : ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"]; // « Jeu » = aussi le jeu d'une séance: pas de t()
const weekdayOf = (ymd) => (new Date(ymd + "T12:00:00Z").getUTCDay() + 6) % 7; // 0 = lundi
const plusDays = (ymd, n) => new Date(new Date(ymd + "T12:00:00Z").getTime() + n * 86400000).toISOString().slice(0, 10);

// Nombre de terrains que la répétition va créer (aperçu avant d'enregistrer)
function countOccurrences(f) {
  if (f.repeat === "none") return 1;
  let n = 0;
  for (let d = f.date; d <= f.until && n < 400; d = plusDays(d, 1)) if (f.repeat === "daily" || f.weekdays.includes(weekdayOf(d))) n++;
  return n;
}

export const COURT_LABELS = ["Terrain 1", "Terrain 2", "Terrain 3", "Terrain 4", "Terrain 5", "Terrain 6"];

export function ManualForm({ clubs, onDone, onCancel, initial }) {
  const today = initial?.date ?? new Date().toLocaleDateString("fr-CA", { timeZone: "Africa/Tunis" });
  const [f, setF] = useState({ club_id: clubs[0]?.id ?? "", date: today, time: initial?.time ?? "18:00", end: addHour(initial?.time ?? "18:00"), cost: null, court_label: "Terrain 1", repeat: "none", weekdays: [weekdayOf(today)], until: plusDays(today, 55) }); // 8 semaines par défaut
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const setDate = (e) => setF({ ...f, date: e.target.value, weekdays: f.repeat === "weekly" && f.weekdays.length > 1 ? f.weekdays : [weekdayOf(e.target.value)], until: plusDays(e.target.value, Math.max(1, Math.round((new Date(f.until + "T12:00:00Z") - new Date(f.date + "T12:00:00Z")) / 604800000)) * 7 - 1) }); // garde le nombre de semaines
  const toggleDay = (d) => setF({ ...f, weekdays: f.weekdays.includes(d) ? (f.weekdays.length > 1 ? f.weekdays.filter((x) => x !== d) : f.weekdays) : [...f.weekdays, d] });
  const count = countOccurrences(f);
  // Mode « disponibilités »: un terrain hors de ses horaires de travail ne sera jamais proposé aux joueurs
  const [prefs, setPrefs] = useState(() => peek("/booking/settings"));
  useEffect(() => { api("/booking/settings").then(setPrefs).catch(() => {}); }, []);
  // date, heure de début, heure de fin (pas de durée à choisir)
  const end = f.end;
  const minutes = toMin(f.end) - toMin(f.time);
  const days = f.repeat === "none" ? [weekdayOf(f.date)] : f.repeat === "daily" ? [0, 1, 2, 3, 4, 5, 6] : f.weekdays;
  const outside = prefs?.booking_mode === "disponibilites" && days.some((d) =>
    !(prefs.availability ?? []).some((w) => w.weekday === d && w.start_time <= f.time && end <= w.end_time));
  async function save(e) {
    e.preventDefault();
    if (minutes <= 0) return setErr(t("L'heure de fin doit être après l'heure de début."));
    if (outside && !(await confirmDialog({
      title: t("En dehors de vos horaires de travail"),
      message: t("Ce terrain est en dehors de vos horaires de travail (Réglages › Disponibilités) : les joueurs ne verront pas ce créneau lorsqu'ils essaieront de réserver via l'application. Êtes-vous sûr de vouloir l'ajouter ?"),
      confirm: t("Oui, l'ajouter"), cancel: t("Non"),
    }))) return;
    if (f.cost === null) return setErr(t("Indiquez le prix que vous avez payé pour ce terrain (0 s'il est gratuit)."));
    setBusy(true);
    try {
      const r = await api("/court-bookings/manual", { method: "POST", body: {
        club_id: +f.club_id, start: `${f.date}T${f.time}:00+01:00`, duration_min: minutes, court_label: f.court_label, cost_millimes: f.cost,
        repeat: f.repeat, weekdays: f.weekdays, until: f.until,
      } });
      toast(r.created ? t(r.created > 1 ? "{n} terrains ajoutés" : "{n} terrain ajouté", { n: r.created }) + (r.skipped ? " " + t(r.skipped > 1 ? "({n} déjà saisis ou passés)" : "({n} déjà saisi ou passé)", { n: r.skipped }) : "") : t("Terrain ajouté"));
      onDone();
    } catch (x) {
      setErr(x.message);
      setBusy(false);
    }
  }
  if (!clubs.length) return <div className="card mut">{t("Ajoutez d'abord un club (Réglages › Mes clubs, ou en bas de cette page).")}</div>;
  return (
    <form className="card edit-card" onSubmit={save}>
      <div className="row"><b>{t("Ajouter un terrain déjà réservé")}</b>{onCancel && <button type="button" className="small sec iconbtn" aria-label={t("Fermer")} onClick={onCancel}><Icon name="x" size={15} /></button>}</div>
      <div className="mut small-p" style={{ marginBottom: 8 }}>{t("Il sera proposé aux joueurs et utilisé automatiquement quand une demande tombe sur ce créneau.")}</div>
      <label className="field"><span className="mut">{t("Club")}</span><select value={f.club_id} onChange={set("club_id")}>{clubs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <div className="grid">
        <label className="field"><span className="mut">{f.repeat === "none" ? t("Date") : t("À partir du")}</span><DateSelect label={t("Date")} value={f.date} to={180} onChange={(v) => setDate({ target: { value: v } })} /></label>
        <label className="field"><span className="mut">{t("Début")}</span><TimeSelect label={t("Début")} value={f.time} onChange={(v) => setF({ ...f, time: v, end: toMin(f.end) > toMin(v) ? f.end : addHour(v) })} /></label>
        <label className="field"><span className="mut">{t("Fin")}</span><TimeSelect label={t("Fin")} value={f.end} onChange={(v) => setF({ ...f, end: v })} /></label>
        <label className="field"><span className="mut">{t("Terrain")}</span><select value={f.court_label} onChange={set("court_label")}>{COURT_LABELS.map((l) => <option key={l} value={l}>{t(l)}</option>)}</select></label>
      </div>
      <label className="field"><span className="mut">{t("Prix payé au club")}{f.repeat !== "none" ? " " + t("(chaque fois)") : ""}</span>
        <span className="inputunit"><MoneyInput label={t("Prix payé au club")} value={f.cost ?? 0} onChange={(v) => setF({ ...f, cost: v })} /><em>TND</em></span>
      </label>
      <div className="mut small-p" style={{ margin: "-4px 0 8px" }}>{t("Déduit de vos revenus dans Finance.")}</div>
      <div className="field"><span className="mut">{t("Répétition")}</span>
        <div className="seg">
          {[["none", "Une fois"], ["daily", "Tous les jours"], ["weekly", "Chaque semaine"]].map(([k, l]) => (
            <button type="button" key={k} className={f.repeat === k ? "on" : ""} aria-pressed={f.repeat === k} onClick={() => setF({ ...f, repeat: k, weekdays: k === "weekly" ? [weekdayOf(f.date)] : f.weekdays })}>{t(l)}</button>
          ))}
        </div>
      </div>
      {f.repeat === "weekly" && (
        <div className="field"><span className="mut">{t("Jours")}</span>
          <div className="chips">{WEEKDAYS.map((d, i) => <button type="button" key={d} className={"chip small" + (f.weekdays.includes(i) ? " on" : "")} aria-pressed={f.weekdays.includes(i)} onClick={() => toggleDay(i)}>{d}</button>)}</div>
        </div>
      )}
      {f.repeat !== "none" && (
        <label className="field"><span className="mut">{t("Pendant")}</span>
          <select value={Math.round((new Date(f.until + "T12:00:00Z") - new Date(f.date + "T12:00:00Z")) / 604800000) || 1} onChange={(e) => setF({ ...f, until: plusDays(f.date, +e.target.value * 7 - 1) })}>
            {[1, 2, 4, 8, 12, 16, 26].map((w) => <option key={w} value={w}>{t(w > 1 ? "{n} semaines (jusqu'au {date})" : "{n} semaine (jusqu'au {date})", { n: w, date: new Date(plusDays(f.date, w * 7 - 1) + "T12:00:00Z").toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) })}</option>)}
          </select>
        </label>
      )}
      {f.repeat !== "none" && <div className="multi-hint"><Icon name="repeat" size={16} /> <span><b>{t(count > 1 ? "{n} terrains" : "{n} terrain", { n: count })}</b> {t("seront ajoutés, de {debut} à {fin}. Les créneaux déjà saisis sont ignorés.", { debut: isEn ? f.time : f.time.replace(":", " h "), fin: isEn ? f.end : f.end.replace(":", " h ") })}</span></div>}
      {outside && <div className="note warn small-p"><Icon name="alert" size={14} /> {t("En dehors de vos horaires de travail : les joueurs ne verront pas ce créneau en réservant.")}</div>}
      {err && <div className="err" role="alert">{err}</div>}
      <button style={{ width: "100%" }} disabled={busy}>{busy ? t("Enregistrement…") : f.repeat === "none" ? t("Enregistrer le terrain") : t("Enregistrer les {n} terrains", { n: count })}</button>
    </form>
  );
}

function CourtCard({ cb, reload }) {
  const [open, setOpen] = useState(false);
  const [reply, setReply] = useState("");
  const [note, setNote] = useState("");
  const st = COURT_STATUS[cb.status];
  const manual = cb.source === "manuel";
  const act = (path, body) => api(`/court-bookings/${cb.id}/${path}`, { method: "POST", body }).then(reload).catch((x) => setNote(x.message));
  async function sendReply() {
    const r = await api(`/court-bookings/${cb.id}/reply`, { method: "POST", body: { text: reply } });
    setNote(r.understood ? t("Réponse comprise : {statut}", { statut: r.status === "confirmee" ? t("terrain confirmé") : t("terrain refusé") }) : t("Réponse pas claire : choisissez le statut à la main."));
    setReply("");
    reload();
  }
  return (
    <div className="card">
      <div className="row">
        <div>
          <b className="cap1">{dayLabel(cb.start)} · {hhmm(cb.start)}–{endTime(cb)}</b>
          <div className="mut">{cb.club_name}{cb.court_label && ` · ${t(cb.court_label)}`} · {cb.players.join(", ") || t("sans joueur")}</div>
        </div>
        <span className={"court-badge " + st.cls}>{manual ? t("Réservé à la main") : t(st.label)}</span>
      </div>
      {cb.reply && <div className="reply"><Icon name="message" size={14} /> « {cb.reply} »</div>}
      {!manual && (
        <>
          <div className="actions">
            {cb.status === "a_envoyer" && <button className="small" onClick={() => act("send")}><Icon name="send" size={14} /> {t("Envoyer le SMS")}</button>}
            {cb.status === "en_attente" && <button className="small sec" onClick={() => act("send")}><Icon name="repeat" size={14} /> {t("Renvoyer")}</button>}
            {cb.status !== "confirmee" && <button className="small sec" onClick={() => act("status", { status: "confirmee" })}><Icon name="check" size={14} /> {t("Confirmé")}</button>}
            {cb.status !== "refusee" && <button className="small sec danger" onClick={() => act("status", { status: "refusee" })}><Icon name="x" size={14} /> {t("Refusé")}</button>}
          </div>
          <button className="link" onClick={() => setOpen(!open)}>{open ? t("Masquer") : t("Message & réponse du club")}</button>
          {open && (
            <div className="editor">
              <div className="mut">{t(cb.sent_at ? "Message envoyé à {tel}" : "Message qui sera envoyé à {tel}", { tel: cb.club_phone || t("(pas de numéro)") })}</div>
              <div className="linkbox">{cb.message}</div>
              {cb.club_phone && <a className="btnlink" style={{ display: "flex", marginBottom: 8 }} href={`sms:${cb.club_phone}?body=${encodeURIComponent(cb.message)}`}><Icon name="phone" size={15} /> {t("L'envoyer depuis mon téléphone")}</a>}
              <textarea className="msg" rows={2} placeholder={t("Collez ici la réponse reçue du club…")} value={reply} onChange={(e) => setReply(e.target.value)} />
              <button className="small" disabled={!reply.trim()} onClick={sendReply}>{t("Analyser la réponse")}</button>
            </div>
          )}
        </>
      )}
      {note && <div className="mut" style={{ marginTop: 6 }}>{note}</div>}
    </div>
  );
}

// Promotion sur un terrain libre: remise, message, envoi à tous les joueurs du coach
export function PromoForm({ cb, onClose, onDone }) {
  const [off, setOff] = useState(10000); // réduction par joueur, en millimes
  const [preview, setPreview] = useState(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api(`/promotions/preview?court_booking_id=${cb.id}&discount_millimes=${off}`).then((p) => { setPreview(p); setMessage(p.message); }).catch(toastError);
  }, [off]);
  const send = async () => {
    setBusy(true);
    try {
      const r = await api("/promotions", { method: "POST", body: { court_booking_id: cb.id, discount_millimes: off, message } });
      toast(t(r.notified_count > 1 ? "Promotion envoyée à {n} joueurs" : "Promotion envoyée à {n} joueur", { n: r.notified_count }));
      onDone();
    } catch (x) {
      toastError(x);
      setBusy(false);
    }
  };
  return (
    <Modal onClose={onClose} label={t("Proposer une promotion")}>
      <b className="sheet-title">{t("Proposer une promotion")}</b>
      <p className="mut cap1">{dayLabel(cb.start)} · {hhmm(cb.start)}–{endTime(cb)} · {cb.club_name}</p>
      <div className="field"><span className="mut">{t("Réduction par joueur (heures creuses)")}</span>
        <div className="chips">{OFFS.map((v) => <button key={v} type="button" className={"chip" + (off === v ? " on" : "")} aria-pressed={off === v} onClick={() => setOff(v)}>−{dinars(v)}</button>)}</div>
      </div>
      <label className="field"><span className="mut">{t("Message envoyé aux joueurs")}</span><textarea className="msg" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} /></label>
      <div className="mut small-p"><Icon name="send" size={13} /> {preview ? t(preview.recipients > 1 ? "{n} joueurs prévenus par WhatsApp, SMS ou e-mail selon leur choix. La promotion apparaît aussi dans leur appli." : "{n} joueur prévenu par WhatsApp, SMS ou e-mail selon leur choix. La promotion apparaît aussi dans leur appli.", { n: preview.recipients }) : "…"}</div>
      <div className="actions"><button className="sec" onClick={onClose}>{t("Annuler")}</button><button disabled={busy || !preview} onClick={send}>{busy ? t("Envoi…") : t("Envoyer la promotion")}</button></div>
    </Modal>
  );
}

const TZ = "Africa/Tunis";
const DAY_NAMES = ["lundis", "mardis", "mercredis", "jeudis", "vendredis", "samedis", "dimanches"];
const localDay = (iso) => toDate(iso).toLocaleDateString("fr-CA", { timeZone: TZ });
const weekdayOfIso = (iso) => (new Date(localDay(iso) + "T12:00:00Z").getUTCDay() + 6) % 7;
const h24 = (iso) => (isEn ? hhmm(iso) : hhmm(iso).replace(":", " h ").replace(" h 00", " h"));
const longDate = (iso) => toDate(iso).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric", timeZone: TZ });

// Regroupe les terrains d'une même série (même heure, même durée) pour les afficher une seule fois
function groupFree(free) {
  const groups = new Map();
  for (const cb of free) {
    const key = cb.series_id ? `${cb.series_id}|${hhmm(cb.start)}|${cb.duration_min}|${cb.club_id}` : `one-${cb.id}`;
    if (!groups.has(key)) groups.set(key, { key, items: [] });
    groups.get(key).items.push(cb);
  }
  return [...groups.values()].sort((a, b) => toDate(a.items[0].start) - toDate(b.items[0].start));
}

// « Tous les mardis » / « Tous les lundis et jeudis » / « Tous les jours »
function frequency(items) {
  const days = [...new Set(items.map((cb) => weekdayOfIso(cb.start)))].sort();
  const daily = days.length === 7 || (items.length > 2 && items.every((cb, i) => i === 0 || (toDate(cb.start) - toDate(items[i - 1].start)) <= 86400000 + 3600000));
  if (daily) return t("Tous les jours");
  const names = days.map((d) => t(DAY_NAMES[d]));
  return t("Tous les {jours}", { jours: names.length > 1 ? names.slice(0, -1).join(", ") + " " + t("et") + " " + names.at(-1) : names[0] });
}

function PromoLine({ cb, promo, onPromo, onStopPromo }) {
  const [announcing, setAnnouncing] = useState(false); // annoncer le créneau libre aux joueurs choisis (sans remise)
  const announce = (
    <>
      <button className="small sec" style={{ marginTop: 10, marginLeft: 6 }} onClick={() => setAnnouncing(true)}><Icon name="send" size={15} /> {t("Prévenir mes joueurs")}</button>
      {announcing && <InvitePlayers courtId={cb.id} onClose={() => setAnnouncing(false)} onDone={() => setAnnouncing(false)} />}
    </>
  );
  return promo ? (
    <div className="promo-on">
      <span className="promo-tag">{reduction(promo)}</span>
      <span>{t(promo.notified_count > 1 ? "Promotion en cours · {n} joueurs prévenus" : "Promotion en cours · {n} joueur prévenu", { n: promo.notified_count })}</span>
      <button className="small sec" onClick={() => onStopPromo(promo)}>{t("Arrêter")}</button>
    </div>
  ) : (
    <div>
      <button className="small sec" style={{ marginTop: 10 }} onClick={() => onPromo(cb)}><Icon name="sparkles" size={15} /> {t("Proposer une promotion")}</button>
      {announce}
    </div>
  );
}

function FreeCard({ cb, promo, onRemove, onPromo, onStopPromo }) {
  return (
    <div className="card">
      <div className="row">
        <div>
          <b className="cap1">{dayLabel(cb.start)} · {h24(cb.start)} – {h24(new Date(toDate(cb.start).getTime() + cb.duration_min * 60000).toISOString())}</b>
          <div className="mut">{cb.club_name}{cb.court_label && ` · ${t(cb.court_label)}`}{cb.series_id && <> · <Icon name="repeat" size={12} /> {t("régulier")}</>}</div>
        </div>
        <button className="small sec iconbtn" title={t("Supprimer")} aria-label={t("Supprimer")} onClick={() => onRemove(cb)}><Icon name="trash" size={15} /></button>
      </div>
      <PromoLine cb={cb} promo={promo} onPromo={onPromo} onStopPromo={onStopPromo} />
    </div>
  );
}

// Terrain réservé régulièrement: une seule carte avec la fréquence, les dates à la demande
function SeriesCard({ g, promos, onRemove, onRemoveSeries, onPromo, onStopPromo }) {
  const [open, setOpen] = useState(false);
  const first = g.items[0], last = g.items.at(-1);
  const end = new Date(toDate(first.start).getTime() + first.duration_min * 60000).toISOString();
  return (
    <div className="card series">
      <div className="row" style={{ alignItems: "flex-start" }}>
        <div>
          <b><Icon name="repeat" size={15} /> {frequency(g.items)} · {h24(first.start)} – {h24(end)}</b>
          <div className="mut">{first.club_name}{first.court_label && ` · ${t(first.court_label)}`}</div>
          <div className="mut small-p">{t("Jusqu'au {date}", { date: longDate(last.start) })} · {t(g.items.length > 1 ? "{n} créneaux libres" : "{n} créneau libre", { n: g.items.length })} · {t("prochain :")} <span className="cap1">{dayLabel(first.start)}</span></div>
        </div>
      </div>
      <div className="actions">
        <button className="small sec" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name={open ? "chevD" : "chevR"} size={14} /> {open ? t("Masquer les dates") : t("Voir les dates")}</button>
        <button className="small sec danger" onClick={() => onRemoveSeries(first)}><Icon name="trash" size={14} /> {t("Supprimer la série")}</button>
      </div>
      {open && (
        <div className="series-dates">
          {g.items.map((cb) => {
            const promo = promos.find((p) => p.court_booking_id === cb.id && p.active);
            return (
              <div key={cb.id} className="series-row">
                <span className="cap1" style={{ flex: 1 }}>{dayLabel(cb.start)}{promo && <span className="promo-tag" style={{ marginLeft: 6 }}>{reduction(promo)}</span>}</span>
                {!promo && <button className="small sec iconbtn" title={t("Promotion")} aria-label={t("Proposer une promotion")} onClick={() => onPromo(cb)}><Icon name="sparkles" size={14} /></button>}
                {promo && <button className="small sec" onClick={() => onStopPromo(promo)}>{t("Arrêter")}</button>}
                <button className="small sec iconbtn" title={t("Supprimer cette date")} aria-label={t("Supprimer cette date")} onClick={() => onRemove(cb)}><Icon name="trash" size={14} /></button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Agenda des 14 prochains jours: où et quand un terrain est libre
function FreeAgenda({ free }) {
  const days = Array.from({ length: 14 }, (_, i) => new Date(Date.now() + i * 86400000).toLocaleDateString("fr-CA", { timeZone: TZ }));
  return (
    <div className="card agenda">
      {days.map((d) => {
        const items = free.filter((cb) => localDay(cb.start) === d).sort((a, b) => toDate(a.start) - toDate(b.start));
        const label = new Date(d + "T12:00:00Z").toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
        return (
          <div key={d} className={"agenda-day" + (items.length ? "" : " empty-day")}>
            <span className="agenda-date">{label}</span>
            <span className="agenda-slots">
              {items.length ? items.map((cb) => (
                <span key={cb.id} className="court-badge ok">{h24(cb.start)} – {h24(new Date(toDate(cb.start).getTime() + cb.duration_min * 60000).toISOString())} · {cb.club_name}</span>
              )) : <span className="mut small-p">{t("Aucun terrain libre")}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export default function Courts({ onBack, go }) {
  const [list, setList] = useState(() => peek("/court-bookings") ?? null); // dernier passage affiché tout de suite
  const [clubs, setClubs] = useState(() => peek("/clubs") ?? []);
  const [editing, setEditing] = useState(null); // club, "new" ou null
  const [filter, setFilter] = useState("todo");
  const [adding, setAdding] = useState(false);
  const [freeView, setFreeView] = useState("list"); // terrains libres: par série ou agenda jour par jour
  const [removing, setRemoving] = useState(null); // terrain d'une série: celui-ci ou toute la suite
  const [msg, setMsg] = useState("");
  const [promos, setPromos] = useState(() => peek("/promotions")?.items ?? []);
  const [promoFor, setPromoFor] = useState(null);
  const load = () => {
    api("/court-bookings").then(setList);
    api("/clubs").then(setClubs);
    api("/promotions").then((r) => setPromos(r.items)).catch(() => {});
  };
  const stopPromo = (p) => api(`/promotions/${p.id}`, { method: "DELETE" }).then(() => { toast(t("Promotion arrêtée")); load(); }).catch(toastError);
  useEffect(load, []);
  useLive(load);
  if (!list) return <><h1>{t("Mes terrains")}</h1><Loading rows={3} /></>;

  const now = Date.now();
  const upcoming = list.filter((cb) => toDate(cb.start).getTime() + cb.duration_min * 60000 >= now);
  const attached = upcoming.filter((cb) => !cb.free);
  const free = upcoming.filter((cb) => cb.free);
  const count = (s) => attached.filter((cb) => s.includes(cb.status)).length;
  const shown = attached.filter((cb) => (filter === "todo" ? ["a_envoyer", "en_attente", "refusee"].includes(cb.status) : filter === "ok" ? cb.status === "confirmee" : true));
  const sendDue = async () => {
    const r = await api("/court-bookings/send-due", { method: "POST" });
    setMsg(r.sent ? t(r.sent > 1 ? "{n} SMS envoyés" : "{n} SMS envoyé", { n: r.sent }) : t("Rien à envoyer pour le moment (les demandes partent 7 jours avant la séance)."));
    load();
  };
  const doRemove = (cb, series) => api(`/court-bookings/${cb.id}${series ? "?series=true" : ""}`, { method: "DELETE" })
    .then((r) => { setRemoving(null); load(); toast(r.deleted > 1 ? t("{n} terrains supprimés", { n: r.deleted }) : t("Terrain supprimé")); }).catch(toastError);
  const remove = async (cb) => {
    if (cb.series_id) return setRemoving(cb);
    if (!(await confirmDialog({ title: t("Supprimer ce terrain ?"), message: t("Il ne sera plus proposé pour les réservations."), confirm: t("Supprimer"), danger: true }))) return;
    doRemove(cb, false);
  };

  return (
    <>
      <button className="small sec" onClick={onBack}><Icon name="chevL" size={15} /> {t("Planning")}</button>
      <div className="row" style={{ marginTop: 10 }}>
        <h1 style={{ margin: 0 }}>{t("Mes terrains")}</h1>
        <button className="small" onClick={() => setAdding(true)}><Icon name="plus" size={15} /> {t("Ajouter un terrain")}</button>
      </div>
      <p className="mut small-p">{t("Vos terrains réservés et les demandes aux clubs. Le calendrier (terrains et séances ensemble) est dans")} <button className="link" onClick={() => go("planning")}>{t("Planning › Calendrier")}</button>.</p>
      {adding && <ManualForm clubs={clubs} onCancel={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
      {promoFor && <PromoForm cb={promoFor} onClose={() => setPromoFor(null)} onDone={() => { setPromoFor(null); load(); }} />}
      {removing && (
        <Modal onClose={() => setRemoving(null)} label={t("Supprimer un terrain d'une série")}>
          <b className="sheet-title">{t("Supprimer ce terrain ?")}</b>
          <p className="mut">{t("Il fait partie d'une série (terrain réservé régulièrement). Les terrains déjà utilisés par une séance ne sont jamais supprimés.")}</p>
          <div className="actions" style={{ flexDirection: "column" }}>
            <button className="sec" onClick={() => doRemove(removing, false)}>{t("Seulement celui-ci")}</button>
            <button className="danger-solid" onClick={() => doRemove(removing, true)}>{t("Celui-ci et tous les suivants")}</button>
            <button className="link center" onClick={() => setRemoving(null)}>{t("Annuler")}</button>
          </div>
        </Modal>
      )}
      {(<>
      <div className="grid kpis">
        <div className="kpi"><span className="ico ok"><Icon name="checkCircle" size={18} /></span><div className="big">{count(["confirmee"])}</div><div className="mut">{t("Confirmés")}</div></div>
        <div className="kpi"><span className="ico warn"><Icon name="clock" size={18} /></span><div className="big">{count(["a_envoyer", "en_attente"])}</div><div className="mut">{t("En attente")}</div></div>
      </div>
      {count(["refusee"]) > 0 && (
        <button className="alert red" onClick={() => setFilter("todo")}>
          <span className="alert-ico"><Icon name="alert" size={20} /></span>
          <span className="alert-txt"><b>{t(count(["refusee"]) > 1 ? "{n} terrains refusés" : "{n} terrain refusé", { n: count(["refusee"]) })}</b><small>{t("Trouvez une alternative")}</small></span>
          <Icon name="chevR" size={20} />
        </button>
      )}

      <div className="seg" style={{ margin: "10px 0" }}>
        {[["todo", t("À suivre")], ["ok", t("Confirmés")], ["free", t("Libres ({n})", { n: free.length })], ["all", t("Tous")]].map(([k, l]) => <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l}</button>)}
      </div>

      {filter === "free" ? (
        <>
          <p className="mut">{t("Terrains réservés par vos soins, pas encore attribués à une séance.")}</p>
          {free.length === 0 && !adding && <div className="card mut">{t("Aucun terrain libre.")}</div>}
          {free.length > 0 && (
            <div className="seg" style={{ marginBottom: 10 }}>
              <button className={freeView === "list" ? "on" : ""} onClick={() => setFreeView("list")}><Icon name="repeat" size={14} /> {t("Par série")}</button>
              <button className={freeView === "agenda" ? "on" : ""} onClick={() => setFreeView("agenda")}><Icon name="calendar" size={14} /> {t("Agenda")}</button>
            </div>
          )}
          {freeView === "agenda" ? <FreeAgenda free={free} /> : groupFree(free).map((g) => g.items.length > 1
            ? <SeriesCard key={g.key} g={g} promos={promos} onRemove={remove} onRemoveSeries={(cb) => doRemove(cb, true)} onPromo={setPromoFor} onStopPromo={stopPromo} />
            : <FreeCard key={g.key} cb={g.items[0]} promo={promos.find((p) => p.court_booking_id === g.items[0].id && p.active)} onRemove={remove} onPromo={setPromoFor} onStopPromo={stopPromo} />)}
          {!adding && <button className="small" onClick={() => setAdding(true)}><Icon name="plus" size={15} /> {t("Ajouter un terrain déjà réservé (une fois ou régulièrement)")}</button>}
        </>
      ) : (
        <>
          {shown.length === 0 && <div className="card mut">{t("Aucune demande de terrain dans cette liste.")}</div>}
          {shown.map((cb) => <CourtCard key={cb.id} cb={cb} reload={load} />)}
          <button className="small sec" onClick={sendDue}><Icon name="send" size={14} /> {t("Envoyer les demandes dues")}</button>
          {msg && <div className="mut" style={{ marginTop: 6 }}>{msg}</div>}
        </>
      )}
      </>)}

      <h2>{t("Mes clubs")}</h2>
      {clubs.map((c) => (
        editing?.id === c.id ? <ClubForm key={c.id} club={c} onDone={() => { setEditing(null); load(); }} /> : (
          <div className="card row" key={c.id}>
            <div><b><Icon name="pin" size={15} /> {c.name}</b><div className="mut">{c.phone || t("Pas de numéro")} · {c.sms_template ? t("modèle perso") : t("modèle par défaut")}{!c.auto_send && ` · ${t("envoi manuel")}`}</div></div>
            <button className="small sec" onClick={() => setEditing(c)}>{t("Modifier")}</button>
          </div>
        )
      ))}
      {editing === "new" ? <ClubForm onDone={() => { setEditing(null); load(); }} /> : <button className="small" onClick={() => setEditing("new")}><Icon name="plus" size={15} /> {t("Ajouter un club")}</button>}
    </>
  );
}
