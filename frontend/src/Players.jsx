import { useEffect, useState } from "react";
import { api, emailProblem, peek, tnd, useContactCheck } from "./api.js";
import Icon from "./Icon.jsx";
import { confirmDialog, toast, toastError } from "./feedback.jsx";
import { t } from "./i18n.js";
import InviteLink from "./InviteLink.jsx";
import PlayerPage from "./PlayerPage.jsx";
import { guideHidden } from "./guide.js";
import { Avatar, CATEGORIES, catOption, CategoryBadge, TIERS, tierOf } from "./ui.jsx";

// Lien d'inscription du coach, le même pour tous ses joueurs (à envoyer à un groupe WhatsApp…): chacun crée son
// compte et devient son élève (coach favori). Un joueur qui a déjà un compte et ouvre le lien devient aussi son élève.
function CoachLink() {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState(() => peek("/auth/coach-link")?.path ?? null);
  useEffect(() => { if (open && !path) api("/auth/coach-link").then((r) => setPath(r.path)).catch(() => {}); }, [open]);
  const url = path && location.origin + path;
  const msg = url && t("Bonjour ! Créez votre compte Padel Boost avec ce lien pour réserver vos séances avec moi et suivre votre progression : {url}", { url });
  const copy = async () => { try { await navigator.clipboard.writeText(url); toast(t("Lien copié")); } catch { /* sans presse-papiers: le lien reste affiché */ } };
  return (
    <div className="card coach-link">
      <button className="row plain" style={{ width: "100%" }} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span><Icon name="link" size={16} /> <b>{t("Mon lien d'inscription")}</b> <span className="mut small-p">· {t("pour tous mes joueurs")}</span></span>
        <Icon name={open ? "chevD" : "chevR"} size={16} />
      </button>
      {open && (
        <>
          <div className="mut small-p" style={{ margin: "6px 0" }}>{t("Envoyez-le à un groupe, ou imprimez votre flyer : chaque joueur crée son compte et ne voit que vous dans l'appli. Un joueur qui a déjà un compte vous ajoute à ses coachs en ouvrant le lien.")}</div>
          {url ? (
            <>
              <div className="linkbox"><input readOnly value={url} aria-label={t("Mon lien d'inscription")} onFocus={(e) => e.target.select()} /><button type="button" className="small" onClick={copy}><Icon name="copy" size={15} /> {t("Copier")}</button></div>
              <div className="actions"><a className="btnlink wa" href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer"><Icon name="whatsapp" size={15} /> WhatsApp</a>
                <a className="btnlink" href={`/api/flyer/coach/${path.split("/").pop()}`} target="_blank" rel="noreferrer"><Icon name="download" size={15} /> {t("Mon flyer (QR code)")}</a></div>
            </>
          ) : <div className="skel" style={{ height: 40 }} />}
        </>
      )}
    </div>
  );
}

// Joueur inscrit (lien du coach…) qui ressemble à une fiche créée par le coach: le coach confirme que c'est la même
// personne, la fiche et son historique rejoignent le compte du joueur.
function Duplicates({ onDone }) {
  const [list, setList] = useState([]);
  const load = () => api("/players/duplicates").then(setList).catch(() => {});
  useEffect(() => { load(); }, []);
  if (!list.length) return null;
  const merge = async (d) => {
    if (!await confirmDialog({ title: t("Fusionner ?"), message: t("« {fiche} » (votre fiche) et « {account} » (inscrit avec un compte) sont la même personne : sa fiche, ses séances, paiements et notes rejoignent son compte.", { fiche: d.fiche.name, account: d.account.name }), confirm: t("Fusionner") })) return;
    try { await api(`/players/${d.fiche.id}/merge`, { method: "POST", body: { into: d.account.id } }); toast(t("Fiches fusionnées")); load(); onDone(); } catch (x) { toastError(x); }
  };
  return (
    <div className="card dup-card">
      <b><Icon name="users" size={16} /> {t(list.length > 1 ? "{n} joueurs inscrits ressemblent à vos fiches" : "{n} joueur inscrit ressemble à une de vos fiches", { n: list.length })}</b>
      {list.map((d) => (
        <div key={`${d.fiche.id}-${d.account.id}`} className="dup-row">
          <span className="small-p"><b>{d.account.name}</b> {t("(son compte)")} · <b>{d.fiche.name}</b> {t("(votre fiche)")} <span className="mut">· {t(d.why)}</span></span>
          <button className="small" onClick={() => merge(d)}>{t("Fusionner")}</button>
        </div>
      ))}
    </div>
  );
}

