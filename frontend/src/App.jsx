import { useEffect, useState } from "react";
import Courts from "./Courts.jsx";
import Admin from "./Admin.jsx";
import Americano from "./Americano.jsx";
import Replace from "./Replace.jsx";
import SessionLink from "./SessionLink.jsx";
import Signup from "./Signup.jsx";
import Exercises from "./Exercises.jsx";
import Home from "./Home.jsx";
import Icon from "./Icon.jsx";
import Invite from "./Invite.jsx";
import PlayerApp from "./PlayerApp.jsx";
import Planning from "./Planning.jsx";
import Players from "./Players.jsx";
import Finance from "./Finance.jsx";
import Requests from "./Requests.jsx";
import SessionPlan from "./SessionPlan.jsx";
import Settings from "./Settings.jsx";
import VerifyEmail from "./VerifyEmail.jsx";
import { actingAs, api, enterPlayerMode, getRole, getToken, prefetch, setSession, setToken, stopActing, takeNext } from "./api.js";
import { QuickFields } from "./PlayerSetup.jsx";
import { FeedbackHost, Modal, toast, toastError } from "./feedback.jsx";
import { guideHidden, loadGuide, newlyDone } from "./guide.js";
import { useRoute } from "./router.js";
import { Avatar, CategoryBadge, OfflineBar, PhoneTN, tnPhoneProblem } from "./ui.jsx";
import { Faq, Help, PageLinks, Privacy, Terms, TermsCheck } from "./Pages.jsx";
import { CoachLanding, CoachPublic, Coaches, Landing, ResetPassword } from "./Public.jsx";
import { AmericanoLink } from "./PlayerAmericano.jsx";
import GuestBook from "./GuestBook.jsx";
import { GoogleButton, GoogleProfile, GoogleReturn, OrLine } from "./GoogleSignIn.jsx";
import LangSwitch from "./LangSwitch.jsx";
import { t } from "./i18n.js";

