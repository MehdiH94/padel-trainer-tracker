import { useEffect, useState } from "react";
import { api } from "./api.js";
import Icon from "./Icon.jsx";
import { Modal, toast, toastError } from "./feedback.jsx";
import { Avatar, CategoryBadge, dinars } from "./ui.jsx";
import { t } from "./i18n.js";

// Le coach prévient ses joueurs qu'il reste de la place: joueurs déjà entraînés chez lui, de niveau compatible,
// tous cochés au départ (il décoche ceux qu'il veut exclure). Chacun reçoit un message et une proposition dans son appli.
// Avec courtId: annonce d'un terrain libre à ses joueurs (ceux qui ont un compte cochés au départ).
export default function InvitePlayers({ sessionId, courtId, onClose, onDone }) {
  const list = courtId ? `/court-bookings/${courtId}/announce` : `/sessions/${sessionId}/invitable`;
  const sendTo = courtId ? `/court-bookings/${courtId}/announce` : `/sessions/${sessionId}/invite`;
  const [data, setData] = useState(null);
  const [chosen, setChosen] = useState([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0); // terrain libre: heures creuses facultatives (réduction en millimes)
  const [edited, setEdited] = useState(false); // message modifié à la main: on ne le remplace plus
  useEffect(() => {
    api(list).then((d) => { setData(d); setChosen(d.players.filter((p) => !courtId || p.has_account).map((p) => p.id)); setMessage(d.message); }).catch(toastError);
  }, [list]);
  const choosePct = (v) => {
    setPct(v);
    if (!edited) api(`${list}?discount_millimes=${v}`).then((d) => setMessage(d.message)).catch(() => {});
  };
  const toggle = (id) => setChosen(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  const send = async () => {
    setBusy(true);
    try {
      const r = await api(sendTo, { method: "POST", body: { player_ids: chosen, message, ...(courtId && { discount_millimes: pct }) } });
      toast(t(r.sent > 1 ? "{n} joueurs prévenus" : "{n} joueur prévenu", { n: r.sent }));
      onDone?.();
    } catch (x) {
      toastError(x);
      setBusy(false);
    }
  };
  return (
    <Modal onClose={onClose} label={courtId ? t("Annoncer ce créneau") : t("Compléter la séance")}>
      <div className="row"><b className="sheet-title">{courtId ? t("Annoncer ce créneau libre") : t("Compléter la séance")}</b><button className="small sec iconbtn" aria-label={t("Fermer")} onClick={onClose}><Icon name="x" size={15} /></button></div>
      {!data ? <div className="skel" style={{ height: 120 }} /> : (
        <>
          {courtId
            ? <p className="mut small-p">{t("Choisissez les joueurs à prévenir de ce créneau libre. Ils reçoivent un e-mail et réservent dans l'application.")}</p>
            : <p className="mut small-p">{t(data.spots_left > 1 ? "{n} places libres" : "{n} place libre", { n: data.spots_left })}. {t("Seuls vos joueurs de niveau compatible avec les inscrits sont proposés : décochez ceux que vous ne voulez pas prévenir.")}</p>}
          {data.players.length === 0 && <div className="card mut">{courtId ? t("Vous n'avez pas encore de joueurs.") : t("Aucun de vos joueurs n'a un niveau compatible avec les inscrits.")}</div>}
          {data.players.length > 0 && (
            <div className="row" style={{ marginBottom: 4 }}>
              <span className="mut small-p">{chosen.length}/{data.players.length} {t(chosen.length > 1 ? "sélectionnés" : "sélectionné")}</span>
              <button className="link" onClick={() => setChosen(chosen.length ? [] : data.players.map((p) => p.id))}>{chosen.length ? t("Tout décocher") : t("Tout cocher")}</button>
            </div>
          )}
          <div className="searchlist">
            {data.players.map((p) => (
              <label key={p.id} className="searchrow pick">
                <input type="checkbox" checked={chosen.includes(p.id)} onChange={() => toggle(p.id)} />
                <Avatar name={p.name} size={30} />
                <span>{p.name}<small>{p.has_account ? t("par e-mail") : t("sans compte : pas d'e-mail")}{p.trained === false && ` · ${t("pas encore entraîné chez vous")}`}</small></span>
                <CategoryBadge category={p.category} gender={p.gender} />
              </label>
            ))}
          </div>
          {courtId && (
            <div className="field" style={{ marginTop: 8 }}>
              <span className="mut">{t("Heures creuses (facultatif)")}</span>
              <div className="seg mini">
                {[0, 5000, 10000, 20000].map((v) => <button type="button" key={v} className={pct === v ? "on" : ""} onClick={() => choosePct(v)}>{v ? `−${dinars(v)}` : t("Aucune")}</button>)}
              </div>
              {pct > 0 && <div className="mut small-p" style={{ marginTop: 4 }}>{t("La réduction s'applique à chaque joueur qui réserve ce créneau.")}</div>}
            </div>
          )}
          <label className="field" style={{ marginTop: 8 }}><span className="mut">{t("Message")}{!courtId && ` ${t("(expliquez l'entraînement prévu)")}`}</span><textarea className="msg" rows={5} value={message} onChange={(e) => { setMessage(e.target.value); setEdited(true); }} /></label>
          <div className="actions"><button className="sec" onClick={onClose}>{t("Annuler")}</button><button disabled={busy || !chosen.length} onClick={send}><Icon name="send" size={15} /> {t(chosen.length > 1 ? "Prévenir {n} joueurs" : "Prévenir {n} joueur", { n: chosen.length })}</button></div>
        </>
      )}
    </Modal>
  );
}
