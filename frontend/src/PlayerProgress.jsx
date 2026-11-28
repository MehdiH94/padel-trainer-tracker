import { useEffect, useState } from "react";
import { api, hhmm, tnd } from "./api.js";
import Icon from "./Icon.jsx";
import { t } from "./i18n.js";
import { fmt, HOW } from "./PlayerShared.jsx";
import { PlayTime } from "./PlayerPlanning.jsx";
import { averageSkills, MultiRadar, SERIES } from "./ui.jsx";

// Araignées des coachs superposées (une couleur par coach), avec la moyenne en option
export function CoachRadars({ progress, small }) {
  const list = (progress?.by_coach ?? []).filter((c) => c.skills.some((s) => s.score != null));
  const [hidden, setHidden] = useState([]);
  const [avg, setAvg] = useState(false);
  if (!list.length) return null;
  const average = { label: t("Moyenne"), color: "var(--s-avg)", dashed: true, skills: averageSkills(list) };
  if (small) return <MultiRadar series={[list.length > 1 ? average : { ...list[0], label: list[0].coach_name, color: SERIES[0] }]} size={280} />;
  const series = list.map((c, i) => ({ label: c.coach_name, color: SERIES[i % SERIES.length], skills: c.skills }));
  const shown = [...series.filter((x) => !hidden.includes(x.label)), ...(avg ? [average] : [])];
  const toggle = (l) => setHidden(hidden.includes(l) ? hidden.filter((x) => x !== l) : [...hidden, l]);
  return (
    <>
      <MultiRadar series={shown.length ? shown : [average]} />
      {list.length > 1 && (
        <div className="series-legend" role="group" aria-label={t("Araignées affichées")}>
          {series.map((x) => <button key={x.label} className={hidden.includes(x.label) ? "" : "on"} style={{ "--c": x.color }} aria-pressed={!hidden.includes(x.label)} onClick={() => toggle(x.label)}><i /> {x.label}</button>)}
          <button className={avg ? "on" : ""} style={{ "--c": "var(--s-avg)" }} aria-pressed={avg} onClick={() => setAvg(!avg)}><i /> {t("Moyenne")}</button>
        </div>
      )}
    </>
  );
}

export function Progression({ progress, events }) {
  if (!progress) return null;
  const notes = progress.by_coach.filter((c) => c.notes);
  const played = events.filter((e) => e.result);
  const wins = played.filter((e) => e.result === "victoire").length;
  const rated = progress.by_coach.some((c) => c.skills.some((s) => s.score != null));
  return (
    <>
      <h1>{t("Ma progression")}</h1>
      {progress.goals && <div className="card"><div className="mut"><Icon name="target" size={14} /> {t("Mon objectif")}</div><b>{progress.goals}</b></div>}
      <div style={{ marginTop: 12 }}><PlayTime play={progress.play} bare /></div>
      {played.length > 0 && <div className="mut small-p" style={{ marginTop: 8 }}><Icon name="trophy" size={14} /> {t("Matchs et tournois :")} <b>{t(wins > 1 ? "{n} victoires" : "{n} victoire", { n: wins })}</b> · {t(played.length - wins > 1 ? "{n} défaites" : "{n} défaite", { n: played.length - wins })}</div>}

      <h2>{t("Mon niveau technique")}</h2>
      {rated && (
        <div className="grid">
          <div className="card good"><b><Icon name="trophy" size={15} /> {t("Points forts")}</b>{progress.strengths.length ? progress.strengths.map((s) => <div key={s}>• {s}</div>) : <div className="mut">{t("À venir")}</div>}</div>
          <div className="card bad"><b><Icon name="target" size={15} /> {t("À travailler")}</b>{progress.weaknesses.length ? progress.weaknesses.map((s) => <div key={s}>• {s}</div>) : <div className="mut">{t("Rien de critique")}</div>}</div>
        </div>
      )}
      {rated ? <div className="card"><CoachRadars progress={progress} /></div> : <div className="card mut">{t("Votre coach n'a pas encore noté votre jeu : l'araignée apparaîtra après sa première évaluation.")}</div>}

      {notes.length > 0 && (
        <>
          <h2>{t("Les notes de mes coachs")}</h2>
          {notes.map((c) => <div key={c.coach_id} className="card"><div className="mut"><Icon name="user" size={13} /> {c.coach_name}</div><div style={{ whiteSpace: "pre-line" }}>{c.notes}</div></div>)}
        </>
      )}
      {progress.last_session && (
        <>
          <h2>{t("Dernier retour de séance")}</h2>
          <div className="card">
            <div className="mut cap1">{fmt(progress.last_session.start, { weekday: "long", day: "numeric", month: "long" })}</div>
            <div className="chips" style={{ margin: "6px 0" }}>{progress.last_session.worked_on.map((w) => <span key={w} className="chip on small static">{w}</span>)}</div>
            {progress.last_session.note && <div>{progress.last_session.note}</div>}
            {progress.last_session.to_improve && <div className="red">{t("À retravailler :")} {progress.last_session.to_improve}</div>}
          </div>
        </>
      )}
    </>
  );
}

