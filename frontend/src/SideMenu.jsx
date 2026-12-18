import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Icon from "./Icon.jsx";
import { t } from "./i18n.js";

// Menu latéral (comme Facebook): un bouton ☰ en haut à gauche ouvre la liste des actions secondaires
// (réglages, aide, mode joueur, déconnexion…). items: [{ icon, label, onClick | href, badge, danger }].
export default function SideMenu({ items, badge = 0 }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const esc = (e) => e.key === "Escape" && setOpen(false);
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [open]);
  const pick = (it) => { setOpen(false); it.onClick?.(); };
  return (
    <>
      <button className="menu-btn navico" onClick={() => setOpen(true)} aria-label={t("Menu")} aria-expanded={open} title={t("Menu")}>
        <Icon name="list" size={20} />{badge > 0 && <b className="navbadge">{badge}</b>}
      </button>
      {open && createPortal(
        <div className="drawer-back" onClick={() => setOpen(false)}>
          <aside className="drawer" role="dialog" aria-modal="true" aria-label={t("Menu")} onClick={(e) => e.stopPropagation()}>
            <div className="drawer-head">
              <span className="drawer-brand"><img src="/logo.svg" alt="" width="28" height="28" /> Padel Boost</span>
              <button className="drawer-close" onClick={() => setOpen(false)} aria-label={t("Fermer le menu")}><Icon name="x" size={20} /></button>
            </div>
            {items.filter(Boolean).map((it) => {
              const inner = <><span className="drawer-ico navico"><Icon name={it.icon} size={20} />{it.badge > 0 && <b className="navbadge">{it.badge}</b>}</span>{it.label}</>;
              return it.href
                ? <a key={it.label} className={"drawer-item" + (it.danger ? " danger" : "")} href={it.href} onClick={() => setOpen(false)}>{inner}</a>
                : <button key={it.label} className={"drawer-item" + (it.danger ? " danger" : "")} onClick={() => pick(it)}>{inner}</button>;
            })}
          </aside>
        </div>,
        document.body, // hors de la barre du haut: sinon le menu passerait sous la barre de navigation du bas
      )}
    </>
  );
}