export default function Players({ playerId, openPlayer, closePlayer, go }) {
  const [list, setList] = useState(() => peek("/players") ?? []); // liste du dernier passage, tout de suite
  const [unpaid, setUnpaid] = useState({});
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [gender, setGender] = useState("all");
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ name: "", phone: "", email: "", gender: "M", category: "P100-" });
  const taken = useContactCheck(f.email, f.phone); // e-mail ou téléphone déjà utilisés
  const badEmail = emailProblem(f.email);
  const [err, setErr] = useState("");
  const [added, setAdded] = useState(null); // élève tout juste ajouté: son lien d'inscription
  const load = () => {
    api("/players").then(setList);
    api("/dashboard").then((d) => setUnpaid(Object.fromEntries(d.unpaid.map((u) => [u.player_id, u.amount_millimes]))));
  };
  useEffect(load, []);
  if (playerId) return <PlayerPage id={playerId} onBack={closePlayer} />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function add(e) {
    e.preventDefault();
    try {
      const first = list.length === 0; // premier élève: le guide « Bien démarrer » continue après l'envoi du lien
      const r = await api("/players", { method: "POST", body: { ...f, email: f.email.trim() || null } });
      let copied = false;
      try { await navigator.clipboard.writeText(location.origin + r.invite_path); copied = true; } catch { /* copie refusée: bouton « Copier » */ }
      setAdded({ ...r, copied, first });
      setF({ name: "", phone: "", email: "", gender: "M", category: "P100-" });
      setErr("");
      setAdding(false);
      load();
    } catch (x) {
      setErr(x.message);
    }
  }

  const shown = list
    .filter((p) => p.name.toLowerCase().includes(q.toLowerCase()) && (cat === "all" || tierOf(p.category) === cat) && (gender === "all" || p.gender === gender))
    .sort((a, b) => CATEGORIES.indexOf(b.category) - CATEGORIES.indexOf(a.category) || a.name.localeCompare(b.name));
  return (
    <>
      <h1>{t("Joueurs")} <span className="mut">({list.length})</span></h1>
      <CoachLink />
      <Duplicates onDone={load} />
      <div className="searchbox"><Icon name="search" size={18} /><input placeholder={t("Rechercher un joueur…")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="chips" style={{ marginBottom: 6 }}>
        <button className={"chip small" + (cat === "all" ? " on" : "")} onClick={() => setCat("all")}>{t("Tous")}</button>
        {[...TIERS].reverse().map((c) => <button key={c} className={"chip small" + (cat === c ? " on" : "")} onClick={() => setCat(c)}>{c}</button>)}
        <span className="vsep" />
        {[["all", t("Mixte")], ["M", t("Hommes")], ["F", t("Dames")]].map(([k, l]) => <button key={k} className={"chip small" + (gender === k ? " on" : "")} onClick={() => setGender(k)}>{l}</button>)}
      </div>

      {added?.invite_path && (
        <div className="card">
          <div className="row"><b><Icon name="checkCircle" size={16} /> {t("{name} est dans votre liste", { name: added.name })}</b><button className="small sec iconbtn" aria-label={t("Fermer")} onClick={() => setAdded(null)}><Icon name="x" size={15} /></button></div>
          {added.copied ? (
            <div className="note ok" style={{ marginTop: 8 }}>
              <Icon name="copy" size={14} /> <b>{t("Lien copié dans votre presse-papiers !")}</b> {t("Envoyez-le à {name} (WhatsApp, SMS, e-mail) : sa fiche est déjà remplie, il n'a plus qu'à créer son compte.", { name: added.name.split(" ")[0] })}
            </div>
          ) : <div className="mut small-p">{t("Copiez ce lien et envoyez-le à {name} : sa fiche est pré-remplie, il la complète et crée son compte.", { name: added.name.split(" ")[0] })}</div>}
          <InviteLink player={added} path={added.invite_path} onCopied={() => setAdded({ ...added, copied: true })} />
          {added.first && added.copied && !guideHidden() && (
            <button style={{ width: "100%", marginTop: 10 }} onClick={() => go("home")}><Icon name="arrowR" size={15} /> {t("C'est envoyé : continuer le guide")}</button>
          )}
        </div>
      )}
      {adding && (
        <form className="card" onSubmit={add}>
          <label className="field"><span className="mut">{t("Nom complet")}</span><input value={f.name} onChange={set("name")} required /></label>
          <label className="field"><span className="mut">{t("Téléphone (facultatif, 8 chiffres)")}</span><input inputMode="tel" placeholder="22 123 456" value={f.phone} onChange={set("phone")} aria-invalid={!!taken.phone} /></label>
          {taken.phone && <div className="err" role="alert">{taken.phone}</div>}
          <label className="field"><span className="mut">{t("E-mail (facultatif)")}</span><input type="email" value={f.email} onChange={set("email")} aria-invalid={!!(badEmail || taken.email)} /></label>
          {(badEmail || taken.email) && <div className="err" role="alert">{badEmail || taken.email}</div>}
          <div className="grid">
            <label className="field"><span className="mut">{t("Genre")}</span>
              <select value={f.gender} onChange={set("gender")}><option value="M">{t("Homme")}</option><option value="F">{t("Dame")}</option></select>
            </label>
            <label className="field"><span className="mut">{t("Classement")}</span>
              <select value={f.category} onChange={set("category")}>{CATEGORIES.map((c) => <option key={c} value={c}>{catOption(c)}</option>)}</select>
            </label>
          </div>
          {err && <div className="err">{err}</div>}
          <button style={{ width: "100%" }} disabled={!!(badEmail || taken.email || taken.phone)}>{t("Ajouter le joueur")}</button>
        </form>
      )}
      {shown.map((p) => (
        <div className="card row pl" key={p.id} onClick={() => openPlayer(p.id)}>
          <div className="row g10">
            <Avatar name={p.name} size={44} />
            <div><b>{p.name}</b>{p.vip && <span className="vip-tag"><Icon name="star" size={11} /> VIP</span>}<div className="mut">{p.parent ? <><span className="kid-badge">{t("Enfant")}</span> {t("parent : {name}", { name: p.parent.name })}{p.parent.phone ? ` · ${p.parent.phone}` : ""}</> : p.phone || t("Pas de téléphone")}{!p.parent && p.has_account && <> · <Icon name="shield" size={13} /> {t("compte actif")}{!p.email_verified && <span className="unverified"> · {t("e-mail non vérifié")}</span>}</>}{p.signup_status === "a_valider" && <span className="unverified"> · {t("inscription à confirmer")}</span>}{p.invite_path && <> · <Icon name="link" size={13} /> {t("lien à envoyer")}</>}</div></div>
          </div>
          <div style={{ textAlign: "right" }}>
            <CategoryBadge category={p.category} gender={p.gender} />
            {/* un seul montant chez ce coach: ce qu'il doit (séances non réglées + crédits passés dans le rouge), sinon ses crédits */}
            {unpaid[p.id] > 0
              ? <div className="red" style={{ fontSize: ".82rem" }}>{t("{amount} dû", { amount: tnd(unpaid[p.id]) })}</div>
              : p.credits_millimes > 0 && <div className="mut" style={{ fontSize: ".8rem" }}><Icon name="wallet" size={12} /> {t("{amount} de crédits", { amount: tnd(p.credits_millimes) })}</div>}
          </div>
        </div>
      ))}
      {!shown.length && list.length > 0 && <p className="mut">{t("Aucun joueur trouvé.")}</p>}
      {list.length === 0 && !adding && !added && (
        <div className="card empty first-player">
          <Icon name="userPlus" size={30} />
          <b>{t("Ajoutez votre premier élève")}</b>
          <div className="mut">{t("Touchez le bouton « + Joueur » en bas de l'écran : nom et niveau suffisent (téléphone facultatif). Il reçoit ensuite un lien pour créer son compte.")}</div>
        </div>
      )}
      <button className={"fab" + (list.length === 0 && !adding ? " hint-pulse" : "")} onClick={() => setAdding(!adding)}>{adding ? <><Icon name="x" size={18} /> {t("Fermer")}</> : <><Icon name="plus" size={18} /> {t("Joueur")}</>}</button>
    </>
  );
}
