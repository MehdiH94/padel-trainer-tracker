// Dictée pour les notes du coach. Le micro est un petit bouton rond dans le champ; pendant l'enregistrement, une
// barre remplace le bas du champ (point rouge, durée, niveau de la voix, Annuler, Terminé) et le texte apparaît au
// fur et à mesure: l'audio est découpé à chaque pause et chaque morceau est transcrit pendant que le coach continue
// de parler (service de transcription partagé de l'usine, voir backend routers/voice.py). À la fin, il ne reste que
// la dernière phrase à attendre.
import { useEffect, useRef, useState } from "react";
import { api, getToken } from "./api.js";
import Icon from "./Icon.jsx";
import { toast } from "./feedback.jsx";
import { isEn, t, tErr } from "./i18n.js";

const MAX_S = 180; // 3 minutes au plus
const RATE = 16000; // ce qu'attend le moteur de transcription
const MIN_MS = 1800, MAX_MS = 8000, PAUSE_MS = 300; // un morceau: dès une pause après 1,8 s, au plus 8 s
const supported = () => typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && !!(window.AudioContext || window.webkitAudioContext);

// Micro « chaud »: après une dictée, le micro et l'audio restent prêts 2 minutes, la dictée suivante démarre tout de
// suite (sans rallumer le micro ni redemander l'autorisation sur iPhone). Puis tout est éteint.
const WARM_MS = 120000;
const warm = { stream: null, ctx: null, timer: null };
function warmOff() {
  clearTimeout(warm.timer);
  warm.stream?.getTracks().forEach((x) => x.stop());
  warm.ctx?.close?.();
  warm.stream = warm.ctx = null;
}
function audioCtx() { // créé dans le geste de l'utilisateur (exigé par l'iPhone), réutilisé ensuite
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!warm.ctx || warm.ctx.state === "closed") warm.ctx = new Ctx();
  warm.ctx.resume?.();
  return warm.ctx;
}
async function micStream() {
  clearTimeout(warm.timer);
  if (warm.stream?.getAudioTracks().some((x) => x.readyState === "live")) return warm.stream;
  warm.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  return warm.stream;
}
function release() { clearTimeout(warm.timer); warm.timer = setTimeout(warmOff, WARM_MS); }
if (typeof window !== "undefined") window.addEventListener("pagehide", warmOff);

// Texte dicté ajouté au texte déjà écrit
export const addText = (prev, text) => (!text ? prev : prev && prev.trim() ? `${prev.trimEnd()}${/[.!?]$/.test(prev.trimEnd()) ? " " : ". "}${text}` : text);

