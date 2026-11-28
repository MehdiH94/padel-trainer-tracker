import { useEffect, useState } from "react";
import { api, dayLabel, hhmm, peek, tnd, toDate, useLive } from "./api.js";
import Icon from "./Icon.jsx";
import { confirmDialog, toast, toastError } from "./feedback.jsx";
import InvitePlayers from "./InvitePlayers.jsx";
import { Avatar, CategoryBadge, ContactLinks, DateSelect, KIND, Loading, PlayerTag, TimeSelect } from "./ui.jsx";
import { LOCALE, t } from "./i18n.js";

const dur = (m) => (m % 60 ? `${Math.floor(m / 60) ? Math.floor(m / 60) + " h " : ""}${m % 60}` : `${m / 60} h`);
const wishText = (w) => (w ?? []).map((x) => `${KIND[x.kind].label} ${x.minutes.map(dur).join(` ${t("ou")} `)}`).join(" · ");
const hm = (iso, min) => `${hhmm(iso)} – ${hhmm(new Date(toDate(iso).getTime() + min * 60000).toISOString())}`;

function Head({ r }) {
  const k = KIND[r.kind];
  return (
    <>
      <div className="row">
        <div className="row g10">
          <Avatar name={r.name} size={42} />
          <div>
            <b>{r.name}</b>
            <div className="mut"><CategoryBadge category={r.category} gender={r.gender} />{r.new_player && <span className="new-player"><Icon name="sparkles" size={12} /> {t("Nouveau joueur")}</span>}</div>
          </div>
        </div>
        <span className="kind-pill" style={{ background: k.color + "1a", color: k.color }}><Icon name={k.icon} size={14} /> {k.label}</span>
      </div>
      <div className="when">
        <Icon name="calendar" size={16} /> <b className="cap1">{dayLabel(r.start)}</b>
        <span className="sep" /> <Icon name="clock" size={16} /> {hm(r.start, r.duration_min)}
        <span className="sep" /> <Icon name="wallet" size={16} /> {tnd(r.price_millimes ?? r.charged_millimes)}
        {r.price_millimes < r.base_millimes && <span className="promo-tag">−{Math.round(100 - (r.price_millimes * 100) / r.base_millimes)} %</span>}
        <span className="mut small-p">{r.charged_millimes ? t("débité des crédits") : t("payé après la séance")}</span>
      </div>
      {!r.join && (
        <div className="accepts" aria-label={t("Formules acceptées par le joueur")}>
          <span className="mut small-p">{t("Formules acceptées :")}</span>
          {Object.keys(KIND).map((k) => {
            const ok = r.accepted_kinds?.includes(k);
            const mins = r.wish?.find((x) => x.kind === k)?.minutes; // durées acceptées (1 h, 1 h 30 ou les deux)
            return <span key={k} className={"kind-pill" + (ok ? "" : " refused")} style={ok ? { background: KIND[k].color + "1a", color: KIND[k].color } : undefined}><Icon name={ok ? "check" : "x"} size={13} /> {KIND[k].label}{ok && mins ? ` · ${mins.map(dur).join(` ${t("ou")} `)}` : ""}</span>;
          })}
        </div>
      )}
      {!r.join && (
        <div className="limit-note">
          <Icon name="users" size={15} />
          <span>
            {r.max_players === 1 ? <><b>{t("Seul uniquement")}</b>{t(" : personne d'autre ne pourra rejoindre.")}</>
              : r.min_players === r.max_players ? <><b>{t("Exactement {n} joueurs", { n: r.max_players })}</b>{r.min_players > 1 && t(" : la séance attendra un partenaire avant d'être confirmée")}.</>
              : <><b>{t("De {min} à {max} joueurs", { min: r.min_players, max: r.max_players })}</b>{r.min_players > 1 ? t(" : confirmée dès {min} joueurs, ouverte aux autres jusqu'à {max}", { min: r.min_players, max: r.max_players }) : t(" : les places libres seront proposées jusqu'à {max}", { max: r.max_players })}.</>}
          </span>
        </div>
      )}
      {r.join && <div className="mut">{t("Rejoint une séance existante")}{r.partners.length ? ` ${t("avec {names}", { names: r.partners.join(", ") })}` : ""}</div>}
    </>
  );
}

