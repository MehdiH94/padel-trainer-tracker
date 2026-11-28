import { useState } from "react";
import { api } from "./api.js";
import { Modal, toast, toastError } from "./feedback.jsx";
import Icon from "./Icon.jsx";
import { CATEGORIES, catOption } from "./ui.jsx";
import { t } from "./i18n.js";

// Questions posées au joueur à l'inscription (comme un coach au premier entraînement): main forte, côté de jeu
// et objectifs. Les objectifs choisis deviennent « Mon objectif » sur sa fiche (vue par ses coachs) et dans l'appli.
export const GOALS = [
  "Me faire plaisir et me défouler",
  "Découvrir le padel et apprendre les bases",
  "Rester en forme, faire du sport régulièrement",
  "Améliorer ma technique (coups, placement)",
  "Jouer des matchs entre amis avec un bon niveau",
  "Rencontrer des partenaires de jeu",
  "Avoir un niveau correct pour commencer les tournois",
  "Jouer des tournois régulièrement",
  "Gagner un tableau en tournoi",
  "Monter de classement",
  "Revenir au padel après une pause ou une blessure",
];
export const TABLEAUX = ["P25", "P50", "P100", "P250", "P500", "P1000"];
const WIN = "Gagner un tableau en tournoi";

export const SIDES = { drive: "À droite", revers: "À gauche", deux: "Les deux" }; // valeurs gardées en base: drive = à droite, revers = à gauche

// Texte enregistré: « Améliorer ma technique · Gagner un tableau P250 · Autre précision »
export function goalsText(sel, tableau, other) {
  return [...sel.map((g) => (g === WIN && tableau ? `Gagner un tableau ${tableau}` : g)), other.trim()].filter(Boolean).join(" · ");
}

