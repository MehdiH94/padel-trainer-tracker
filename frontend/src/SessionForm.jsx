import { useEffect, useState } from "react";
import { api, hhmm, tnd } from "./api.js";
import Icon from "./Icon.jsx";
import { t, isEn } from "./i18n.js";
import { confirmDialog } from "./feedback.jsx";
import { Avatar, CATEGORIES, CategoryBadge, catLabel, catOption, DateSelect, dinars, KIND, levelClashes, MoneyInput, OFFS, TimeSelect } from "./ui.jsx";

// Choix des joueurs: liste déroulante avec recherche, niveau de chacun; les joueurs choisis restent affichés au-dessus
function PlayerPicker({ players, chosen, max, onToggle }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const picked = chosen.map((id) => players.find((p) => p.id === id)).filter(Boolean);
  const list = players.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
  const full = chosen.length >= max;
  return (
    <div className="picker">
      {picked.map((p) => (
        <div className="picked" key={p.id}>
          <Avatar name={p.name} size={28} /><span className="picked-name">{p.name}</span><CategoryBadge category={p.category} gender={p.gender} />
          <button type="button" className="small sec iconbtn" aria-label={t("Retirer {name}", { name: p.name })} onClick={() => onToggle(p.id)}><Icon name="x" size={14} /></button>
        </div>
      ))}
      {!players.length ? <span className="mut">{t("Ajoutez d'abord des joueurs.")}</span> : (!full || max === 1) && (
        <button type="button" className="sec picker-open" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="userPlus" size={16} /> {max === 1 && picked.length ? t("Changer de joueur") : t("Ajouter un joueur")} <Icon name={open ? "chevD" : "chevR"} size={15} />
        </button>
      )}
      {open && (
        <div className="picker-list">
          <div className="searchbox" style={{ margin: "0 0 6px" }}><Icon name="search" size={16} /><input autoFocus placeholder={t("Rechercher…")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
          {list.map((p) => {
            const on = chosen.includes(p.id);
            return (
              <button type="button" key={p.id} className={"picker-row" + (on ? " on" : "")} disabled={!on && full && max > 1}
                onClick={() => { onToggle(p.id); setOpen(false); setQ(""); }}>
                <Avatar name={p.name} size={26} /><span className="picked-name">{p.name}</span>
                <CategoryBadge category={p.category} gender={p.gender} />{on && <Icon name="check" size={15} />}
              </button>
            );
          })}
          {!list.length && <div className="mut small-p">{t("Aucun joueur trouvé.")}</div>}
        </div>
      )}
    </div>
  );
}

const DURATIONS = [60, 90]; // une séance du coach dure 1 h ou 1 h 30

// Champ: un <label> pour un seul contrôle (menu, saisie); « group » pour une rangée de boutons
// (un <label> activerait son premier bouton quand on touche l'intitulé)
function Field({ label, children, group }) {
  const Tag = group ? "div" : "label";
  return (
    <Tag className="field" {...(group && { role: "group", "aria-label": label })}>
      <span className="mut">{label}</span>
      {children}
    </Tag>
  );
}

export default function SessionForm({ players, onDone, initial }) {
  const today = new Date().toLocaleDateString("fr-CA", { timeZone: "Africa/Tunis" });
  const [f, setF] = useState({
    date: today, time: "18:00", duration_min: 60, kind: "individuel", club_id: "", court_booked: true, court: "", court_cost: 0,
    discount_millimes: 0, repeat: false, repeat_weeks: 4, player_ids: [], open: false, level: "",
    // confirm = le coach inscrit ses joueurs, la séance est confirmée sans leur réponse;
    // invite = il prévient certains joueurs (e-mail + appli) et attend leurs réponses
    mode: "confirm", invite_ids: [], invite_message: "",
    ...(initial ?? {}), // « Créer une séance sur ce terrain » (calendrier): date, heure, club et terrain déjà choisis
  });
  // Un de mes terrains réservés couvre-t-il ce créneau ? (au club choisi, ou ailleurs: proposer ce club)
  const [cover, setCover] = useState(null);
  // Un coach n'a qu'un terrain à la fois: si un de ses terrains libres couvre l'horaire, la séance a lieu là-bas
  useEffect(() => {
    if (cover && !cover.here && cover.elsewhere?.length) setF((x) => ({ ...x, club_id: String(cover.elsewhere[0].club_id) }));
  }, [cover]);
  useEffect(() => {
    const tm = setTimeout(() => {
      const q = new URLSearchParams({ start: `${f.date}T${f.time}:00+01:00`, duration_min: f.duration_min, ...(f.club_id && { club_id: f.club_id }) });
      api(`/court-bookings/cover?${q}`).then(setCover).catch(() => setCover(null));
    }, 250);
    return () => clearTimeout(tm);
  }, [f.date, f.time, f.duration_min, f.club_id]);
  const h = (iso) => (isEn ? hhmm(iso) : hhmm(iso).replace(":", " h "));
  const span = (cb) => `${h(cb.start)} – ${h(new Date(new Date(cb.start.endsWith("Z") || /[+-]\d\d:\d\d$/.test(cb.start) ? cb.start : cb.start + "Z").getTime() + cb.duration_min * 60000).toISOString())}`;
  const [err, setErr] = useState("");
  const [clubs, setClubs] = useState([]);
  const [prefs, setPrefs] = useState(null); // réglages du coach: prix et durée de chaque formule
  useEffect(() => {
    // un seul club: choisi d'office (le menu apparaît quand le coach a plusieurs clubs)
    api("/clubs").then((cs) => { setClubs(cs); if (cs.length === 1) setF((x) => ({ ...x, club_id: x.club_id || String(cs[0].id) })); });
    api("/booking/settings").then((st) => { setPrefs(st); setF((x) => ({ ...x, duration_min: x.duration_min || 60 })); }).catch(() => {});
  }, []);
  const DUR = { individuel: 60, duo: 90, groupe: 90 }; // durée proposée par défaut (le coach choisit librement)
  // prix par joueur fixé dans Réglages › Formules pour cette formule et cette durée, tel quel (pas de prorata)
  const base = prefs?.price_grid?.[f.kind]?.[String(f.duration_min)] ?? null;
  const price = Math.max((base ?? 0) - f.discount_millimes, 0); // réduction en dinars par joueur
  const durLabel = (d) => (d === 90 ? t("1 h 30") : t("1 h"));
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const max = KIND[f.kind].cap;
  const club = clubs.find((c) => c.id === +f.club_id);

  function setKind(kind) {
    setF({ ...f, kind, player_ids: f.player_ids.slice(0, KIND[kind].cap), open: kind !== "individuel",
      duration_min: DUR[kind] }); // durée proposée, modifiable
  }
  const toggleInvite = (id) => setF({ ...f, invite_ids: f.invite_ids.includes(id) ? f.invite_ids.filter((x) => x !== id) : [...f.invite_ids, id] });
  function togglePlayer(id) {
    if (max === 1) return setF({ ...f, player_ids: [id] });
    if (f.player_ids.includes(id)) return setF({ ...f, player_ids: f.player_ids.filter((x) => x !== id) });
    if (f.player_ids.length >= max) return;
    setF({ ...f, player_ids: [...f.player_ids, id] });
  }

  // Le coach mélange les niveaux comme il veut, mais il est prévenu si la règle des niveaux n'est pas respectée
  const inviting = f.mode === "invite";
  const chosenPlayers = (inviting ? f.invite_ids : f.player_ids).map((id) => players.find((p) => p.id === id)).filter(Boolean);
  const clashes = levelClashes(chosenPlayers);
  const clashText = clashes.map(([a, b]) => `${a.name.split(" ")[0]} (${catLabel(a.category)}${a.gender === "F" ? ", " + t("dame") : ""}) ${t("et")} ${b.name.split(" ")[0]} (${catLabel(b.category)}${b.gender === "F" ? ", " + t("dame") : ""})`).join(" ; ");

  async function submit(e) {
    e.preventDefault();
    if (clashes.length && !(await confirmDialog({
      title: t("Niveaux à mélanger ?"),
      message: t("Attention, ces joueurs ont des niveaux qui ne sont pas censés se mélanger : {list}. Êtes-vous sûr de vouloir créer la séance ?", { list: clashText }),
      confirm: t("Créer quand même"), cancel: t("Revoir les joueurs"),
    }))) return;
    try {
      const created = await api("/sessions", {
        method: "POST",
        body: {
          start: `${f.date}T${f.time}:00+01:00`, // Tunisie: UTC+1 toute l'année
          duration_min: f.duration_min, kind: f.kind, club_id: f.club_id ? +f.club_id : null, court_booked: !!f.club_id && f.court_booked,
          court_cost_millimes: f.club_id && f.court_booked && !cover?.here ? +f.court_cost || 0 : 0, // terrain réservé: prix payé au club
          court: f.court, level: f.open ? f.level : "", open: inviting || (f.open && f.kind !== "individuel"),
          discount_millimes: +f.discount_millimes, // le prix vient des réglages (par joueur), moins la réduction
          repeat_weeks: f.repeat && !inviting ? +f.repeat_weeks : 1, player_ids: inviting ? [] : f.player_ids,
          invite_ids: inviting ? f.invite_ids : [], invite_message: inviting ? f.invite_message : "",
        },
      });
      onDone(created[0]); // première séance créée (la suite si elle se répète)
    } catch (x) {
      setErr(x.message);
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h3 style={{ margin: "0 0 10px" }}>{t("Nouvelle séance")}</h3>

      <Field label={t("Type de séance")} group>
        <div className="seg">
          {Object.entries(KIND).map(([k, v]) => (
            <button type="button" key={k} className={f.kind === k ? "on" : ""} onClick={() => setKind(k)}>{v.label}</button>
          ))}
        </div>
      </Field>

      <div className="grid">
        <Field label={t("Date")}><DateSelect label={t("Date")} value={f.date} from={-60} to={180} onChange={(v) => setF({ ...f, date: v })} /></Field>
        <Field label={t("Heure de début")}><TimeSelect label={t("Heure de début")} value={f.time} onChange={(v) => setF({ ...f, time: v })} /></Field>
      </div>

      <Field label={t("Durée")} group>
        <div className="seg">
          {DURATIONS.map((d) => (
            <button type="button" key={d} className={f.duration_min === d ? "on" : ""} onClick={() => setF({ ...f, duration_min: d })}>
              {d >= 60 ? `${Math.floor(d / 60)}h${d % 60 ? String(d % 60).padStart(2, "0") : ""}` : `${d} min`}
            </button>
          ))}
        </div>
      </Field>

      {clubs.length === 1 ? (
        <div className="field"><span className="mut">{t("Club")}</span><div className="onlyclub"><Icon name="pin" size={15} /> {clubs[0].name}</div></div>
      ) : (
        <Field label={t("Club")}>
          <select value={f.club_id} onChange={set("club_id")}>
            <option value="">{t("Aucun club")}</option>
            {clubs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
      )}
      {cover?.here && (
        <div className="note ok" style={{ margin: "-4px 0 10px" }}>
          <Icon name="checkCircle" size={14} /> <b>{t("La séance aura lieu sur votre terrain libre")}</b> ({cover.here.club_name}{cover.here.court_label && ` · ${cover.here.court_label}`}, {span(cover.here)}). {t("La séance l'utilisera, aucun SMS au club.")}
        </div>
      )}
      {cover?.busy && (
        <div className="note ko" role="alert" style={{ margin: "-4px 0 10px" }}><Icon name="alert" size={14} /> {cover.busy}</div>
      )}
      {f.club_id && !cover?.here && !cover?.busy && !cover?.elsewhere?.length && (
        <>
          <div className="note warn" style={{ margin: "-4px 0 8px" }}><Icon name="alert" size={14} /> {t("Aucun de vos terrains réservés ne couvre ce créneau dans ce club.")}</div>
          <Field label={t("Terrain")} group>
            <div className="seg">
              <button type="button" className={f.court_booked ? "on" : ""} aria-pressed={f.court_booked} onClick={() => setF({ ...f, court_booked: true })}>{t("Réservé, je le confirme")}</button>
              <button type="button" className={!f.court_booked ? "on" : ""} aria-pressed={!f.court_booked} onClick={() => setF({ ...f, court_booked: false })}>{t("Le demander au club")}</button>
            </div>
          </Field>
          {f.court_booked && (
            <div className="grid">
              <Field label={t("Terrain (facultatif)")}><input placeholder={t("ex. Terrain 2")} value={f.court} onChange={set("court")} /></Field>
              <Field label={t("Prix payé au club") + (f.repeat ? " " + t("(chaque fois)") : "")}>
                <span className="inputunit"><MoneyInput label={t("Prix payé au club")} value={f.court_cost} onChange={(v) => setF({ ...f, court_cost: v })} /><em>TND</em></span>
              </Field>
            </div>
          )}
          {f.court_booked && <div className="mut small-p" style={{ margin: "-4px 0 10px" }}>{t("Le prix du terrain est déduit de vos revenus dans Finance.")}</div>}
          {!f.court_booked && <div className="mut" style={{ margin: "-4px 0 10px" }}><Icon name="send" size={13} /> {t("Un SMS de réservation sera envoyé au club")}{club?.phone ? "" : " " + t("(ce club n'a pas de numéro : ajoutez-le dans Terrains)")}.</div>}
        </>
      )}

      <Field label={t("Joueurs")} group>
        <div className="seg">
          <button type="button" className={!inviting ? "on" : ""} aria-pressed={!inviting} onClick={() => setF({ ...f, mode: "confirm" })}>{t("Je les inscris")}</button>
          <button type="button" className={inviting ? "on" : ""} aria-pressed={inviting} onClick={() => setF({ ...f, mode: "invite", repeat: false })}>{t("Je préviens des joueurs")}</button>
        </div>
      </Field>
      <div className="mut small-p" style={{ margin: "-4px 0 8px" }}>
        {inviting
          ? t("Les joueurs choisis reçoivent un e-mail et une proposition dans l'application. La séance indique qui n'a pas encore répondu ; elle se remplit à mesure qu'ils acceptent.")
          : t("La séance est confirmée tout de suite : vos joueurs n'ont rien à accepter.")}
      </div>
      {/* pas de <label> ici: il contient plusieurs boutons */}
      {inviting ? (
        <div className="field">
          <span className="mut">{t("Joueurs à prévenir ({n})", { n: f.invite_ids.length })}</span>
          <PlayerPicker players={players} chosen={f.invite_ids} max={players.length || 1} onToggle={toggleInvite} />
          {f.invite_ids.length > max && <small className="mut">{t(max > 1 ? "{n} places : les premiers qui acceptent sont pris." : "{n} place : les premiers qui acceptent sont pris.", { n: max })}</small>}
        </div>
      ) : (
        <div className="field">
          <span className="mut">{t("Joueurs ({n}/{max})", { n: f.player_ids.length, max })}</span>
          <PlayerPicker players={players} chosen={f.player_ids} max={max} onToggle={togglePlayer} />
        </div>
      )}
      {inviting && (
        <label className="field"><span className="mut">{t("Message (facultatif)")}</span>
          <textarea className="msg" rows={3} placeholder={t("ex. Séance spéciale volée, qui est partant ?")} value={f.invite_message} onChange={set("invite_message")} />
        </label>
      )}
      {clashes.length > 0 && (
        <div className="note warn" style={{ margin: "-4px 0 10px" }}>
          <Icon name="alert" size={14} /> {t("Niveaux qui ne sont pas censés se mélanger : {list}. Vous pouvez quand même créer la séance.", { list: clashText })}
        </div>
      )}

      {f.kind !== "individuel" && !inviting && (
        <>
          <label className="check">
            <input type="checkbox" checked={f.open} onChange={(e) => setF({ ...f, open: e.target.checked })} />
            {t("Ouvrir les places libres aux autres joueurs")}
          </label>
          {f.open && (
            <Field label={t("Niveau visé")}>
              <select value={f.level} onChange={set("level")}>
                <option value="">{t("Tous niveaux")}</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{catOption(c)}</option>)}
              </select>
            </Field>
          )}
        </>
      )}

      <div className="pricebox">
        <div className="row">
          <span className="mut">{t("Prix par joueur")}</span>
          <b>{!prefs ? "…" : base === null ? "—" : tnd(price)}{f.discount_millimes > 0 && <s className="mut small-p" style={{ marginLeft: 6 }}>{tnd(base)}</s>}</b>
        </div>
        <div className="mut small-p">{t("D'après vos réglages ({kind}, {dur}). Pour le changer : Réglages › Formules.", { kind: KIND[f.kind].label.toLowerCase(), dur: durLabel(f.duration_min) })}</div>
        {prefs && base === null && <div className="err small-p">{t("Vous n'avez pas encore fixé le prix {kind} en {dur} : Réglages › Formules.", { kind: KIND[f.kind].label.toLowerCase(), dur: durLabel(f.duration_min) })}</div>}
        <Field label={t("Réduction (facultatif)")}>
          <select value={f.discount_millimes} onChange={(e) => setF({ ...f, discount_millimes: +e.target.value })}>
            <option value={0}>{t("Aucune réduction")}</option>
            {OFFS.filter((v) => !base || base - v >= 20000).map((v) => <option key={v} value={v}>−{dinars(v)} {t("par joueur")}</option>)}
          </select>
        </Field>
      </div>

      {!inviting && <label className="check">
        <input type="checkbox" checked={f.repeat} onChange={(e) => setF({ ...f, repeat: e.target.checked })} />
        {t("Répéter chaque semaine")}
      </label>}
      {f.repeat && !inviting && <Field label={t("Nombre de semaines")}><input type="number" min="2" max="52" value={f.repeat_weeks} onChange={set("repeat_weeks")} /></Field>}

      {err && <div className="err">{err}</div>}
      <button style={{ width: "100%" }} disabled={(!!cover?.busy && !!f.club_id) || (prefs && base === null) || (inviting && !f.invite_ids.length)}>
        {inviting ? t(f.invite_ids.length > 1 ? "Créer la séance et prévenir {n} joueurs" : "Créer la séance et prévenir {n} joueur", { n: f.invite_ids.length || "" }).replace("  ", " ") : t("Enregistrer la séance")}
      </button>
    </form>
  );
}
