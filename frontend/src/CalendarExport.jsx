// « Ajouter à Google Agenda »: une adresse secrète (flux iCal) que l'agenda lit et met à jour tout seul.
// Google Agenda (Android, ordinateur), iPhone / Mac (webcal), Outlook (copier le lien). Le lien peut être changé.
import { useState } from "react";
import { api } from "./api.js";
import Icon from "./Icon.jsx";
import { confirmDialog, Modal, toast, toastError } from "./feedback.jsx";
import { t } from "./i18n.js";

export default function CalendarExport({ endpoint }) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState(null);
  const show = () => { setOpen(true); api(endpoint).then((r) => setPath(r.path)).catch(toastError); };
  const url = path ? `${location.origin}${path}` : "";
  const webcal = url.replace(/^https?:/, "webcal:");
  const google = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); toast(t("Lien copié")); } catch { toast(t("Copiez le lien affiché")); }
  };
  const reset = async () => {
    if (!(await confirmDialog({ title: t("Changer le lien ?"), message: t("L'ancien lien ne marchera plus : il faudra ajouter le nouveau dans votre agenda."), confirm: t("Changer") }))) return;
    api(endpoint + "/reset", { method: "POST" }).then((r) => { setPath(r.path); toast(t("Nouveau lien prêt")); }).catch(toastError);
  };
  return (
    <>
      <button className="small sec" onClick={show}><Icon name="calendar" size={15} /> {t("Exporter vers Google Agenda")}</button>
      {open && (
        <Modal onClose={() => setOpen(false)} label={t("Exporter mon planning")}>
          <div className="row"><b className="sheet-title">{t("Exporter mon planning")}</b><button className="small sec iconbtn" aria-label={t("Fermer")} onClick={() => setOpen(false)}><Icon name="x" size={15} /></button></div>
          <p className="mut small-p">{t("Votre planning apparaît dans votre agenda et se met à jour tout seul (Google le relit toutes les quelques heures). Les séances pas encore confirmées y sont marquées « À confirmer ».")}</p>
          {!path ? <div className="skel" style={{ height: 90 }} /> : (
            <div className="actions" style={{ flexDirection: "column" }}>
              <a className="btnlink" href={google} target="_blank" rel="noreferrer"><Icon name="calendar" size={16} /> {t("Ajouter à Google Agenda")}</a>
              <a className="btnlink" href={webcal}><Icon name="calendar" size={16} /> {t("iPhone, Mac ou Outlook")}</a>
              <div className="linkbox"><input readOnly value={url} aria-label={t("Lien de l'agenda")} onFocus={(e) => e.target.select()} /><button className="small" onClick={copy}><Icon name="copy" size={15} /> {t("Copier")}</button></div>
              <p className="mut small-p">{t("Ce lien est personnel : ne le partagez pas. Sur ordinateur, Google Agenda peut aussi l'ajouter avec « Autres agendas › À partir de l'URL ».")}</p>
              <button className="link small-p" onClick={reset}>{t("Changer le lien")}</button>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
