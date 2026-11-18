// Fédération tunisienne de padel (fttlp.com) dans « Quoi de neuf »: prochain tournoi FTT et classement du joueur
// par son n° de licence (GET / PUT /me/ftt, données gardées par le serveur).
import { useEffect, useState } from "react";
import { api, peek } from "./api.js";
import Icon from "./Icon.jsx";
import { toast, toastError } from "./feedback.jsx";

const day = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
const range = (t) => (t.start === t.end ? `Le ${day(t.start)}` : `Du ${day(t.start)} au ${day(t.end)}`);

function Ranking({ data, onSaved }) {
  const [edit, setEdit] = useState(!data.licence);
  const [value, setValue] = useState(data.licence ?? "");
  const [busy, setBusy] = useState(false);
  const save = (e) => {
    e.preventDefault();
    setBusy(true);
    api("/me/ftt", { method: "PUT", body: { licence: value } })
      .then((r) => { onSaved(r); setEdit(!r.licence); if (r.licence) toast("Licence enregistrée"); })
      .catch(toastError).finally(() => setBusy(false));
  };
  if (edit) {
    return (
      <form onSubmit={save} style={{ marginTop: 10 }}>
        <label className="mut small-p" htmlFor="ftt-licence"><Icon name="trophy" size={13} /> Mon classement FTT : entrez votre n° de licence</label>
        <div className="row g10" style={{ marginTop: 4 }}>
          <input id="ftt-licence" value={value} onChange={(e) => setValue(e.target.value)} placeholder="ex. ELM1132Q" autoCapitalize="characters" style={{ margin: 0, flex: 1 }} />
          <button className="small" disabled={busy || !value.trim()}>OK</button>
        </div>
      </form>
    );
  }
  const r = data.ranking;
  return (
    <div className="row" style={{ marginTop: 10 }}>
      <span className="small-p">
        <Icon name="trophy" size={14} />{" "}
        {r ? <><b>{r.rank != null ? `${r.rank}${r.rank === 1 ? "er" : "e"}` : "Non classé"}</b>{r.points != null && <> · {r.points} points</>} <span className="mut">· licence {r.licence}</span></>
          : <span className="mut">Licence {data.licence} introuvable dans le classement FTT</span>}
      </span>
      <button className="small sec iconbtn" aria-label="Modifier le n° de licence" onClick={() => setEdit(true)}><Icon name="edit" size={14} /></button>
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
      {heading && <h2 className="accent-h"><Icon name="sparkles" size={16} /> Quoi de neuf</h2>}
      <div className="card" style={{ marginBottom: 10 }}>
        {next ? (
          <>
            <div className="mut small-p"><Icon name="trophy" size={13} /> Prochain tournoi FTT</div>
            <div style={{ marginTop: 4 }}><b>{next.name}</b></div>
            <div className="mut"><Icon name="calendar" size={13} /> {range(next)}{next.club && <> · <Icon name="pin" size={13} /> {next.club}</>}</div>
            {later.length > 0 && <div className="mut small-p" style={{ marginTop: 4 }}>Puis : {later.map((t) => `${t.name} (${day(t.start)})`).join(" · ")}</div>}
            <a className="link-p small-p" href={next.url} target="_blank" rel="noopener noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: 4, marginTop: 6 }}>
              Voir sur fttlp.com <Icon name="link" size={13} />
            </a>
          </>
        ) : null}
        <Ranking data={data} onSaved={setData} />
      </div>
    </>
  );
}