// Comme une invitation de réunion: d'accord pour l'entraîner, mais pas à cette heure-là → autre horaire proposé.
// Le joueur est notifié (appli + e-mail) et accepte (séance acceptée d'office) ou refuse.
function ProposeTime({ r, onDone, onCancel }) {
  const day = toDate(r.start).toLocaleDateString("fr-CA", { timeZone: "Africa/Tunis" });
  const [f, setF] = useState({ day, time: hhmm(r.start), minutes: r.duration_min });
  const [err, setErr] = useState("");
  const send = () => api(`/booking/requests/${r.id}/propose`, { method: "POST", body: { start: `${f.day}T${f.time}:00+01:00`, duration_min: +f.minutes } })
    .then(onDone).catch((x) => setErr(x.message));
  return (
    <div className="propose-box">
      <b>{t("Proposer un autre horaire à {name}", { name: r.name.split(" ")[0] })}</b>
      <div className="grid">
        <label className="field"><span className="mut">{t("Jour")}</span><DateSelect label={t("Jour proposé")} value={f.day} onChange={(v) => setF({ ...f, day: v })} /></label>
        <label className="field"><span className="mut">{t("Heure")}</span><TimeSelect label={t("Heure proposée")} value={f.time} onChange={(v) => setF({ ...f, time: v })} /></label>
      </div>
      <label className="field"><span className="mut">{t("Durée")}</span>
        <select aria-label={t("Durée proposée")} value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })}>{[60, 90, 120].map((m) => <option key={m} value={m}>{m % 60 ? `${Math.floor(m / 60)} h 30` : `${m / 60} h`}</option>)}</select>
      </label>
      {err && <div className="err">{err}</div>}
      <div className="actions">
        <button onClick={send}><Icon name="send" size={15} /> {t("Envoyer la proposition")}</button>
        <button className="sec" onClick={onCancel}>{t("Annuler")}</button>
      </div>
      <div className="mut small-p">{t("{name} est prévenu dans l'appli et par e-mail : s'il accepte, la séance est acceptée à ce nouvel horaire.", { name: r.name.split(" ")[0] })}</div>
    </div>
  );
}

// Les joueurs acceptent 1 h et 1 h 30: le coach choisit (1 h 30 par défaut)
function Durations({ list, value, onChange }) {
  return (
    <div className="row g10 small-p" role="group" aria-label={t("Durée de la séance")} style={{ justifyContent: "flex-start", margin: "6px 0" }}>
      <span className="mut">{t("Durée (les joueurs acceptent les deux) :")}</span>
      {[...list].sort((a, b) => b - a).map((m) => <button key={m} type="button" className={"chip small" + (value === m ? " on" : "")} aria-pressed={value === m} onClick={() => onChange(m)}>{m === 90 ? "1 h 30" : `${m / 60} h`}</button>)}
    </div>
  );
}

