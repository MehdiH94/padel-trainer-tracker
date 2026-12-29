// Retour en arrière: bouton « Retour » des pages sans barre de navigation (connexion, inscriptions, pages publiques)
// et glissement depuis le bord gauche dans l'appli iPhone, qui n'a ni bouton retour ni geste d'origine.
import { useEffect } from "react";
import Icon from "./Icon.jsx";
import { getToken, isNative } from "./api.js";
import { t } from "./i18n.js";

// Page ouverte directement (lien, e-mail): rien derrière dans l'appli, on va à l'accueil
export function goBack() {
  const can = window.navigation ? window.navigation.canGoBack : history.length > 1;
  if (can) history.back(); else location.href = "/";
}

export function BackButton({ onClick = goBack }) {
  return <button type="button" data-back className="small sec back-btn" onClick={onClick}><Icon name="chevL" size={15} /> {t("Retour")}</button>;
}

const EDGE = 28; // départ du geste: tout près du bord gauche, pour ne pas gêner les calendriers qu'on fait glisser
const isHome = () => {
  if (location.pathname === "/" && !getToken()) return true;
  return !!getToken() && /^\/(connexion.*)?$/.test(location.pathname) && /^(#\/?(home)?|#coach)?$/.test(location.hash);
};

export function useSwipeBack() {
  useEffect(() => {
    if (!isNative() || window.Capacitor.getPlatform() !== "ios") return; // Safari et Android ont déjà leur retour
    let from = null;
    const start = (e) => {
      const p = e.touches[0];
      from = e.touches.length === 1 && p.clientX <= EDGE ? { x: p.clientX, y: p.clientY } : null;
    };
    const cancel = () => { from = null; };
    const end = (e) => {
      if (!from) return;
      const dx = e.changedTouches[0].clientX - from.x, dy = e.changedTouches[0].clientY - from.y;
      from = null;
      if (dx < 70 || dx < Math.abs(dy) * 1.5) return;
      e.stopPropagation(); // le calendrier dessous ne change pas de semaine en même temps
      if (document.querySelector(".overlay, .drawer-back")) return; // fenêtre ouverte: elle a son propre bouton
      const button = document.querySelector("[data-back]");
      if (button) button.click(); else if (!isHome()) goBack();
    };
    const opts = { capture: true, passive: true };
    addEventListener("touchstart", start, opts);
    addEventListener("touchend", end, opts);
    addEventListener("touchcancel", cancel, opts);
    return () => {
      removeEventListener("touchstart", start, opts);
      removeEventListener("touchend", end, opts);
      removeEventListener("touchcancel", cancel, opts);
    };
  }, []);
}
