import { useState } from "react";
import { api } from "./api.js";
import Icon from "./Icon.jsx";
import { toast } from "./feedback.jsx";
import { ContactLinks } from "./ui.jsx";
import { t } from "./i18n.js";

// Lien d'inscription pré-rempli: à copier ou à envoyer directement (SMS, WhatsApp, e-mail)
export default function InviteLink({ player, path, onCopied }) {
  const [copied, setCopied] = useState(false);
  const url = location.origin + path;
  const msg = t("Bonjour {name}, voici votre lien pour créer votre compte Padel Boost (fiche déjà pré-remplie, il suffit de la compléter) : {url}", { name: player.name.split(" ")[0], url });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      document.getElementById(`link-${player.id}`)?.select(); // navigateur sans presse-papiers: lien sélectionné
      document.execCommand?.("copy");
    }
    setCopied(true);
    toast(t("Lien copié"));
    onCopied?.();
  };
  return (
    <>
      <div className="linkbox">
        <input id={`link-${player.id}`} readOnly value={url} aria-label={t("Lien d'inscription")} onFocus={(e) => e.target.select()} />
        <button type="button" className="small" onClick={copy}><Icon name={copied ? "check" : "copy"} size={15} /> {copied ? t("Copié") : t("Copier")}</button>
      </div>
      <ContactLinks phone={player.phone} email={player.email} message={msg} subject={t("Votre compte Padel Boost")}
        onSent={(ch) => { api("/reminders/log", { method: "POST", body: { player_id: player.id, kind: "invitation", channel: ch } }); onCopied?.(); }} />
    </>
  );
}