export function ProfileQuestions({ f, setF }) {
  const [sel, setSel] = useState([]);
  const [tableau, setTableau] = useState("");
  const [other, setOther] = useState("");
  const update = (s, tb, o) => { setSel(s); setTableau(tb); setOther(o); setF((x) => ({ ...x, goals: goalsText(s, tb, o) })); };
  const toggle = (g) => update(sel.includes(g) ? sel.filter((x) => x !== g) : [...sel, g], tableau, other);
  const pick = (k, v) => setF((x) => ({ ...x, [k]: v }));
  return (
    <>
      <div className="field"><span className="mut">{t("Vous êtes…")}</span>
        <div className="seg-choice" role="group" aria-label={t("Main forte")}>
          {[["droitier", "Droitier"], ["gaucher", "Gaucher"]].map(([k, l]) => <button key={k} type="button" className={f.dominant_hand === k ? "on" : ""} aria-pressed={f.dominant_hand === k} onClick={() => pick("dominant_hand", k)}>{t(l)}</button>)}
        </div>
      </div>
      <div className="field"><span className="mut">{t("Votre côté sur le terrain")}</span>
        <div className="seg-choice" role="group" aria-label={t("Côté de jeu")}>
          {Object.entries(SIDES).map(([k, l]) => <button key={k} type="button" className={f.side === k ? "on" : ""} aria-pressed={f.side === k} onClick={() => pick("side", k)}>{t(l)}</button>)}
        </div>
      </div>
      <div className="field"><span className="mut">{t("Qu'est-ce que vous voulez réaliser en jouant au padel ? (plusieurs choix possibles)")}</span>
        <div className="chips goals" role="group" aria-label={t("Mes objectifs")}>
          {GOALS.map((g) => <button key={g} type="button" className={"chip small" + (sel.includes(g) ? " on" : "")} aria-pressed={sel.includes(g)} onClick={() => toggle(g)}>{t(g)}</button>)}
        </div>
        {sel.includes(WIN) && (
          <label className="field" style={{ marginTop: 6 }}><span className="mut">{t("Quel tableau ?")}</span>
            <select aria-label={t("Tableau visé")} value={tableau} onChange={(e) => update(sel, e.target.value, other)}>
              <option value="">{t("Je ne sais pas encore")}</option>
              {TABLEAUX.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
        )}
        <input placeholder={t("Autre objectif (facultatif)")} aria-label={t("Autre objectif")} value={other} onChange={(e) => update(sel, tableau, e.target.value)} style={{ marginTop: 6 }} />
      </div>
    </>
  );
}

// Inscription rapide: Homme / Dame (pour les groupes mixtes) et niveau
// Compte parent (option discrète de l'inscription): pour ses enfants seulement, ou pour lui et ses enfants.
// Les enfants s'ajoutent juste après l'inscription (prénom, année de naissance, niveau).
export const PARENT_KEY = "parent_signup"; // après l'inscription: proposer d'ajouter le premier enfant
export function WhoFor({ f, setF }) {
  const plays = f.plays !== false;
  return (
    <div className="field parent-mode" role="group" aria-label={t("Compte parent")}>
      <span className="mut"><Icon name="users" size={14} /> {t("Compte parent")}</span>
      <div className="seg mini">
        <button type="button" className={!plays ? "on" : ""} aria-pressed={!plays} onClick={() => setF((x) => ({ ...x, plays: false }))}>{t("Pour mes enfants")}</button>
        <button type="button" className={plays ? "on" : ""} aria-pressed={plays} onClick={() => setF((x) => ({ ...x, plays: true }))}>{t("Pour moi et mes enfants")}</button>
      </div>
      <small className="mut">{t("Vous ajoutez vos enfants juste après : un seul compte, vous réservez et suivez tout pour eux.")}</small>
    </div>
  );
}

export function ParentLink({ on, onToggle }) {
  return <button type="button" className="link center small-p" style={{ display: "block", width: "100%", marginTop: 8 }} onClick={onToggle}>
    {on ? t("Revenir à un compte joueur") : t("Vous inscrivez vos enfants ? Compte parent")}</button>;
}

export function QuickFields({ f, setF }) {
  return (
    <div className="quick-fields">
      <div className="seg mini" role="group" aria-label={t("Genre")}>
        {[["M", "Homme"], ["F", "Dame"]].map(([k, l]) => <button key={k} type="button" className={f.gender === k ? "on" : ""} aria-pressed={f.gender === k} onClick={() => setF((x) => ({ ...x, gender: k }))}>{t(l)}</button>)}
      </div>
      <label className="field"><span className="mut">{t("Votre niveau")}</span>
        <select value={f.category} onChange={(e) => setF((x) => ({ ...x, category: e.target.value }))}>
          {CATEGORIES.map((c) => <option key={c} value={c}>{catOption(c)}</option>)}
        </select>
      </label>
    </div>
  );
}

// Après l'inscription rapide: « Complétez votre profil » (main, côté, objectifs), sur l'accueil du joueur
export function ProfileCard({ me, onDone }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ dominant_hand: me.dominant_hand || "droitier", side: me.side || "drive", goals: me.goals || "" });
  const [busy, setBusy] = useState(false);
  if (me.profile_done) return null;
  const save = async () => {
    setBusy(true);
    try { await api("/me/profile", { method: "PUT", body: f }); toast(t("Profil complété : votre coach en tiendra compte")); onDone?.(); setOpen(false); } catch (x) { toastError(x); }
    setBusy(false);
  };
  return (
    <>
      <button type="button" className="profile-card" onClick={() => setOpen(true)}>
        <Icon name="user" size={18} /><span><b>{t("Complétez votre profil")}</b><small>{t("Main forte, côté de jeu, objectifs : 30 secondes pour que votre coach vous connaisse.")}</small></span><Icon name="chevR" size={16} />
      </button>
      {open && (
        <Modal onClose={() => setOpen(false)} label={t("Complétez votre profil")}>
          <b className="sheet-title">{t("Complétez votre profil")}</b>
          <ProfileQuestions f={f} setF={setF} />
          <div className="actions"><button type="button" className="sec" onClick={() => setOpen(false)}>{t("Plus tard")}</button><button disabled={busy} onClick={save}>{t("Enregistrer")}</button></div>
        </Modal>
      )}
    </>
  );
}