function Pending({ r, clubs, reload }) {
  const [proposing, setProposing] = useState(false);
  const [clubId, setClubId] = useState(clubs.find((c) => c.phone)?.id ?? "");
  const [courtId, setCourtId] = useState(r.courts_available?.[0]?.id ?? "");
  const [err, setErr] = useState("");
  const act = (path, body) => api(`/booking/requests/${r.id}/${path}`, { method: "POST", body }).then(reload).catch((x) => setErr(x.message));
  const hasCourt = (r.courts_available ?? []).length > 0;
  const [mins, setMins] = useState(Math.max(...(r.durations?.length ? r.durations : [r.duration_min]))); // 1 h 30 par défaut
  const accept = (body) => act("accept", { ...body, ...(r.durations?.length > 1 && { minutes: mins }) });
  return (
    <div className="card req" data-id={r.id}>
      <Head r={r} />
      {r.group && <div className="mut small-p"><Icon name="users" size={13} /> {r.group.private ? t("Réservation en groupe organisée par {host}", { host: r.group.host }) : t("Demande groupée avec {host}", { host: r.group.host })}</div>}
      {r.join ? (
        <div className={"banner " + (r.court_state === "confirmee" || r.court_state === null ? "ok" : "warn")}>
          <Icon name={r.court_state === "confirmee" || r.court_state === null ? "checkCircle" : "clock"} size={18} />
          <span>{r.court_state === "confirmee" ? t("Terrain déjà confirmé ({club})", { club: r.club }) : r.court_state === null ? t("Séance déjà organisée") : t("Terrain de cette séance en attente de confirmation")}</span>
        </div>
      ) : hasCourt ? (
        <div className="banner ok">
          <Icon name="checkCircle" size={18} />
          <div style={{ flex: 1 }}>
            <b>{t("Terrain disponible")}</b>
            {r.courts_available.length > 1 ? (
              <select value={courtId} onChange={(e) => setCourtId(+e.target.value)}>
                {r.courts_available.map((c) => <option key={c.id} value={c.id}>{c.club_name} {c.court_label && `· ${c.court_label}`} · {hm(c.start, c.duration_min)}</option>)}
              </select>
            ) : <div>{r.courts_available[0].club_name}{r.courts_available[0].court_label && ` · ${r.courts_available[0].court_label}`} · {hm(r.courts_available[0].start, r.courts_available[0].duration_min)}</div>}
          </div>
        </div>
      ) : (
        <div className="banner warn">
          <Icon name="alert" size={18} />
          <div style={{ flex: 1 }}>
            <b>{t("Aucun terrain réservé pour ce créneau")}</b>
            <select value={clubId} onChange={(e) => setClubId(e.target.value)}>
              {clubs.filter((c) => c.phone).map((c) => <option key={c.id} value={c.id}>{t("Demander au club : {name}", { name: c.name })}</option>)}
              <option value="">{t("Je m'en occupe moi-même")}</option>
            </select>
          </div>
        </div>
      )}
      {r.durations?.length > 1 && !r.join && <Durations list={r.durations} value={mins} onChange={setMins} />}
      {r.gap_min > 0 && <div className="banner warn"><Icon name="alert" size={18} /><span>{t("À cet horaire,")} <b>{t("{n} min de terrain", { n: r.gap_min })}</b> {t("resteront inutilisables (trop court pour une autre séance).")}</span></div>}
      {r.session_here && (r.session_here.join
        ? <div className="banner ok"><Icon name="users" size={18} /><span>{t("Une séance est déjà acceptée à cette heure avec {names} : accepter = il la rejoint.", { names: r.session_here.players.join(", ") })}</span></div>
        : <div className="banner bad"><Icon name="alert" size={18} /><span>{r.session_here.why}</span></div>)}
      {err && <div className="err">{err}</div>}
      <div className="actions">
        {r.session_here && !r.session_here.join ? null : r.join ? <button onClick={() => act("accept", {})}><Icon name="check" size={16} /> {t("Accepter")}</button>
          : hasCourt ? <button onClick={() => accept({ court_booking_id: +courtId })}><Icon name="check" size={16} /> {t("Accepter avec ce terrain")}</button>
          : <button className="amber" onClick={() => accept({ club_id: clubId ? +clubId : null })}><Icon name="clock" size={16} /> {t("Accepter · terrain à confirmer")}</button>}
        {!r.join && <button className="sec" onClick={() => setProposing(!proposing)}><Icon name="clock" size={16} /> {t("Autre horaire")}</button>}
        <button className="sec danger" onClick={async () => (await confirmDialog({ title: t("Refuser la demande de {name} ?", { name: r.name }), message: r.charged_millimes ? t("{x} de crédits lui seront rendus.", { x: tnd(r.charged_millimes) }) : t("Rien ne lui a été débité."), confirm: t("Refuser"), cancel: t("Retour"), danger: true })) && act("refuse")}><Icon name="x" size={16} /> {t("Refuser")}</button>
      </div>
      {proposing && <ProposeTime r={r} onDone={() => { setProposing(false); reload(); }} onCancel={() => setProposing(false)} />}
      <div className="mut small-p">{t("Rien n'est débité en acceptant : {x} seront payés après la séance (crédits du joueur, ou sur place).", { x: tnd(r.price_millimes) })}</div>
    </div>
  );
}

// Plusieurs demandes pour le même créneau (elles se chevauchent): on propose les choix possibles — qui peut jouer
// ensemble (même heure, une taille et une durée qui conviennent à tous, niveaux compatibles) — et un seul geste
// accepte ce choix et refuse les autres (rien n'a été débité). On peut aussi les traiter une par une.
function teams(list) {
  const byId = Object.fromEntries(list.map((r) => [r.id, r]));
  const out = [];
  const used = new Set();
  for (const r of list) {
    if (used.has(r.id)) continue;
    const team = [r];
    for (const id of r.fits_with ?? []) {
      const o = byId[id];
      if (o && !used.has(id) && team.every((t) => (t.fits_with ?? []).includes(id))) team.push(o);
    }
    if (team.length > 1) team.forEach((t) => used.add(t.id));
    out.push(team);
  }
  // une équipe à plusieurs d'abord, puis les demandes seules qui n'en font pas partie
  const seen = new Set();
  return out.filter((t) => t.length > 1 || !used.has(t[0].id)).filter((t) => { const k = t.map((x) => x.id).sort().join(); return !seen.has(k) && seen.add(k); })
    .sort((a, b) => b.length - a.length);
}

