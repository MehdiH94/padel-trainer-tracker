import { useEffect, useState } from "react";
import { BackButton } from "./Back.jsx";
import { api, emailProblem, forgetCoach, getRole, getToken, linkPath, rememberCoach, setNext, setSession, viaCoach } from "./api.js";
import Icon from "./Icon.jsx";
import { PARENT_KEY, ParentLink, QuickFields, WhoFor } from "./PlayerSetup.jsx";
import { CATEGORIES, catOption, PhoneTN, tnPhoneProblem } from "./ui.jsx";
import { PageLinks, TermsCheck } from "./Pages.jsx";
import { t } from "./i18n.js";
import { GoogleButton, GoogleProfile, OrLine } from "./GoogleSignIn.jsx";

// Inscription publique (lien de la page d'administration, publicité…): le joueur crée son compte sans coach.
// Il voit ensuite tous les coachs et en choisit un en réservant. Avec le lien d'un coach (/inscription/<jeton>,
// le même pour tous ses joueurs): il devient son élève (coach favori). Dans tous les cas, compte utilisable tout de
// suite, sans confirmation de l'administrateur: anti-robots à l'inscription, puis confirmation de l'e-mail.
export default function Signup({ coachToken: fromPath }) {
  if (fromPath) rememberCoach(fromPath);
  const coachToken = fromPath || viaCoach();
  const logged = !!getToken();
  const [f, setF] = useState({ name: "", phone: "", email: "", password: "", gender: "M", category: "P100-", dominant_hand: "droitier", side: "drive", goals: "", accept_terms: false, website: "", plays: true });
  const [coach, setCoach] = useState(null);
  useEffect(() => { if (coachToken) api(`/auth/join/${coachToken}`).then(setCoach).catch((x) => { if (fromPath) setError(x.message); else forgetCoach(); }); }, [coachToken]);
  // Déjà un compte joueur (connecté, ou après « J'ai déjà un compte »): il confirme l'ajout de ce coach (ou club)
  const [check, setCheck] = useState(null);
  useEffect(() => {
    if (!logged || !fromPath) return;
    if (getRole() !== "player") { location.replace("/"); return; }
    api(`/auth/join/${fromPath}/me`).then(setCheck).catch((x) => setError(x.message));
  }, []);
  const confirmJoin = () => api(`/auth/join/${fromPath}`, { method: "POST" }).then((r) => {
    forgetCoach();
    try { localStorage.setItem("notice", r.kind === "club" ? t("C'est fait : les coachs du club {name} sont maintenant dans vos coachs.", { name: r.coach_name }) : t("C'est fait : {name} est maintenant votre coach.", { name: r.coach_name })); } catch { /* stockage indisponible */ }
    location.replace("/");
  }).catch((x) => setError(x.message));
  const leave = () => { forgetCoach(); location.replace("/"); };
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [google, setGoogle] = useState(null); // inscription avec Google: profil à compléter
  const [parent, setParent] = useState(false); // « Compte parent » (option discrète)
  const toggleParent = () => { setParent(!parent); setF((x) => ({ ...x, plays: parent ? true : false })); };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const badEmail = emailProblem(f.email);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setSession(await api("/auth/signup", { method: "POST", body: { ...f, plays: parent ? f.plays : true, base: location.origin, coach_token: coachToken || null } }), true);
      forgetCoach();
      if (parent) try { localStorage.setItem(PARENT_KEY, "1"); } catch { /* stockage indisponible */ }
      location.href = "/";
    } catch (x) {
      setError(x.message);
      setBusy(false);
    }
  }
  if (google) return <GoogleProfile data={{ ...google, parent }} onCancel={() => setGoogle(null)} />;
  if (logged && fromPath) return (
    <div className="login-wrap"><div className="login card">
      <img className="logo" src="/logo.svg" alt="" width="54" height="54" />
      {error ? <><div className="err" role="alert">{error}</div><button style={{ width: "100%", marginTop: 8 }} onClick={leave}>{t("Retour à l'appli")}</button></>
        : !check ? <div className="skel" style={{ height: 60 }} />
        : check.already ? <>
            <h1>{check.name}</h1>
            <p>{check.message}</p>
            <button style={{ width: "100%", marginTop: 8 }} onClick={leave}>{t("OK")}</button>
          </>
        : <>
            <h1>{t(check.kind === "club" ? "Ajouter le club {name} ?" : "Ajouter {name} à vos coachs ?", { name: check.name })}</h1>
            <p className="mut">{check.kind === "club"
              ? t("Vous pourrez réserver chez les coachs qui entraînent à {name}, et ils pourront vous inviter.", { name: check.name })
              : t("Vous pourrez réserver chez {name}, et vous serez dans sa liste de joueurs (séances, americanos).", { name: check.name })}</p>
            <button style={{ width: "100%", marginTop: 8 }} onClick={confirmJoin}>{t("Oui, ajouter")}</button>
            <button type="button" className="link center" style={{ display: "block", width: "100%", marginTop: 10 }} onClick={leave}>{t("Non, merci")}</button>
          </>}
    </div></div>
  );
  return (
    <div className="login-wrap">
      <form className="login card" onSubmit={submit}>
        <BackButton />
        <img className="logo" src="/logo.svg" alt="" width="54" height="54" />
        <h1>{t("Créer mon compte")}</h1>
        <p className="mut">{coach ? (coach.kind === "club" ? t("Le club {name} vous invite : créez votre compte en 30 secondes et réservez avec ses coachs.", { name: coach.club_name }) : t("{name} vous invite : créez votre compte en 30 secondes.", { name: coach.coach_name })) : t("Gratuit, en 30 secondes.")}</p>
        <GoogleButton coachToken={coachToken} onProfile={setGoogle} onError={setError} />
        <OrLine />
        <label className="field"><span className="mut">{t("Nom complet")}</span><input autoComplete="name" value={f.name} onChange={set("name")} required /></label>
        <PhoneTN value={f.phone} onChange={(v) => setF({ ...f, phone: v })} />
        {parent && <WhoFor f={f} setF={setF} />}
        {(!parent || f.plays) && <QuickFields f={f} setF={setF} />}
        <label className="field"><span className="mut">{t("Votre e-mail")}</span><input type="email" autoComplete="email" value={f.email} onChange={set("email")} required aria-invalid={!!badEmail} /></label>
        {badEmail && <div className="err" role="alert">{badEmail}</div>}
        <label className="field"><span className="mut">{t("Mot de passe (6 caractères minimum)")}</span><input type="password" autoComplete="new-password" value={f.password} onChange={set("password")} required minLength={6} /></label>
        <TermsCheck checked={f.accept_terms} onChange={(v) => setF({ ...f, accept_terms: v })} trap={f.website} onTrap={(v) => setF({ ...f, website: v })} />
        {error && <div className="err" role="alert">{error}</div>}
        <button style={{ width: "100%", marginTop: 8 }} disabled={busy || !!badEmail || !!tnPhoneProblem(f.phone) || !f.accept_terms}>{t(busy ? "Création…" : "Créer mon compte")}</button>
        <a className="link center" href="/connexion" onClick={() => coachToken && setNext(linkPath(coachToken))} style={{ display: "block", marginTop: 10 }}>{t("J'ai déjà un compte")}</a>
        <ParentLink on={parent} onToggle={toggleParent} />
        <PageLinks />
      </form>
    </div>
  );
}