function Login() {
  const [f, setF] = useState({ email: "", password: "", name: "", phone: "", accept_terms: false, website: "" });
  const [remember, setRemember] = useState(localStorage.getItem("remember") !== "0"); // coché par défaut
  const [mode, setMode] = useState(location.hash === "#coach" ? "register" : "login"); // /connexion#coach: créer un espace coach
  const [sent, setSent] = useState(false); // « mot de passe oublié »: lien envoyé
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [google, setGoogle] = useState(null); // premier passage avec Google: profil à compléter
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      if (mode === "forgot") {
        await api("/auth/password/forgot", { method: "POST", body: { email: f.email, base: location.origin } });
        setSent(true);
        setBusy(false);
        return;
      }
      setSession(await api("/auth/" + mode, { method: "POST", body: { ...f, base: location.origin } }), remember);
      location.reload();
    } catch (x) {
      setErr(x.message);
      setBusy(false);
    }
  }
  if (google) return <GoogleProfile data={google} onCancel={() => setGoogle(null)} />;
  return (
    <div className="login-wrap">
      <form className="login card" onSubmit={submit}>
        <img className="logo" src="/logo.svg" alt="" width="54" height="54" />
        <h1>Padel Boost</h1>
        <p className="mut">{t(mode === "login" ? "Connectez-vous à votre espace" : mode === "forgot" ? "Recevez par e-mail un lien pour choisir un nouveau mot de passe." : "Créez votre espace coach")}</p>
        {mode === "login" && <><GoogleButton onProfile={setGoogle} onError={setErr} /><OrLine /></>}
        {mode === "forgot" && sent && <div className="note ok" role="status"><Icon name="mail" size={14} /> {t("Si un compte existe avec cette adresse, un e-mail vient de partir (regardez aussi dans les spams).")}</div>}
        {mode === "register" && <label className="field"><span className="mut">{t("Votre nom de coach")}</span><input value={f.name} onChange={set("name")} autoComplete="name" required /></label>}
        {mode === "register" && <PhoneTN value={f.phone} onChange={(v) => setF({ ...f, phone: v })} />}
        <label className="field"><span className="mut">{t("E-mail")}</span><input type="email" value={f.email} onChange={set("email")} autoComplete="email" required /></label>
        {mode !== "forgot" && <label className="field"><span className="mut">{t("Mot de passe")}</span><input type="password" value={f.password} onChange={set("password")} autoComplete={mode === "login" ? "current-password" : "new-password"} required /></label>}
        {mode !== "forgot" && <label className="check" style={{ margin: "4px 0 10px" }}>
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> {t("Rester connecté sur cet appareil")}
        </label>}
        {err && <div className="err" role="alert">{err}</div>}
        {mode === "register" && <TermsCheck checked={f.accept_terms} onChange={(v) => setF({ ...f, accept_terms: v })} trap={f.website} onTrap={(v) => setF({ ...f, website: v })} />}
        {mode === "register" && <p className="mut small-p">{t("Vous confirmerez votre adresse e-mail, puis un administrateur validera votre compte avant que vous puissiez commencer.")}</p>}
        <button style={{ width: "100%" }} disabled={busy || (mode === "register" && (!!tnPhoneProblem(f.phone) || !f.accept_terms))}>{t(busy ? "Envoi…" : mode === "login" ? "Se connecter" : mode === "forgot" ? "Recevoir un lien" : "Créer mon compte coach")}</button>
        {mode !== "login" && ( /* création d'un espace coach: seulement par la page des coachs (/coach → /connexion#coach) */
          <button type="button" className="link center" style={{ marginTop: 10 }} onClick={() => { setMode("login"); setErr(""); }}>
            {t(mode === "forgot" ? "Retour à la connexion" : "J'ai déjà un compte")}
          </button>
        )}
        {mode === "login" && <button type="button" className="link center" style={{ display: "block", marginTop: 6 }} onClick={() => { setMode("forgot"); setErr(""); setSent(false); }}>{t("Mot de passe oublié ?")}</button>}
        {mode === "login" && <a className="link center" href="/inscription" style={{ display: "block", marginTop: 6 }}>{t("Joueur ? Créer mon compte")}</a>}
        <div style={{ display: "flex", justifyContent: "center", marginTop: 12 }}><LangSwitch compact /></div>
        <PageLinks />
      </form>
    </div>
  );
}

