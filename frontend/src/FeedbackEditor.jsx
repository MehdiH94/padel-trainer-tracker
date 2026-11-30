import { useEffect, useState } from "react";
import { api } from "./api.js";
import Icon from "./Icon.jsx";
import { t } from "./i18n.js";
import Dictation, { addText } from "./Dictation.jsx";
import { toast, toastError } from "./feedback.jsx";
import { SkillSliders } from "./ui.jsx";

const EXTRA_TAGS = ["Placement", "Jeu au filet", "Stratégie", "Physique", "Jeu en double"];

// Retour du coach sur un joueur pour une séance: thèmes travaillés, note, point à améliorer.
// rate: propose aussi de mettre à jour l'araignée du joueur (jauges de 0 à 10), en fin de séance.
export default function FeedbackEditor({ h, playerId, name, strokes, onSaved, rate }) {
  const [tags, setTags] = useState(h.worked_on);
  const [note, setNote] = useState(h.note);
  const [imp, setImp] = useState(h.to_improve);
  const [state, setState] = useState("idle"); // idle → saving → saved (le coach voit que son clic a été pris en compte)
  const [skills, setSkills] = useState(null);
  const [showRate, setShowRate] = useState(false);
  useEffect(() => {
    if (rate) api(`/players/${playerId}/profile`).then((p) => setSkills(p.skills)).catch(() => {});
  }, [rate, playerId]);
  const all = [...strokes, ...EXTRA_TAGS.filter((x) => !strokes.includes(x))];
  const touch = (fn) => (v) => { fn(v); if (state === "saved") setState("idle"); };
  const toggle = touch((tag) => setTags(tags.includes(tag) ? tags.filter((x) => x !== tag) : [...tags, tag]));
  const save = async () => {
    setState("saving");
    try {
      await api(`/sessions/${h.session_id}/feedback/${playerId}`, { method: "PUT", body: { worked_on: tags, note, to_improve: imp } });
      setState("saved");
      toast(name ? t("Retour enregistré pour {name}", { name: name.split(" ")[0] }) : t("Retour enregistré"));
      onSaved?.();
    } catch (x) {
      setState("idle");
      toastError(x);
    }
  };
  return (
    <div className="editor" onClick={(e) => e.stopPropagation()}>
      <div className="mut">{t("Travaillé pendant la séance")}</div>
      <div className="chips">
        {all.map((tag) => <button type="button" key={tag} className={"chip small" + (tags.includes(tag) ? " on" : "")} onClick={() => toggle(tag)}>{t(tag)}</button>)}
      </div>
      <div className="field"><span className="field-head"><span className="mut">{t("Note du coach")}</span><Dictation onText={(x) => touch(setNote)(addText(note, x))} /></span>
        <input aria-label={t("Note du coach")} value={note} onChange={(e) => touch(setNote)(e.target.value)} placeholder={t("Comment s'est passée la séance ?")} /></div>
      <div className="field"><span className="field-head"><span className="mut">{t("À améliorer")}</span><Dictation onText={(x) => touch(setImp)(addText(imp, x))} /></span>
        <input aria-label={t("À améliorer")} value={imp} onChange={(e) => touch(setImp)(e.target.value)} placeholder={t("Point à retravailler")} /></div>
      {rate && skills && (
        <div className="rate-box">
          <button type="button" className="row plain rate-toggle" aria-expanded={showRate} onClick={() => setShowRate(!showRate)}>
            <span><Icon name="activity" size={15} /> <b>{t("Mettre à jour son araignée")}</b></span><Icon name={showRate ? "chevD" : "chevR"} size={16} />
          </button>
          {showRate && <SkillSliders playerId={playerId} skills={skills} />}
        </div>
      )}
      <button style={{ width: "100%" }} className={state === "saved" ? "saved" : ""} disabled={state === "saving"} onClick={save}>
        {state === "saved" ? <><Icon name="checkCircle" size={16} /> {t("Enregistré")}</> : state === "saving" ? t("Enregistrement…") : t("Enregistrer")}
      </button>
    </div>
  );
}
