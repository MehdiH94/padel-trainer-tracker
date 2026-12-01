import { useEffect, useRef, useState } from "react";
import { api, dayKey, dayLabel, exitPlayerMode, getProfile, hhmm, inPlayerMode, setProfile, setToken, tnd, toDate, useLive } from "./api.js";
import Icon from "./Icon.jsx";
import { Modal, toast, toastError } from "./feedback.jsx";
import { Book, CoachPage } from "./PlayerBook.jsx";
import { GroupPage } from "./PlayerGroup.jsx";
import { Planning } from "./PlayerPlanning.jsx";
import { Credits, Progression } from "./PlayerProgress.jsx";
import { DateBlock, KindPill, statusText, TZ } from "./PlayerShared.jsx";
import { VerifyBanner } from "./VerifyEmail.jsx";
import { FttCard, FttRankChip } from "./PlayerFtt.jsx";
import { PARENT_KEY, ProfileCard } from "./PlayerSetup.jsx";
import { AmericanoNews } from "./PlayerAmericano.jsx";
import { useRoute } from "./router.js";
import { t, LOCALE } from "./i18n.js";
import LangSwitch from "./LangSwitch.jsx";
import { Avatar, CATEGORIES, CategoryBadge, catOption, InstallCard, Loading, OfflineBar, PushCard, PushToggle, reduction } from "./ui.jsx";

// ---------------------------------------------------------------- Accueil
// Promotion d'un coach: ouvre la réservation sur ce coach et ce jour
function bookPromo(p, go) {
  try {
    sessionStorage.setItem("book-filters", JSON.stringify({ coachIds: [p.coach_id], day: toDate(p.start).toLocaleDateString("fr-CA", { timeZone: TZ }), kinds: ["individuel", "duo", "groupe"], period: "", hour: "", club: "" }));
  } catch { /* stockage indisponible */ }
  go("book");
}

// « 12 décembre » à partir de « 2026-12-12 »
const shortDay = (ymd) => new Date(ymd + "T12:00:00Z").toLocaleDateString(LOCALE, { day: "numeric", month: "long", timeZone: "UTC" });
const absenceText = (a) => (a.now ? t("absent jusqu'au {date}", { date: shortDay(a.end_date) }) : a.start_date === a.end_date ? t("absent le {date}", { date: shortDay(a.end_date) }) : t("absent du {start} au {end}", { start: shortDay(a.start_date), end: shortDay(a.end_date) })) + (a.reason ? ` (${a.reason})` : "");

// Autre horaire proposé par le coach (comme une invitation de réunion): accepter = séance acceptée à ce nouvel horaire
export const answerProposal = (bookingId, yes, reload) => api(`/me/bookings/${bookingId}/proposal`, { method: "POST", body: { accept: yes } })
  .then(() => { toast(yes ? t("C'est noté : séance acceptée à ce nouvel horaire") : t("Proposition refusée")); reload(); })
  .catch(toastError);

function ProposalCard({ s, reload }) {
  return (
    <div className="card proposal-card">
      <div className="mut small-p"><b>{s.coach_name}</b> {t("ne peut pas")} <s>{t("{day} à {time}", { day: dayLabel(s.start), time: hhmm(s.start) })}</s>{t(", mais vous propose :")}</div>
      <div className="row g10" style={{ alignItems: "flex-start", marginTop: 6 }}>
        <DateBlock iso={s.proposed_start} />
        <div style={{ flex: 1 }}>
          <b>{hhmm(s.proposed_start)} · {s.proposed_minutes} min</b>
          <div><KindPill kind={s.kind} /></div>
        </div>
      </div>
      <div className="actions">
        <button onClick={() => answerProposal(s.booking_id, true, reload)}><Icon name="check" size={16} /> {t("Accepter")}</button>
        <button className="sec" onClick={() => answerProposal(s.booking_id, false, reload)}>{t("Refuser")}</button>
      </div>
    </div>
  );
}

