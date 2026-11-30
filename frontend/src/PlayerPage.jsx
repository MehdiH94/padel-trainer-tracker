import { useEffect, useState } from "react";
import { actingAs, api, dayLabel, hhmm, peek, shortDate, tnd, useContactCheck } from "./api.js";
import CriteriaEditor from "./CriteriaEditor.jsx";
import FeedbackEditor from "./FeedbackEditor.jsx";
import Icon from "./Icon.jsx";
import InviteLink from "./InviteLink.jsx";
import { Modal, toast, toastError } from "./feedback.jsx";
import { t } from "./i18n.js";
import Dictation, { addText } from "./Dictation.jsx";
import { Avatar, CATEGORIES, catOption, CategoryBadge, ContactLinks, KIND, Loading, METHOD, MoneyInput, note10, RadarChart, SkillSliders, STATUS } from "./ui.jsx";


function InviteCard({ player }) {
  const [path, setPath] = useState(player.invite_path);
  const gen = async () => setPath((await api(`/players/${player.id}/invite`, { method: "POST" })).path);
  return (
    <div className="card">
      <b><Icon name="link" size={16} /> {t("Lien d'inscription")}</b>
      <div className="mut">{t("Pas encore de compte. Sa fiche est pré-remplie : il la complète, puis son inscription est confirmée par l'administrateur.")}</div>
      {!path ? <button className="small" style={{ marginTop: 8 }} onClick={gen}>{t("Générer le lien d'inscription")}</button> : <InviteLink player={player} path={path} />}
    </div>
  );
}

function EditForm({ player, onSave, onCancel }) {
  const [f, setF] = useState({
    name: player.name, phone: player.phone, email: player.email ?? "", gender: player.gender, category: player.category,
    dominant_hand: player.dominant_hand, side: player.side, goals: player.goals, notes: player.notes,
    contact_channel: player.contact_channel ?? "",
  });
  const [err, setErr] = useState("");
  const taken = useContactCheck(player.has_account ? "" : f.email, f.phone, player.id); // déjà utilisés par un autre joueur ?
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault();
    try {
      await onSave({ ...f, email: player.has_account ? player.email : f.email || null, contact_channel: f.contact_channel || null });
    } catch (x) {
      setErr(x.message);
    }
  }
  return (
    <form className="card edit-card" onSubmit={submit}>
      <b>{t("Modifier la fiche")}</b>
      <label className="field"><span className="mut">{t("Nom complet")}</span><input value={f.name} onChange={set("name")} required /></label>
      <div className="grid">
        <label className="field"><span className="mut">{t("Téléphone")}</span><input inputMode="tel" placeholder={t("Facultatif")} value={f.phone} onChange={set("phone")} aria-invalid={!!taken.phone} />{taken.phone && <small className="err">{taken.phone}</small>}</label>
        <label className="field"><span className="mut">{t("E-mail")}{player.has_account && ` (${t("compte actif")})`}</span><input type="email" value={f.email} onChange={set("email")} disabled={player.has_account} aria-invalid={!!taken.email} />{taken.email && <small className="err">{taken.email}</small>}</label>
        <label className="field"><span className="mut">{t("Genre")}</span><select value={f.gender} onChange={set("gender")}><option value="M">{t("Homme")}</option><option value="F">{t("Dame")}</option></select></label>
        <label className="field"><span className="mut">{t("Classement")}</span><select value={f.category} onChange={set("category")}>{CATEGORIES.map((c) => <option key={c} value={c}>{catOption(c)}</option>)}</select></label>
        <label className="field"><span className="mut">{t("Main forte")}</span><select value={f.dominant_hand} onChange={set("dominant_hand")}><option value="droitier">{t("Droitier")}</option><option value="gaucher">{t("Gaucher")}</option></select></label>
        <div className="mut small-p">{t("Rappels et confirmations : par e-mail (version bêta).")}</div>
        <label className="field"><span className="mut">{t("Côté de jeu")}</span><select value={f.side} onChange={set("side")}><option value="drive">{t("À droite")}</option><option value="revers">{t("À gauche")}</option><option value="deux">{t("Les deux")}</option></select></label>
      </div>
      <label className="field"><span className="mut">{t("Objectifs")}</span><input value={f.goals} onChange={set("goals")} placeholder={t("ex. préparer un tournoi de club")} /></label>
      <label className="field"><span className="mut">{t("Notes du coach (privées)")}</span><textarea className="msg" rows={3} value={f.notes} onChange={set("notes")} placeholder={t("blessures, disponibilités, caractère…")} /></label>
      {err && <div className="err">{err}</div>}
      <div className="actions"><button disabled={!!(taken.email || taken.phone)}>{t("Enregistrer")}</button><button type="button" className="sec" onClick={onCancel}>{t("Annuler")}</button></div>
    </form>
  );
}

