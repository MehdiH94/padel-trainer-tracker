// Americano côté joueur: ceux de ses coachs dans « Quoi de neuf » (demander sa place, le coach confirme),
// et la page du lien partagé par un coach (/americano/<jeton>: rejoindre directement, compte créé d'abord au besoin).
import { useEffect, useState } from "react";
import { api, getRole, getToken, setNext, toDate } from "./api.js";
import Icon from "./Icon.jsx";
import { FeedbackHost, toast, toastError } from "./feedback.jsx";

const TZ = "Africa/Tunis";
const fmtWhen = (iso) => iso ? toDate(iso).toLocaleString("fr-FR", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : "Date à préciser";
const dur = (m) => (m % 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}` : `${m / 60}h`);

function Facts({ a }) {
  return (
    <div className="am-facts">
      <span className="cap1"><Icon name="calendar" size={14} /> {fmtWhen(a.start)} · {dur(a.minutes)}</span>
      {a.club && <span><Icon name="pin" size={14} /> {a.club}</span>}
      <span><Icon name="target" size={14} /> {a.level}</span>
      <span><Icon name="users" size={14} /> {a.count} / {a.max_players} inscrits{a.confirmed ? " · confirmé" : ` · confirmé dès ${a.min_players}`}</span>
    </div>
  );
}

// « Quoi de neuf »: les americanos de mes coachs
export function AmericanoNews() {
  const [list, setList] = useState([]);
  const load = () => api("/me/americanos").then(setList).catch(() => {});
  useEffect(() => { load(); }, []);
  const act = async (a, method) => {
    try {
      const r = await api(method === "DELETE" ? `/me/americanos/${a.id}/entry` : `/me/americanos/${a.id}/request`, { method });
      toast(method === "DELETE" ? "C'est noté : vous ne participez plus" : r.status === "confirme" ? "Vous êtes inscrit" : "Demande envoyée : le coach vous confirme votre place");
      load();
    } catch (x) { toastError(x); }
  };
  if (!list.length) return null;
  return list.map((a) => (
    <div key={a.id} className="card am-news">
      <div className="row"><b><Icon name="trophy" size={16} /> Americano · {a.name}</b>{a.my_status === "confirme" && <span className="am-badge done"><Icon name="check" size={12} /> Inscrit</span>}</div>
      <span className="mut small-p">Organisé par {a.coach.name}</span>
      <Facts a={a} />
      {!a.my_status || a.my_status === "refuse" ? (
        a.my_status === "refuse" ? <span className="mut small-p">Pas de place pour vous cette fois-ci.</span>
          : <button className="small" disabled={a.count >= a.max_players} onClick={() => act(a, "POST")}>{a.count >= a.max_players ? "Complet" : <><Icon name="send" size={14} /> Demander ma place</>}</button>
      ) : (
        <div className="row" style={{ justifyContent: "flex-start", gap: 10 }}>
          <span className="mut small-p">{a.my_status === "demande" ? "Demande envoyée : en attente du coach." : "Votre place est validée."}</span>
          <button className="link small-p" onClick={() => act(a, "DELETE")}>{a.my_status === "demande" ? "Annuler ma demande" : "Me retirer"}</button>
        </div>
      )}
    </div>
  ));
}

// Page du lien partagé par le coach
export function AmericanoLink({ token }) {
  const logged = !!getToken();
  const player = logged && getRole() === "player";
  const [a, setA] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    api(player ? `/me/americano/${token}` : `/public/americano/${token}`).then(setA).catch((x) => setErr(x.message));
  }, [token]);
  const join = async () => {
    setBusy(true);
    try { await api(`/me/americano/${token}/join`, { method: "POST" }); setDone(true); toast("Vous êtes inscrit !"); } catch (x) { toastError(x); }
    setBusy(false);
  };
  const away = (href) => { setNext(location.pathname); location.href = href; };
  const ended = a && (a.cancelled || a.launched);
  const full = a && a.count >= a.max_players;
  const mine = done || a?.my_status === "confirme";
  return (
    <div className="page-wrap">
      <div className="page">
        <div className="page-top">
          <a href="/" className="page-brand"><img src="/logo.svg" alt="" width="28" height="28" /> Padel Boost</a>
          {logged && <a className="btnlink small" href="/">Mon espace</a>}
        </div>
        {err && <p className="err">{err}</p>}
        {!a && !err && <div className="skel" style={{ height: 220 }} />}
        {a && (
          <>
            <section className="hero am-hero">
              <div>
                <span className="pill">Americano</span>
                <h1>{a.name}</h1>
                <p>Organisé par {a.coach.name}. Les partenaires changent à chaque tour, chacun additionne ses points.</p>
              </div>
              <Icon name="trophy" size={44} />
            </section>
            <div className="card"><Facts a={a} />
              {a.players?.length > 0 && <p className="mut small-p" style={{ margin: "8px 0 0" }}>Déjà inscrits : {a.players.join(", ")}</p>}
            </div>
            {mine ? (
              <div className="note ok" role="status"><Icon name="checkCircle" size={16} /> C'est bon, vous êtes inscrit. {a.coach.name.split(" ")[0]} vous retrouvera dans ses joueurs. <a className="link" href="/">Ouvrir mon espace</a></div>
            ) : ended ? <p className="note">{a.cancelled ? "Cet americano a été annulé." : "Le tournoi a déjà commencé."}</p>
              : full ? <p className="note">Cet americano est complet.</p>
                : player ? (
                  <button className="am-cta" disabled={busy} onClick={join}><Icon name="userPlus" size={18} /> Rejoindre l'americano</button>
                ) : logged ? (
                  <p className="mut">Vous êtes connecté avec un compte coach : ouvrez ce lien depuis un compte joueur pour vous inscrire.</p>
                ) : (
                  <div className="land-cta">
                    <button className="am-cta" onClick={() => away(a.signup_path)}><Icon name="userPlus" size={18} /> Créer mon compte et rejoindre</button>
                    <button className="sec am-cta" onClick={() => away("/connexion")}>J'ai déjà un compte : me connecter</button>
                  </div>
                )}
          </>
        )}
      </div>
      <FeedbackHost />
    </div>
  );
}