// Notifications de l'appli: messages des coachs (promotions, places libres, invitations, horaires proposés)
// et suivi des réservations. Ouvrir la liste les marque comme lues.
const NOTIF_ICON = { promo: "sparkles", place: "pin", invitation: "users", invitation_groupe: "users", contre_proposition: "clock", message: "bell", araignee: "activity", americano: "trophy" };
// Mon compte: notifications du téléphone, aide, suppression du compte (données effacées, historique anonyme chez les coachs)
// Famille: passer d'un profil à l'autre (le parent, ses enfants) avec le même compte
const switchTo = (id, headId) => { setProfile(id === headId ? null : id); location.href = "/"; };
// Sélecteur de profil: un bouton discret (avatar, prénom, ▾) qui ouvre la liste des profils de la famille.
// Dans le bandeau de l'accueil (dark) ou, sur les autres pages, en petite ligne quand un enfant est choisi.
function ProfileSwitch({ me, onDark }) {
  const [open, setOpen] = useState(false);
  const head = me.family?.[0]?.id;
  const shown = (me.family ?? []).filter((m) => m.kid || m.plays); // parent qui ne joue pas: seulement ses enfants
  if (shown.length < 2) return null;
  const cur = shown.find((m) => m.id === me.profile_id) ?? shown[0];
  const label = (m) => (m.id === head ? t("Moi") : m.name.split(" ")[0]);
  return (
    <>
      <button className={"profile-switch" + (onDark ? " dark" : "")} onClick={() => setOpen(true)} aria-label={t("Changer de profil")}>
        <Avatar name={cur.name} size={22} /><span>{label(cur)}</span><Icon name="chevD" size={14} />
      </button>
      {open && (
        <Modal onClose={() => setOpen(false)} label={t("Changer de profil")}>
          <b className="sheet-title">{t("Pour qui ?")}</b>
          <div className="profile-list">
            {shown.map((m) => (
              <button key={m.id} className={"profile-item" + (m.id === cur.id ? " on" : "")} onClick={() => (m.id === cur.id ? setOpen(false) : switchTo(m.id, head))}>
                <Avatar name={m.name} size={34} /><span><b>{label(m)}</b><small className="mut">{m.id === head ? m.name : t("Enfant · {name}", { name: m.name })}</small></span>
                {m.id === cur.id && <Icon name="check" size={16} />}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}

const thisYear = new Date().getFullYear();
const YEARS = Array.from({ length: 13 }, (_, i) => thisYear - 3 - i); // de 3 à 15 ans

function KidForm({ kid, onDone, onCancel }) {
  const [f, setF] = useState({ name: kid?.name ?? "", birth_year: kid?.birth_year ?? thisYear - 10, gender: kid?.gender ?? "M", category: kid?.category ?? "P25-" });
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(kid ? `/me/kids/${kid.id}` : "/me/kids", { method: kid ? "PUT" : "POST", body: { ...f, birth_year: +f.birth_year } });
      toast(kid ? t("Profil enregistré") : t("Profil de {name} ajouté", { name: f.name.split(" ")[0] }));
      onDone();
    } catch (x) { toastError(x); setBusy(false); }
  };
  return (
    <form className="card" onSubmit={save}>
      <label className="field"><span className="mut">{t("Prénom et nom")}</span><input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <div className="grid">
        <label className="field"><span className="mut">{t("Année de naissance")}</span>
          <select value={f.birth_year} onChange={(e) => setF({ ...f, birth_year: e.target.value })}>{YEARS.map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
        <label className="field"><span className="mut">{t("Niveau")}</span>
          <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{catOption(c)}</option>)}</select></label>
      </div>
      <div className="seg mini" style={{ margin: "4px 0 10px" }}>
        <button type="button" className={f.gender === "M" ? "on" : ""} onClick={() => setF({ ...f, gender: "M" })}>{t("Garçon")}</button>
        <button type="button" className={f.gender === "F" ? "on" : ""} onClick={() => setF({ ...f, gender: "F" })}>{t("Fille")}</button>
      </div>
      <div className="actions"><button type="button" className="sec" onClick={onCancel}>{t("Annuler")}</button><button disabled={busy}>{t("Enregistrer")}</button></div>
    </form>
  );
}

// Mes enfants: profils gérés depuis le compte du parent (moins de 16 ans, sans e-mail ni mot de passe)
function Kids({ me }) {
  const [edit, setEdit] = useState(null); // null, "new", ou l'enfant modifié
  const [del, setDel] = useState(null); // enfant dont on supprime le profil
  const [pw, setPw] = useState("");
  const kids = (me.family ?? []).filter((m) => m.kid);
  const head = me.family?.[0]?.id;
  const plays = me.family?.[0]?.plays !== false;
  const removeKid = async () => {
    try {
      await api(`/me/kids/${del.id}/delete`, { method: "POST", body: { password: pw } });
      setProfile(null);
      location.href = "/";
    } catch (x) { toastError(x); }
  };
  const togglePlays = async () => {
    try { await api("/me/plays", { method: "PUT", body: { plays: !plays } }); setProfile(null); location.href = "/"; } catch (x) { toastError(x); }
  };
  return (
    <div className="card">
      <b><Icon name="users" size={16} /> {t("Mes enfants")}</b>
      <p className="mut small-p">{t("Un profil par enfant de moins de 16 ans, avec votre compte : vous réservez et suivez sa progression pour lui. Changez de profil depuis l'accueil (votre prénom, en haut du bandeau).")}</p>
      {kids.map((k) => edit?.id === k.id ? <KidForm key={k.id} kid={k} onCancel={() => setEdit(null)} onDone={() => location.reload()} /> : (
        <div key={k.id} className="row kid-row">
          <span className="row g10"><Avatar name={k.name} size={28} /><span><b>{k.name}</b><small className="mut"> · {k.birth_year}</small></span></span>
          <span className="row g10"><button className="small sec" onClick={() => switchTo(k.id, head)}>{t("Ouvrir")}</button><button className="small sec iconbtn" aria-label={t("Modifier")} onClick={() => setEdit(k)}><Icon name="edit" size={14} /></button>
            <button className="small sec iconbtn" aria-label={t("Supprimer le profil de {name}", { name: k.name })} onClick={() => { setDel(k); setPw(""); }}><Icon name="trash" size={14} /></button></span>
        </div>
      ))}
      {del && (
        <div className="card warn-card" style={{ marginTop: 8 }}>
          <b>{t("Supprimer le profil de {name}", { name: del.name.split(" ")[0] })}</b>
          <p className="small-p">{t("Ses informations sont effacées. L'historique de ses séances reste chez ses coachs, de façon anonyme. Annulez d'abord ses séances à venir.")}</p>
          <label className="field"><span className="mut">{t("Votre mot de passe, pour confirmer")}</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" /></label>
          <div className="actions"><button className="sec" onClick={() => setDel(null)}>{t("Annuler")}</button><button className="danger" disabled={!pw} onClick={removeKid}>{t("Supprimer son profil")}</button></div>
        </div>
      )}
      {edit === "new" ? <KidForm onCancel={() => setEdit(null)} onDone={() => location.reload()} />
        : <button className="small" style={{ marginTop: 8 }} onClick={() => setEdit("new")}><Icon name="userPlus" size={15} /> {t("Ajouter un enfant")}</button>}
      {kids.length > 0 && (
        <label className="row g10 small-p" style={{ marginTop: 10, justifyContent: "flex-start" }}>
          <input type="checkbox" checked={plays} onChange={togglePlays} style={{ width: "auto" }} /> {t("Je joue aussi (mon profil apparaît chez mes coachs)")}
        </label>
      )}
    </div>
  );
}

function AccountSheet({ me, onClose }) {
  const [del, setDel] = useState(false);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    try {
      await api("/me/account/delete", { method: "POST", body: { password: pw } });
      setToken(null);
      location.href = "/";
    } catch (x) { toastError(x); setBusy(false); }
  };
  return (
    <Modal onClose={onClose} label={t("Mon compte")}>
      <div className="row"><b className="sheet-title">{t("Mon compte")}</b><button className="small sec iconbtn" aria-label={t("Fermer")} onClick={onClose}><Icon name="x" size={15} /></button></div>
      <p className="mut small-p">{me?.family?.[0]?.name ?? me?.name}{me?.email && !me.kid ? ` · ${me.email}` : ""}</p>
      <Kids me={me} />
      <div className="card"><PushToggle /></div>
      <div className="card row"><span>{t("Langue")}</span><LangSwitch /></div>
      <div className="actions" style={{ marginTop: 8 }}>
        <a className="btnlink small sec" href="/aide">{t("Aide et démos")}</a><a className="btnlink small sec" href="/faq">{t("Questions fréquentes")}</a><a className="btnlink small sec" href="/conditions">{t("Conditions")}</a>
      </div>
      {!del ? (
        <button className="link danger-txt" style={{ marginTop: 14 }} onClick={() => setDel(true)}>{me?.family?.some((m) => m.kid) ? t("Supprimer mon compte et les profils de mes enfants") : t("Supprimer mon compte")}</button>
      ) : (
        <div className="card warn-card" style={{ marginTop: 12 }}>
          <b>{t("Supprimer mon compte")}</b>
          <p className="small-p">{t("Vos informations (nom, e-mail, téléphone, objectifs, planning, avis) sont effacées et vous ne pourrez plus vous connecter. L'historique de vos séances reste chez vos coachs, de façon anonyme. Annulez d'abord vos séances à venir.")}</p>
          <label className="field"><span className="mut">{t("Votre mot de passe, pour confirmer")}</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" /></label>
          <div className="actions"><button className="sec" onClick={() => setDel(false)}>{t("Annuler")}</button><button className="danger" disabled={!pw || busy} onClick={remove}>{t("Supprimer définitivement")}</button></div>
        </div>
      )}
    </Modal>
  );
}

function Notifications({ data, go, reload, onClose }) {
  useEffect(() => { if (data.unread) api("/me/notifications/read", { method: "POST" }).catch(() => {}); }, []);
  const book = (n) => {
    try { sessionStorage.setItem("book-filters", JSON.stringify({ ...JSON.parse(sessionStorage.getItem("book-filters") || "{}"), coachIds: n.coach_id ? [n.coach_id] : [] })); } catch { /* stockage indisponible */ }
    onClose();
    go("book");
  };
  return (
    <Modal onClose={onClose} label={t("Notifications")}>
      <div className="row"><b className="sheet-title">{t("Notifications")}</b><button className="small sec iconbtn" aria-label={t("Fermer")} onClick={onClose}><Icon name="x" size={15} /></button></div>
      {data.items.length === 0 && <p className="mut">{t("Aucune notification pour l'instant.")}</p>}
      {data.items.map((n) => (
        <div key={n.id} className={"notif" + (n.read ? "" : " unread")}>
          <span className="news-ico"><Icon name={NOTIF_ICON[n.kind] ?? "bell"} size={16} /></span>
          <div style={{ flex: 1 }}>
            <b className="notif-title">{n.title}</b>
            <div className="mut small-p">{dayLabel(n.created_at)} · {hhmm(n.created_at)}</div>
            <div className="notif-body">{n.body}</div>
            {n.proposal?.open && (
              <div className="actions">
                <button className="small" onClick={() => { onClose(); answerProposal(n.proposal.booking_id, true, reload); }}>{t("Accepter")}</button>
                <button className="small sec" onClick={() => { onClose(); answerProposal(n.proposal.booking_id, false, reload); }}>{t("Refuser")}</button>
              </div>
            )}
            {(n.kind === "promo" || n.kind === "place") && <button className="small sec" style={{ marginTop: 6 }} onClick={() => book(n)}>{t("Voir les créneaux")}</button>}
            {n.kind === "invitation_groupe" && n.group_token && <button className="small" style={{ marginTop: 6 }} onClick={() => { onClose(); go(`groupe/${n.group_token}`); }}>{t("Voir l'invitation")}</button>}
            {n.kind === "invitation" && <button className="small sec" style={{ marginTop: 6 }} onClick={() => { onClose(); go("home"); }}>{t("Voir la proposition")}</button>}
            {n.kind === "araignee" && <button className="small sec" style={{ marginTop: 6 }} onClick={() => { onClose(); go("progress"); }}>{t("Voir ma progression")}</button>}
          </div>
        </div>
      ))}
    </Modal>
  );
}

// Accueil: ce qui compte maintenant. La prochaine séance (en couleur, orange le jour même), un impayé s'il y en a,
// réserver, puis « Quoi de neuf » (propositions, promotions, retours des coachs, résultats à saisir, absences):
// rien quand il n'y a rien de neuf. La progression détaillée est dans son onglet.
const DAY = 86400000;
const recent = (iso, days) => iso && Date.now() - toDate(iso).getTime() < days * DAY;

function NextSession({ s, go }) {
  if (!s) return <div className="next-card empty"><Icon name="calendar" size={18} /> {t("Aucune séance prévue : réservez la prochaine !")}</div>;
  const start = toDate(s.start);
  const today = dayKey(s.start) === dayKey(new Date().toISOString());
  const hoursLeft = Math.round((start - Date.now()) / 3600000);
  const when = today ? (hoursLeft <= 0 ? t("En cours") : t("Aujourd'hui · dans {n} h", { n: hoursLeft })) : hoursLeft < 48 && dayKey(new Date(Date.now() + DAY).toISOString()) === dayKey(s.start) ? t("Demain") : dayLabel(s.start);
  return (
    <button className={"next-card" + (today ? " today" : "")} onClick={() => go("planning")}>
      <span className="next-label">{t("Prochaine séance")}</span>
      <span className="next-when cap1">{when}</span>
      <span className="next-time">{hhmm(s.start)} <small>· {s.duration_min} min · {KIND_LABEL[s.kind]}</small></span>
      <span className="next-where"><Icon name="user" size={13} /> {s.coach_name}{s.club && <> · <Icon name="pin" size={13} /> {s.club}</>}</span>
      <span className={"next-status " + s.status}>{statusText(s)}</span>
    </button>
  );
}
const KIND_LABEL = { individuel: t("Seul"), duo: t("À deux"), groupe: t("En groupe") };

function Home({ me, sessions, progress, proposals, promos, events, go, reload }) {
  const answer = (p, what) => api(`/me/proposals/${p.id}/${what}`, { method: "POST" })
    .then(() => { toast(what === "accept" ? t("C'est noté, vous êtes inscrit !") : t("Proposition refusée")); reload(); })
    .catch(toastError);
  const debts = me.wallets.filter((w) => w.due_millimes > 0);
  // « Quoi de neuf »: seulement ce qui est récent ou à faire
  const news = [];
  const last = progress?.last_session;
  // retour du coach: affiché jusqu'à ce que le joueur l'ouvre une fois
  const fbKey = last && `seen-fb:${me.profile_id}:${last.start}`;
  let fbSeen = false;
  try { fbSeen = !!fbKey && localStorage.getItem(fbKey) === "1"; } catch { /* stockage indisponible */ }
  if (last && recent(last.start, 7) && !fbSeen) news.push({ k: "fb", icon: "message", tone: "ok", text: <>{t("Nouveau retour de votre coach sur la séance du {day}", { day: dayLabel(last.start) })}</>, go: "progress",
    seen: () => { try { localStorage.setItem(fbKey, "1"); } catch { /* stockage indisponible */ } } });
  // commentaire du coach sur un match ou un tournoi: affiché jusqu'à ce que le joueur l'ouvre une fois
  const seenKey = (e) => `seen-mfb:${me.profile_id}:${e.id}:${e.feedback_at}`;
  const isSeen = (e) => { try { return localStorage.getItem(seenKey(e)) === "1"; } catch { return false; } };
  events.filter((e) => e.coach_feedback && recent(e.feedback_at, 14) && !isSeen(e)).forEach((e) => news.push({ k: "m" + e.id, icon: "swords", tone: "ok", text: <><b>{e.coach_name}</b> {t(e.kind === "tournoi" ? "a commenté votre tournoi du {day}" : "a commenté votre match du {day}", { day: dayLabel(e.start) })}</>, go: "planning",
    seen: () => { try { localStorage.setItem(seenKey(e), "1"); } catch { /* stockage indisponible */ } } }));
  events.filter((e) => e.kind !== "autre" && toDate(e.start) < new Date() && recent(e.start, 14) && !e.result && e.rating == null).forEach((e) => news.push({ k: "r" + e.id, icon: "edit", tone: "warn", text: <>{t(e.kind === "tournoi" ? "Comment s'est passé votre tournoi du {day} ? Ajoutez le résultat." : "Comment s'est passé votre match du {day} ? Ajoutez le résultat.", { day: dayLabel(e.start) })}</>, go: "planning" }));
  sessions.upcoming.filter((s) => s.status === "invitation" && s.group).forEach((s) => news.push({ k: "g" + s.booking_id, icon: "users", tone: "ok", text: <><b>{s.group.host}</b> {t("vous invite à un entraînement le {day} à {time}", { day: dayLabel(s.start), time: hhmm(s.start) })}</>, go: `groupe/${s.group.token}` }));
  (me.absences ?? []).forEach((a, i) => news.push({ k: "a" + i, icon: "sun", tone: "warn", text: <><b>{a.coach_name}</b> {absenceText(a)}</> }));
  const counters = sessions.upcoming.filter((s) => s.status === "contre_proposition"); // autre horaire proposé par le coach
  const nothing = !proposals.length && !promos.length && !news.length && !counters.length;
  return (
    <>
      <div className="hero home-hero">
        <ProfileSwitch me={me} onDark />
        <div className="hero-top">{me.coach_name ? t("Votre coach · {name}", { name: me.coach_name }) : t("Bienvenue sur Padel Boost")}</div>
        <div className="row"><h1>{t("Salut {name}", { name: me.name.split(" ")[0] })}</h1><span className="hero-badges"><CategoryBadge category={me.category} /><FttRankChip onDark /></span></div>
        <NextSession s={sessions.upcoming[0]} go={go} />
      </div>

      <VerifyBanner me={me} />
      {debts.length > 0 && ( /* impayés: une petite ligne, « −75 TND · Coach » */
        <button className="debt-line" onClick={() => go("credits")} aria-label={t("Impayés")}>
          <Icon name="wallet" size={14} />
          {debts.map((w) => <span key={w.coach_id}><b>−{tnd(w.due_millimes)}</b> · {w.coach_name}</span>)}
          <Icon name="chevR" size={14} />
        </button>
      )}
      {!me.coach_name && (
        <div className="card" style={{ marginBottom: 10 }}>
          <b><Icon name="users" size={16} /> {t("Choisissez votre coach")}</b>
          <div className="mut small-p">{t("Vous n'avez pas encore de coach : découvrez-les dans « Réserver », avec leur page, leurs clubs et leurs prix. Votre première réservation vous rattache au coach choisi.")}</div>
        </div>
      )}
      <button className="cta" onClick={() => go("book")}><Icon name="calendar" size={20} /> {t("Réserver une séance")} <Icon name="chevR" size={18} /></button>
      <InstallCard />
      <PushCard />
      <ProfileCard me={me} onDone={reload} />

      {!nothing && <h2 className="accent-h"><Icon name="sparkles" size={16} /> {t("Quoi de neuf")}</h2>}
      {/* inscriptions (americanos, matchs, tournois FTT): une rangée à faire glisser */}
      <FttCard heading={nothing} lead={<AmericanoNews />} />
      {counters.map((s) => <ProposalCard key={s.booking_id} s={s} reload={reload} />)}
      {proposals.map((p) => (
        <div className="card proposal" key={p.id}>
          <div className="row g10" style={{ alignItems: "flex-start" }}>
            <DateBlock iso={p.start} />
            <div style={{ flex: 1 }}>
              <div className="mut small-p"><b>{p.coach_name}</b> {t("vous propose une séance")}</div>
              <div className="row"><b>{hhmm(p.start)} · {p.duration_min} min</b><KindPill kind={p.kind} /></div>
              {p.club && <div className="mut"><Icon name="pin" size={13} /> {p.club}</div>}
              <div className="partners">
                {p.partners.map((x) => <span key={x.name} className="partner"><Avatar name={x.name} size={22} /> {x.name.split(" ")[0]} <CategoryBadge category={x.category} /></span>)}
              </div>
              <div className="mut">{t(p.spots_left > 1 ? "{n} places libres" : "{n} place libre", { n: p.spots_left })} · <b>{tnd(p.price_millimes)}</b></div>
            </div>
          </div>
          <div className="actions">
            <button onClick={() => answer(p, "accept")}><Icon name="check" size={16} /> {t("Accepter")}</button>
            <button className="sec" onClick={() => answer(p, "decline")}>{t("Refuser")}</button>
          </div>
        </div>
      ))}
      {promos.map((p) => (
        <div className="card promo-card" key={p.id}>
          <div className="row g10" style={{ alignItems: "flex-start" }}>
            <DateBlock iso={p.start} />
            <div style={{ flex: 1 }}>
              <div className="row"><b>{hhmm(p.start)} · {p.club}</b><span className="promo-tag">{reduction(p)}</span></div>
              <div className="mut"><Icon name="user" size={13} /> {p.coach_name} · {t("terrain déjà réservé")}</div>
            </div>
          </div>
          <button style={{ width: "100%", marginTop: 10 }} onClick={() => bookPromo(p, go)}>{t("J'en profite")}</button>
        </div>
      ))}
      {news.length > 0 && (
        <div className="news">
          {news.map((n) => (
            <button key={n.k} className={"news-row " + n.tone} onClick={() => { n.seen?.(); if (n.go) go(n.go); }} disabled={!n.go}>
              <span className="news-ico"><Icon name={n.icon} size={16} /></span>
              <span className="news-txt">{n.text}</span>
              {n.go && <Icon name="chevR" size={15} />}
            </button>
          ))}
        </div>
      )}
      {/* Version bêta: rappels et confirmations uniquement par e-mail */}
    </>
  );
}

// Prévient le joueur quand une de ses réservations change pendant qu'il a l'appli ouverte
const NEWS = { confirmee: t("est confirmée"), acceptee: t("est acceptée par le coach"), attente_joueurs: t("est acceptée (en attente d'autres joueurs)") };
function announce(before, after) {
  if (!before) return;
  const old = Object.fromEntries(before.upcoming.filter((s) => s.booking_id).map((s) => [s.booking_id, s.status]));
  for (const s of after.upcoming) {
    if (s.booking_id && old[s.booking_id] && old[s.booking_id] !== s.status && NEWS[s.status]) {
      toast(t("Votre séance du {day} à {time} {status}", { day: dayLabel(s.start), time: hhmm(s.start), status: NEWS[s.status] }));
    }
  }
}

export default function PlayerApp() {
  const [[tab0 = "home", sub], setTab] = useRoute("home");
  const tab = tab0 === "mine" ? "planning" : tab0; // ancien lien « Mes séances »
  const [data, setData] = useState(null);
  const [bell, setBell] = useState(false);
  const [account, setAccount] = useState(false); // « Mon compte » // liste des notifications ouverte
  const last = useRef(null); // séances du chargement précédent: pour annoncer une validation du coach
  const load = () =>
    Promise.all([api("/me"), api("/me/sessions"), api("/me/progress"), api("/me/credits"), api("/me/proposals"), api("/me/promotions").catch(() => []), api("/me/events").catch(() => []),
      api("/me/notifications").catch(() => ({ items: [], unread: 0 }))])
      .then(([me, sessions, progress, credits, proposals, promos, events, notifs]) => {
        announce(last.current, sessions); // hors de setData: une mise à jour d'état doit rester pure
        last.current = sessions;
        setData({ me, sessions, progress, credits, proposals, promos, events, notifs });
      });
  useEffect(() => { load(); }, []);
  useLive(load); // la validation du coach apparaît sans se reconnecter
  if (!data) return <main><Loading hero rows={3} /></main>;
  const fam = data.me.family ?? [];
  let askKid = false; // compte parent tout juste créé: son premier enfant
  try { askKid = localStorage.getItem(PARENT_KEY) === "1" && !fam.some((m) => m.kid); } catch { /* stockage indisponible */ }
  if (askKid || (fam[0] && fam[0].plays === false && data.me.profile_id === fam[0].id)) { // parent qui ne joue pas
    const kid = fam.find((m) => m.kid);
    if (kid) { setProfile(fam[0].plays === false ? kid.id : null); location.reload(); return <main><Loading hero rows={3} /></main>; }
    return (
      <main id="main">
        <h1>{t("Bienvenue !")}</h1>
        <p className="mut">{t("Ajoutez le profil de votre enfant : vous réserverez et suivrez ses séances avec ce compte.")}</p>
        <KidForm onCancel={fam[0]?.plays === false ? () => { setToken(null); location.href = "/"; } : () => { try { localStorage.removeItem(PARENT_KEY); } catch { /* */ } location.reload(); }}
          onDone={() => { try { localStorage.removeItem(PARENT_KEY); } catch { /* stockage indisponible */ } location.reload(); }} />
      </main>
    );
  }
  const props = { ...data, go: setTab, reload: load };
  const todo = data.events.filter((e) => toDate(e.start) <= new Date() && !e.result && e.rating == null).length;
  const TABS = [["home", "home", t("Accueil")], ["progress", "activity", t("Progression")], ["book", "calendar", t("Réserver")], ["planning", "list", t("Planning")], ["credits", "wallet", t("Crédits")]];
  const badge = { home: data.proposals.length, planning: todo };
  return (
    <>
      <OfflineBar />
      <main id="main">
        {tab !== "home" && data.me.kid && <div className="profile-line"><ProfileSwitch me={data.me} /></div>}
        {tab === "home" && <Home {...props} />}
        {tab === "progress" && <Progression {...props} />}
        {tab === "book" && <Book {...props} key={sub ?? ""} coachParam={sub} />}
        {tab === "coach" && <CoachPage id={+sub} go={setTab} onBack={() => (history.length > 1 ? history.back() : setTab("book"))} />}
        {tab === "planning" && <Planning {...props} />}
        {tab === "credits" && <Credits {...props} />}
        {tab === "groupe" && <GroupPage token={sub} {...props} />}
      </main>
      <nav>
        {TABS.map(([k, icon, label]) => (
          <button key={k} className={(tab === "coach" ? "book" : tab) === k ? "on" : ""} aria-current={tab === k ? "page" : undefined} onClick={() => setTab(k)}>
            <span className="navico"><Icon name={icon} size={22} strokeWidth={tab === k ? 2.3 : 1.8} />{badge[k] > 0 && <b className="navbadge">{badge[k]}</b>}</span>
            {label}
          </button>
        ))}
      </nav>
      <div className="topbtns">
        {inPlayerMode() && <button className="coach-mode-btn" onClick={exitPlayerMode} title={t("Revenir en mode coach")} aria-label={t("Revenir en mode coach")}><Icon name="swords" size={15} /> {t("Coach")}</button>}
        <button className="bell" onClick={() => setBell(true)} title={t("Notifications")} aria-label={t("Notifications") + (data.notifs.unread ? " " + t("({n} non lues)", { n: data.notifs.unread }) : "")}>
          <Icon name="bell" size={17} />{data.notifs.unread > 0 && <b className="navbadge">{data.notifs.unread}</b>}
        </button>
        <button onClick={() => setAccount(true)} title={t("Mon compte")} aria-label={t("Mon compte")}><Icon name="user" size={17} /></button>
        <button onClick={() => { setToken(null); location.reload(); }} title={t("Se déconnecter")} aria-label={t("Se déconnecter")}><Icon name="logout" size={17} /></button>
      </div>
      {account && <AccountSheet me={data.me} onClose={() => setAccount(false)} />}
      {bell && <Notifications data={data.notifs} go={setTab} reload={load} onClose={() => { setBell(false); load(); }} />}
    </>
  );
}
