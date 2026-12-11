import { useEffect, useState } from "react";
import { actAs, api, peek, dayLabel, hhmm } from "./api.js";
import Icon from "./Icon.jsx";
import { confirmDialog, toast, toastError } from "./feedback.jsx";
import { t } from "./i18n.js";
import { Avatar, CATEGORIES, CategoryBadge, catOption, Loading, PlayerTag } from "./ui.jsx";

// Administrateur: confirme les inscriptions des joueurs (niveau réel, pas de doublon)
function Signup({ s, onDone }) {
  const [cat, setCat] = useState(s.category);
  const [busy, setBusy] = useState(false);
  const act = async (what) => {
    if (what === "refuse" && !(await confirmDialog({ title: t("Refuser l'inscription de {nom} ?", { nom: s.name }), message: t("Son compte sera fermé (connexion impossible). Sa fiche reste chez son coach, qui pourra lui renvoyer un lien."), confirm: t("Refuser"), cancel: t("Retour"), danger: true }))) return;
    setBusy(true);
    try {
      await api(`/admin/signups/${s.id}/${what}`, { method: "POST", body: what === "validate" ? { category: cat, base: location.origin } : {} });
      toast(what === "validate" ? t("Inscription de {nom} confirmée", { nom: s.name }) : t("Inscription refusée"));
      onDone();
    } catch (x) {
      toastError(x);
      setBusy(false);
    }
  };
  const changed = s.invited_category && s.invited_category !== s.category;
  return (
    <div className="card">
      <div className="row">
        <div className="row g10"><Avatar name={s.name} size={40} /><div><b>{s.name}</b><div className="mut small-p">{t("Élève de {coach}", { coach: s.coach_name })}</div></div></div>
        <CategoryBadge category={s.category} gender={s.gender} />
      </div>
      <div className="mut small-p" style={{ marginTop: 6 }}>{s.phone} · {s.email}{s.signup_at && <> · {t("inscrit le {date} à {heure}", { date: dayLabel(s.signup_at), heure: hhmm(s.signup_at) })}</>}</div>
      <div className={"note " + (changed ? "warn" : "ok")} style={{ marginTop: 8 }}>
        <Icon name={changed ? "alert" : "checkCircle"} size={15} />{" "}
        {changed ? <>{t("Niveau déclaré")} <b>{s.category}</b>{t(", le coach avait indiqué")} <b>{s.invited_category}</b>.</> : <>{t("Niveau {cat}, identique à celui indiqué par le coach.", { cat: s.category })}</>}
      </div>
      {s.duplicates.length > 0 ? (
        <div className="note ko" style={{ marginTop: 8 }}>
          <b><Icon name="users" size={15} /> {t("Doublon possible")}</b>
          {s.duplicates.map((d) => (
            <div key={d.id} className="small-p">{d.name} · {d.phone} · {d.category} · {t("chez {coach}", { coach: d.coach_name })}{d.has_account ? ` · ${t("a un compte")}` : ""} <span className="mut">({d.why.join(", ")})</span></div>
          ))}
        </div>
      ) : <div className="mut small-p" style={{ marginTop: 6 }}><Icon name="checkCircle" size={13} /> {t("Aucun doublon trouvé.")}</div>}
      <label className="field" style={{ marginTop: 8 }}><span className="mut">{t("Niveau retenu")}</span>
        <select value={cat} onChange={(e) => setCat(e.target.value)}>{CATEGORIES.map((c) => <option key={c} value={c}>{catOption(c)}</option>)}</select>
      </label>
      <div className="actions">
        <button className="sec danger" disabled={busy} onClick={() => act("refuse")}><Icon name="x" size={15} /> {t("Refuser")}</button>
        <button disabled={busy} onClick={() => act("validate")}><Icon name="check" size={15} /> {cat !== s.category ? t("Confirmer en {cat}", { cat }) : t("Confirmer")}</button>
      </div>
    </div>
  );
}

// Lien d'inscription public (publicité, réseaux sociaux…): compte sans coach, le joueur en choisit un en réservant
function PublicLink() {
  const url = location.origin + "/inscription";
  return (
    <div className="card" style={{ marginTop: 8 }}>
      <b><Icon name="link" size={15} /> {t("Lien d'inscription public")}</b>
      <div className="mut small-p">{t("À partager partout : le joueur crée son compte sans coach, puis choisit le coach de son choix en réservant.")}</div>
      <div className="linkbox"><input readOnly value={url} aria-label={t("Lien d'inscription public")} onFocus={(e) => e.target.select()} />
        <button className="small" onClick={() => navigator.clipboard?.writeText(url).then(() => toast(t("Lien copié")))}><Icon name="copy" size={15} /> {t("Copier")}</button></div>
    </div>
  );
}

