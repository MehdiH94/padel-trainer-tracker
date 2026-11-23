// Fédération tunisienne de padel (fttlp.com) dans « Quoi de neuf »: prochain tournoi FTT et classement du joueur
// par son n° de licence (GET / PUT /me/ftt, données gardées par le serveur).
import { useEffect, useState } from "react";
import { api, peek } from "./api.js";
import Icon from "./Icon.jsx";
import { toast, toastError } from "./feedback.jsx";
import { t, LOCALE } from "./i18n.js";

const day = (iso) => new Date(iso + "T12:00:00").toLocaleDateString(LOCALE, { day: "numeric", month: "short" });
const range = (x) => (x.start === x.end ? t("Le {day}", { day: day(x.start) }) : t("Du {start} au {end}", { start: day(x.start), end: day(x.end) }));

function Ranking({ data, onSaved }) {
  const [edit, setEdit] = useState(false);
  const [value, setValue] = useState(data.licence ?? "");
  const [busy, setBusy] = useState(false);
  const save = (e) => {
    e.preventDefault();
    setBusy(true);
    api("/me/ftt", { method: "PUT", body: { licence: value } })
      .then((r) => { onSaved(r); setEdit(false); if (r.licence) toast(t("Licence enregistrée")); })
      .catch(toastError).finally(() => setBusy(false));
  };
  const r = data.ranking;
  if (edit || !r) {
    return (
      <form onSubmit={save} className="ftt-licence">
        <label className="mut small-p" htmlFor="ftt-licence">{data.licence && !r ? t("Licence {licence} introuvable.", { licence: data.licence }) + " " : ""}{t("Votre classement FTT : n° de licence")}</label>
        <div className="row g10">
          <input id="ftt-licence" value={value} onChange={(e) => setValue(e.target.value)} placeholder={t("ex. ELM1132Q")} autoCapitalize="characters" style={{ margin: 0, flex: 1 }} />
          <button className="small" disabled={busy || !value.trim()}>OK</button>
        </div>
      </form>
    );
  }
  return (
    <div className="ftt-rank">
      <span className="ftt-rank-n"><small>{t("Rang")}</small>{r.rank ?? "–"}</span>
      <span className="ftt-rank-txt"><b>{r.points != null ? t("{n} points", { n: r.points }) : t("Non classé")}</b><span className="mut small-p">{r.name} · {r.licence}</span></span>
      <button className="small sec iconbtn" aria-label={data.auto ? t("Ce n'est pas moi : entrer mon n° de licence") : t("Modifier le n° de licence")} title={data.auto ? t("Ce n'est pas vous ?") : t("Modifier")} onClick={() => setEdit(true)}><Icon name="edit" size={14} /></button>
    </div>
  );
}

export function FttCard({ heading }) {
  const [data, setData] = useState(() => peek("/me/ftt") ?? null);
  useEffect(() => { api("/me/ftt").then(setData).catch(() => {}); }, []);
  if (!data) return null;
  const [next, ...later] = data.next_tournaments ?? [];
  return (
    <>
      {heading && <h2 className="accent-h"><Icon name="sparkles" size={16} /> {t("Quoi de neuf")}</h2>}
      <div className="feed t-ftt">
        <span className="feed-ico"><Icon name="ball" size={18} /></span>
        <div className="feed-body">
          {next && (
            <>
              <span className="mut small-p">{t("Prochain tournoi FTT")}</span>
              <a className="feed-title" href={next.url} target="_blank" rel="noopener noreferrer"><b>{next.name}</b> <Icon name="link" size={13} /></a>
              <div className="feed-chips">
                <span><Icon name="calendar" size={12} /> {range(next)}</span>
                {next.club && <span><Icon name="pin" size={12} /> {next.club}</span>}
              </div>
              {later.length > 0 && <span className="mut small-p">{t("Puis :")} {later.map((x) => `${x.club || x.name} (${day(x.start)})`).join(" · ")}</span>}
            </>
          )}
          <Ranking data={data} onSaved={setData} />
        </div>
      </div>
    </>
  );
}
