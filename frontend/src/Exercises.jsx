import { useEffect, useState } from "react";
import { api, peek } from "./api.js";
import Icon from "./Icon.jsx";
import { confirmDialog, Modal, toast, toastError } from "./feedback.jsx";
import { Loading } from "./ui.jsx";
import { t } from "./i18n.js";

const players = (e) => (e.min_players === e.max_players ? t(e.min_players > 1 ? "{n} joueurs" : "{n} joueur", { n: e.min_players }) : t("{min} à {max} joueurs", { min: e.min_players, max: e.max_players }));

export function ExerciseCard({ e, onEdit, onDelete }) {
  return (
    <div className="card exo">
      <div className="row" style={{ alignItems: "flex-start" }}>
        <div>
          <b>{e.name}</b>
          <div className="mut small-p">{players(e)} · {e.duration_min} min · {e.mine ? t("mon exercice") : t("proposé par l'appli")}</div>
        </div>
        {e.mine && onEdit && (
          <div className="row" style={{ gap: 6 }}>
            <button className="small sec iconbtn" aria-label={t("Modifier {name}", { name: e.name })} onClick={() => onEdit(e)}><Icon name="edit" size={14} /></button>
            <button className="small sec iconbtn danger" aria-label={t("Supprimer {name}", { name: e.name })} onClick={() => onDelete(e)}><Icon name="trash" size={14} /></button>
          </div>
        )}
      </div>
      <div className="chips" style={{ margin: "6px 0" }}>{e.themes.map((th) => <span key={th} className="theme">{th}</span>)}</div>
      {e.description && <div className="exo-desc">{e.description}</div>}
    </div>
  );
}

function ExerciseForm({ exo, themes, onDone, onClose }) {
  const [f, setF] = useState(exo ?? { name: "", description: "", themes: [], min_players: 1, max_players: 4, duration_min: 15 });
  const [err, setErr] = useState("");
  const toggle = (th) => setF({ ...f, themes: f.themes.includes(th) ? f.themes.filter((x) => x !== th) : [...f.themes, th] });
  async function save(e) {
    e.preventDefault();
    if (!f.themes.length) return setErr(t("Choisissez au moins un thème."));
    try {
      await api(exo ? `/exercises/${exo.id}` : "/exercises", { method: exo ? "PUT" : "POST", body: f });
      toast(exo ? t("Exercice modifié") : t("Exercice ajouté à votre bibliothèque"));
      onDone();
    } catch (x) {
      setErr(x.message);
    }
  }
  return (
    <Modal onClose={onClose} label={exo ? t("Modifier l'exercice") : t("Nouvel exercice")}>
      <form onSubmit={save}>
        <b className="sheet-title">{exo ? t("Modifier l'exercice") : t("Nouvel exercice")}</b>
        <label className="field"><span className="mut">{t("Nom")}</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
        <label className="field"><span className="mut">{t("Déroulement")}</span><textarea className="msg" rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder={t("Placement, consignes, comptage des points…")} /></label>
        <div className="field"><span className="mut">{t("Thèmes travaillés")}</span>
          <div className="chips">{themes.map((th) => <button type="button" key={th} className={"chip small" + (f.themes.includes(th) ? " on" : "")} aria-pressed={f.themes.includes(th)} onClick={() => toggle(th)}>{th}</button>)}</div>
        </div>
        <div className="grid">
          <label className="field"><span className="mut">{t("Joueurs min.")}</span><select value={f.min_players} onChange={(e) => setF({ ...f, min_players: +e.target.value, max_players: Math.max(+e.target.value, f.max_players) })}>{[1, 2, 3, 4].map((n) => <option key={n}>{n}</option>)}</select></label>
          <label className="field"><span className="mut">{t("Joueurs max.")}</span><select value={f.max_players} onChange={(e) => setF({ ...f, max_players: +e.target.value })}>{[1, 2, 3, 4].filter((n) => n >= f.min_players).map((n) => <option key={n}>{n}</option>)}</select></label>
        </div>
        <label className="field"><span className="mut">{t("Durée conseillée")}</span><select value={f.duration_min} onChange={(e) => setF({ ...f, duration_min: +e.target.value })}>{[5, 10, 15, 20, 25, 30].map((m) => <option key={m} value={m}>{m} min</option>)}</select></label>
        {err && <div className="err" role="alert">{err}</div>}
        <div className="actions"><button type="button" className="sec" onClick={onClose}>{t("Annuler")}</button><button>{t("Enregistrer")}</button></div>
      </form>
    </Modal>
  );
}

export default function Exercises({ onBack }) {
  const [list, setList] = useState(() => peek("/exercises") ?? null); // dernier passage affiché tout de suite
  const [themes, setThemes] = useState(() => peek("/exercise-themes") ?? { work: [], all: [] });
  const [theme, setTheme] = useState("all");
  const [onlyMine, setOnlyMine] = useState(false);
  const [q, setQ] = useState("");
  const [form, setForm] = useState(null); // null, "new" ou l'exercice modifié
  const load = () => api("/exercises").then(setList).catch(toastError);
  useEffect(() => { load(); api("/exercise-themes").then(setThemes); }, []);
  const remove = async (e) => {
    if (!(await confirmDialog({ title: t("Supprimer « {name} » ?", { name: e.name }), confirm: t("Supprimer"), danger: true }))) return;
    api(`/exercises/${e.id}`, { method: "DELETE" }).then(() => { toast(t("Exercice supprimé")); load(); }).catch(toastError);
  };
  const shown = (list ?? []).filter((e) => (theme === "all" || e.themes.includes(theme)) && (!onlyMine || e.mine) && (e.name + " " + e.description).toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <button className="small sec" onClick={onBack}><Icon name="chevL" size={15} /> {t("Retour")}</button>
      <h1 style={{ marginTop: 10 }}>{t("Exercices")}</h1>
      <p className="mut" style={{ marginTop: -6 }}>{t("Les idées proposées par l'appli et les vôtres. Elles servent à dessiner vos séances.")}</p>
      <div className="searchbox"><Icon name="search" size={18} /><input placeholder={t("Rechercher un exercice…")} aria-label={t("Rechercher un exercice")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="chips" style={{ marginBottom: 10 }}>
        <button className={"chip small" + (onlyMine ? " on" : "")} aria-pressed={onlyMine} onClick={() => setOnlyMine(!onlyMine)}><Icon name="user" size={13} /> {t("Mes exercices")}</button>
        <span className="vsep" />
        <button className={"chip small" + (theme === "all" ? " on" : "")} onClick={() => setTheme("all")}>{t("Tous")}</button>
        {themes.all.map((th) => <button key={th} className={"chip small" + (theme === th ? " on" : "")} onClick={() => setTheme(th)}>{th}</button>)}
      </div>
      {list === null && <Loading rows={3} />}
      {shown.map((e) => <ExerciseCard key={e.id} e={e} onEdit={setForm} onDelete={remove} />)}
      {list && !shown.length && <div className="card empty"><Icon name="search" size={26} /><b>{t("Aucun exercice")}</b><div>{t("Ajoutez le vôtre avec le bouton « Exercice ».")}</div></div>}
      <button className="fab" onClick={() => setForm("new")}><Icon name="plus" size={18} /> {t("Exercice")}</button>
      {form && <ExerciseForm exo={form === "new" ? null : form} themes={themes.all} onClose={() => setForm(null)} onDone={() => { setForm(null); load(); }} />}
    </>
  );
}
