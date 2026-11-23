// Le coach inscrit lui-même des joueurs dans sa séance: n'importe lequel de ses joueurs, quel que soit son niveau,
// sans proposition à accepter (ils se sont mis d'accord ailleurs); il est simplement prévenu. « Compléter la séance »
// (prévenir des joueurs de niveau compatible) reste à côté.
import { useEffect, useState } from "react";
import { api, peek } from "./api.js";
import Icon from "./Icon.jsx";
import { t } from "./i18n.js";
import { Modal, toast, toastError } from "./feedback.jsx";
import { Avatar, CategoryBadge } from "./ui.jsx";

const norm = (x) => x.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export default function DirectAdd({ s, onClose, onDone }) {
  const [players, setPlayers] = useState(() => peek("/players") ?? null);
  const [q, setQ] = useState("");
  const [chosen, setChosen] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api("/players").then(setPlayers).catch(toastError); }, []);
  const free = s.max_players - s.player_ids.length;
  const list = (players ?? []).filter((p) => !s.player_ids.includes(p.id) && norm(`${p.name} ${p.phone ?? ""}`).includes(norm(q)));
  const toggle = (id) => setChosen(chosen.includes(id) ? chosen.filter((x) => x !== id) : chosen.length < free ? [...chosen, id] : chosen);
  async function save() {
    setBusy(true);
    let done = 0;
    for (const id of chosen) {
      try { await api(`/sessions/${s.id}/players`, { method: "POST", body: { player_id: id } }); done++; } catch (x) { toastError(x); break; }
    }
    if (done) toast(done > 1 ? t("{n} joueurs inscrits et prévenus", { n: done }) : t("Joueur inscrit et prévenu"));
    setBusy(false);
    onDone();
  }
  return (
    <Modal onClose={onClose} label={t("Inscrire des joueurs")}>
      <b className="sheet-title">{t("Inscrire des joueurs")}</b>
      <p className="mut small-p" style={{ margin: "0 0 8px" }}>{t("N'importe lequel de vos joueurs, quel que soit son niveau. Il est inscrit tout de suite et prévenu (appli et e-mail).")} {t(free > 1 ? "{n} places libres" : "{n} place libre", { n: free })}.</p>
      <div className="searchbox"><Icon name="search" size={16} /><input autoFocus placeholder={t("Nom ou téléphone…")} aria-label={t("Rechercher un joueur")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="searchlist direct-list">
        {players === null && <div className="skel" style={{ height: 44 }} />}
        {list.map((p) => {
          const on = chosen.includes(p.id);
          return (
            <button type="button" key={p.id} className={"picker-row" + (on ? " on" : "")} aria-pressed={on} disabled={!on && chosen.length >= free} onClick={() => toggle(p.id)}>
              <Avatar name={p.name} size={28} /><span className="picked-name">{p.name}</span><CategoryBadge category={p.category} gender={p.gender} />
              {on && <Icon name="check" size={15} />}
            </button>
          );
        })}
        {players && !list.length && <p className="mut center">{t("Aucun joueur trouvé.")}</p>}
      </div>
      <div className="actions">
        <button type="button" className="sec" onClick={onClose}>{t("Annuler")}</button>
        <button disabled={!chosen.length || busy} onClick={save}><Icon name="userPlus" size={15} /> {t("Inscrire")}{chosen.length ? ` (${chosen.length})` : ""}</button>
      </div>
    </Modal>
  );
}