// Flyers A5 avec QR code: lien public, un par coach (le joueur ne voit que ce coach), un par club (ses coachs)
function Flyers() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  useEffect(() => { if (open && !data) api("/flyer/list").then(setData).catch(toastError); }, [open]);
  const copy = (path) => navigator.clipboard?.writeText(location.origin + path).then(() => toast(t("Lien copié"))).catch(() => {});
  const Line = ({ name, sub, link, flyer }) => (
    <div className="flyer-line">
      <div style={{ minWidth: 0 }}><b>{name}</b>{sub && <div className="mut small-p">{sub}</div>}<div className="mut small-p flyer-url">{location.host}{link}</div></div>
      <div className="row" style={{ gap: 6 }}>
        <button className="small sec iconbtn" aria-label={t("Copier le lien")} onClick={() => copy(link)}><Icon name="copy" size={15} /></button>
        <a className="btnlink" style={{ flex: "none", padding: "8px 12px" }} href={flyer} target="_blank" rel="noreferrer">{t("Flyer")}</a>
      </div>
    </div>
  );
  return (
    <div className="card" style={{ marginTop: 8 }}>
      <button className="row plain" style={{ width: "100%" }} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span><Icon name="download" size={15} /> <b>{t("Flyers et liens d'affiliation")}</b></span><Icon name={open ? "chevD" : "chevR"} size={16} />
      </button>
      {open && (!data ? <div className="skel" style={{ height: 80 }} /> : (
        <>
          <p className="mut small-p">{t("Lien d'un coach : le joueur ne voit que ce coach. Lien d'un club : les coachs de ce club. Lien public : tous les coachs.")}</p>
          <h3>{t("Lien public")}</h3>
          <Line name="Padel Boost" link={data.public.link} flyer={data.public.flyer} />
          <h3>{t("Coachs ({n})", { n: data.coaches.length })}</h3>
          {data.coaches.map((c) => <Line key={c.link} name={c.name} link={c.link} flyer={c.flyer} />)}
          <h3>{t("Clubs ({n})", { n: data.clubs.length })}</h3>
          {data.clubs.map((c) => <Line key={c.link} name={c.name} sub={c.coaches.join(", ")} link={c.link} flyer={c.flyer} />)}
        </>
      ))}
    </div>
  );
}

// Club ajouté par un coach (« j'entraîne à… »): compte pour les joueurs (Réserver, lien et flyer du club) une fois confirmé
function ClubRequest({ r, onDone }) {
  const [busy, setBusy] = useState(false);
  const act = async (what) => {
    setBusy(true);
    try { await api(`/admin/club-requests/${r.id}/${what}`, { method: "POST" }); toast(what === "validate" ? t("Club confirmé : {coach} est prévenu", { coach: r.coach_name }) : t("Club refusé")); onDone(); }
    catch (x) { toastError(x); setBusy(false); }
  };
  return (
    <div className="card">
      <div className="row"><div style={{ minWidth: 0 }}><b>{r.club}</b><div className="mut small-p">{t("Ajouté par {coach}", { coach: r.coach_name })} · {r.coach_email}</div>
        <div className="mut small-p">{r.new_club ? t("Nouveau club dans l'application") : r.other_coaches.length ? t("Déjà dans ce club : {names}", { names: r.other_coaches.join(", ") }) : ""}</div></div></div>
      <div className="actions">
        <button className="small" disabled={busy} onClick={() => act("validate")}><Icon name="check" size={15} /> {t("Confirmer")}</button>
        <button className="small sec danger" disabled={busy} onClick={() => act("refuse")}>{t("Refuser")}</button>
      </div>
    </div>
  );
}

