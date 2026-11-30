import { useState } from "react";
import { api, dayLabel, hhmm, tnd, toDate } from "./api.js";
import Icon from "./Icon.jsx";
import { confirmDialog, Modal, toast, toastError } from "./feedback.jsx";
import { Avatar, KIND } from "./ui.jsx";
import { LOCALE, t } from "./i18n.js";

// Morceaux communs aux écrans du joueur (accueil, planning): carte d'une séance, annulation, remplacement
export const TZ = "Africa/Tunis";
export const REASONS = { recharge: t("Recharge"), reservation: t("Réservation"), remboursement: t("Remboursement"), ajustement: t("Ajustement"), seance: t("Séance effectuée"), seance_annulee: t("Séance effectuée") };
export const STATUS_TXT = { en_formation: t("Réservation en groupe : en formation"), invitation: t("Invitation à un entraînement en groupe"), en_attente: t("En attente du coach"), contre_proposition: t("Le coach propose un autre horaire"), attente_joueurs: t("En attente d'autres joueurs"), acceptee: t("À confirmer par le coach"), confirmee: t("Confirmée") };
export const statusText = (s) => (s.status === "attente_joueurs" ? t("En attente d'autres joueurs ({n}/{min})", { n: s.players_count, min: s.min_needed })
  : s.status === "en_formation" && s.group ? t("Réservation en groupe : {n}/{min} joueurs", { n: s.group.count, min: s.group.min }) : STATUS_TXT[s.status] ?? t("Confirmée"));
export const HOW = { individuel: t("Seul"), duo: t("À deux"), groupe: t("En groupe") };

// Groupe pas encore formé: le joueur peut passer à une autre formule (ex. seul) ou annuler (remboursé)
export function Reconsider({ s, reload }) {
  const [open, setOpen] = useState(false);
  const change = (kind) => api(`/me/bookings/${s.booking_id}/formula`, { method: "POST", body: { kind } })
    .then((r) => { toast(r.status === "confirmee" ? t("Séance confirmée · {price}", { price: tnd(r.price_millimes) }) : t("Formule ajoutée · prix actuel {price}", { price: tnd(r.price_millimes) })); setOpen(false); reload(); })
    .catch(toastError);
  if (s.status !== "attente_joueurs") return null;
  return (
    <div className="reconsider-box">
      <div className="small-p">{t("Pas encore assez de joueurs. Vous pouvez attendre, accepter une autre formule (ex. seul) ou annuler (remboursé). Le prix suit la formule réellement jouée.")}</div>
      {!open ? <button className="small sec" onClick={() => setOpen(true)}>{t("Accepter une autre formule")}</button> : (
        <div className="chips">{Object.keys(HOW).filter((k) => !(s.accepted_kinds ?? []).includes(k)).map((k) => <button key={k} className="chip small" onClick={() => change(k)}>{t("Accepter aussi : {kind}", { kind: HOW[k].toLowerCase() })}</button>)}</div>
      )}
    </div>
  );
}
export const fmt = (iso, o) => toDate(iso).toLocaleDateString(LOCALE, { ...o, timeZone: TZ });

export function DateBlock({ iso }) {
  return (
    <div className="dateblock">
      <span>{fmt(iso, { weekday: "short" }).replace(".", "")}</span>
      <b>{fmt(iso, { day: "numeric" })}</b>
      <span>{fmt(iso, { month: "short" }).replace(".", "")}</span>
    </div>
  );
}

export function KindPill({ kind }) {
  const k = KIND[kind];
  return <span className="kind-pill" style={{ background: k.color + "1a", color: k.color }}><Icon name={k.icon} size={13} /> {k.label}</span>;
}

async function cancelBooking(b, reload) {
  const ok = await confirmDialog({
    title: t("Annuler cette séance ?"),
    message: b.status === "en_attente" ? t("Votre demande sera retirée.") : t("Vos crédits vous seront remboursés."),
    confirm: t("Annuler la séance"), cancel: t("Garder ma séance"),
  });
  if (!ok) return;
  try {
    const r = await api(`/me/bookings/${b.booking_id}/cancel`, { method: "POST" });
    toast(r.refunded_millimes ? t("Séance annulée · {amount} remboursés", { amount: tnd(r.refunded_millimes) }) : t("Séance annulée"));
    reload();
  } catch (x) {
    toastError(x);
  }
}


