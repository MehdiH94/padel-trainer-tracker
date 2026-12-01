import { useEffect, useState } from "react";
import { api, dayLabel, peek, tnd, useLive } from "./api.js";
import Icon from "./Icon.jsx";
import { Modal, toast, toastError } from "./feedback.jsx";
import { Avatar, BarChart, byWeek, CategoryBadge, ContactLinks, DateSelect, Loading, METHOD, MoneyInput } from "./ui.jsx";
import { isEn, LOCALE, t } from "./i18n.js";

// Onglet Finance du coach: ce que les joueurs lui doivent (le plus important), ce qu'il a gagné et encaissé,
// les crédits d'avance, et le journal des versements. Tout l'argent se saisit ici: « X m'a donné tant ».
const TZ = "Africa/Tunis";
const ymd = (d) => d.toLocaleDateString("fr-CA", { timeZone: TZ });
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

// Mois entier de la date « AAAA-MM-JJ »: du 1er au dernier jour
export const monthRange = (t) => {
  const last = new Date(Date.UTC(+t.slice(0, 4), +t.slice(5, 7), 0)).getUTCDate();
  return [t.slice(0, 8) + "01", t.slice(0, 8) + String(last).padStart(2, "0")];
};

function range(kind) {
  const today = new Date(), t = ymd(today);
  if (kind === "week") {
    const wd = (new Date(t + "T12:00:00Z").getUTCDay() + 6) % 7;
    return [ymd(addDays(today, -wd)), ymd(addDays(today, 6 - wd))]; // lundi → dimanche
  }
  if (kind === "last") {
    const first = new Date(t.slice(0, 8) + "01T12:00:00Z");
    const end = addDays(first, -1);
    return [ymd(end).slice(0, 8) + "01", ymd(end)];
  }
  if (kind === "year") return [t.slice(0, 5) + "01-01", t];
  return monthRange(t); // ce mois, en entier (les semaines à venir restent vides sur le graphe)
}

const dayName = (key) => new Date(key + "T12:00:00Z").toLocaleDateString(LOCALE, { weekday: "short", timeZone: "UTC" }).replace(".", "");
const label = (key, group) => {
  if (group === "month") return new Date(key + "-15T12:00:00Z").toLocaleDateString(LOCALE, { month: "short", timeZone: "UTC" }).replace(".", "");
  const d = new Date(key + "T12:00:00Z");
  return group === "week" ? d.toLocaleDateString(LOCALE, { day: "numeric", month: "numeric", timeZone: "UTC" }) : String(d.getUTCDate());
};