// Recherche d'un joueur depuis n'importe quel écran du coach
function PlayerSearch({ onPick, onClose }) {
  const [players, setPlayers] = useState(null);
  const [q, setQ] = useState("");
  useEffect(() => { api("/players").then(setPlayers).catch(() => setPlayers([])); }, []);
  const norm = (t) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const shown = (players ?? []).filter((p) => norm(p.name + " " + p.phone).includes(norm(q))).slice(0, 8);
  return (
    <Modal onClose={onClose} label={t("Rechercher un joueur")}>
      <div className="searchbox"><Icon name="search" size={18} /><input placeholder={t("Nom ou téléphone…")} aria-label={t("Nom ou téléphone")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="searchlist">
        {players === null && <div className="skel" style={{ height: 44 }} />}
        {shown.map((p) => (
          <button key={p.id} className="searchrow" onClick={() => onPick(p.id)}>
            <Avatar name={p.name} size={32} /><span>{p.name}<small>{p.phone}</small></span><CategoryBadge category={p.category} />
          </button>
        ))}
        {players && !shown.length && <p className="mut center">{t("Aucun joueur trouvé.")}</p>}
      </div>
    </Modal>
  );
}

const TABS = [
  ["home", "home", t("Accueil"), Home],
  ["requests", "inbox", t("Demandes"), Requests],
  ["planning", "calendar", t("Planning"), Planning], // au milieu
  ["players", "users", t("Joueurs"), Players],
  ["finance", "wallet", t("Finance"), Finance],
];
const PAGES = { admin: Admin, americano: Americano, courts: Courts, settings: Settings, exercises: Exercises, session: SessionPlan };

function CoachApp() {
  const [[tab = "home", sub], go] = useRoute("home");
  const [summary, setSummary] = useState({ pending: 0, waiting_court: 0, to_notify: 0 });
  const [search, setSearch] = useState(false);
  const [playerMode, setPlayerMode] = useState(false); // « Mode joueur »: même compte, côté joueur
  // Guide « Bien démarrer »: après chaque enregistrement, une étape terminée est fêtée et le guide relancé
  const [guide, setGuide] = useState(null); // étapes du guide (null = guide fini ou masqué)
  const [bravo, setBravo] = useState(null); // étape qui vient d'être terminée
  const checkGuide = () => {
    if (guideHidden()) return setGuide(null);
    loadGuide().then((steps) => {
      const fresh = newlyDone(steps);
      setGuide(steps.every((s) => s.ok) && !fresh.length ? null : steps);
      // le premier élève n'est pas fêté ici: la page Joueurs montre d'abord son lien à envoyer, puis « continuer le guide »
      const shown = fresh.filter((s) => s.key !== "eleve");
      if (shown.length) setBravo(shown[shown.length - 1]);
    }).catch(() => {});
  };
  useEffect(() => {
    checkGuide();
    let t;
    const later = () => { clearTimeout(t); t = setTimeout(checkGuide, 400); }; // après la fin de l'enregistrement
    window.addEventListener("data:changed", later);
    return () => { window.removeEventListener("data:changed", later); clearTimeout(t); };
  }, []);
  const needPlayer = guide?.find((s) => !s.ok)?.key === "eleve"; // seulement quand c'est l'étape en cours du guide
  const refresh = () => api("/booking/summary").then(setSummary).catch(() => {});
  // données du planning chargées à l'avance, pendant que le coach regarde l'accueil: le planning s'ouvre tout de suite
  useEffect(() => {
    // puis les autres onglets (demandes, relances, réglages, exercices): chacun s'ouvre déjà rempli
    const t = setTimeout(() => prefetch(["/sessions", "/players", "/court-bookings", "/clubs", "/promotions", "/time-off", "/booking/requests",
      "/booking/settings", "/criteria", "/clubs/catalog", "/exercise-themes", "/exercises", "/strokes", "/dashboard"]), 1500);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 20000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { refresh(); }, [tab]);

  const Page = PAGES[tab] ?? TABS.find((t) => t[0] === tab)?.[3] ?? Home;
  const playerId = tab === "players" && sub ? +sub : null;
  const openPlayer = (id) => go(`players/${id}`);
  const navOn = ["courts", "exercises", "session", "americano"].includes(tab) ? "planning" : tab; // pages ouvertes depuis le planning
  const alerts = summary.pending + summary.to_notify + (summary.americano ?? 0); // ce qui attend une action du coach
  return (
    <>
      <OfflineBar />
      <main id="main"><Page key={tab + (sub ?? "")} sub={sub} go={go} openPlayer={openPlayer} playerId={playerId} closePlayer={() => go("players")} onBack={() => (history.length > 1 ? history.back() : go("home"))} summary={summary} refreshSummary={refresh} /></main>
      <nav aria-label={t("Navigation principale")}>
        <span className="brandmark"><img src="/logo.svg" alt="" width="26" height="26" /> Padel Boost</span>
        {TABS.map(([k, icon, label]) => (
          <button key={k} className={(navOn === k ? "on" : "") + (k === "players" && needPlayer && navOn !== "players" ? " hint-pulse" : "")} aria-current={navOn === k ? "page" : undefined} onClick={() => go(k)}>
            <span className="navico">
              <Icon name={icon} size={22} strokeWidth={navOn === k ? 2.3 : 1.8} />
              {k === "requests" && alerts > 0 && <b className="navbadge" aria-label={t("{n} à traiter", { n: alerts })}>{alerts}</b>}
            </span>
            {label}
          </button>
        ))}
      </nav>
      <div className="topbtns">
        {summary.admin && (
          <button onClick={() => go("admin")} title={t("Administration")} aria-label={t("Administration ({n} inscription(s) à confirmer)", { n: summary.signups })} className="navico">
            <Icon name="shield" size={17} />{summary.signups > 0 && <b className="navbadge">{summary.signups}</b>}
          </button>
        )}
        <button onClick={() => go("americano")} title={t("Americano")} aria-label={t("Americano")} className="topbtn-a">A</button>
        <button onClick={() => setPlayerMode(true)} title={t("Passer en mode joueur")} aria-label={t("Passer en mode joueur")}><Icon name="user" size={17} /></button>
        <button onClick={() => setSearch(true)} title={t("Rechercher un joueur")} aria-label={t("Rechercher un joueur")}><Icon name="search" size={17} /></button>
        <a className="topbtn" href="/aide" title={t("Aide et démos")} aria-label={t("Aide et démos")}><Icon name="help" size={17} /></a>
        <button onClick={() => go("settings")} title={t("Réglages")} aria-label={t("Réglages")}><Icon name="sliders" size={17} /></button>
        <button onClick={() => { setToken(null); location.hash = ""; location.reload(); }} title={t("Se déconnecter")} aria-label={t("Se déconnecter")}><Icon name="logout" size={17} /></button>
      </div>
      {bravo && <Bravo step={bravo} steps={guide} onClose={() => setBravo(null)} go={(to) => { setBravo(null); go(to); }} />}
      {playerMode && <PlayerModeSheet onClose={() => setPlayerMode(false)} />}
      {search && <PlayerSearch onClose={() => setSearch(false)} onPick={(id) => { setSearch(false); openPlayer(id); }} />}
    </>
  );
}

// Mode joueur (comme « hôte / voyageur »): le coach passe côté joueur avec le même compte. La première fois, son
// genre et son niveau de joueur; ensuite d'un toucher. Il revient avec « Mode coach ».
function PlayerModeSheet({ onClose }) {
  const [info, setInfo] = useState(null);
  const [f, setF] = useState({ gender: "M", category: "P100-" });
  const [busy, setBusy] = useState(false);
  const go = async (body) => {
    setBusy(true);
    try { enterPlayerMode(await api("/auth/player-mode", { method: "POST", body })); } catch (x) { toastError(x); setBusy(false); }
  };
  useEffect(() => { api("/auth/player-mode").then((r) => (r.exists ? go({}) : setInfo(r))).catch(toastError); }, []);
  return (
    <Modal onClose={onClose} label={t("Mode joueur")}>
      <b className="sheet-title">{t("Mode joueur")}</b>
      {!info ? <div className="skel" style={{ height: 80 }} /> : (
        <>
          <p className="mut small-p">{t("Avec le même compte, passez côté joueur : réservez des entraînements chez d'autres coachs, inscrivez-vous à vos americanos et à ceux des autres. Vous revenez en mode coach d'un toucher.")}</p>
          <QuickFields f={f} setF={setF} />
          <div className="actions"><button className="sec" onClick={onClose}>{t("Annuler")}</button><button disabled={busy} onClick={() => go(f)}>{t("Passer en mode joueur")}</button></div>
        </>
      )}
    </Modal>
  );
}

// Félicitations quand une étape du guide « Bien démarrer » vient d'être terminée
function Bravo({ step, steps, onClose, go }) {
  const all = steps ?? [];
  const done = all.filter((s) => s.ok).length;
  const next = all.find((s) => !s.ok);
  return (
    <Modal onClose={onClose} label={t("Étape terminée")}>
      <div className="bravo">
        <div className="bravo-ico" aria-hidden="true"><Icon name="checkCircle" size={34} /></div>
        <b className="sheet-title">{t(next ? "Bravo, une étape de plus !" : "Votre espace est prêt !")}</b>
        <p>{step.bravo}</p>
        {all.length > 0 && (
          <>
            <div className="bar"><div style={{ width: `${(done / all.length) * 100}%`, background: "var(--green)" }} /></div>
            <div className="mut small-p">{t(done > 1 ? "{done} étapes sur {total} terminées" : "{done} étape sur {total} terminée", { done, total: all.length })}{next ? t(" · prochaine : {label}", { label: next.label }) : t(" : vos joueurs peuvent réserver en ligne.")}</div>
          </>
        )}
        <div className="actions" style={{ flexDirection: "column" }}>
          {next && <button onClick={() => go("home")}><Icon name="arrowR" size={15} /> {t("Continuer le guide")}</button>}
          <button className="sec" onClick={onClose}>{t(next ? "Rester sur cette page" : "Super !")}</button>
        </div>
      </div>
    </Modal>
  );
}

// Bandeau quand l'administrateur agit dans l'espace d'un coach ou d'un joueur
function AdminBar() {
  return (
    <div className="admin-bar" role="status">
      <Icon name="shield" size={15} /> <span>{t("Mode administrateur · espace du {who}", { who: actingAs() })}</span>
      <button className="small" onClick={stopActing}>{t("Revenir à l'administration")}</button>
    </div>
  );
}

// Compte en attente (nouveau coach, joueur inscrit par le lien public): e-mail à vérifier, puis confirmation
// d'un administrateur. Rien d'autre n'est possible avant; l'écran se met à jour seul.
function Waiting({ acc, reload }) {
  const [sent, setSent] = useState(false);
  useEffect(() => { const t = setInterval(reload, 15000); return () => clearInterval(t); }, []);
  const emailOk = acc.email_verified; // « c'est fait » seulement quand le lien a vraiment été ouvert
  const resend = () => api("/auth/account/resend", { method: "POST", body: { base: location.origin } })
    .then(() => { setSent(true); toast(t("Nouveau lien envoyé à {email}", { email: acc.email })); }).catch(toastError);
  const logout = () => { setToken(null); location.reload(); };
  if (acc.signup_status === "refusee") return (
    <div className="login-wrap"><div className="login card center">
      <div className="bigcheck wait" style={{ margin: "0 auto 8px" }}><Icon name="alert" size={40} strokeWidth={1.6} /></div>
      <h1>{t("Compte refusé")}</h1>
      <p className="mut">{t("Un administrateur n'a pas confirmé ce compte. Contactez-le si vous pensez qu'il s'agit d'une erreur.")}</p>
      <button className="sec" style={{ width: "100%" }} onClick={logout}>{t("Se déconnecter")}</button>
    </div></div>
  );
  return (
    <div className="login-wrap">
      <div className="login card">
        <img className="logo" src="/logo.svg" alt="" width="54" height="54" />
        <h1>{t("Bienvenue {name} !", { name: acc.name.split(" ")[0] })}</h1>
        <p className="mut">{t(acc.role === "coach" ? "Votre compte coach est créé." : "Votre compte est créé.")} {t(emailOk ? "Encore une étape avant de pouvoir l'utiliser :" : "Encore deux étapes avant de pouvoir l'utiliser :")}</p>
        <ol className="wait-steps">
          <li className={emailOk ? "ok" : "now"}>
            <Icon name={emailOk ? "checkCircle" : "mail"} size={20} />
            <div>
              <b>{t("Confirmer votre adresse e-mail")}</b>
              {emailOk ? <div className="mut small-p">{t("C'est fait.")}</div> : (
                <>
                  <div className="small-p">{t("Ouvrez le lien envoyé à")} <b>{acc.email}</b> {t("(pensez à regarder dans les spams).")}</div>
                  <button className="small sec" style={{ marginTop: 6 }} disabled={sent} onClick={resend}>{t(sent ? "Lien renvoyé" : "Renvoyer le lien")}</button>
                </>
              )}
            </div>
          </li>
          <li className={emailOk ? "now" : ""}>
            <Icon name="shield" size={20} />
            <div>
              <b>{t("Confirmation par un administrateur")}</b>
              <div className="small-p">{t(acc.role === "coach" ? "Un administrateur va vérifier et confirmer votre compte. Vous recevrez un e-mail, et vous pourrez alors utiliser l'application : un guide vous montrera les premières étapes." : "Un administrateur va vérifier et confirmer votre compte. Vous recevrez un e-mail, et vous pourrez alors utiliser l'application.")}</div>
            </div>
          </li>
        </ol>
        <button style={{ width: "100%" }} onClick={reload}><Icon name="repeat" size={15} /> {t("Vérifier maintenant")}</button>
        <button className="link center" style={{ marginTop: 10, display: "block", width: "100%" }} onClick={logout}>{t("Se déconnecter")}</button>
      </div>
    </div>
  );
}

// Connecté: on vérifie d'abord que le compte n'est pas en attente
function Account() {
  const [acc, setAcc] = useState(null);
  const load = () => api("/auth/account").then((a) => setAcc((old) => {
    if (old?.pending && !a.pending) location.reload(); // confirmé pendant l'attente: l'appli s'ouvre
    return a;
  })).catch(() => setAcc({ pending: false }));
  useEffect(() => { load(); }, []);
  if (!acc) return <div className="login-wrap"><div className="login card"><div className="skel" style={{ height: 160 }} /></div></div>;
  if (acc.pending) return <Waiting acc={acc} reload={load} />;
  return getRole() === "player" ? <PlayerApp /> : <CoachApp />;
}

export default function App() {
  useEffect(() => { // message laissé avant un rechargement (ex. compte sécurisé avec Google)
    let msg = null;
    try { msg = localStorage.getItem("notice"); localStorage.removeItem("notice"); } catch { /* stockage indisponible */ }
    if (msg) setTimeout(() => toast(msg, { ms: 12000 }), 600);
  }, []);
  let page;
  const path = location.pathname;
  if (getToken()) { // connecté après un lien (séance, americano…): on y revient
    const next = takeNext();
    if (next && next !== path) { location.replace(next); return null; }
  }
  if (path.startsWith("/reinitialiser/")) page = <ResetPassword token={path.split("/")[2]} />; // nouveau mot de passe
  else if (path.startsWith("/reserver")) { // Réserver sans compte; un joueur connecté va sur son écran Réserver
    if (getToken() && getRole() === "player") { location.replace("/#/book"); return null; }
    page = <GuestBook />;
  }
  else if (path === "/coach" || path === "/coach/") page = <CoachLanding />; // page des coachs (lien envoyé directement)
  else if (path.startsWith("/coachs/")) page = <CoachPublic id={path.split("/")[2]} />; // page publique d'un coach
  else if (path.startsWith("/coachs")) page = <Coaches />;
  else if (path.startsWith("/confidentialite")) page = <Privacy />;
  else if (path.startsWith("/conditions")) page = <Terms />; // pages publiques: conditions, FAQ, aide et démos
  else if (location.pathname.startsWith("/faq")) page = <Faq />;
  else if (location.pathname.startsWith("/aide")) page = <Help />;
  else if (path.startsWith("/google-retour")) page = <GoogleReturn />; // retour de Google (iPhone, appli installée)
  else if (path.startsWith("/americano/")) page = <AmericanoLink token={path.split("/")[2]} />; // lien d'un americano partagé par un coach
  else if (location.pathname.startsWith("/invite/")) page = <Invite token={location.pathname.split("/")[2]} />;
  else if (location.pathname.startsWith("/inscription")) { // /inscription/<nom> = lien d'un coach, /inscription/club/<nom> = d'un club
    const [, , a, b] = location.pathname.split("/");
    page = <Signup coachToken={a === "club" ? (b ? `club:${b}` : null) : a || null} />;
  }
  else if (location.pathname.startsWith("/remplacer/")) page = <Replace token={location.pathname.split("/")[2]} />;
  else if (path.startsWith("/seance/")) page = <SessionLink token={path.split("/")[2]} />; // lien d'invitation d'une séance
  else if (location.pathname.startsWith("/verify/")) page = <VerifyEmail token={location.pathname.split("/")[2]} />;
  else if (!getToken()) page = path.startsWith("/connexion") ? <Login /> : <Landing />; // visiteur: page d'accueil du site
  else page = <Account />;
  return <>{actingAs() && getToken() && <AdminBar />}{page}<FeedbackHost /></>;
}