function common(team) {
  // formules et durées acceptées par tous les membres du choix
  const sets = team.map((r) => new Set((r.wish ?? []).flatMap((w) => w.minutes.map((m) => `${w.kind}:${m}`))));
  const all = [...sets[0]].filter((x) => sets.every((s) => s.has(x)));
  const kinds = [...new Set(all.map((x) => x.split(":")[0]))].filter((k) => team.length === 1 || k !== "individuel");
  return kinds.map((k) => `${KIND[k].label} · ${all.filter((x) => x.startsWith(k + ":")).map((x) => dur(+x.split(":")[1])).join(` ${t("ou")} `)}`).join(" / ");
}

function SlotConflict({ list, clubs, reload }) {
  const [oneByOne, setOneByOne] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const options = teams(list);
  const common = (team) => team.reduce((acc, r) => acc.filter((m) => (r.durations ?? []).includes(m)), [60, 90]);
  const [mins, setMins] = useState(90);
  const start = list.reduce((a, r) => (r.start < a ? r.start : a), list[0].start);
  const end = list.reduce((a, r) => Math.max(a, toDate(r.start).getTime() + r.duration_min * 60000), 0);
  const choose = async (team) => {
    const others = list.filter((r) => !team.includes(r));
    const ok = await confirmDialog({
      title: t("Accepter {names} ?", { names: team.map((r) => r.name.split(" ")[0]).join(` ${t("et")} `) }),
      message: others.length ? t(others.length > 1 ? "{names} seront refusés (rien n'a été débité de ses crédits)." : "{names} sera refusé (rien n'a été débité de ses crédits).", { names: others.map((r) => r.name.split(" ")[0]).join(` ${t("et")} `) }) : "",
      confirm: t("Accepter ce choix"), cancel: t("Retour"),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const first = team[0];
      const court = first.courts_available?.[0];
      const club = clubs.find((c) => c.phone);
      // le premier ouvre la séance (avec le terrain libre s'il y en a un), les autres la rejoignent
      const both = common(team).length > 1; // tous acceptent 1 h et 1 h 30: durée choisie par le coach
      await api(`/booking/requests/${first.id}/accept`, { method: "POST", body: { ...(court ? { court_booking_id: court.id } : { club_id: club ? club.id : null }), ...(both && { minutes: mins }) } });
      for (const r of team.slice(1)) await api(`/booking/requests/${r.id}/accept`, { method: "POST", body: {} });
      for (const r of others) await api(`/booking/requests/${r.id}/refuse`, { method: "POST" });
      reload();
    } catch (x) {
      setErr(x.message);
      setBusy(false);
      reload();
    }
  };
  return (
    <div className="card req conflict">
      <div className="row">
        <b className="cap1">{dayLabel(start)} · {hm(start, Math.round((end - toDate(start).getTime()) / 60000))}</b>
        <span className="conflict-tag">{t("{n} demandes · même créneau", { n: list.length })}</span>
      </div>
      {list.some((r) => r.group) && <div className="banner ok"><Icon name="users" size={18} /><span>{list.find((r) => r.group).group.private ? <><b>{t("Réservation en groupe")}</b> {t("organisée par {host}", { host: list.find((r) => r.group).group.host })}</> : <><b>{t("Demande groupée")}</b>{t(" : des joueurs ont rejoint la demande de {host}", { host: list.find((r) => r.group).group.host })}</>}{t(" : ils veulent s'entraîner ensemble.")}</span></div>}
      {options.some((t) => common(t).length > 1) && <Durations list={[60, 90]} value={mins} onChange={setMins} />}
      {list.some((r) => r.gap_min > 0) && <div className="banner warn"><Icon name="alert" size={18} /><span>{t("À cet horaire,")} <b>{t("{n} min de terrain", { n: Math.max(...list.map((r) => r.gap_min)) })}</b> {t("resteront inutilisables.")}</span></div>}
      <div className="mut small-p">{options.length > 1 ? t("Elles ne sont pas toutes compatibles : choisissez qui joue.") : t("Elles sont compatibles : ces joueurs peuvent jouer ensemble.")}</div>
      {options.map((team, i) => {
        const others = list.filter((r) => !team.includes(r));
        return (
          <div key={team.map((r) => r.id).join()} className={"choice-opt" + (i === 0 ? " best" : "")}>
            <div className="row"><b>{common(team) || wishText(team[0].wish)}</b><span className="mut small-p">{team.length > 1 ? t("{n} joueurs", { n: team.length }) : tnd(team[0].price_millimes)}</span></div>
            <div className="partners">{team.map((r) => <span key={r.id} className="partner"><Avatar name={r.name} size={22} /> <PlayerTag p={r} /></span>)}</div>
            {others.length > 0 && <div className="mut small-p">{t(others.length > 1 ? "{names} seront refusés" : "{names} sera refusé", { names: others.map((r) => r.name.split(" ")[0]).join(` ${t("et")} `) })}</div>}
            <button className={i === 0 ? "" : "sec"} style={{ width: "100%", marginTop: 6 }} disabled={busy} onClick={() => choose(team)}>
              <Icon name="check" size={15} /> {t("Accepter {names}", { names: team.map((r) => r.name.split(" ")[0]).join(` ${t("et")} `) })}
            </button>
          </div>
        );
      })}
      {err && <div className="err">{err}</div>}
      <button className="link" onClick={() => setOneByOne(!oneByOne)}>{oneByOne ? t("Masquer le détail") : t("Ou les traiter une par une")} <Icon name={oneByOne ? "chevD" : "chevR"} size={14} /></button>
      {oneByOne && list.map((r) => <Pending key={r.id} r={r} clubs={clubs} reload={reload} />)}
    </div>
  );
}

// Demande acceptée mais la séance n'a pas encore le nombre minimum de joueurs voulu
function WaitingPlayers({ r, reload }) {
  const [inviting, setInviting] = useState(false);
  return (
    <div className="card req">
      <Head r={r} />
      <div className="banner warn">
        <Icon name="users" size={18} />
        <span><b>{r.players_count}/{r.min_needed} {t(r.min_needed > 1 ? "joueurs" : "joueur")}</b>{t(" : la séance sera confirmée automatiquement (et le joueur prévenu) dès qu'assez de joueurs l'auront rejointe. 6 h avant, sinon, il pourra changer de formule ou annuler.")}</span>
      </div>
      <div className="actions"><button onClick={() => setInviting(true)}><Icon name="users" size={16} /> {t("Compléter la séance")}</button></div>
      {inviting && <InvitePlayers sessionId={r.session_id} onClose={() => setInviting(false)} onDone={() => { setInviting(false); reload(); }} />}
    </div>
  );
}

function Waiting({ r, reload, go }) {
  return (
    <div className="card req">
      <Head r={r} />
      <div className="banner warn">
        <Icon name="clock" size={18} />
        <span>{r.court_state === "refusee" ? t("Le club a refusé : trouvez un autre terrain") : r.court_state ? t("SMS envoyé au club, en attente de sa réponse") : t("À vous de réserver le terrain")}</span>
      </div>
      <div className="actions">
        {r.court_state && <button className="sec" onClick={() => go("courts")}><Icon name="pin" size={16} /> {t("Voir dans Terrains")}</button>}
        <button onClick={() => api(`/booking/requests/${r.id}/court-ok`, { method: "POST" }).then(reload)}><Icon name="check" size={16} /> {t("Terrain confirmé")}</button>
      </div>
    </div>
  );
}

function ToNotify({ r, reload }) {
  const [text, setText] = useState(r.message);
  return (
    <div className="card req done">
      <div className="row">
        <div className="row g10"><Avatar name={r.name} size={38} /><div><b><PlayerTag p={r} /></b><div className="mut cap1">{dayLabel(r.start)} · {hhmm(r.start)}</div></div></div>
        <span className="court-badge ok"><Icon name="checkCircle" size={13} /> {t("Confirmée")}</span>
      </div>
      <textarea className="msg" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      <ContactLinks phone={r.phone} email={r.email} message={text} subject={t("Séance de padel confirmée")}
        onSent={() => api(`/booking/requests/${r.id}/notified`, { method: "POST" }).then(reload)} />
      <button className="link" onClick={() => api(`/booking/requests/${r.id}/notified`, { method: "POST" }).then(reload)}>{t("Déjà prévenu")}</button>
    </div>
  );
}

function Groups({ reload: refresh }) {
  const [groups, setGroups] = useState(null);
  const load = () => api("/groups").then(setGroups);
  useEffect(() => { load(); }, []);
  useLive(load);
  if (!groups) return <Loading rows={1} />;
  const propose = (g, c) => api("/proposals", { method: "POST", body: { session_id: g.session_id, player_id: c.player_id } }).then(() => { load(); refresh?.(); });
  const withdraw = (p) => api(`/proposals/${p.id}`, { method: "DELETE" }).then(load);
  return (
    <>
      <p className="mut">{t("Séances ouvertes avec des places libres. Les joueurs sont classés selon leur niveau et le type de séance qu'ils souhaitent : une proposition apparaît sur leur application, ils acceptent ou refusent.")}</p>
      {groups.length === 0 && <div className="card empty"><Icon name="users" size={30} /><b>{t("Aucune séance à compléter")}</b><div className="mut">{t("Créez une séance duo ou groupe ouverte dans le planning.")}</div></div>}
      {groups.map((g) => {
        const k = KIND[g.kind];
        return (
          <div className="card req" key={g.session_id} style={{ borderLeft: `5px solid ${k.color}` }}>
            <div className="row">
              <div>
                <b className="cap1">{dayLabel(g.start)} · {hhmm(g.start)}</b>
                <div className="mut">{k.label}{g.club && ` · ${g.club}`}</div>
              </div>
              <span className="spots">{g.capacity - g.spots_left}/{g.capacity}</span>
            </div>
            <div className="chips" style={{ margin: "8px 0" }}>
              {g.players.map((p) => <span key={p.name} className="chip small static"><Avatar name={p.name} size={20} /> {p.name.split(" ")[0]} <CategoryBadge category={p.category} /></span>)}
              {Array.from({ length: g.spots_left }).map((_, i) => <span key={i} className="chip small static empty-slot">{t("place libre")}</span>)}
            </div>
            {g.proposed.map((p) => (
              <div className="row mut" key={p.id}><span><Icon name="send" size={14} /> {t("Proposé à {name}", { name: p.name })}</span><button className="link" onClick={() => withdraw(p)}>{t("Retirer")}</button></div>
            ))}
            <div className="mut" style={{ margin: "8px 0 4px" }}>{t("Joueurs compatibles")}</div>
            {g.candidates.length === 0 && <div className="mut">{t("Personne de compatible pour l'instant.")}</div>}
            {g.candidates.map((c) => (
              <div className="row cand" key={c.player_id}>
                <div className="row g10"><Avatar name={c.name} size={32} /><div><b>{c.name}</b><div className="mut"><CategoryBadge category={c.category} gender={c.gender} /> {c.gap === 0 ? t("même niveau") : t("écart {n}", { n: c.gap })}{!c.has_account && ` · ${t("sans compte")}`}</div></div></div>
                <button className="small" onClick={() => propose(g, c)}>{t("Proposer")}</button>
              </div>
            ))}
          </div>
        );
      })}
    </>
  );
}

// Demandes regroupées par créneau: celles qui se chevauchent (same_slot) forment un seul bloc
function slots(pending) {
  const groups = [];
  const where = {};
  for (const r of pending) {
    const g = [r.id, ...(r.same_slot ?? [])].map((id) => where[id]).find((x) => x);
    if (g) { g.push(r); where[r.id] = g; } else { const n = [r]; groups.push(n); where[r.id] = n; }
  }
  return groups;
}

// Joueurs qui demandent une place dans un americano: confirmer (il est prévenu) ou refuser
function AmericanoRequests({ go, onChange }) {
  const [list, setList] = useState(() => peek("/americano-requests") ?? []);
  const load = () => api("/americano-requests").then(setList).catch(() => {});
  useEffect(() => { load(); }, []);
  useLive(load);
  if (!list.length) return null;
  const act = async (r, what) => {
    try {
      await api(`/americanos/${r.americano.id}/entries/${r.id}/${what}`, { method: "POST" });
      toast(what === "accept" ? t("{name} est inscrit et prévenu", { name: r.name.split(" ")[0] }) : t("Demande refusée"));
      load(); onChange?.();
    } catch (x) { toastError(x); }
  };
  return (
    <>
      <h2 className="red-h"><span className="dot" /> {t("Americano : demandes de place")}</h2>
      {list.map((r) => (
        <div key={r.id} className="card am-entry">
          <Avatar name={r.name} size={36} />
          <span className="am-entry-name"><b>{r.name}</b> <CategoryBadge category={r.category} />
            <button className="link small-p" style={{ display: "block" }} onClick={() => go(`americano/${r.americano.id}`)}>{r.americano.name} · {r.americano.count}/{r.americano.max_players}</button></span>
          <div className="am-entry-act">
            <button className="small" onClick={() => act(r, "accept")}><Icon name="check" size={15} /> {t("Confirmer")}</button>
            <button className="small sec danger" aria-label={t("Refuser {name}", { name: r.name })} onClick={() => act(r, "refuse")}><Icon name="x" size={15} /></button>
          </div>
        </div>
      ))}
    </>
  );
}

// Suivi des americanos à venir, avec le reste des demandes: inscrits, confirmé ou pas, demandes en attente
const TZ_AM = "Africa/Tunis";
function AmericanoFollow({ go }) {
  const [list, setList] = useState(() => peek("/americanos") ?? null);
  useEffect(() => { api("/americanos").then(setList).catch(() => setList([])); }, []);
  const now = Date.now();
  const coming = (list ?? []).filter((a) => !a.cancelled && (!a.start || new Date(a.start.endsWith("Z") || /[+-]\d\d:\d\d$/.test(a.start) ? a.start : a.start + "Z").getTime() > now - 6 * 3600000))
    .sort((a, b) => (a.start ?? "9") < (b.start ?? "9") ? -1 : 1);
  if (list === null) return <Loading rows={2} />;
  if (!coming.length) return <div className="card empty"><Icon name="trophy" size={30} /><b>{t("Aucun americano à venir")}</b>
    <button className="small" onClick={() => go("americano/nouveau")}><Icon name="plus" size={15} /> {t("Organiser un americano")}</button></div>;
  return coming.map((a) => (
    <button key={a.id} className={"card am-follow" + (a.confirmed ? "" : " pending")} onClick={() => go(`americano/${a.id}`)}>
      <div className="row"><b><Icon name="trophy" size={15} /> {a.name}</b>
        <span className={"court-badge " + (a.launched ? "ok" : a.confirmed ? "ok" : "wait")}>{a.launched ? t("En cours") : a.confirmed ? t("Confirmé") : t("En préparation")}</span></div>
      <div className="mut small-p cap1">{a.start ? new Date(a.start.endsWith("Z") || /[+-]\d\d:\d\d$/.test(a.start) ? a.start : a.start + "Z").toLocaleString(LOCALE, { timeZone: TZ_AM, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : t("Date à préciser")}{a.club ? ` · ${a.club}` : ""}</div>
      <div className="small-p">{t("{n} / {max} inscrits", { n: a.count, max: a.max_players })}{!a.confirmed ? ` · ${t("confirmé dès {n}", { n: a.min_players })}` : ""}
        {a.gender_format === "mixte" ? ` · ${a.gender_counts.M} H · ${a.gender_counts.F} F` : ""}
        {a.requests > 0 && <b className="red"> · {t(a.requests > 1 ? "{n} demandes" : "{n} demande", { n: a.requests })}</b>}</div>
    </button>
  ));
}

export default function Requests({ go, refreshSummary }) {
  const [items, setItems] = useState(() => peek("/booking/requests") ?? null);
  const [clubs, setClubs] = useState([]);
  const [sub, setSub] = useState("requests");
  const [cancels, setCancels] = useState(() => peek("/booking/cancellations") ?? []); // annulations des joueurs (7 jours)
  const load = () => { api("/booking/requests").then(setItems); api("/booking/cancellations").then(setCancels).catch(() => {}); api("/clubs").then(setClubs); refreshSummary?.(); };
  useEffect(() => { load(); }, []);
  useLive(load);
  if (!items) return <><h1>{t("Demandes")}</h1><Loading rows={3} /></>;

  const pending = items.filter((i) => i.status === "en_attente");
  const proposed = items.filter((i) => i.status === "contre_proposition"); // autre horaire proposé: réponse du joueur attendue
  const waiting = items.filter((i) => i.status === "acceptee");
  const waitingPlayers = items.filter((i) => i.status === "attente_joueurs");
  const toNotify = items.filter((i) => i.status === "confirmee");
  const total = pending.length + toNotify.length;

  return (
    <>
      <h1>{t("Demandes")}</h1>
      <AmericanoRequests go={go} onChange={refreshSummary} />
      <div className="seg" style={{ marginBottom: 14 }}>
        <button className={sub === "requests" ? "on" : ""} onClick={() => setSub("requests")}>
          {t("Réservations")} {total > 0 && <b className="pillcount">{total}</b>}
        </button>
        <button className={sub === "groups" ? "on" : ""} onClick={() => setSub("groups")}>{t("Groupes à compléter")}</button>
        <button className={sub === "americanos" ? "on" : ""} onClick={() => setSub("americanos")}>{t("Americanos")}</button>
      </div>

      {sub === "americanos" ? <AmericanoFollow go={go} /> : sub === "groups" ? <Groups reload={load} /> : (
        <>
          {cancels.length > 0 && <h2 className="red-h"><span className="dot" /> {t("Annulations des joueurs")} ({cancels.length})</h2>}
          {cancels.map((c) => (
            <div className="card req cancel-row" key={c.id}>
              <div className="row"><b>{c.name}</b>
                <span className="row" style={{ gap: 6 }}><span className="court-badge wait"><Icon name="x" size={12} /> {c.was_request ? t("Demande annulée") : t("A annulé")}</span>
                  <button className="small sec iconbtn" aria-label={t("Ne plus afficher l'annulation de {name}", { name: c.name })} title={t("Ne plus afficher")}
                    onClick={() => { setCancels(cancels.filter((x) => x.id !== c.id)); api(`/booking/cancellations/${c.id}/dismiss`, { method: "POST" }).catch(() => {}); }}><Icon name="x" size={14} /></button></span></div>
              <div className="small-p cap1">{dayLabel(c.start)} · {hm(c.start, c.duration_min)}</div>
              <div className="mut small-p">{t("Annulé le {day} à {time}", { day: dayLabel(c.cancelled_at), time: hhmm(c.cancelled_at) })}</div>
            </div>
          ))}
          {items.length === 0 && <div className="card empty"><Icon name="checkCircle" size={34} /><b>{t("Tout est à jour")}</b><div className="mut">{t("Aucune demande en attente.")}</div></div>}
          {pending.length > 0 && <h2 className="red-h"><span className="dot" /> {t("À traiter")} ({pending.length})</h2>}
          {slots(pending).map((list) => list.length > 1
            ? <SlotConflict key={list.map((r) => r.id).join()} list={list} clubs={clubs} reload={load} />
            : <Pending key={list[0].id} r={list[0]} clubs={clubs} reload={load} />)}
          {proposed.length > 0 && <h2>{t("Autre horaire proposé · réponse du joueur")} ({proposed.length})</h2>}
          {proposed.map((r) => (
            <div className="card req" key={r.id}>
              <div className="row"><div className="row g10"><Avatar name={r.name} size={36} /><b><PlayerTag p={r} /></b></div><span className="court-badge wait"><Icon name="clock" size={12} /> {t("En attente")}</span></div>
              <div className="small-p" style={{ marginTop: 6 }}>{t("Demandé :")} <s className="cap1">{dayLabel(r.start)} · {hhmm(r.start)}</s></div>
              <div className="small-p">{t("Proposé :")} <b className="cap1">{dayLabel(r.proposed_start)} · {hm(r.proposed_start, r.proposed_minutes)}</b></div>
            </div>
          ))}
          {waitingPlayers.length > 0 && <h2>{t("En attente d'autres joueurs")} ({waitingPlayers.length})</h2>}
          {waitingPlayers.map((r) => <WaitingPlayers key={r.id} r={r} reload={load} />)}
          {waiting.length > 0 && <h2>{t("En attente du terrain")} ({waiting.length})</h2>}
          {waiting.map((r) => <Waiting key={r.id} r={r} reload={load} go={go} />)}
          {toNotify.length > 0 && <h2 className="red-h"><span className="dot" /> {t("Confirmations à envoyer")} ({toNotify.length})</h2>}
          {toNotify.length > 0 && <p className="mut" style={{ marginTop: -4 }}>{t("Le terrain est confirmé : prévenez le joueur en un clic.")}</p>}
          {toNotify.map((r) => <ToNotify key={r.id} r={r} reload={load} />)}
        </>
      )}
    </>
  );
}