// Ajouter le joueur à une séance prévue qui a encore de la place
function AddToSession({ player, onClose }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    api("/sessions?start=" + encodeURIComponent(new Date().toISOString())).then((all) =>
      setList(all.filter((s) => s.status === "prevue" && !s.player_ids.includes(player.id) && s.player_ids.length < KIND[s.kind].cap)));
  }, []);
  const add = (s) => api(`/sessions/${s.id}/players`, { method: "POST", body: { player_id: player.id } })
    .then(() => { toast(t("{name} ajouté à la séance du {date} à {time}", { name: player.name.split(" ")[0], date: shortDate(s.start), time: hhmm(s.start) })); onClose(); })
    .catch(toastError);
  return (
    <Modal onClose={onClose} label={t("Ajouter à une séance")}>
      <div className="row"><b className="sheet-title">{t("Ajouter {name} à une séance", { name: player.name.split(" ")[0] })}</b><button className="small sec iconbtn" aria-label={t("Fermer")} onClick={onClose}><Icon name="x" size={15} /></button></div>
      <p className="mut">{t("Séances prévues qui ont encore de la place.")}</p>
      <div className="searchlist">
        {list === null && <div className="skel" style={{ height: 52 }} />}
        {list?.map((s) => (
          <button key={s.id} className="searchrow" onClick={() => add(s)}>
            <span className="kdot" style={{ background: KIND[s.kind].color }}><Icon name={KIND[s.kind].icon} size={15} /></span>
            <span><span className="cap1">{shortDate(s.start)} · {hhmm(s.start)}</span><small>{KIND[s.kind].label}{s.club && ` · ${s.club}`} · {t(KIND[s.kind].cap - s.player_ids.length > 1 ? "{n} places" : "{n} place", { n: KIND[s.kind].cap - s.player_ids.length })}</small></span>
            <Icon name="plus" size={16} />
          </button>
        ))}
        {list?.length === 0 && <p className="mut center">{t("Aucune séance prévue avec des places libres.")}</p>}
      </div>
    </Modal>
  );
}

// Notes générales du coach sur ce joueur (pas par séance): enregistrées quand on quitte le champ ou avec le bouton
function NotesTab({ player, onSaved }) {
  const [txt, setTxt] = useState(player.notes ?? "");
  const [state, setState] = useState("saved");
  const save = () => api(`/players/${player.id}/notes`, { method: "PUT", body: { notes: txt } })
    .then(() => { setState("saved"); toast(t("Notes enregistrées")); onSaved?.(); }).catch(toastError);
  return (
    <div className="card">
      <div className="row"><b><Icon name="edit" size={15} /> {t("Notes sur {name}", { name: player.name.split(" ")[0] })}</b><Dictation onText={(x) => { setTxt(addText(txt, x)); setState("dirty"); }} /></div>
      <div className="mut small-p">{t("visibles aussi par {name}", { name: player.name.split(" ")[0] })}</div>
      <textarea className="msg notes-area" rows={10} value={txt} placeholder={t("Objectifs, conseils, points à travailler… (le joueur les lit dans « Ma progression »)")}
        onChange={(e) => { setTxt(e.target.value); setState("dirty"); }}
        onBlur={(e) => state === "dirty" && !e.relatedTarget?.dataset.save && save()} />{/* le bouton enregistre lui-même: pas deux fois */}
      <button data-save="1" style={{ width: "100%" }} className={state === "saved" ? "saved" : ""} disabled={state === "saved"} onClick={save}>
        {state === "saved" ? <><Icon name="checkCircle" size={16} /> {t("Enregistré")}</> : t("Enregistrer les notes")}
      </button>
    </div>
  );
}