const WHAT = { famille: t("Cagnotte de la famille"), geste: t("Geste commercial"), recharge: t("Crédits ajoutés"), remboursement: t("Remboursement"), ajustement: t("Ajustement de prix"), correction: t("Correction"), reservation: t("Réservation"), seance: t("Séance") };

// Crédits: chez chaque coach, et l'historique (ajouts et séances payées), sans bilan financier
// Famille: le solde de chacun chez chaque coach et le total (cagnotte commune)
function FamilyWallets() {
  const [list, setList] = useState(null);
  useEffect(() => { api("/me/family/wallets").then(setList).catch(() => setList([])); }, []);
  if (!list?.length) return null;
  return (
    <>
      <h2>{t("La famille")}</h2>
      {list.map((w) => (
        <div key={w.coach_id} className="card">
          <div className="row"><b>{w.coach_name}</b><b className={w.total_millimes < 0 ? "red" : ""}>{w.total_millimes < 0 ? t("Vous devez {amount}", { amount: tnd(-w.total_millimes) }) : tnd(w.total_millimes)}</b></div>
          {w.members.map((m) => (
            <div key={m.id} className="row small-p"><span className="mut">{m.name.split(" ")[0]}</span><span className={m.balance_millimes < 0 ? "red" : ""}>{tnd(m.balance_millimes)}</span></div>
          ))}
        </div>
      ))}
      <div className="mut small-p">{t("Les crédits de la famille servent à tous : une séance d'un enfant est payée avec ceux d'un autre membre s'il en manque. Chacun garde son historique.")}</div>
    </>
  );
}

export function Credits({ me, credits }) {
  const [coach, setCoach] = useState(null);
  const list = credits.filter((tx) => !coach || tx.coach_id === coach);
  return (
    <>
      <h1>{t("Crédits")}</h1>
      {me.wallets.length === 0 && <div className="card mut">{t("Pas encore de coach : vos crédits apparaîtront ici après votre première réservation.")}</div>}
      {me.wallets.map((w) => (
        <div key={w.coach_id} className="card row">
          <span className="row g10"><Icon name="wallet" size={18} /> <b>{w.coach_name}</b></span>
          {w.due_millimes > 0 ? <b className="red">{t("Vous devez {amount}", { amount: tnd(w.due_millimes) })}</b> : <b>{tnd(w.credits_millimes)}</b>}
        </div>
      ))}
      <div className="mut small-p"><Icon name="card" size={13} /> {t("Pour ajouter des crédits, réglez directement votre coach.")}</div>
      {me.family?.length > 1 && <FamilyWallets />}

      <h2>{t("Historique")}</h2>
      {me.wallets.length > 1 && (
        <div className="coach-chips">
          <button className={"chip small" + (!coach ? " on" : "")} onClick={() => setCoach(null)}>{t("Tous")}</button>
          {me.wallets.map((w) => <button key={w.coach_id} className={"chip small" + (coach === w.coach_id ? " on" : "")} onClick={() => setCoach(w.coach_id)}>{w.coach_name}</button>)}
        </div>
      )}
      {list.length === 0 ? <div className="card mut">{t("Aucun mouvement pour l'instant.")}</div> : (
        <div className="card">
          {list.map((tx) => (
            <div className="txline" key={tx.id}>
              <div>
                <b>{tx.session ? t("Séance du {date} à {time}", { date: fmt(tx.session.start, { weekday: "short", day: "numeric", month: "short" }), time: hhmm(tx.session.start) }) : WHAT[tx.reason] ?? tx.reason}</b>
                <div className="mut">
                  {tx.session ? `${HOW[tx.session.kind] ?? ""} · ${tx.session.duration_min} min · ` : ""}{tx.coach_name}
                  {tx.session && tx.reason !== "seance" && tx.reason !== "reservation" ? ` · ${WHAT[tx.reason] ?? tx.reason}` : ""} · {fmt(tx.created_at, { day: "numeric", month: "short" })}
                </div>
              </div>
              <b style={{ color: tx.amount_millimes > 0 ? "var(--ok-txt)" : "var(--red)", whiteSpace: "nowrap" }}>{tx.amount_millimes > 0 ? "+" : ""}{tnd(tx.amount_millimes)}</b>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