// Annulation: jusqu'à 24 h avant (seul) ou 48 h avant (à deux, en groupe). Après, le bouton reste visible (autre couleur):
// un clic explique le délai et propose d'envoyer un lien pour qu'un autre joueur prenne sa place (ses crédits lui sont alors rendus).
export function CancelBox({ s, reload }) {
  const [url, setUrl] = useState(null);
  const [open, setOpen] = useState(false); // explication affichée seulement si le joueur clique sur « Annuler »
  if (!s.booking_id && !s.session_id) return null;
  // Séance montée par le coach: la réservation est créée au moment d'annuler ou de céder sa place
  const bookingId = async () => s.booking_id ?? (await api(`/me/sessions/${s.session_id}/booking`, { method: "POST" })).booking_id;
  const when = (iso) => t("{day} à {time}", { day: dayLabel(iso), time: hhmm(iso) });
  if (s.can_cancel) {
    return (
      <div className="cancel-row">
        <button className="small sec" onClick={async () => { try { cancelBooking({ ...s, booking_id: await bookingId() }, reload); } catch (x) { toastError(x); } }}>{t("Annuler")}</button>
      </div>
    );
  }
  const h = s.booking_kind === "individuel" ? 24 : 48;
  const get = () => bookingId().then((id) => api(`/me/bookings/${id}/replacement`, { method: "POST" })).then((r) => setUrl(location.origin + r.path)).catch(toastError);
  const msg = url && t("Je ne peux plus venir à ma séance de padel du {when} avec {coach}{club}. Tu veux prendre ma place ? {url}", { when: when(s.start), coach: s.coach_name, club: s.club ? ` (${s.club})` : "", url });
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ text: msg });
      else { await navigator.clipboard.writeText(msg); toast(t("Message copié")); }
    } catch { /* partage annulé */ }
  };
  return (
    <div className="cancel-row">
      <button className="small sec late-btn" onClick={() => setOpen(true)}>{t("Annuler")}</button>
      {open && (
        <Modal onClose={() => setOpen(false)} label={t("Annulation impossible")}>
          <div className="row"><b className="sheet-title">{t("Trop tard pour annuler")}</b><button className="small sec iconbtn" aria-label={t("Fermer")} onClick={() => setOpen(false)}><Icon name="x" size={15} /></button></div>
          <p className="small-p">{t(s.booking_kind === "individuel" ? "Une séance seul s'annule au plus tard {h} h avant son début." : "Une séance à deux ou en groupe s'annule au plus tard {h} h avant son début.", { h })}</p>
          <p className="small-p">{t("Vous pouvez quand même vous faire remplacer : envoyez le lien de la séance à un ami. Dès qu'il prend votre place, vos crédits vous sont rendus.")}</p>
          {!url ? (
            <div className="actions" style={{ flexDirection: "column" }}>
              <button onClick={get}><Icon name="users" size={15} /> {t("Me faire remplacer")}</button>
              <button className="sec" onClick={() => setOpen(false)}>{t("Garder ma séance")}</button>
            </div>
          ) : (
            <div className="replace-share">
              <input readOnly value={url} aria-label={t("Lien de la séance")} onFocus={(e) => e.target.select()} />
              <div className="actions">
                <a className="btnlink wa" href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer"><Icon name="whatsapp" size={15} /> WhatsApp</a>
                <button className="small sec" onClick={share}><Icon name="send" size={14} /> {t("Partager")}</button>
                <button className="small sec" onClick={() => navigator.clipboard?.writeText(url).then(() => toast(t("Lien copié")))}><Icon name="copy" size={14} /> {t("Copier")}</button>
              </div>
              <small className="mut">{t("Vous serez prévenu dès que quelqu'un prend votre place.")}</small>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}


// Carte d'une séance à venir (date, formule, coach, statut, annulation)
export function SessionTicket({ s, reload }) {
  return (
    <div className={"card ticket" + (s.status && s.status !== "confirmee" ? " attente" : "")}>
      <DateBlock iso={s.start} />
      <div style={{ flex: 1 }}>
        <div className="time">{hhmm(s.start)} <span className="mut">· {s.duration_min} min</span></div>
        {s.spots_left > 0 && s.held_min > s.duration_min && <div className="mut small-p">{t("Ouverte à d'autres joueurs : jusqu'à {n} min s'ils vous rejoignent", { n: s.held_min })}</div>}
        <KindPill kind={s.kind} />
        <div className="mut" style={{ marginTop: 4 }}><Icon name="user" size={13} /> {s.coach_name}{s.club && <> · <Icon name="pin" size={13} /> {s.club}</>}</div>
        {s.partners?.length > 0 && <div className="partners">{s.partners.map((x) => <span key={x.name} className="partner"><Avatar name={x.name} size={20} /> {x.name.split(" ")[0]}</span>)}</div>}
        <div className={"status-line " + s.status}>{statusText(s)}</div>
        {s.group && <button className="small sec" style={{ marginTop: 6 }} onClick={() => { location.hash = "/groupe/" + s.group.token; }}><Icon name="users" size={14} /> {t(s.group.is_host ? "Inviter des joueurs" : s.status === "invitation" ? "Voir l'invitation" : "Voir le groupe")}</button>}
        <Reconsider s={s} reload={reload} />
        <CancelBox s={s} reload={reload} />
      </div>
    </div>
  );
}