function toWav(samples, from) {
  const ratio = from / RATE, n = Math.floor(samples.length / ratio);
  const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVE"); str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { // moyenne des échantillons regroupés (rééchantillonnage simple)
    const a = Math.floor(i * ratio), b = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let s = 0; for (let j = a; j < b; j++) s += samples[j];
    const x = Math.max(-1, Math.min(1, s / Math.max(1, b - a)));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

// Dictée disponible sur ce serveur ? (demandé une fois; sans service de transcription, pas de micro)
let availability = null;
const available = () => (availability ??= api("/voice/status").then((r) => !!r.available).catch(() => false));

// Le champ (input ou textarea) avec son micro. value / onChange: le texte du champ.
export default function MicField({ value, onChange, children }) {
  const [ok, setOk] = useState(false);
  useEffect(() => { let alive = true; available().then((v) => alive && setOk(v)); return () => { alive = false; }; }, []);
  const [state, setState] = useState("idle"); // idle / rec / finishing
  const [secs, setSecs] = useState(0);
  const [level, setLevel] = useState(0);
  const [pending, setPending] = useState(0);
  const r = useRef({});
  useEffect(() => () => r.current.teardown?.(), []);
  if (!supported() || !ok) return <div className="mic-field">{children}</div>;

  // morceaux réunis: un point entre deux morceaux quand le premier n'en a pas et que le suivant commence une phrase
  // et pas de point quand la phrase continue dans le morceau suivant (il commence par une minuscule)
  const joined = () => r.current.texts.reduce((acc, x) => {
    if (!acc) return x;
    if (/^[a-zà-ÿ]/.test(x)) return `${acc.replace(/\.$/, "")} ${x}`;
    return /[.!?…]$/.test(acc) ? `${acc} ${x}` : `${acc}. ${x}`;
  }, "");
  const show = () => onChange(addText(r.current.base, joined()));
  const send = (blob) => { // morceaux transcrits dans l'ordre, chacun avec la fin du texte déjà dicté comme contexte
    setPending((n) => n + 1);
    r.current.queue = r.current.queue.then(async () => {
      const fd = new FormData();
      fd.append("file", blob, "dictee.wav");
      fd.append("language", isEn ? "en" : "fr");
      fd.append("context", joined().slice(-300));
      try {
        const res = await fetch("/api/voice/transcribe", { method: "POST", body: fd, headers: { Authorization: `Bearer ${getToken()}` } });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(tErr(j.detail || t("La dictée n'est pas disponible pour le moment.")));
        if (j.text && !r.current.cancelled) { r.current.texts.push(j.text.trim()); show(); }
      } catch (x) {
        if (!r.current.warned) { r.current.warned = true; toast(x.message, { kind: "ko" }); }
      } finally { setPending((n) => n - 1); }
    });
  };
  // at: nombre de blocs envoyés (le reste reste pour le morceau suivant); par défaut tout
  const cut = (final, at) => {
    const c = r.current, n = at ?? c.buf.length, chunk = c.buf.slice(0, n);
    c.buf = c.buf.slice(n); c.levels = c.levels.slice(n);
    c.chunkMs = c.buf.reduce((m, x) => m + (x.length / c.rate) * 1000, 0);
    if (!chunk.length) return;
    const all = new Float32Array(chunk.reduce((n, x) => n + x.length, 0));
    let o = 0; chunk.forEach((x) => { all.set(x, o); o += x.length; });
    if (all.length / c.rate > (final ? 0.8 : 0.3) && c.voiced) send(toWav(all, c.rate)); // dernier bout trop court ou muet: ignoré
    c.voiced = false;
  };
  const start = async () => {
    // la barre s'affiche tout de suite; l'audio est préparé dans le même geste (exigé par l'iPhone)
    setSecs(0); setState("starting");
    const ctx = audioCtx();
    let stream;
    try { stream = await micStream(); }
    catch { warmOff(); setState("idle"); toast(t("Micro refusé : autorisez-le pour Padel Boost dans les réglages du téléphone."), { kind: "ko" }); return; }
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const c = r.current = { base: value || "", texts: [], buf: [], levels: [], chunkMs: 0, silentMs: 0, voiced: false, rate: ctx.sampleRate,
      queue: Promise.resolve(), cancelled: false, warned: false, recent: [] };
    let t0 = Date.now(), lastLevel = 0;
    proc.onaudioprocess = (e) => {
      const d = e.inputBuffer.getChannelData(0);
      c.buf.push(new Float32Array(d));
      let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] * d[i];
      const rms = Math.sqrt(s / (d.length / 4)), ms = (d.length / c.rate) * 1000;
      c.chunkMs += ms;
      c.levels.push(rms);
      // seuil de pause qui suit le bruit ambiant: un peu au-dessus du niveau le plus bas des 3 dernières secondes
      c.recent.push(rms); if (c.recent.length > Math.ceil(3000 / ms)) c.recent.shift();
      const floor = [...c.recent].sort((a, b) => a - b)[Math.floor(c.recent.length * 0.1)] ?? 0;
      const quiet = rms < Math.max(0.006, floor * 1.8 + 0.002);
      if (quiet) c.silentMs += ms; else { c.silentMs = 0; c.voiced = true; }
      if (c.chunkMs > MIN_MS && c.silentMs >= PAUSE_MS && c.voiced) cut(false); // une pause: ce morceau part
      else if (c.chunkMs > MAX_MS) { // pas de pause: on coupe au moment le plus calme des 2 dernières secondes
        const from = Math.max(1, c.levels.length - Math.ceil(2000 / ms));
        let best = from; for (let i = from; i < c.levels.length; i++) if (c.levels[i] < c.levels[best]) best = i;
        cut(false, best + 1);
      }
      if (Date.now() - lastLevel > 90) { lastLevel = Date.now(); setLevel(Math.min(1, rms * 25)); }
    };
    src.connect(proc); proc.connect(ctx.destination);
    c.timer = setInterval(() => { const n = Math.floor((Date.now() - t0) / 1000); setSecs(n); if (n >= MAX_S) finish(); }, 250);
    c.teardown = () => { clearInterval(c.timer); try { proc.disconnect(); src.disconnect(); } catch { /* déjà arrêté */ } release(); c.teardown = null; }; // micro gardé prêt un moment
    setSecs(0); setState("rec");
  };
  const finish = () => {
    const c = r.current;
    if (!c.teardown) return;
    cut(true); c.teardown(); setState("finishing");
    c.queue.then(() => setState("idle"));
  };
  const cancel = () => {
    const c = r.current;
    c.cancelled = true; c.teardown?.(); onChange(c.base); setState("idle");
  };
  const mmss = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  const bars = [0.5, 0.8, 1, 0.7, 0.4];
  return (
    <div className={"mic-field" + (state !== "idle" ? " on" : "")}>
      {children}
      {state === "idle" && (
        <button type="button" className="mic-btn" onClick={start} aria-label={t("Dicter")} title={t("Dicter")}><Icon name="mic" size={17} /></button>
      )}
      {state !== "idle" && (
        <div className="mic-bar" role="status">
          {state === "rec" ? <span className="mic-dot" /> : <span className="mic-spin" />}
          <span className="mic-time">{state === "rec" ? mmss : state === "starting" ? t("Micro…") : t("Transcription…")}</span>
          {state === "rec" && <span className="mic-level" aria-hidden="true">{bars.map((b, i) => <i key={i} style={{ transform: `scaleY(${0.15 + level * b})` }} />)}</span>}
          {state === "rec" && pending > 0 && <span className="mic-live">{t("en direct")}</span>}
          {state !== "starting" && <button type="button" className="mic-cancel" onClick={cancel} aria-label={t("Annuler la dictée")}><Icon name="x" size={16} /></button>}
          {state === "rec" && <button type="button" className="mic-done" onClick={finish} aria-label={t("Terminer la dictée")}><Icon name="check" size={17} /></button>}
        </div>
      )}
    </div>
  );
}