// « X m'a donné de l'argent »: devient des crédits chez ce coach, qui règlent d'abord ce qu'il doit
function PaymentForm({ players, initial, onClose, onDone }) {
  const [f, setF] = useState({ player_id: initial?.player_id ?? "", amount: initial?.amount ?? 0, method: "especes" });
  const [busy, setBusy] = useState(false);
  const p = players.find((x) => x.id === +f.player_id);
  const save = async (e) => {
    e.preventDefault();
    if (!f.player_id || !f.amount) return toastError(new Error(t("Choisissez le joueur et le montant reçu.")));
    setBusy(true);
    try {
      await api(`/players/${f.player_id}/credits`, { method: "POST", body: { amount_millimes: f.amount, method: f.method } });
      toast(t("{x} reçus de {name}", { x: tnd(f.amount), name: p?.name.split(" ")[0] ?? t("ce joueur") }));
      onDone();
    } catch (x) {
      toastError(x);
      setBusy(false);
    }
  };
  return (
    <Modal onClose={onClose} label={t("Argent reçu")}>
      <form onSubmit={save}>
        <div className="row"><b className="sheet-title">{t("Argent reçu")}</b><button type="button" className="small sec iconbtn" aria-label={t("Fermer")} onClick={onClose}><Icon name="x" size={15} /></button></div>
        <p className="mut small-p">{t("Le montant règle d'abord ce que le joueur vous doit ; le reste devient des crédits d'avance pour ses prochaines séances.")}</p>
        <label className="field"><span className="mut">{t("Joueur")}</span>
          <select value={f.player_id} onChange={(e) => setF({ ...f, player_id: e.target.value })} required>
            <option value="">{t("Choisir un joueur…")}</option>
            {players.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <div className="grid">
          <label className="field"><span className="mut">{t("Montant (TND)")}</span><MoneyInput label={t("Montant reçu (TND)")} value={f.amount} onChange={(v) => setF({ ...f, amount: v })} /></label>
          <label className="field"><span className="mut">{t("Moyen")}</span>
            <select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="especes">{t("Espèces")}</option><option value="virement">{t("Virement")}</option></select>
          </label>
        </div>
        <button style={{ width: "100%" }} disabled={busy}>{busy ? t("Enregistrement…") : t("Enregistrer")}</button>
      </form>
    </Modal>
  );
}

function UnpaidCard({ u, onCash, openPlayer }) {
  const [remind, setRemind] = useState(false);
  const due = -u.balance_millimes;
  return (
    <div className="card">
      <div className="row">
        <button className="row g10 plain" onClick={() => openPlayer(u.player_id)}>
          <Avatar name={u.name} size={36} />
          <span><b>{u.name}</b> <CategoryBadge category={u.category} gender={u.gender} /><span className="red" style={{ display: "block" }}>{t("{x} dû", { x: tnd(due) })}</span></span>
        </button>
        <div className="row" style={{ gap: 6, flex: "none" }}>
          <button className="small" onClick={() => onCash(u, due)}>{t("Encaisser")}</button>
          <button className="small sec iconbtn" aria-label={t("Relancer {name}", { name: u.name })} aria-expanded={remind} onClick={() => setRemind(!remind)}><Icon name="send" size={15} /></button>
        </div>
      </div>
      {remind && <ContactLinks phone={u.phone} email={u.email} subject={t("Rappel de paiement")}
        message={t("Bonjour {name}, petit rappel : il reste {x} à régler pour vos séances de padel. Merci !", { name: u.name.split(" ")[0], x: tnd(due) })} />}
    </div>
  );
}

export default function Finance({ openPlayer }) {
  const [period, setPeriod] = useState("month");
  const [custom, setCustom] = useState(range("month"));
  const [start, end] = period === "custom" ? custom : range(period);
  const url = `/finance?start=${start}&end=${end}`;
  const [f, setF] = useState(() => peek(url) ?? null);
  const [players, setPlayers] = useState(() => peek("/players") ?? []);
  const [metric, setMetric] = useState("earned");
  const [paying, setPaying] = useState(null); // null, {} (nouveau versement) ou { player_id, amount }
  const load = () => { api(url).then(setF).catch(toastError); api("/players").then(setPlayers).catch(() => {}); };
  useEffect(() => { setF(peek(url) ?? null); load(); }, [url]);
  useLive(load);

  const journal = {};
  (f?.journal ?? []).filter((j) => j.kind !== "geste").forEach((j) => (journal[j.paid_at.slice(0, 10)] ||= []).push(j));
  const gestes = (f?.journal ?? []).filter((j) => j.kind === "geste"); // dettes effacées: pas de l'argent reçu
  // gagné = séances effectuées moins les terrains payés au club
  const pick = (x) => (metric === "hours" ? x.hours : (metric === "earned" ? (x.net_millimes ?? x.earned_millimes) : x.cashed_millimes) / 1000);
  // Axe lisible: une semaine (≤ 7 jours) = un jour par colonne (« lun » + « 2 »); un mois = une colonne par semaine
  // (« S1 » + « 1–7 »); plus long = semaines (date du lundi) ou mois (« nov »)
  const raw = f?.series ?? [];
  const series = !f ? [] : f.group === "day" && raw.length > 7 ? byWeek(raw, pick)
    : raw.map((x) => ({ label: f.group === "day" ? dayName(x.key) : label(x.key, f.group), sub: f.group === "day" ? String(+x.key.slice(8, 10)) : undefined,
      value: Math.round(pick(x) * 10) / 10, current: f.group === "day" && x.key === ymd(new Date()) }));
  const unit = !f ? "" : f.group === "day" ? (raw.length > 7 ? t("Une colonne par semaine (S1 = 7 premiers jours de la période)") : t("Une colonne par jour"))
    : f.group === "week" ? t("Une colonne par semaine (date du lundi)") : t("Une colonne par mois");
  return (
    <>
      <h1 style={{ margin: 0 }}>{t("Finance")}</h1>
      <button style={{ width: "100%", marginTop: 10 }} onClick={() => setPaying({})}><Icon name="plus" size={16} /> {t("Argent reçu")}</button>

      <div className="seg mini" style={{ margin: "10px 0" }}>
        {[["week", t("Semaine")], ["month", t("Ce mois")], ["last", t("Mois dernier")], ["year", t("Année")], ["custom", t("Dates")]].map(([k, l]) => (
          <button key={k} className={period === k ? "on" : ""} onClick={() => setPeriod(k)}>{l}</button>
        ))}
      </div>
      {period === "custom" && (
        <div className="grid" style={{ marginBottom: 8 }}>
          <label className="field"><span className="mut">{t("Du")}</span><DateSelect label={t("Début de la période")} value={custom[0]} from={-730} to={0} onChange={(v) => setCustom([v, v > custom[1] ? v : custom[1]])} /></label>
          <label className="field"><span className="mut">{t("Au")}</span><DateSelect label={t("Fin de la période")} value={custom[1]} from={-730} to={0} onChange={(v) => setCustom([custom[0] > v ? v : custom[0], v])} /></label>
        </div>
      )}

      {!f ? <Loading rows={3} /> : (
        <>
          {/* Le plus important: qui doit combien, maintenant */}
          <div className={"card fin-due " + (f.unpaid_total_millimes ? "bad" : "good")}>
            <div className="row">
              <div><div className="mut">{t("Impayés (aujourd'hui)")}</div><div className="big">{f.unpaid_total_millimes ? tnd(f.unpaid_total_millimes) : t("Tout est réglé")}</div></div>
              <Icon name={f.unpaid_total_millimes ? "alert" : "checkCircle"} size={28} />
            </div>
            {f.unpaid.length > 0 && <div className="mut small-p">{t(f.unpaid.length > 1 ? "{n} joueurs · détail ci-dessous" : "{n} joueur · détail ci-dessous", { n: f.unpaid.length })}</div>}
          </div>

          <div className="grid kpis">
            <div className="kpi"><span className="ico ok"><Icon name="trophy" size={18} /></span><div className="big sm">{tnd(f.net_millimes ?? f.earned_millimes)}</div>
              <div className="mut">{t(f.sessions > 1 ? "Gagné ({n} séances)" : "Gagné ({n} séance)", { n: f.sessions })}</div>
              {f.court_costs_millimes > 0 && <div className="mut small-p">{t("{a} − {b} de terrains", { a: tnd(f.earned_millimes), b: tnd(f.court_costs_millimes) })}</div>}
              {f.gifts_millimes > 0 && <div className="mut small-p">{t("{x} de gestes commerciaux déjà retirés", { x: tnd(f.gifts_millimes) })}</div>}
            </div>
            <div className="kpi"><span className="ico"><Icon name="wallet" size={18} /></span><div className="big sm">{tnd(f.cashed_millimes)}</div><div className="mut">{t("Argent reçu")}</div></div>
            <div className="kpi"><span className="ico"><Icon name="clock" size={18} /></span><div className="big">{f.hours} h</div><div className="mut">{t("Heures de cours")}</div></div>
            <div className="kpi"><span className="ico"><Icon name="card" size={18} /></span><div className="big sm">{tnd(f.credits_total_millimes)}</div><div className="mut">{t("Crédits d'avance")}</div></div>
          </div>

          {f.matches?.count > 0 && (
            <div className="card fin-split">
              <b>{t("Par formule")}</b>
              <div className="row"><span><Icon name="ball" size={15} /> {t("Entraînements")}</span><b>{tnd((f.net_millimes ?? f.earned_millimes) - f.matches.net_millimes)}</b></div>
              <div className="row"><span><Icon name="swords" size={15} /> {t(f.matches.count > 1 ? "Matchs organisés ({n})" : "Match organisé ({n})", { n: f.matches.count })}</span><b>{tnd(f.matches.net_millimes)}</b></div>
              <div className="mut small-p">{t("Matchs : {a} de places − {b} de terrains", { a: tnd(f.matches.earned_millimes), b: tnd(f.matches.court_costs_millimes) })}{f.matches.unpaid_millimes > 0 ? ` · ${t("{x} pas encore payé sur place", { x: tnd(f.matches.unpaid_millimes) })}` : ""}</div>
            </div>
          )}

          <div className="card">
            <div className="row">
              <b>{{ earned: t("Gagné"), cashed: t("Argent reçu"), hours: t("Heures") }[metric]}</b>
              <div className="seg mini">
                {[["earned", t("Gagné")], ["cashed", t("Reçu")], ["hours", t("Heures")]].map(([k, l]) => <button key={k} className={metric === k ? "on" : ""} onClick={() => setMetric(k)}>{l}</button>)}
              </div>
            </div>
            {series.every((x) => !x.value) ? <div className="empty mut">{t("Rien sur cette période.")}</div>
              : <BarChart data={series.map((x, i) => ({ ...x, label: series.length > 12 && i % Math.ceil(series.length / 8) ? "" : x.label }))}
                format={(v) => (series.length > 12 ? "" : metric === "hours" ? `${isEn ? String(v) : String(v).replace(".", ",")} h` : `${Math.round(v)} DT`)} color={metric === "cashed" ? "var(--brand)" : "var(--green)"} />}
            <div className="mut small-p center">{unit} · {t("gagné = valeur des séances effectuées moins les terrains payés au club, reçu = argent versé par les joueurs")}</div>
          </div>

          <h2>{t("Impayés")}{f.unpaid.length > 0 && ` · ${f.unpaid.length}`}</h2>
          {f.unpaid.length === 0 && <div className="card empty"><Icon name="checkCircle" size={26} /><b>{t("Aucun impayé")}</b></div>}
          {f.unpaid.map((u) => <UnpaidCard key={u.player_id} u={u} openPlayer={openPlayer} onCash={(x, due) => setPaying({ player_id: x.player_id, amount: due })} />)}

          {f.credits.length > 0 && (
            <>
              <h2>{t("Crédits d'avance")} · {f.credits.length}</h2>
              <div className="card">
                {f.credits.map((c) => (
                  <button key={c.player_id} className="row plain fin-line" onClick={() => openPlayer(c.player_id)}>
                    <span>{c.name}</span><b className="green-txt">{tnd(c.balance_millimes)}</b>
                  </button>
                ))}
              </div>
            </>
          )}

          <h2>{t("Argent reçu sur la période")}</h2>
          {Object.keys(journal).length === 0 && <div className="card mut">{t("Aucun versement sur cette période.")}</div>}
          {Object.entries(journal).map(([day, items]) => (
            <div className="card" key={day}>
              <div className="row"><b className="cap1">{dayLabel(items[0].paid_at)}</b><b>{tnd(items.reduce((a, j) => a + j.amount_millimes, 0))}</b></div>
              {items.map((j) => (
                <button key={j.id} className="row plain fin-line" onClick={() => openPlayer(j.player_id)}>
                  <span>{j.name} <span className="mut small-p">· {METHOD[j.method] ?? j.method}</span></span><span>{tnd(j.amount_millimes)}</span>
                </button>
              ))}
            </div>
          ))}
        </>
      )}
      {f && gestes.length > 0 && (
        <>
          <h2>{t("Gestes commerciaux")} · {tnd(gestes.reduce((a, j) => a + j.amount_millimes, 0))}</h2>
          <div className="card">
            <div className="mut small-p">{t("Dettes effacées : pas de l'argent reçu, et retirées de ce que vous avez gagné.")}</div>
            {gestes.map((j) => (
              <button key={j.id} className="row plain fin-line" onClick={() => openPlayer(j.player_id)}>
                <span>{j.name} <span className="mut small-p">· {dayLabel(j.paid_at)}</span></span><span>{tnd(j.amount_millimes)}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {paying && <PaymentForm players={players} initial={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); load(); }} />}
    </>
  );
}
