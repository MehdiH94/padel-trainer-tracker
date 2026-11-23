// Choix de la langue (Français / English): enregistré sur l'appareil, l'application se recharge dans la langue choisie
import { LANGS, lang, setLang, t } from "./i18n.js";

export default function LangSwitch({ compact = false }) {
  return (
    <div className={"seg mini lang-switch" + (compact ? " compact" : "")} role="group" aria-label={t("Langue / Language")}>
      {Object.entries(LANGS).map(([k, label]) => (
        <button type="button" key={k} className={lang === k ? "on" : ""} aria-pressed={lang === k} onClick={() => lang !== k && setLang(k)}>
          {compact ? k.toUpperCase() : label}
        </button>
      ))}
    </div>
  );
}
