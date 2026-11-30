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
  const google = `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`;
  const addByUrl = "https://calendar.google.com/calendar/u/0/r/settings/addbyurl";
  // Google ne sait s'abonner à un agenda par lien que sur ordinateur (ni l'appli, ni le site sur téléphone)
  const phone = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  const ios = /iPhone|iPad/i.test(navigator.userAgent);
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
              {phone ? (
                <>
                  <b>{t("Google Agenda")}</b>
                  <ol className="small-p steps">
                    <li>{t("Copiez le lien ci-dessous (envoyez-le-vous par WhatsApp ou e-mail).")}</li>
                    <li>{t("Sur un ordinateur, ouvrez Google Agenda › « Autres agendas » › + › « À partir de l'URL », collez le lien et validez.")}</li>
                    <li>{t("Sur le téléphone, dans l'appli Google Agenda : Paramètres › « Padel Boost » › activez « Synchroniser ».")}</li>
                  </ol>
                  <p className="mut small-p">{t("L'appli Google Agenda ne sait pas ajouter un agenda par lien : cette étape se fait une seule fois, sur ordinateur.")}</p>
                </>
              ) : (
                <>
                  <a className="btnlink" href={google} target="_blank" rel="noreferrer"><Icon name="calendar" size={16} /> {t("Ajouter à Google Agenda")}</a>
                  <p className="mut small-p">{t("Si Google n'affiche pas « Ajouter l'agenda » : copiez le lien, puis « Autres agendas » › + › « À partir de l'URL ».")} <a href={addByUrl} target="_blank" rel="noreferrer">{t("Ouvrir")}</a></p>
                </>
              )}
              <div className="linkbox"><input readOnly value={url} aria-label={t("Lien de l'agenda")} onFocus={(e) => e.target.select()} /><button className="small" onClick={copy}><Icon name="copy" size={15} /> {t("Copier")}</button></div>
              {(!phone || ios) && <a className="btnlink" href={webcal}><Icon name="calendar" size={16} /> {t(ios ? "Ajouter au Calendrier de l'iPhone" : "Apple Calendrier ou Outlook")}</a>}
              <p className="mut small-p">{t("Ce lien est personnel : ne le partagez pas.")}</p>
              <button className="link small-p" onClick={reset}>{t("Changer le lien")}</button>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