// Coach inscrit lui-même: rien n'est possible pour lui tant qu'un administrateur ne l'a pas confirmé
function CoachSignup({ c, onDone }) {
  const [busy, setBusy] = useState(false);
  const act = async (what) => {
    if (what === "refuse" && !(await confirmDialog({ title: t("Refuser le compte coach de {nom} ?", { nom: c.name }), message: t("Il ne pourra pas utiliser l'application."), confirm: t("Refuser"), cancel: t("Retour"), danger: true }))) return;
    setBusy(true);
    try {
      await api(`/admin/coach-signups/${c.id}/${what}`, { method: "POST", body: { base: location.origin } });
      toast(what === "validate" ? t("Compte de {nom} confirmé : il est prévenu par e-mail", { nom: c.name }) : t("Compte refusé"));
      onDone();
    } catch (x) {
      toastError(x);
      setBusy(false);
    }
  };
  return (
    <div className="card">
      <div className="row">
        <div className="row g10"><Avatar name={c.name} size={40} /><div><b>{c.name}</b><div className="mut small-p">{t("Nouveau coach")}</div></div></div>
        <span className="chip small static">Coach</span>
      </div>
      <div className="mut small-p" style={{ marginTop: 6 }}>{c.phone || t("sans téléphone")} · {c.email}{c.signup_at && <> · {t("inscrit le {date} à {heure}", { date: dayLabel(c.signup_at), heure: hhmm(c.signup_at) })}</>}</div>
      <div className={"note " + (c.email_verified ? "ok" : "warn")} style={{ marginTop: 8 }}>
        <Icon name={c.email_verified ? "checkCircle" : "mail"} size={15} /> {c.email_verified ? t("E-mail vérifié.") : t("E-mail pas encore vérifié : même confirmé, il devra d'abord ouvrir le lien reçu.")}
      </div>
      <div className="actions">
        <button className="sec danger" disabled={busy} onClick={() => act("refuse")}><Icon name="x" size={15} /> {t("Refuser")}</button>
        <button disabled={busy} onClick={() => act("validate")}><Icon name="check" size={15} /> {t("Confirmer le coach")}</button>
      </div>
    </div>
  );
}

function Signups({ refreshSummary }) {
  const [list, setList] = useState(() => peek("/admin/signups?status=a_valider") ?? null);
  const [coaches, setCoaches] = useState(() => peek("/admin/coach-signups") ?? []);
  const [status, setStatus] = useState("a_valider");
  const [clubReqs, setClubReqs] = useState(() => peek("/admin/club-requests") ?? []);
  const load = () => {
    api(`/admin/signups?status=${status}`).then(setList).catch(toastError);
    api("/admin/coach-signups").then(setCoaches).catch(() => {});
    api("/admin/club-requests").then(setClubReqs).catch(() => {});
    refreshSummary?.();
  };
  useEffect(load, [status]);
  return (
    <>
      {coaches.length > 0 && (
        <>
          <h2 style={{ marginTop: 0 }}>{t("Coachs à confirmer ({n})", { n: coaches.length })}</h2>
          {coaches.map((c) => <CoachSignup key={c.id} c={c} onDone={load} />)}
          <h2>{t("Joueurs")}</h2>
        </>
      )}
      {clubReqs.length > 0 && (
        <>
          <h2 style={{ marginTop: 0 }}>{t("Clubs à confirmer ({n})", { n: clubReqs.length })}</h2>
          {clubReqs.map((r) => <ClubRequest key={r.id} r={r} onDone={load} />)}
        </>
      )}
      <p className="mut small-p">{t("Joueurs inscrits par le lien de leur coach ou par le lien public : vérifiez le niveau et les doublons.")}</p>
      <PublicLink />
      <Flyers />
      <div className="seg mini" style={{ margin: "10px 0" }}>
        {[["a_valider", "À confirmer"], ["validee", "Confirmées"], ["refusee", "Refusées"]].map(([k, l]) => (
          <button key={k} className={status === k ? "on" : ""} onClick={() => setStatus(k)}>{t(l)}</button>
        ))}
      </div>
      {list === null && <Loading rows={2} />}
      {list?.length === 0 && <div className="card empty"><Icon name="checkCircle" size={28} /><b>{t("Rien à afficher")}</b></div>}
      {list?.map((s) => status === "a_valider" ? <Signup key={s.id} s={s} onDone={load} /> : (
        <div className="card row" key={s.id}>
          <div><b>{s.name}</b><div className="mut small-p">{t("Élève de {coach}", { coach: s.coach_name })} · {s.phone}</div></div>
          <CategoryBadge category={s.category} gender={s.gender} />
        </div>
      ))}
    </>
  );
}

// Ouvrir l'espace d'un coach ou d'un joueur avec tous ses droits
const open = (url, hash) => api(url, { method: "POST" }).then((r) => actAs(r, hash)).catch(toastError);

