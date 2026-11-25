// « Continuer avec Google »: bouton officiel de Google (Google Identity Services), puis connexion au compte qui a
// cette adresse, ou profil à compléter pour un nouveau joueur (téléphone tunisien, genre, niveau…, conditions).
// iPhone avec l'appli installée: pas de script de Google (il empêchait le clavier de s'ouvrir dans les champs de
// l'appli installée); notre propre bouton ouvre directement la page de connexion de Google, qui renvoie le jeton
// sur /api/auth/google, puis l'appli reprend sur /google-retour.
import { useEffect, useRef, useState } from "react";
import { api, forgetCoach, isIos, isStandalone, setSession, viaCoach } from "./api.js";
import { lang, t } from "./i18n.js";
import { QuickFields } from "./PlayerSetup.jsx";
import { PageLinks, TermsCheck } from "./Pages.jsx";
import { CATEGORIES, catOption, PhoneTN, tnPhoneProblem } from "./ui.jsx";

const COACH_KEY = "google_coach_token"; // lien d'un coach: gardé le temps du passage chez Google (mode redirection)

let scriptPromise = null;
function loadScript() {
  scriptPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = resolve;
    s.onerror = () => { scriptPromise = null; reject(new Error("google")); };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

// Jeton reçu de Google: connexion, ou profil à compléter
async function signIn(credential, coachToken, onProfile) {
  const r = await api("/auth/google/login", { method: "POST", body: { credential } });
  if (r.need_profile) return onProfile({ ...r, coach_token: coachToken || null });
  if (r.taken_back) { // adresse jamais vérifiée avant: ancien mot de passe annulé, autres sessions fermées
    try { localStorage.setItem("notice", t("Compte sécurisé avec Google : votre ancien mot de passe ne marche plus et vos autres appareils ont été déconnectés. Continuez avec Google, ou choisissez un nouveau mot de passe avec « Mot de passe oublié ».")); } catch { /* stockage indisponible */ }
  }
  setSession(r, true);
  if (coachToken && r.role === "player") { // compte existant arrivé par le lien d'un coach: il devient son élève
    try { await api(`/auth/join/${coachToken}`, { method: "POST" }); forgetCoach(); } catch { /* lien périmé: connexion quand même */ }
  }
  location.href = "/";
}

const G_LOGO = (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.2C12.5 13.6 17.8 9.5 24 9.5z" /><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 7l7.2 5.6c4.2-3.9 7.1-9.6 7.1-17.1z" /><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C1 16.5 0 20.1 0 24s1 7.5 2.7 10.8l7.8-6.2z" /><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.2-5.6c-2 1.4-4.7 2.3-8.7 2.3-6.2 0-11.5-4.1-13.4-9.8l-7.9 6.2C6.6 42.6 14.6 48 24 48z" /></svg>
);

// Appli installée sur iPhone: page de connexion de Google ouverte directement (OpenID Connect, réponse par formulaire)
function DirectGoogleButton({ coachToken }) {
  const [cfg, setCfg] = useState(null);
  useEffect(() => { api("/auth/google/config").then(setCfg).catch(() => {}); }, []);
  const go = () => {
    const n = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    document.cookie = `g_state=${n}; Path=/api/auth/google; Max-Age=900; Secure; SameSite=None`;
    try { coachToken ? sessionStorage.setItem(COACH_KEY, coachToken) : sessionStorage.removeItem(COACH_KEY); } catch { /* stockage indisponible */ }
    const q = new URLSearchParams({ client_id: cfg.client_id, redirect_uri: `${location.origin}/api/auth/google`, response_type: "id_token",
      response_mode: "form_post", scope: "openid email profile", nonce: n, state: n, prompt: "select_account" });
    location.href = `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
  };
  return (
    <div className="google-btn">
      <button type="button" className="g-direct" disabled={!cfg} onClick={go}>{G_LOGO}<span>{t("Continuer avec Google")}</span></button>
    </div>
  );
}

export function GoogleButton({ coachToken: given, onProfile, onError }) {
  const coachToken = given || viaCoach(); // arrivé par le lien ou la page d'un coach
  if (isIos() && isStandalone()) return <DirectGoogleButton coachToken={coachToken} />;
  return <ScriptGoogleButton coachToken={coachToken} onProfile={onProfile} onError={onError} />;
}

function ScriptGoogleButton({ coachToken, onProfile, onError }) {
  const box = useRef(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    Promise.all([api("/auth/google/config"), loadScript()]).then(([cfg]) => {
      if (!alive || !box.current || !window.google?.accounts?.id) return;
      window.google.accounts.id.initialize({
        client_id: cfg.client_id,
        ux_mode: "popup",
        callback: (resp) => signIn(resp.credential, coachToken, onProfile).catch((x) => onError?.(x.message)),
      });
      window.google.accounts.id.renderButton(box.current, {
        theme: "outline", size: "large", shape: "pill", text: "continue_with", locale: lang, width: Math.min(box.current.offsetWidth || 320, 400),
      });
    }).catch(() => alive && setFailed(true));
    return () => { alive = false; };
  }, [coachToken]);
  if (failed) return <p className="mut small-p center">{t("La connexion avec Google n'est pas disponible pour le moment.")}</p>;
  return <div className="google-btn" ref={box} />;
}

export function OrLine() {
  return <div className="or-line"><span>{t("ou avec votre e-mail")}</span></div>;
}

// Premier passage avec Google: les informations que Google ne donne pas
export function GoogleProfile({ data, onCancel }) {
  const [f, setF] = useState({ name: data.name || "", phone: data.phone || "", gender: data.gender || "M", category: data.category || "P100-",
    dominant_hand: "droitier", side: "drive", goals: "", accept_terms: false, website: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setSession(await api("/auth/google/signup", { method: "POST", body: { ...f, signup: data.signup, coach_token: data.coach_token, base: location.origin } }), true);
      forgetCoach();
      location.href = "/";
    } catch (x) {
      setError(x.message);
      setBusy(false);
    }
  }
  return (
    <div className="login-wrap">
      <form className="login card" onSubmit={submit}>
        <img className="logo" src="/logo.svg" alt="" width="54" height="54" />
        <h1>{t("Dernière étape")}</h1>
        <p className="mut">{t("Connecté avec Google ({email}). Plus que votre téléphone et votre niveau :", { email: data.email })}</p>
        <label className="field"><span className="mut">{t("Nom complet")}</span><input autoComplete="name" value={f.name} onChange={set("name")} required /></label>
        <PhoneTN value={f.phone} onChange={(v) => setF({ ...f, phone: v })} />
        <QuickFields f={f} setF={setF} />
        <TermsCheck checked={f.accept_terms} onChange={(v) => setF({ ...f, accept_terms: v })} trap={f.website} onTrap={(v) => setF({ ...f, website: v })} />
        {error && <div className="err" role="alert">{error}</div>}
        <button style={{ width: "100%", marginTop: 8 }} disabled={busy || !!tnPhoneProblem(f.phone) || !f.accept_terms}>{t(busy ? "Création…" : "Créer mon compte")}</button>
        <button type="button" className="link center" style={{ display: "block", width: "100%", marginTop: 10 }} onClick={onCancel}>{t("Annuler")}</button>
        <PageLinks />
      </form>
    </div>
  );
}

// Retour de Google en mode redirection (iPhone, appli installée): /google-retour#c=<jeton>
export function GoogleReturn() {
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const credential = decodeURIComponent((location.hash.match(/c=([^&]+)/) || [])[1] || ""); // #e=1: annulé ou refusé
    history.replaceState(null, "", "/google-retour"); // le jeton ne reste pas dans l'adresse
    let coach = null;
    try { coach = sessionStorage.getItem(COACH_KEY); } catch { /* stockage indisponible */ }
    if (!credential) { setError(t("Connexion Google impossible : réessayez.")); return; }
    signIn(credential, coach, setProfile).catch((x) => setError(x.message));
  }, []);
  if (profile) return <GoogleProfile data={profile} onCancel={() => { location.href = "/connexion"; }} />;
  return (
    <div className="login-wrap">
      <div className="login card">
        <img className="logo" src="/logo.svg" alt="" width="54" height="54" />
        {error ? <><div className="err" role="alert">{error}</div><a className="btnlink" href="/connexion">{t("Se connecter")}</a></> : <div className="skel" style={{ height: 60 }} />}
      </div>
    </div>
  );
}
