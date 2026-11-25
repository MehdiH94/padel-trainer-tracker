import { useState } from "react";
import { api, hhmm, tnd, toDate } from "./api.js";
import { Modal, toast, toastError } from "./feedback.jsx";
import DirectAdd from "./DirectAdd.jsx";
import InvitePlayers from "./InvitePlayers.jsx";
import MessagePlayers from "./MessagePlayers.jsx";
import SessionEdit from "./SessionEdit.jsx";
import Icon from "./Icon.jsx";
import { t } from "./i18n.js";
import { AvatarStack, COURT_STATUS, KIND, PlayerTags, STATUS, Where } from "./ui.jsx";

export default function SessionCard({ s, name, byId, onStatus, onDuplicate, onPrepare, onChanged }) {
  const [inviting, setInviting] = useState(false);
  const [writing, setWriting] = useState(false); // message aux inscrits (séance incomplète)
  const [adding, setAdding] = useState(false); // inscrire directement des joueurs (tous niveaux, prévenus)
  const [editing, setEditing] = useState(false); // « Modifier »: heure, club, terrain, joueurs (même complète)
  const [shareUrl, setShareUrl] = useState(""); // lien d'invitation affiché si la copie automatique échoue
  const short = s.status === "prevue" && s.player_ids.length < s.min_players; // pas encore assez de joueurs
  // Séance à deux ou en groupe pas encore pleine: le coach peut la compléter en un clic (joueurs compatibles)
  const upcoming = new Date(s.start.endsWith("Z") || /[+-]\d\d:\d\d$/.test(s.start) ? s.start : s.start + "Z") > new Date();
  // aussi une séance « seul » dont le joueur accepte d'être à deux ou en groupe (max_players > 1)
  const canInvite = s.status === "prevue" && upcoming && s.max_players > s.player_ids.length;
  const names = s.player_ids.map(name);
  const k = KIND[s.kind];
  const end = new Date(new Date(s.start.endsWith("Z") || /[+-]\d\d:\d\d$/.test(s.start) ? s.start : s.start + "Z").getTime() + s.duration_min * 60000).toISOString();
  const free = s.max_players - s.player_ids.length;
  // joueurs prévenus par le coach: qui n'a pas encore répondu, qui a refusé
  const waiting = (s.invited ?? []).filter((x) => x.status === "proposee");
  const declined = (s.invited ?? []).filter((x) => x.status === "refusee");
  return (
    <div className={"card sess " + s.status} style={{ borderLeft: `5px solid ${k.color}` }}>
      <div className="row">
        <div>
          <div className="time">{hhmm(s.start)} <span className="mut">→ {hhmm(end)}</span></div>
          <div className="mut">
            {k.label}{s.recurrence_id && <> · <Icon name="repeat" size={13} /></>}
          </div>
          <Where s={s} />
        </div>
        <span className={"badge " + s.status}>{STATUS[s.status]}</span>
      </div>
      <div className="tags">
        {s.court_status && s.status === "prevue" && <span className={"court-badge " + COURT_STATUS[s.court_status].cls}><Icon name="pin" size={12} /> {COURT_STATUS[s.court_status].label}</span>}
        {s.open && short && free > 0 && <span className="court-badge wait"><Icon name="users" size={12} /> {t(free > 1 ? "{n} places libres" : "{n} place libre", { n: free })}</span>}
        {s.open && s.status === "prevue" && s.played_min < s.duration_min && <span className="court-badge idle"><Icon name="clock" size={12} /> {s.player_ids.length > 1 ? t("{m} min s'il reste à {n}", { m: s.played_min, n: s.player_ids.length }) : t("{m} min s'il reste seul", { m: s.played_min })}</span>}
        {s.level && <span className="court-badge idle">{t("Niveau {level}", { level: s.level })}</span>}
        {canInvite && !short && s.player_ids.length > 0 && <span className="court-badge ok"><Icon name="plus" size={12} /> {t(s.max_players - s.player_ids.length > 1 ? "Confirmée · encore {n} places à compléter" : "Confirmée · encore {n} place à compléter", { n: s.max_players - s.player_ids.length })}</span>}
        {short && !waiting.length && <span className="court-badge wait"><Icon name="clock" size={12} /> {t("En attente de joueurs {n}/{min}", { n: s.player_ids.length, min: s.min_players })}</span>}
        {waiting.length > 0 && <span className="court-badge wait"><Icon name="send" size={12} /> {t(waiting.length > 1 ? "{n} joueurs prévenus · en attente de réponse" : "{n} joueur prévenu · en attente de réponse", { n: waiting.length })}</span>}
      </div>
      {(waiting.length > 0 || declined.length > 0) && (
        <div className="invited small-p">
          {waiting.length > 0 && <div><Icon name="clock" size={13} /> <b>{t("Pas encore répondu :")}</b> {waiting.map((x) => x.name).join(", ")}</div>}
          {declined.length > 0 && <div className="mut"><Icon name="x" size={13} /> {t("Ont refusé :")} {declined.map((x) => x.name).join(", ")}</div>}
        </div>
      )}
      <div className="row" style={{ marginTop: 10 }}>
        {names.length ? <AvatarStack names={names} /> : <span className="mut">{t("Aucun joueur")}</span>}
        <div style={{ textAlign: "right" }}>
          <div className="who">{byId ? <PlayerTags ids={s.player_ids} byId={byId} empty="" /> : names.join(", ")}</div>
          {s.price_millimes > 0 && (
            <div className="mut">{tnd(s.price_millimes)}{s.price_mode === "groupe" ? " " + t("(total)") : s.kind !== "individuel" ? " / " + t("joueur") : ""}</div>
          )}
        </div>
      </div>
      {onPrepare && s.status === "prevue" && toDate(s.start).getTime() + s.duration_min * 60000 > Date.now() && ( /* séance passée: plus rien à préparer */
        <button className={"prepare" + (s.has_plan ? " done" : "")} onClick={() => onPrepare(s)}>
          <Icon name={s.has_plan ? "checkCircle" : "sparkles"} size={16} />
          <span>{s.has_plan ? t("Plan de séance prêt") : t("Préparer la séance")}<small>{s.has_plan ? t("Voir les exercices") : t("Points faibles et exercices")}</small></span>
          <Icon name="chevR" size={16} />
        </button>
      )}
      {canInvite && (
        <button className={"small" + (short ? "" : " sec")} style={{ marginTop: 10, width: "100%" }} onClick={() => setInviting(true)}>
          <Icon name="users" size={15} /> {t("Compléter la séance")} · {t(s.max_players - s.player_ids.length > 1 ? "{n} places libres" : "{n} place libre", { n: s.max_players - s.player_ids.length })}
        </button>
      )}
      {canInvite && (
        <button className="small sec" style={{ marginTop: 6, width: "100%" }} onClick={() => setAdding(true)}>
          <Icon name="userPlus" size={15} /> {t("Inscrire directement · tous niveaux")}
        </button>
      )}
      {canInvite && s.player_ids.length > 0 && (
        <button className="small sec" style={{ marginTop: 6, width: "100%" }} onClick={() => setWriting(true)}>
          <Icon name="message" size={15} /> {t("Écrire aux inscrits")}{short ? " " + t("(pas assez de joueurs)") : ""}
        </button>
      )}
      {canInvite && (
        <button className="small sec" style={{ marginTop: 6, width: "100%" }} onClick={() => shareLink(s, setShareUrl, onChanged)}>
          <Icon name="link" size={15} /> {t("Copier le lien d'invitation")}
        </button>
      )}
      {shareUrl && (
        <Modal onClose={() => setShareUrl("")} label={t("Lien d'invitation")}>
          <b className="sheet-title">{t("Lien d'invitation")}</b>
          <p className="small-p">{t("Envoyez ce lien au joueur : il verra la séance et pourra demander à la rejoindre, même s'il n'est pas encore dans votre liste.")}</p>
          <div className="linkbox"><input readOnly value={shareUrl} onFocus={(e) => e.target.select()} aria-label={t("Lien d'invitation")} />
            <button className="small" onClick={() => navigator.clipboard?.writeText(shareUrl).then(() => toast(t("Lien copié : envoyez-le au joueur")), () => {})}><Icon name="copy" size={15} /> {t("Copier")}</button></div>
        </Modal>
      )}
      {writing && <MessagePlayers sessionId={s.id} onClose={() => setWriting(false)} onDone={() => { setWriting(false); onChanged?.(); }} />}
      {adding && <DirectAdd s={s} onClose={() => setAdding(false)} onDone={() => { setAdding(false); onChanged?.(); }} />}
      {editing && <SessionEdit s={s} onClose={() => setEditing(false)} onDone={() => { setEditing(false); onChanged?.(); }} />}
      {inviting && <InvitePlayers sessionId={s.id} onClose={() => setInviting(false)} onDone={() => { setInviting(false); onChanged?.(); }} />}
      {/* plus de bouton « Effectuée »: la séance passe effectuée toute seule à la fin; une séance passée peut être annulée si elle n'a pas eu lieu */}
      {(s.status === "prevue" || s.status === "effectuee") && onStatus && (
        <div className="actions">
          {s.status === "prevue" && upcoming && <button className="small sec" onClick={() => setEditing(true)}><Icon name="edit" size={15} /> {t("Modifier")}</button>}
          <button className="small sec" onClick={() => onStatus(s.id, "annulee")}>{s.status === "effectuee" ? t("Pas eu lieu ? Annuler") : t("Annuler")}</button>
          {onDuplicate && <button className="small sec iconbtn" title={t("Copier à la semaine suivante")} aria-label={t("Copier à la semaine suivante")} onClick={() => onDuplicate(s)}><Icon name="copy" size={15} /></button>}
        </div>
      )}
    </div>
  );
}

// Lien /seance/<jeton>: la séance s'ouvre aux demandes; copié dans le presse-papiers, sinon affiché dans une fenêtre
async function shareLink(s, show, onChanged) {
  try {
    const { path } = await api(`/sessions/${s.id}/share-link`, { method: "POST" });
    const url = location.origin + path;
    if (!s.open) onChanged?.();
    try {
      await navigator.clipboard.writeText(url);
      toast(t("Lien copié : envoyez-le au joueur"));
    } catch {
      show(url);
    }
  } catch (x) {
    toastError(x);
  }
}