// Matchs amicaux et tournois où le joueur indique avoir été coaché par ce coach: son résultat, et le retour du coach
function MatchFeedback({ m, onSaved }) {
  const [txt, setTxt] = useState(m.coach_feedback);
  const [state, setState] = useState(m.coach_feedback ? "saved" : "idle");
  const save = () => api(`/matches/${m.id}/feedback`, { method: "PUT", body: { feedback: txt } })
    .then(() => { setState("saved"); toast(t("Retour enregistré")); onSaved?.(); }).catch(toastError);
  return (
    <div className="card">
      <div className="row">
        <span className={"ev-kind " + m.kind}><Icon name={m.kind === "tournoi" ? "trophy" : "swords"} size={13} /> {m.kind === "tournoi" ? t("Tournoi") : t("Match amical")}</span>
        {m.result && <span className={"ev-result " + m.result}>{m.result === "victoire" ? t("Victoire") : t("Défaite")}{m.score && ` · ${m.score}`}</span>}
      </div>
      <div className="cap1" style={{ marginTop: 4 }}><b>{dayLabel(m.start)}</b> <span className="mut">· {hhmm(m.start)}</span></div>
      {(m.title || m.place) && <div className="mut">{[m.title, m.place].filter(Boolean).join(" · ")}</div>}
      {m.rating != null && <div className="small-p">{t("Sa note :")} <b>{note10(m.rating)} / 10</b></div>}
      {m.comment && <div className="small-p" style={{ whiteSpace: "pre-line" }}>« {m.comment} »</div>}
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 6 }}><Dictation onText={(x) => { setTxt(addText(txt, x)); setState("dirty"); }} /></div>
      <textarea className="msg" rows={3} value={txt} placeholder={t("Votre retour sur ce match")} aria-label={t("Votre retour sur ce match")} onChange={(e) => { setTxt(e.target.value); setState("dirty"); }} style={{ marginTop: 8 }} />
      <button style={{ width: "100%" }} className={state === "saved" ? "saved" : ""} disabled={state !== "dirty"} onClick={save}>
        {state === "saved" ? <><Icon name="checkCircle" size={16} /> {t("Retour enregistré")}</> : t("Enregistrer mon retour")}
      </button>
    </div>
  );
}

function CoachedMatches({ playerId, name }) {
  const [list, setList] = useState(() => peek(`/players/${playerId}/matches`) ?? []);
  useEffect(() => { api(`/players/${playerId}/matches`).then(setList).catch(() => {}); }, [playerId]);
  if (!list.length) return null;
  return (
    <>
      <h2><Icon name="swords" size={15} /> {t("Matchs où vous avez coaché {name}", { name })}</h2>
      {list.map((m) => <MatchFeedback key={m.id} m={m} />)}
    </>
  );
}

// Administrateur seulement: ajouter ou retirer des crédits sans argent reçu (erreur de saisie, geste…)
function Correction({ playerId, onDone }) {
  const [amount, setAmount] = useState(0);
  const go = (sign) => api(`/players/${playerId}/credits/correction`, { method: "POST", body: { amount_millimes: sign * amount } })
    .then(() => { toast(sign > 0 ? t("{amount} de crédits ajoutés", { amount: tnd(amount) }) : t("{amount} de crédits retirés", { amount: tnd(amount) })); setAmount(0); onDone(); }).catch(toastError);
  return (
    <div className="card admin-card">
      <b><Icon name="shield" size={15} /> {t("Corriger le solde (administrateur)")}</b>
      <div className="mut small-p">{t("Sans argent reçu : erreur de saisie, geste commercial…")}</div>
      <div className="grid" style={{ marginTop: 8 }}>
        <MoneyInput label={t("Montant de la correction (TND)")} value={amount} onChange={setAmount} />
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="small sec" disabled={!amount} onClick={() => go(-1)}>− {t("Retirer")}</button>
          <button type="button" className="small" disabled={!amount} onClick={() => go(1)}>+ {t("Ajouter")}</button>
        </div>
      </div>
    </div>
  );
}

