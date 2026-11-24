import { useEffect, useState } from "react";
import { api, emailProblem, setSession } from "./api.js";
import Icon from "./Icon.jsx";
import { ProfileQuestions } from "./PlayerSetup.jsx";
import { CATEGORIES, catOption, PhoneTN, tnPhoneProblem } from "./ui.jsx";
import { PageLinks, TermsCheck } from "./Pages.jsx";
import { t } from "./i18n.js";
import { GoogleButton, GoogleProfile, OrLine } from "./GoogleSignIn.jsx";

// Inscription publique (lien de la page d'administration, publicité…): le joueur crée son compte sans coach.
// Il voit ensuite tous les coachs et en choisit un en réservant. Avec le lien d'un coach (/inscription/<jeton>,
// le même pour tous ses joueurs): il devient son élève (coach favori). Dans tous les cas, compte utilisable tout de
// suite, sans confirmation de l'administrateur: anti-robots à l'inscription, puis confirmation de l'e-mail.
export default function Signup({ coachToken }) {
  const [f, setF] = useState({ name: "", phone: "", email: "", password: "", gender: "M", category: "P100-", dominant_hand: "droitier", side: "drive", goals: "", accept_terms: false, website: "" });
  const [coach, setCoach] = useState(null);
  useEffect(() => { if (coachToken) api(`/auth/join/${coachToken}`).then(setCoach).catch((x) => setError(x.message)); }, [coachToken]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [google, setGoogle] = useState(null); // inscription avec Google: profil à compléter
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const badEmail = emailProblem(f.email);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setSession(await api("/auth/signup", { method: "POST", body: { ...f, base: location.origin, coach_token: coachToken || null } }), true);
      location.href = "/";
    } catch (x) {
      setError(x.message);
      setBusy(false);
    }
  }
  if (google) return <GoogleProfile data={google} onCancel={() => setGoogle(null)} />;
  return (
    <div className="login-wrap">
      <form className="login card" onSubmit={submit}>
        <img className="logo" src="/logo.svg" alt="" width="54" height="54" />
        <h1>{t("Créer mon compte")}</h1>
        <p className="mut">{coach ? t("{name} vous invite à créer votre compte : réservez vos séances avec lui et suivez votre progression.", { name: coach.coach_name }) : t("Réservez vos séances de padel avec le coach de votre choix et suivez votre progression.")}</p>
        <GoogleButton coachToken={coachToken} onProfile={setGoogle} onError={setError} />
        <OrLine />
        <label className="field"><span className="mut">{t("Nom complet")}</span><input autoComplete="name" value={f.name} onChange={set("name")} required /></label>
        <PhoneTN value={f.phone} onChange={(v) => setF({ ...f, phone: v })} />
        <div className="grid">
          <label className="field"><span className="mut">{t("Genre")}</span><select value={f.gender} onChange={set("gender")}><option value="M">{t("Homme")}</option><option value="F">{t("Dame")}</option></select></label>
          <label className="field"><span className="mut">{t("Votre niveau")}</span><select value={f.category} onChange={set("category")}>{CATEGORIES.map((c) => <option key={c} value={c}>{catOption(c)}</option>)}</select></label>
        </div>
        <ProfileQuestions f={f} setF={setF} />
        <label className="field"><span className="mut">{t("Votre e-mail")}</span><input type="email" autoComplete="email" value={f.email} onChange={set("email")} required aria-invalid={!!badEmail} /></label>
        {badEmail && <div className="err" role="alert">{badEmail}</div>}
        <label className="field"><span className="mut">{t("Mot de passe (6 caractères minimum)")}</span><input type="password" autoComplete="new-password" value={f.password} onChange={set("password")} required minLength={6} /></label>
        <p className="mut small-p" style={{ margin: "6px 0 0" }}><Icon name="bell" size={13} /> {t("Rappels de séance et confirmations envoyés par e-mail.")}</p>
        <TermsCheck checked={f.accept_terms} onChange={(v) => setF({ ...f, accept_terms: v })} trap={f.website} onTrap={(v) => setF({ ...f, website: v })} />
        {error && <div className="err" role="alert">{error}</div>}
        <button style={{ width: "100%", marginTop: 8 }} disabled={busy || !!badEmail || !!tnPhoneProblem(f.phone) || !f.accept_terms}>{t(busy ? "Création…" : "Créer mon compte")}</button>
        <a className="link center" href="/connexion" style={{ display: "block", marginTop: 10 }}>{t("J'ai déjà un compte")}</a>
        <PageLinks />
      </form>
    </div>
  );
}
