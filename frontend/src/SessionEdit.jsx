// « Modifier » une séance à venir, même complète et confirmée: formule, jour et heure, club et terrain, joueurs.
// Le serveur s'occupe du terrain (libéré, ou annulé auprès du club) et prévient les joueurs concernés.
import { useEffect, useState } from "react";
import { api, peek, toDate } from "./api.js";
import Icon from "./Icon.jsx";
import { t } from "./i18n.js";
import { Modal, toast, toastError } from "./feedback.jsx";
import { Avatar, CategoryBadge, DateSelect, KIND, TimeSelect } from "./ui.jsx";

const TZ = "Africa/Tunis";
const norm = (x) => x.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export default function SessionEdit({ s, onClose, onDone }) {
  const d0 = toDate(s.start);
  const date0 = d0.toLocaleDateString("fr-CA", { timeZone: TZ });
  const time0 = d0.toLocaleTimeString("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  const [f, setF] = useState({ date: date0, time: time0, club_id: s.club_id ? String(s.club_id) : "", court: s.court || "", court_booked: true });
  const [ids, setIds] = useState(s.player_ids);
  const [kind, setKind] = useState(s.kind);
  const [minutes, setMinutes] = useState(s.duration_min);
  const [players, setPlayers] = useState(() => peek("/players") ?? null);
  const [clubs, setClubs] = useState([]);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    api("/players").then(setPlayers).catch(toastError);
    api("/clubs").then(setClubs).catch(() => {});
  }, []);
  const byId = Object.fromEntries((players ?? []).map((p) => [p.id, p]));
  const placeChanged = f.date !== date0 || f.time !== time0 || f.club_id !== (s.club_id ? String(s.club_id) : "") || minutes !== s.duration_min;
  const max = kind === s.kind ? s.max_players : KIND[kind].cap;
  const full = ids.length >= max;
  const over = ids.length > max;
  const list = (players ?? []).filter((p) => !ids.includes(p.id) && norm(`${p.name} ${p.phone ?? ""}`).includes(norm(q)));
  const removed = s.player_ids.filter((i) => !ids.includes(i)).length;
  const added = ids.filter((i) => !s.player_ids.includes(i)).length;
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api(`/sessions/${s.id}/edit`, { method: "POST", body: {
        start: `${f.date}T${f.time}:00+01:00`, club_id: f.club_id ? +f.club_id : null, court: f.court, court_booked: f.court_booked, player_ids: ids, kind, duration_min: minutes,
      } });
      toast(t("Séance modifiée, les joueurs sont prévenus"));
      onDone();
    } catch (x) {
      setErr(x.message);
      setBusy(false);
    }
  }
  return (
    <Modal onClose={onClose} label={t("Modifier la séance")}>
      <form onSubmit={save}>
        <b className="sheet-title">{t("Modifier la séance")}</b>
        <div className="field" role="group" aria-label={t("Type de séance")}>
          <span className="mut">{t("Type de séance")}</span>
          <div className="seg">
            {Object.entries(KIND).map(([k, v]) => (
              <button type="button" key={k} className={kind === k ? "on" : ""} aria-pressed={kind === k} onClick={() => setKind(k)}>{v.label}<span className="seg-sub">{v.short}</span></button>
            ))}
          </div>
          {(kind !== s.kind || minutes !== s.duration_min) && <span className="mut small-p">{t("Le prix suit celui de cette formule dans vos Réglages (la réduction de la séance est gardée).")}</span>}
        </div>
        <div className="field" role="group" aria-label={t("Durée")}>
          <span className="mut">{t("Durée")}</span>
          <div className="seg">
            {[[60, t("1 h")], [90, t("1 h 30")]].map(([m, l]) => (
              <button type="button" key={m} className={minutes === m ? "on" : ""} aria-pressed={minutes === m} onClick={() => setMinutes(m)}>{l}</button>
            ))}
          </div>
        </div>
        <div className="grid">
          <label className="field"><span className="mut">{t("Date")}</span><DateSelect label={t("Date")} value={f.date} from={0} to={180} onChange={(v) => setF({ ...f, date: v })} /></label>
          <label className="field"><span className="mut">{t("Heure de début")}</span><TimeSelect label={t("Heure de début")} value={f.time} onChange={(v) => setF({ ...f, time: v })} /></label>
        </div>
        <div className="grid">
          <label className="field"><span className="mut">{t("Club")}</span>
            <select value={f.club_id} onChange={(e) => setF({ ...f, club_id: e.target.value })}>
              <option value="">{t("Aucun club")}</option>
              {clubs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="field"><span className="mut">{t("Terrain (facultatif)")}</span><input placeholder={t("ex. Terrain 2")} value={f.court} onChange={(e) => setF({ ...f, court: e.target.value })} /></label>
        </div>
        {placeChanged && f.club_id && (
          <div className="field" role="group" aria-label={t("Terrain")}>
            <span className="mut">{t("Le terrain à cette heure-là")}</span>
            <div className="seg">
              <button type="button" className={f.court_booked ? "on" : ""} aria-pressed={f.court_booked} onClick={() => setF({ ...f, court_booked: true })}>{t("Réservé, je le confirme")}</button>
              <button type="button" className={!f.court_booked ? "on" : ""} aria-pressed={!f.court_booked} onClick={() => setF({ ...f, court_booked: false })}>{t("Le demander au club")}</button>
            </div>
            <span className="mut small-p">{t("« Réservé » : votre terrain suit la séance (heure, durée). « Le demander au club » : un SMS part au club et l'ancienne demande est annulée. Si un de vos terrains libres couvre le nouveau créneau, la séance l'utilise.")}</span>
          </div>
        )}
        <div className="field">
          <span className="mut">{t("Joueurs")} ({ids.length}/{max})</span>
          <div className="edit-players">
            {ids.map((id) => (
              <div key={id} className="picker-row">
                <Avatar name={byId[id]?.name ?? "?"} size={28} /><span className="picked-name">{byId[id]?.name ?? "…"}</span>
                {byId[id] && <CategoryBadge category={byId[id].category} gender={byId[id].gender} />}
                <button type="button" className="iconbtn sec small" aria-label={t("Retirer {name}", { name: byId[id]?.name ?? "" })} title={t("Retirer")} onClick={() => setIds(ids.filter((x) => x !== id))}><Icon name="x" size={15} /></button>
              </div>
            ))}
            {!ids.length && <p className="mut small-p">{t("Aucun joueur")}</p>}
          </div>
          {!full && !adding && <button type="button" className="small sec" style={{ marginTop: 6 }} onClick={() => setAdding(true)}><Icon name="userPlus" size={15} /> {t("Ajouter un joueur")}</button>}
          {!full && adding && (
            <>
              <div className="searchbox" style={{ marginTop: 6 }}><Icon name="search" size={16} /><input autoFocus placeholder={t("Nom ou téléphone…")} aria-label={t("Rechercher un joueur")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
              <div className="searchlist direct-list">
                {list.map((p) => (
                  <button type="button" key={p.id} className="picker-row" onClick={() => { setIds([...ids, p.id]); setQ(""); setAdding(false); }}>
                    <Avatar name={p.name} size={28} /><span className="picked-name">{p.name}</span><CategoryBadge category={p.category} gender={p.gender} />
                  </button>
                ))}
                {players && !list.length && <p className="mut center">{t("Aucun joueur trouvé.")}</p>}
              </div>
            </>
          )}
        </div>
        {over && <div className="note warn"><Icon name="alert" size={14} /> {t(max > 1 ? "Cette formule accepte {n} joueurs : retirez-en {k}." : "Cette formule accepte {n} joueur : retirez-en {k}.", { n: max, k: ids.length - max })}</div>}
        {(kind !== s.kind || placeChanged || removed > 0 || added > 0) && <p className="mut small-p"><Icon name="send" size={13} /> {t("Les joueurs concernés sont prévenus (appli, téléphone et e-mail).")}</p>}
        {err && <div className="err" role="alert">{err}</div>}
        <div className="actions">
          <button type="button" className="sec" onClick={onClose}>{t("Annuler")}</button>
          <button disabled={busy || over}><Icon name="check" size={15} /> {t(busy ? "Enregistrement…" : "Enregistrer")}</button>
        </div>
      </form>
    </Modal>
  );
}