// Formulaire de modification (l'administrateur peut tout changer)
function EditForm({ fields, initial, url, onDone, onCancel }) {
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(url, { method: "PUT", body: f });
      toast(t("Modifications enregistrées"));
      onDone();
    } catch (x) {
      toastError(x);
      setBusy(false);
    }
  };
  return (
    <form className="card edit-card" onSubmit={save} style={{ marginTop: -4 }}>
      {fields.map(([k, label, type, options]) => (
        <label className="field" key={k}><span className="mut">{label}</span>
          {options
            ? <select value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            : <input type={type || "text"} value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} minLength={type === "password" ? 6 : undefined} />}
        </label>
      ))}
      <div className="actions"><button disabled={busy}>{t("Enregistrer")}</button><button type="button" className="sec" onClick={onCancel}>{t("Annuler")}</button></div>
    </form>
  );
}

// Suppression définitive, après confirmation explicite
async function remove(url, title, message, onDone) {
  if (!(await confirmDialog({ title, message, confirm: t("Supprimer"), cancel: t("Retour"), danger: true }))) return;
  try {
    await api(url, { method: "DELETE" });
    toast(t("Supprimé"));
    onDone();
  } catch (x) {
    toastError(x);
  }
}

const digits = (x) => (x || "").replace(/\D/g, "").slice(-8);
const words = (x) => (x || "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().split(/\s+/).filter(Boolean).sort().join(" ");

function groupPeople(rows) {
  const by = new Map();
  for (const p of rows) {
    const k = p.account_id ?? p.id;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(p);
  }
  return [...by.entries()].map(([key, list]) => {
    const main = list.find((p) => p.id === key) ?? list[0];
    return { key, main, rows: list, fiches: list.filter((p) => p.coach_id).sort((a, b) => a.coach_name.localeCompare(b.coach_name)) };
  }).sort((a, b) => a.main.name.localeCompare(b.main.name));
}

// Fiche créée par un coach (sans compte) qui ressemble à un compte joueur: même téléphone ou même nom
function duplicatesOf(g, groups) {
  const p = g.main;
  if (p.has_account || !p.coach_id) return [];
  return groups.filter((o) => o.key !== g.key && o.main.has_account
    && ((digits(p.phone) && digits(p.phone) === digits(o.main.phone)) || words(p.name) === words(o.main.name)));
}

async function merge(src, acc, load) {
  if (!(await confirmDialog({ title: t("Fusionner avec {nom} ?", { nom: acc.name }),
    message: t("La fiche créée par le coach est rattachée au compte de ce joueur, avec tout son historique (séances, paiements, crédits). Rien n'est perdu."),
    confirm: t("Fusionner"), cancel: t("Retour") }))) return;
  try {
    await api(`/admin/players/${src.id}/merge`, { method: "POST", body: { into: acc.id } });
    toast(t("Fiches fusionnées"));
    load();
  } catch (x) { toastError(x); }
}

function PersonCard({ g, candidates, editing, setEditing, load, editForm }) {
  const p = g.main;
  return (
    <div>
      <div className="card admin-person">
        <div className="row">
          <div className="row g10" style={{ minWidth: 0 }}>
            <Avatar name={p.name} size={36} />
            <div style={{ minWidth: 0 }}>
              <b><PlayerTag p={p} />{p.is_test && <span className="test-tag">test</span>}</b>
              <div className="mut small-p">{p.phone}{p.email ? ` · ${p.email}` : ` · ${t("sans compte")}`}</div>
            </div>
          </div>
          <div className="row" style={{ gap: 4, flex: "none" }}>
            {p.has_account && <button className="small sec iconbtn" title={t("Ouvrir son espace joueur")} aria-label={t("Ouvrir l'espace de {nom}", { nom: p.name })} onClick={() => open(`/admin/players/${p.id}/act`)}><Icon name="arrowR" size={15} /></button>}
            <button className="small sec iconbtn" title={t("Modifier")} aria-label={t("Modifier {nom}", { nom: p.name })} onClick={() => setEditing(editing === p.id ? null : p.id)}><Icon name="edit" size={15} /></button>
            <button className="small sec iconbtn danger" aria-label={t("Supprimer {nom}", { nom: p.name })} onClick={() => remove(`/admin/players/${p.id}?all=true`, t("Supprimer {nom} ?", { nom: p.name }),
              t("Son compte et toutes ses fiches chez les coachs, avec tout l'historique (séances suivies, paiements, crédits, réservations), seront supprimés définitivement."), load)}>
              <Icon name="trash" size={15} />
            </button>
          </div>
        </div>
        <div className="admin-fiches">
          {g.fiches.length === 0 && <span className="mut small-p">{t("Sans coach")}</span>}
          {g.fiches.map((f) => (
            <span key={f.id} className="admin-fiche">
              <button className="link small-p" title={t("Ouvrir sa fiche chez son coach (crédits, notes, araignée, séances)")} onClick={() => open(`/admin/coaches/${f.coach_id}/act`, `players/${f.id}`)}>
                {t("Chez {coach}", { coach: f.coach_name })}{f.sessions ? ` · ${t(f.sessions > 1 ? "{n} séances" : "{n} séance", { n: f.sessions })}` : ""}
              </button>
              {g.rows.length > 1 && (
                <button className="iconbtn admin-fiche-x" aria-label={t("Supprimer {nom} chez {coach} ?", { nom: f.name, coach: f.coach_name })} onClick={() => remove(`/admin/players/${f.id}`, t("Supprimer {nom} chez {coach} ?", { nom: f.name, coach: f.coach_name }),
                  t("Sa fiche chez ce coach et tout son historique (séances suivies, paiements, crédits, réservations) seront supprimés définitivement. S'il a un compte chez d'autres coachs, il le garde."), load)}><Icon name="x" size={12} /></button>
              )}
            </span>
          ))}
        </div>
        {candidates.length > 0 && (
          <div className="admin-dup">
            <span className="small-p"><Icon name="alert" size={14} /> {t("Doublon possible : c'est peut-être le même joueur que")}</span>
            {candidates.map((c) => (
              <button key={c.key} className="small sec" onClick={() => merge(p, c.main, load)}>{t("Fusionner avec {nom}", { nom: c.main.email ? `${c.main.name} · ${c.main.email}` : c.main.name })}</button>
            ))}
          </div>
        )}
      </div>
      {editing === p.id && editForm(p)}
    </div>
  );
}

function AdminPlayers({ coaches }) {
  const [list, setList] = useState(() => peek("/admin/players") ?? null); // dernier passage affiché tout de suite
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ name: "", phone: "", gender: "M", category: "P100-", coach_id: "" });
  const [link, setLink] = useState(null);
  const [editing, setEditing] = useState(null);
  const load = () => api("/admin/players").then(setList).catch(toastError);
  useEffect(() => { load(); }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const add = async (e) => {
    e.preventDefault();
    try {
      const r = await api("/admin/players", { method: "POST", body: { ...f, coach_id: +f.coach_id } });
      setLink(location.origin + r.invite_path);
      setF({ ...f, name: "", phone: "" });
      setAdding(false);
      load();
    } catch (x) {
      toastError(x);
    }
  };
  // une carte par joueur: son compte et ses fiches chez les coachs (reliées par account_id)
  const groups = groupPeople(list ?? []);
  const people = groups.filter((g) => g.rows.some((p) => `${p.name} ${p.phone} ${p.email ?? ""} ${p.coach_name}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <>
      <div className="row" style={{ gap: 8 }}>
        <div className="searchbox" style={{ flex: 1, margin: 0 }}><Icon name="search" size={18} /><input placeholder={t("Nom, téléphone, e-mail, coach…")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <button className="small" onClick={() => setAdding(!adding)}><Icon name={adding ? "x" : "plus"} size={15} /> {adding ? t("Fermer") : t("Joueur")}</button>
      </div>
      {link && (
        <div className="card" style={{ marginTop: 10 }}>
          <div className="row"><b>{t("Lien d'inscription à envoyer")}</b><button className="small sec iconbtn" aria-label={t("Fermer")} onClick={() => setLink(null)}><Icon name="x" size={15} /></button></div>
          <div className="linkbox"><input readOnly value={link} onFocus={(e) => e.target.select()} /><button className="small" onClick={() => navigator.clipboard?.writeText(link).then(() => toast(t("Lien copié")))}><Icon name="copy" size={15} /> {t("Copier")}</button></div>
        </div>
      )}
      {adding && (
        <form className="card" style={{ marginTop: 10 }} onSubmit={add}>
          <label className="field"><span className="mut">{t("Coach")}</span>
            <select value={f.coach_id} onChange={set("coach_id")} required><option value="">{t("Choisir…")}</option>{coaches.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          </label>
          <label className="field"><span className="mut">{t("Nom complet")}</span><input value={f.name} onChange={set("name")} required /></label>
          <label className="field"><span className="mut">{t("Téléphone")}</span><input inputMode="tel" placeholder="22 123 456" value={f.phone} onChange={set("phone")} required /></label>
          <div className="grid">
            <label className="field"><span className="mut">{t("Genre")}</span><select value={f.gender} onChange={set("gender")}><option value="M">{t("Homme")}</option><option value="F">{t("Dame")}</option></select></label>
            <label className="field"><span className="mut">{t("Niveau")}</span><select value={f.category} onChange={set("category")}>{CATEGORIES.map((c) => <option key={c} value={c}>{catOption(c)}</option>)}</select></label>
          </div>
          <button style={{ width: "100%" }}>{t("Ajouter le joueur")}</button>
        </form>
      )}
      {list === null && <Loading rows={3} />}
      <p className="mut small-p">{t(people.length > 1 ? "{n} joueurs (chaque joueur avec ses fiches chez ses coachs)." : "{n} joueur (avec ses fiches chez ses coachs).", { n: people.length })}</p>
      {people.map((g) => (
        <PersonCard key={g.key} g={g} candidates={duplicatesOf(g, groups)} editing={editing} setEditing={setEditing} load={load}
          editForm={(p) => <EditForm url={`/admin/players/${p.id}`} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); load(); }}
              initial={{ name: p.name, phone: p.phone, email: p.email ?? "", gender: p.gender, category: p.category, dominant_hand: p.dominant_hand ?? "droitier", side: p.side ?? "drive", goals: p.goals ?? "", notes: p.notes ?? "", password: "" }}
              fields={[["name", t("Nom")], ["phone", t("Téléphone"), "tel"], ["email", p.has_account ? t("E-mail de connexion") : t("E-mail"), "email"],
                ["gender", t("Genre"), null, [["M", t("Homme")], ["F", t("Dame")]]], ["category", t("Niveau"), null, CATEGORIES.map((c) => [c, catOption(c)])],
                ["dominant_hand", t("Main forte"), null, [["droitier", t("Droitier")], ["gaucher", t("Gaucher")]]],
                ["side", t("Côté de jeu"), null, [["drive", t("À droite")], ["revers", t("À gauche")], ["deux", t("Les deux")]]], ["goals", t("Objectif")],
                ["password", p.has_account ? t("Nouveau mot de passe (vide = inchangé)") : t("Mot de passe (crée son compte avec l'e-mail)"), "password"]]} />} />
      ))}
    </>
  );
}

function AdminCoaches({ list, load, me }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [created, setCreated] = useState(null);
  // Nommer un autre administrateur (ou lui retirer ce droit)
  const setAdmin = async (c, on) => {
    if (on && !(await confirmDialog({ title: t("Nommer {nom} administrateur ?", { nom: c.name }), message: t("Il aura tous les droits : confirmer les inscriptions, gérer joueurs, coachs et clubs, ouvrir l'espace de chacun."), confirm: t("Nommer administrateur"), cancel: t("Retour") }))) return;
    api(`/admin/coaches/${c.id}/admin`, { method: "PUT", body: { admin: on } })
      .then(() => { toast(on ? t("{nom} est administrateur", { nom: c.name }) : t("{nom} n'est plus administrateur", { nom: c.name })); load(); }).catch(toastError);
  };
  const add = async (e) => {
    e.preventDefault();
    try {
      setCreated(await api("/admin/coaches", { method: "POST", body: f }));
      setF({ name: "", email: "", password: "" });
      setAdding(false);
      load();
    } catch (x) {
      toastError(x);
    }
  };
  return (
    <>
      <div className="row"><span className="mut small-p">{t((list?.length ?? 0) > 1 ? "{n} coachs" : "{n} coach", { n: list?.length ?? 0 })}</span>
        <button className="small" onClick={() => setAdding(!adding)}><Icon name={adding ? "x" : "plus"} size={15} /> {adding ? t("Fermer") : t("Coach")}</button></div>
      {created && (
        <div className="note ok" style={{ marginTop: 10 }}>
          {t("Compte créé. Transmettez ces identifiants au coach :")} <b>{created.email}</b> / {t("mot de passe")} <b>{created.password}</b>
          <div><button className="link" onClick={() => setCreated(null)}>OK</button></div>
        </div>
      )}
      {adding && (
        <form className="card" style={{ marginTop: 10 }} onSubmit={add}>
          <label className="field"><span className="mut">{t("Nom")}</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
          <label className="field"><span className="mut">{t("E-mail (identifiant)")}</span><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></label>
          <label className="field"><span className="mut">{t("Mot de passe (vide = généré automatiquement)")}</span><input value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} minLength={6} /></label>
          <button style={{ width: "100%" }}>{t("Créer le compte coach")}</button>
        </form>
      )}
      {list === null && <Loading rows={2} />}
      {list?.map((c) => (
        <div key={c.id}>
        <div className="card row">
          <div className="row g10" style={{ minWidth: 0 }}>
            <Avatar name={c.name} size={36} />
            <div style={{ minWidth: 0 }}>
              <b>{c.name}{c.admin && <span className="mut small-p"> · {t("admin")}</span>}{c.is_test && <span className="test-tag">test</span>}{c.signup_status === "a_valider" && <span className="warn-txt small-p"> · {t("à confirmer")}</span>}{c.signup_status === "refusee" && <span className="red small-p"> · {t("refusé")}</span>}</b>
              <div className="mut small-p">{c.email} · {t(c.players > 1 ? "{n} joueurs" : "{n} joueur", { n: c.players })} · {t(c.sessions > 1 ? "{n} séances" : "{n} séance", { n: c.sessions })}</div>
              {c.clubs.length > 0 && <div className="mut small-p"><Icon name="pin" size={12} /> {c.clubs.join(", ")}</div>}
            </div>
          </div>
          <div className="row" style={{ gap: 4, flex: "none" }}>
          {c.id !== me && <button className="small sec iconbtn" title={t("Ouvrir son espace")} aria-label={t("Ouvrir l'espace de {nom}", { nom: c.name })} onClick={() => open(`/admin/coaches/${c.id}/act`)}><Icon name="arrowR" size={15} /></button>}
          <button className="small sec iconbtn" title={t("Modifier")} aria-label={t("Modifier {nom}", { nom: c.name })} onClick={() => setEditing(editing === c.id ? null : c.id)}><Icon name="edit" size={15} /></button>
          {c.id !== me && (
            <button className="small sec iconbtn danger" aria-label={t("Supprimer {nom}", { nom: c.name })} onClick={() => remove(`/admin/coaches/${c.id}`, t("Supprimer le coach {nom} ?", { nom: c.name }),
              t("Son compte, ses {n} élève(s) chez lui, ses séances, terrains, clubs, paiements et réglages seront supprimés définitivement. Les élèves qui ont aussi un compte chez d'autres coachs le gardent.", { n: c.players }), load)}>
              <Icon name="trash" size={15} />
            </button>
          )}
          </div>
        </div>
        {c.id !== me && !c.admin_fixed && (
          <label className="check admin-toggle">
            <input type="checkbox" checked={c.admin} onChange={(e) => setAdmin(c, e.target.checked)} />
            {t("Administrateur (accès à cette page : inscriptions, joueurs, coachs, clubs)")}
          </label>
        )}
        {editing === c.id && (
          <EditForm url={`/admin/coaches/${c.id}`} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); load(); }}
            initial={{ name: c.name, email: c.email, password: "" }}
            fields={[["name", t("Nom")], ["email", t("E-mail de connexion"), "email"], ["password", t("Nouveau mot de passe (vide = inchangé)"), "password"]]} />
        )}
        </div>
      ))}
    </>
  );
}

function AdminClubs() {
  const [list, setList] = useState(null);
  const [editing, setEditing] = useState(null);
  const [f, setF] = useState({ name: "", phone: "" });
  const [adding, setAdding] = useState(false);
  const load = () => api("/admin/clubs").then(setList).catch(toastError);
  useEffect(() => { load(); }, []);
  const add = async (e) => {
    e.preventDefault();
    try {
      await api("/admin/clubs", { method: "POST", body: f });
      toast(t("Club ajouté : les coachs peuvent le choisir dans Réglages › Mes clubs"));
      setF({ name: "", phone: "" });
      setAdding(false);
      load();
    } catch (x) {
      toastError(x);
    }
  };
  return (
    <>
      <div className="row"><span className="mut small-p">{t((list?.length ?? 0) > 1 ? "{n} clubs" : "{n} club", { n: list?.length ?? 0 })}</span>
        <button className="small" onClick={() => setAdding(!adding)}><Icon name={adding ? "x" : "plus"} size={15} /> {adding ? t("Fermer") : t("Club")}</button></div>
      {adding && (
        <form className="card" style={{ marginTop: 10 }} onSubmit={add}>
          <label className="field"><span className="mut">{t("Nom du club")}</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
          <label className="field"><span className="mut">{t("Téléphone (SMS de réservation des terrains)")}</span><input inputMode="tel" placeholder="71 123 456" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
          <button style={{ width: "100%" }}>{t("Ajouter le club")}</button>
        </form>
      )}
      {list === null && <Loading rows={2} />}
      {list?.map((c) => (
        <div key={c.key}>
        <div className="card row">
          <div style={{ minWidth: 0 }}>
            <b><Icon name="pin" size={14} /> {c.name}</b>
            <div className="mut small-p">{c.phone || t("Pas de téléphone")} · {c.coaches.length ? t("Coachs : {liste}", { liste: c.coaches.join(", ") }) : t("Aucun coach pour l'instant")}</div>
            {c.same_as?.map((n) => ( /* même club écrit autrement: réunir sous un seul nom */
              <div key={n} className="small-p" style={{ color: "var(--warn-txt)" }}>{t("Doublon possible : {nom}", { nom: n })}{" "}
                <button className="link small-p" onClick={() => api(`/admin/clubs/${encodeURIComponent(c.key)}`, { method: "PUT", body: { name: n, phone: c.phone } })
                  .then(() => { toast(t("Clubs réunis sous « {nom} »", { nom: n })); load(); }).catch(toastError)}>{t("Réunir sous « {nom} »", { nom: n })}</button></div>
            ))}
          </div>
          <div className="row" style={{ gap: 4, flex: "none" }}>
          <button className="small sec iconbtn" title={t("Modifier")} aria-label={t("Modifier {nom}", { nom: c.name })} onClick={() => setEditing(editing === c.key ? null : c.key)}><Icon name="edit" size={15} /></button>
          <button className="small sec iconbtn danger" aria-label={t("Supprimer {nom}", { nom: c.name })} onClick={() => remove(`/admin/clubs/${encodeURIComponent(c.key)}`, t("Retirer {nom} ?", { nom: c.name }),
            t("Le club ne sera plus proposé aux coachs ni aux joueurs, et ses terrains libres à venir seront supprimés. L'historique (séances passées) est gardé."), load)}>
            <Icon name="trash" size={15} />
          </button>
          </div>
        </div>
        {editing === c.key && (
          <EditForm url={`/admin/clubs/${encodeURIComponent(c.key)}`} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); load(); }}
            initial={{ name: c.name, phone: c.phone }} fields={[["name", t("Nom du club")], ["phone", t("Téléphone (SMS des terrains)"), "tel"]]} />
        )}
        </div>
      ))}
    </>
  );
}

// Avis des joueurs sur les coachs: l'administrateur peut supprimer un avis abusif (signalé par e-mail)
function AdminReviews() {
  const [list, setList] = useState(null);
  const load = () => api("/admin/reviews").then(setList).catch(toastError);
  useEffect(() => { load(); }, []);
  const remove = async (r) => {
    if (!(await confirmDialog({ title: t("Supprimer cet avis ?"), message: `${r.author} → ${r.coach}`, confirm: t("Supprimer"), danger: true }))) return;
    api(`/admin/reviews/${r.id}`, { method: "DELETE" }).then(load).catch(toastError);
  };
  if (list === null) return <div className="skel" style={{ height: 80 }} />;
  if (!list.length) return <p className="mut">{t("Aucun avis pour l'instant.")}</p>;
  return list.map((r) => (
    <div key={r.id} className="card">
      <div className="row"><b>{r.author} → {r.coach}</b><span>{"★".repeat(r.rating)}</span></div>
      {r.comment && <p>{r.comment}</p>}
      <button className="small danger" onClick={() => remove(r)}><Icon name="trash" size={14} /> {t("Supprimer")}</button>
    </div>
  ));
}

export default function Admin({ refreshSummary, summary }) {
  const [tab, setTab] = useState("signups");
  const [coaches, setCoaches] = useState(() => peek("/admin/coaches") ?? null);
  const loadCoaches = () => api("/admin/coaches").then(setCoaches).catch(toastError);
  useEffect(() => { loadCoaches(); }, []);
  const me = summary?.coach_id; // son propre compte ne peut pas être supprimé
  return (
    <>
      <h1 style={{ margin: 0 }}>{t("Administration")}</h1>
      <div className="seg" style={{ margin: "10px 0" }}>
        {[["signups", t("Inscriptions")], ["players", t("Joueurs")], ["coaches", t("Coachs")], ["clubs", t("Clubs")], ["reviews", t("Avis")]].map(([k, l]) => (
          <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
            {l}{k === "signups" && summary?.signups > 0 && <b className="pillcount">{summary.signups}</b>}
          </button>
        ))}
      </div>
      {tab === "signups" && <Signups refreshSummary={refreshSummary} />}
      {tab === "players" && <AdminPlayers coaches={coaches ?? []} />}
      {tab === "coaches" && <AdminCoaches list={coaches} load={loadCoaches} me={me} />}
      {tab === "clubs" && <AdminClubs />}
      {tab === "reviews" && <AdminReviews />}
    </>
  );
}
