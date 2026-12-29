// « Continuer avec Google »: bouton officiel de Google (Google Identity Services), puis connexion au compte qui a
// cette adresse, ou profil à compléter pour un nouveau joueur (téléphone tunisien, genre, niveau…, conditions).
// iPhone avec l'appli installée: Google ouvre sa page puis revient sur /google-retour (mode « redirection »).
import { useEffect, useRef, useState } from "react";
import { BackButton } from "./Back.jsx";
import { api, forgetCoach, isIos, isNative, isStandalone, linkPath, setSession, viaCoach } from "./api.js";
import { lang, t } from "./i18n.js";
import { PARENT_KEY, QuickFields, WhoFor } from "./PlayerSetup.jsx";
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
  // compte existant arrivé par un lien de coach ou de club: il confirme l'ajout sur la page du lien
  location.href = coachToken && r.role === "player" ? linkPath(coachToken) : "/";
}

export function GoogleButton({ coachToken: given, onProfile, onError }) {
  if (isNative()) return null; // application Android/iOS: Google refuse sa connexion dans la coquille
  const coachToken = given || viaCoach(); // arrivé par le lien ou la page d'un coach
  const box = useRef(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    Promise.all([api("/auth/google/config"), loadScript()]).then(([cfg]) => {
      if (!alive || !box.current || !window.google?.accounts?.id) return;
      const redirect = isIos() && isStandalone(); // appli installée sur iPhone: pas de fenêtre surgissante
      try { coachToken ? sessionStorage.setItem(COACH_KEY, coachToken) : sessionStorage.removeItem(COACH_KEY); } catch { /* stockage indisponible */ }
      window.google.accounts.id.initialize({
        client_id: cfg.client_id,
        ux_mode: redirect ? "redirect" : "popup",
        login_uri: `${location.origin}/api/auth/google`,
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
  if (isNative()) return null;
  return <div className="or-line"><span>{t("ou avec votre e-mail")}</span></div>;
}

// Premier passage avec Google: les informations que Google ne donne pas
export function GoogleProfile({ data, onCancel }) {
  const [f, setF] = useState({ name: data.name || "", phone: data.phone || "", gender: data.gender || "M", category: data.category || "P100-",
    dominant_hand: "droitier", side: "drive", goals: "", accept_terms: false, website: "", plays: !data.parent });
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
      if (data.parent) try { localStorage.setItem(PARENT_KEY, "1"); } catch { /* stockage indisponible */ }
      location.href = "/";
    } catch (x) {
      setError(x.message);
      setBusy(false);
    }
  }
  return (
    <div className="login-wrap">
      <form className="login card" onSubmit={submit}>
        <BackButton onClick={onCancel} />
        <img className="logo" src="/logo.svg" alt="" width="54" height="54" />
        <h1>{t("Dernière étape")}</h1>
        <p className="mut">{t("Connecté avec Google ({email}). Plus que votre téléphone et votre niveau :", { email: data.email })}</p>
        <label className="field"><span className="mut">{t("Nom complet")}</span><input autoComplete="name" value={f.name} onChange={set("name")} required /></label>
        <PhoneTN value={f.phone} onChange={(v) => setF({ ...f, phone: v })} />
        {data.parent && <WhoFor f={f} setF={setF} />}
        {(!data.parent || f.plays) && <QuickFields f={f} setF={setF} />}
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
    const credential = decodeURIComponent((location.hash.match(/c=([^&]+)/) || [])[1] || "");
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
