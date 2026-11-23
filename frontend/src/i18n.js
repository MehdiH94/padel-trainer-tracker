// Langue de l'interface: français (par défaut) ou anglais. Les textes restent écrits en français dans le code;
// t("Réserver") renvoie la traduction anglaise quand l'anglais est choisi (dictionnaires dans i18n/en/), sinon le
// texte d'origine. Variables: t("{n} places libres", { n: 3 }). Texte sans traduction: le français s'affiche.
import EN from "./i18n/en/index.js";

export const LANGS = { fr: "Français", en: "English" };

function detect() {
  try {
    const saved = localStorage.getItem("lang");
    if (saved && LANGS[saved]) return saved;
  } catch { /* stockage indisponible */ }
  return (navigator.language || "").toLowerCase().startsWith("en") ? "en" : "fr";
}

export const lang = typeof window === "undefined" ? "fr" : detect();
export const isEn = lang === "en";
export const LOCALE = isEn ? "en-GB" : "fr-FR"; // dates et nombres (les clés de jour en fr-CA restent telles quelles)
if (typeof document !== "undefined") document.documentElement.lang = lang;

export function setLang(l) {
  try { localStorage.setItem("lang", l); } catch { /* stockage indisponible */ }
  location.reload();
}

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);

export function t(fr, vars) {
  if (fr == null) return fr;
  return fill(isEn ? (EN.text[fr] ?? fr) : fr, vars);
}

// Messages d'erreur du serveur (en français): traduits par phrase exacte, sinon par motif (texte avec variables)
export function tErr(msg) {
  if (!isEn || !msg) return msg;
  if (EN.text[msg]) return EN.text[msg];
  for (const [re, out] of EN.patterns) {
    const m = msg.match(re);
    if (m) return typeof out === "function" ? out(...m.slice(1)) : out;
  }
  return msg;
}
