// Planning dans l'agenda du téléphone.
// Google Agenda: « Connecter Google Agenda » (écran de Google, depuis l'appli): un agenda « Padel Boost » est créé
// dans le compte Google et tenu à jour par le serveur. Autres agendas (iPhone, Outlook…): adresse d'abonnement (iCal).
import { useEffect, useState } from "react";
import { api, isNative } from "./api.js";
import Icon from "./Icon.jsx";
import { confirmDialog, Modal, toast, toastError } from "./feedback.jsx";
import { t } from "./i18n.js";

const RETURN = {
  ok: () => t("Google Agenda connecté : votre planning y arrive dans un instant."),
  annule: () => t("Connexion à Google Agenda annulée."),
  droit: () => t("Google Agenda n'a pas été autorisé : cochez l'accès à l'agenda sur l'écran de Google."),
  erreur: () => t("Connexion à Google Agenda impossible : réessayez."),
};

export default function CalendarExport({ coach }) {
  const base = coach ? "" : "/me";
  const [open, setOpen] = useState(false);
  const [g, setG] = useState(null); // état de la connexion Google
  const [path, setPath] = useState(null); // adresse iCal (autres agendas)
  const [other, setOther] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = () => api(`${base}/google-calendar`).then((x) => setG(isNative() ? { ...x, available: false } : x)).catch(() => setG({ available: false }));
  useEffect(() => {
    load();
    // retour de l'écran de Google: /?gcal=ok#/planning
    const r = new URLSearchParams(location.search).get("gcal");
    if (r) {
      history.replaceState(null, "", location.pathname + location.hash);
      (r === "ok" ? toast : toastError)(RETURN[r]?.() ?? RETURN.erreur());
    }
  }, []);
  const showLink = open && g && (!g.available || other);
  useEffect(() => { if (showLink && !path) api(`${base}/calendar-link`).then((r) => setPath(r.path)).catch(toastError); }, [showLink]);
  const show = () => { setOpen(true); load(); };
  const connect = async () => {
    setBusy(true);
    try { location.href = (await api(`${base}/google-calendar/start`, { method: "POST" })).url; } catch (x) { toastError(x); setBusy(false); }
  };
  const syncNow = () => { setBusy(true); api(`${base}/google-calendar/sync`, { method: "POST" }).then((r) => { setG(r); toast(t("Google Agenda est à jour")); }).catch(toastError).finally(() => setBusy(false)); };
  const off = async () => {
    if (!(await confirmDialog({ title: t("Déconnecter Google Agenda ?"), message: t("L'agenda « Padel Boost » sera retiré de votre Google Agenda."), confirm: t("Déconnecter"), danger: true }))) return;
    api(`${base}/google-calendar`, { method: "DELETE" }).then((r) => { setG(r); toast(t("Google Agenda déconnecté")); }).catch(toastError);
  };
  const url = path ? `${location.origin}${path}` : "";
  const webcal = url.replace(/^https?:/, "webcal:");
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); toast(t("Lien copié")); } catch { toast(t("Copiez le lien affiché")); }
  };
  const reset = async () => {
    if (!(await confirmDialog({ title: t("Changer le lien ?"), message: t("L'ancien lien ne marchera plus : il faudra ajouter le nouveau dans votre agenda."), confirm: t("Changer") }))) return;
    api(`${base}/calendar-link/reset`, { method: "POST" }).then((r) => { setPath(r.path); toast(t("Nouveau lien prêt")); }).catch(toastError);
  };
  const ios = /iPhone|iPad|Macintosh/i.test(navigator.userAgent);
  return (
    <>
      <button className="small sec" onClick={show}><Icon name="calendar" size={15} /> {g?.connected ? t("Google Agenda ✓") : t("Ajouter à Google Agenda")}</button>
      {open && (
        <Modal onClose={() => setOpen(false)} label={t("Mon planning dans mon agenda")}>
          <div className="row"><b className="sheet-title">{t("Mon planning dans mon agenda")}</b><button className="small sec iconbtn" aria-label={t("Fermer")} onClick={() => setOpen(false)}><Icon name="x" size={15} /></button></div>
          {g === null ? <div className="skel" style={{ height: 90 }} /> : g.available && (
            g.connected ? (
              <div className="gcal-on">
                <div className="row" style={{ justifyContent: "flex-start", gap: 8 }}><Icon name="check" size={18} /><b>{t("Google Agenda connecté")}</b></div>
                {g.email && <div className="mut small-p">{g.email}</div>}
                <p className="mut small-p">{t("Vos séances, matchs et americanos sont dans l'agenda « Padel Boost » de Google Agenda, et se mettent à jour tout seuls (quelques minutes). Les séances pas encore confirmées y sont grises, marquées « À confirmer ».")}</p>
                <div className="actions">
                  <button className="small sec" disabled={busy} onClick={syncNow}>{t("Mettre à jour maintenant")}</button>
                  <button className="small sec danger" onClick={off}>{t("Déconnecter")}</button>
                </div>
              </div>
            ) : (
              <>
                <p className="mut small-p">{t("Vos séances, matchs et americanos apparaissent dans Google Agenda et se mettent à jour tout seuls. Les séances pas encore confirmées y sont grises, marquées « À confirmer ».")}</p>
                <button className="cta" style={{ width: "100%" }} disabled={busy} onClick={connect}><Icon name="calendar" size={18} /> {t("Connecter Google Agenda")}</button>
                <p className="mut small-p" style={{ marginTop: 6 }}>{t("Google vous demande l'autorisation : Padel Boost peut seulement gérer son propre agenda, pas lire le reste de votre agenda.")}</p>
              </>
            )
          )}
          {g && (showLink ? (
            <div style={{ marginTop: 12 }}>
              <b>{t("Autre agenda (iPhone, Outlook…)")}</b>
              {!path ? <div className="skel" style={{ height: 60 }} /> : (
                <div className="actions" style={{ flexDirection: "column" }}>
                  {ios && <a className="btnlink" href={webcal}><Icon name="calendar" size={16} /> {t("Ajouter au Calendrier de l'iPhone")}</a>}
                  <div className="linkbox"><input readOnly value={url} aria-label={t("Lien de l'agenda")} onFocus={(e) => e.target.select()} /><button className="small" onClick={copy}><Icon name="copy" size={15} /> {t("Copier")}</button></div>
                  <p className="mut small-p">{t("Ce lien est personnel : ne le partagez pas.")}</p>
                  <button className="link small-p" onClick={reset}>{t("Changer le lien")}</button>
                </div>
              )}
            </div>
          ) : <button className="link small-p" style={{ display: "block", marginTop: 12 }} onClick={() => setOther(true)}>{t("Autre agenda (iPhone, Outlook…)")}</button>)}
        </Modal>
      )}
    </>
  );
}