export default function PlayerPage({ id, onBack }) {
  const [p, setP] = useState(() => peek(`/players/${id}/profile`) ?? null); // fiche déjà ouverte: tout de suite
  const [strokes, setStrokes] = useState(() => peek("/criteria")?.names ?? []);
  const [tab, setTab] = useState("padel");
  const [critOpen, setCritOpen] = useState(false); // critères de l'araignée de ce joueur
  const [edit, setEdit] = useState(null);
  const [editing, setEditing] = useState(false);
  // montants en millimes (MoneyInput: la virgule est acceptée, « 25,5 » = 25,500 TND)
  const [cr, setCr] = useState({ amount: 0, method: "especes" });
  const [adding, setAdding] = useState(false);
  const [forgiving, setForgiving] = useState(false); // effacer la dette (geste commercial)
  const load = () => api(`/players/${id}/profile`).then(setP);
  useEffect(() => { load(); api("/criteria").then((c) => setStrokes(c.names)).catch(() => {}); }, [id]);
  if (!p) return <Loading rows={3} />;
  const { player, finance: fin, stats, skills, strengths, weaknesses, last_session: last } = p;
  const recharger = async (e) => {
    e.preventDefault();
    if (!cr.amount) return toastError(new Error(t("Indiquez le montant reçu.")));
    try {
      await api(`/players/${id}/credits`, { method: "POST", body: { amount_millimes: cr.amount, method: cr.method } });
    } catch (x) {
      return toastError(x);
    }
    toast(t("{amount} reçus de {name}", { amount: tnd(cr.amount), name: player.name.split(" ")[0] }));
    setCr({ ...cr, amount: 0 });
    load();
  };
  const ratedCount = skills.filter((s) => s.score != null).length;
  const avg = ratedCount ? note10(skills.reduce((a, s) => a + (s.score ?? 0), 0) / ratedCount) : "–";

  return (
    <>
      <button className="small sec" onClick={onBack}><Icon name="chevL" size={15} /> {t("Joueurs")}</button>
      <div className="pp-head">
        <Avatar name={player.name} size={68} />
        <div>
          <h1 style={{ margin: 0 }}>{player.name}</h1>
          <CategoryBadge category={player.category} gender={player.gender} />{" "}
          <span className="mut">{t(player.dominant_hand)} · {{ drive: t("joue à droite"), revers: t("joue à gauche"), deux: t("joue des deux côtés") }[player.side] ?? player.side}</span>
        </div>
      </div>
      {editing ? (
        <EditForm player={player} onCancel={() => setEditing(false)} onSave={async (body) => { await api(`/players/${id}`, { method: "PUT", body: { ...body, pref_kinds: player.pref_kinds } }); setEditing(false); toast(t("Fiche enregistrée")); load(); }} />
      ) : (
        <div className="actions" style={{ marginTop: 0, marginBottom: 8 }}>
          <button className="sec" onClick={() => setEditing(true)}><Icon name="edit" size={16} /> {t("Modifier la fiche")}</button>
          <button className="sec" onClick={() => setAdding(true)}><Icon name="userPlus" size={16} /> {t("Ajouter à une séance")}</button>
        </div>
      )}
      {player.parent && (
        <div className="card kid-parent"><span className="kid-badge">{t("Enfant")}</span> {player.birth_year ? t("né(e) en {y}", { y: player.birth_year }) : ""}
          <div>{t("Géré par son parent : {name}", { name: player.parent.name })}{player.parent.email ? ` · ${player.parent.email}` : ""}</div></div>
      )}
      {(player.phone || player.parent?.phone) && <div className="actions">
        <a className="btnlink" href={`tel:${player.phone || player.parent.phone}`}><Icon name="phone" size={16} /> {t("Appeler")}</a>
        <a className="btnlink" href={`sms:${player.phone || player.parent.phone}`}><Icon name="message" size={16} /> SMS</a>
        <a className="btnlink wa" href={`https://wa.me/${(player.phone || player.parent.phone).replace("+", "")}`} target="_blank" rel="noreferrer"><Icon name="whatsapp" size={16} /> WhatsApp</a>
      </div>}

      {adding && <AddToSession player={player} onClose={() => { setAdding(false); load(); }} />}
      {!player.has_account && <InviteCard player={player} />}
      <div className="grid kpis" style={{ marginTop: 12 }}>
        <div className="kpi"><div className="big">{stats.done_count}</div><div className="mut">{t("Séances effectuées")}</div></div>
        <div className="kpi"><div className="big">{stats.hours} h</div><div className="mut">{t("Heures ensemble")}{stats.since && ` ${t("depuis {date}", { date: shortDate(stats.since) })}`}</div></div>
      </div>

      <div className="seg" style={{ marginBottom: 12 }}>
        {[["padel", t("Padel")], ["notes", t("Notes")], ["fin", t("Finances")], ["hist", t("Historique")]].map(([k, l]) => (
          <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {tab === "padel" && (
        <>
          {player.goals && <div className="card"><div className="mut"><Icon name="target" size={14} /> {t("Objectif")}</div><b>{player.goals}</b></div>}

          <div className="card">
            <div className="mut">{t("Dernière séance travaillée")}</div>
            {last ? (
              <>
                <b className="cap1">{dayLabel(last.start)}</b>
                <div className="chips" style={{ margin: "8px 0" }}>{last.worked_on.map((w) => <span key={w} className="chip on small static">{w}</span>)}</div>
                {last.note && <div>{last.note}</div>}
                {last.to_improve && <div className="red">{t("À retravailler :")} {last.to_improve}</div>}
              </>
            ) : <div className="mut">{t("Pas encore de retour saisi. Ajoutez-en un depuis l'onglet Historique.")}</div>}
          </div>

          <div className="grid">
            <div className="card good"><b><Icon name="trophy" size={15} /> {t("Points forts")}</b>
              {strengths.length ? strengths.map((s) => <div key={s}>• {s}</div>) : <div className="mut">{t("À évaluer")}</div>}
            </div>
            <div className="card bad"><b><Icon name="target" size={15} /> {t("À améliorer")}</b>
              {weaknesses.length ? weaknesses.map((s) => <div key={s}>• {s}</div>) : <div className="mut">{t("Rien de critique")}</div>}
              {last?.to_improve && <div>• {last.to_improve}</div>}
            </div>
          </div>

          <div className="card">
            <div className="row"><b>{t("Évaluation (araignée)")}</b><span className="mut">{t("Moyenne {avg}/10", { avg })}</span></div>
            {ratedCount > 0 ? <RadarChart skills={skills} /> : <div className="mut">{t("Glissez les jauges ci-dessous pour noter : l'araignée apparaîtra.")}</div>}
            <div className="legend" style={{ justifyContent: "center" }}><span><i style={{ background: "#f97316" }} />{t("Niveau actuel")}</span><span><i style={{ background: "#94a3b8" }} />{t("Évaluation précédente")}</span></div>
            <div className="mut small-p" style={{ margin: "6px 0" }}>{t("Notez critère par critère en glissant le doigt (de 0 à 10).")}</div>
            <SkillSliders playerId={id} skills={skills} onSaved={load} />
            {/* critères propres à ce joueur (sinon ceux du coach, Réglages › Araignée) */}
            <button type="button" className="link small-p" style={{ marginTop: 8 }} aria-expanded={critOpen} onClick={() => setCritOpen(!critOpen)}>
              <Icon name="edit" size={13} /> {t("Critères de {name}", { name: player.name.split(" ")[0] })}
            </button>
            {critOpen && <CriteriaEditor url={`/players/${id}/criteria`} reset={t("Revenir à mes critères")}
              intro={t("Les critères de l'araignée de {name} (3 à 12). Par défaut, ceux de vos Réglages.", { name: player.name.split(" ")[0] })} onSaved={load} />}
          </div>
          {stats.upcoming_count > 0 && (
            <div className="card"><b>{t("Prochaines séances")}</b>
              {p.upcoming.map((u) => <div key={u.session_id} className="mut cap1">{dayLabel(u.start)} · {hhmm(u.start)}</div>)}
            </div>
          )}
        </>
      )}

      {tab === "padel" && <CoachedMatches playerId={player.id} name={player.name.split(" ")[0]} />}
      {tab === "notes" && <NotesTab player={player} onSaved={load} />}

      {tab === "fin" && (
        <>
          {/* Un seul solde chez vous: versé - séances. Négatif = il vous doit, positif = crédits d'avance */}
          <div className={"card " + (fin.balance_millimes < 0 ? "bad" : "good")}>
            <div className="mut">{fin.balance_millimes < 0 ? t("Il vous doit") : fin.balance_millimes > 0 ? t("Crédits d'avance") : t("Solde")}</div>
            <div className="big">{fin.balance_millimes ? tnd(Math.abs(fin.balance_millimes)) : t("À jour")}</div>
            <div className="fin-calc">
              <span>{t("Versé")} <b>{tnd(fin.given_millimes)}</b></span>
              {fin.gifts_millimes > 0 && <span>+ {t("Offert")} <b>{tnd(fin.gifts_millimes)}</b></span>}
              <span>− {t("Séances")} <b>{tnd(fin.consumed_millimes)}</b></span>
            </div>
            {fin.balance_millimes < 0 && (
              <ContactLinks phone={player.phone} email={player.email} subject={t("Rappel de paiement")}
                message={t("Bonjour {name}, petit rappel : il reste {amount} à régler pour vos séances de padel. Merci !", { name: player.name.split(" ")[0], amount: tnd(-fin.balance_millimes) })} />
            )}
          </div>
          <form className="card" onSubmit={recharger}>
            <b><Icon name="wallet" size={16} /> {t("Argent reçu de {name}", { name: player.name.split(" ")[0] })}</b>
            <div className="mut small-p">{player.has_account ? t("Règle d'abord ce qu'il vous doit ; le reste devient des crédits pour ses prochaines séances et réservations.") : t("Règle d'abord ce qu'il vous doit ; le reste devient des crédits pour ses prochaines séances.")}</div>
            <div className="grid" style={{ marginTop: 8 }}>
              <MoneyInput label={t("Montant reçu (TND)")} placeholder={t("Montant TND")} value={cr.amount} onChange={(v) => setCr({ ...cr, amount: v })} />
              <select aria-label={t("Moyen de paiement")} value={cr.method} onChange={(e) => setCr({ ...cr, method: e.target.value })}><option value="especes">{t("Espèces")}</option><option value="virement">{t("Virement")}</option></select>
            </div>
            {fin.balance_millimes < 0 && !cr.amount && <button type="button" className="link" onClick={() => setCr({ ...cr, amount: -fin.balance_millimes })}>{t("Il a tout réglé ({amount})", { amount: tnd(-fin.balance_millimes) })}</button>}
            <button style={{ width: "100%" }}>{t("Enregistrer")}</button>
          </form>
          {fin.balance_millimes < 0 && (
            <button className="sec" style={{ width: "100%" }} onClick={() => setForgiving(true)}><Icon name="sparkles" size={15} /> {t("Effacer sa dette (geste commercial)")}</button>
          )}
          {forgiving && <Forgive player={player} debt={-fin.balance_millimes} onClose={() => setForgiving(false)} onDone={() => { setForgiving(false); load(); }} />}
          {fin.gifts?.length > 0 && (
            <div className="card">
              <b><Icon name="sparkles" size={15} /> {t("Gestes commerciaux")}</b>
              <div className="mut small-p">{t("Dettes effacées : il n'a pas payé, vous les lui avez offertes.")}</div>
              {fin.gifts.map((g) => <div key={g.id} className="row"><span className="mut">{shortDate(g.at)}</span><b>{tnd(g.amount_millimes)}</b></div>)}
            </div>
          )}
          {actingAs() && <Correction playerId={id} onDone={load} />}
          <h2>{t("Argent reçu")}</h2>
          {fin.payments.length === 0 && <div className="card mut">{t("Aucun paiement.")}</div>}
          {fin.payments.map((x) => (
            <div className="card row" key={x.id}><span>{shortDate(x.paid_at)} · {METHOD[x.method] ?? x.method}</span><b>{tnd(x.amount_millimes)}</b></div>
          ))}
        </>
      )}

      {tab === "hist" && p.history.map((h) => (
        <div className="card" key={h.session_id} style={{ borderLeft: `5px solid ${KIND[h.kind]?.color}`, cursor: h.status === "effectuee" ? "pointer" : "default" }}
          onClick={() => h.status === "effectuee" && setEdit(edit === h.session_id ? null : h.session_id)}>
          <div className="row">
            <b className="cap1">{shortDate(h.start)} · {hhmm(h.start)}</b>
            <span className={"badge " + h.status}>{h.status === "effectuee" ? (h.prepaid ? t("Crédits") : tnd(h.share_millimes)) : STATUS[h.status] ?? h.status}</span>
          </div>
          <div className="mut">{KIND[h.kind]?.label}{h.club && ` · ${h.club}`}</div>
          {h.worked_on.length > 0 && <div className="chips" style={{ marginTop: 6 }}>{h.worked_on.map((w) => <span key={w} className="chip on small static">{w}</span>)}</div>}
          {h.note && <div style={{ marginTop: 4 }}>{h.note}</div>}
          {h.status === "effectuee" && !h.worked_on.length && !h.note && <div className="mut"><Icon name="edit" size={13} /> {t("Touchez pour ajouter un retour")}</div>}
          {edit === h.session_id && <FeedbackEditor h={h} playerId={id} name={player.name} strokes={strokes} onSaved={() => { setEdit(null); load(); }} />}
        </div>
      ))}
    </>
  );
}

// Geste commercial: le coach efface tout ou partie de la dette. Pas un paiement: rien d'encaissé, et le montant ne
// compte pas dans ce qu'il a gagné (Finance).
function Forgive({ player, debt, onClose, onDone }) {
  const [amount, setAmount] = useState(debt);
  const [busy, setBusy] = useState(false);
  const first = player.name.split(" ")[0];
  const save = async () => {
    setBusy(true);
    try {
      const r = await api(`/players/${player.id}/forgive`, { method: "POST", body: { amount_millimes: amount } });
      toast(t("{x} offerts à {name} (geste commercial)", { x: tnd(r.forgiven_millimes), name: first }));
      onDone();
    } catch (x) { toastError(x); setBusy(false); }
  };
  return (
    <Modal onClose={onClose} label={t("Effacer sa dette")}>
      <b className="sheet-title">{t("Effacer la dette de {name}", { name: first })}</b>
      <div className="note warn"><Icon name="alert" size={14} /> {t("Ce n'est pas un paiement : {name} ne vous a rien versé. C'est un geste commercial, un cadeau.", { name: first })}</div>
      <ul className="small-p" style={{ margin: "8px 0", paddingLeft: 18 }}>
        <li>{t("Il ne vous devra plus ce montant.")}</li>
        <li>{t("Ce n'est pas compté dans l'argent reçu.")}</li>
        <li>{t("C'est retiré de ce que vous avez gagné (chiffre d'affaires et bénéfice).")}</li>
      </ul>
      <label className="field"><span className="mut">{t("Montant offert en TND (il vous doit {x})", { x: tnd(debt) })}</span>
        <MoneyInput label={t("Montant offert")} value={amount} onChange={(v) => setAmount(Math.min(v || 0, debt))} />
      </label>
      <div className="actions">
        <button type="button" className="sec" onClick={onClose}>{t("Annuler")}</button>
        <button disabled={busy || !amount} onClick={save}>{t("Offrir {x}", { x: tnd(amount || 0) })}</button>
      </div>
    </Modal>
  );
}
