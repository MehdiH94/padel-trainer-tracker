// Dictée pour les notes du coach: enregistrement au micro du téléphone, transcrit par le service de transcription
// partagé de l'usine (voir backend routers/voice.py), puis le texte est ajouté au champ.
import { useEffect, useRef, useState } from "react";
import { getToken } from "./api.js";
import Icon from "./Icon.jsx";
import { toast } from "./feedback.jsx";
import { isEn, t, tErr } from "./i18n.js";

const MAX_S = 180; // 3 minutes au plus
const supported = () => typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof window.MediaRecorder !== "undefined";
const pickType = () => ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((m) => window.MediaRecorder.isTypeSupported?.(m)) ?? "";

export default function Dictation({ onText, label }) {
  const [state, setState] = useState("idle"); // idle / rec / busy
  const [secs, setSecs] = useState(0);
  const rec = useRef(null);
  const timer = useRef(null);
  useEffect(() => () => { clearInterval(timer.current); rec.current?.stream?.getTracks().forEach((x) => x.stop()); }, []);
  if (!supported()) return null;

  const send = async (blob, type) => {
    setState("busy");
    const fd = new FormData();
    fd.append("file", blob, type.includes("mp4") ? "dictee.m4a" : type.includes("ogg") ? "dictee.ogg" : "dictee.webm");
    fd.append("language", isEn ? "en" : "fr");
    try {
      const r = await fetch("/api/voice/transcribe", { method: "POST", body: fd, headers: { Authorization: `Bearer ${getToken()}` } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(tErr(j.detail || t("La dictée n'est pas disponible pour le moment.")));
      if (j.text) onText(j.text);
      else toast(t("Rien n'a été compris : réessayez, plus près du téléphone."), { kind: "ko" });
    } catch (x) {
      toast(x.message, { kind: "ko" });
    }
    setState("idle");
  };
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = pickType();
      const mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks = [];
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = () => { stream.getTracks().forEach((x) => x.stop()); clearInterval(timer.current); send(new Blob(chunks, { type: mr.mimeType || type }), mr.mimeType || type); };
      rec.current = mr;
      mr.start();
      setSecs(0);
      setState("rec");
      timer.current = setInterval(() => setSecs((n) => { if (n + 1 >= MAX_S) mr.state === "recording" && mr.stop(); return n + 1; }), 1000);
    } catch {
      toast(t("Micro refusé : autorisez-le pour Padel Boost dans les réglages du téléphone."), { kind: "ko" });
    }
  };
  const stop = () => rec.current?.state === "recording" && rec.current.stop();
  const mmss = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  return (
    <button type="button" className={"dictate" + (state === "rec" ? " rec" : "")} disabled={state === "busy"} onClick={state === "rec" ? stop : start}
      aria-label={state === "rec" ? t("Arrêter la dictée") : label ?? t("Dicter")}>
      {state === "rec" ? <><Icon name="square" size={13} /> {mmss}</> : state === "busy" ? <><span className="spin" /> {t("Transcription…")}</> : <><Icon name="mic" size={14} /> {t("Dicter")}</>}
    </button>
  );
}

// Texte dicté ajouté au texte déjà écrit (avec un espace ou un retour à la ligne)
export const addText = (prev, text) => (prev && prev.trim() ? `${prev.trimEnd()}${prev.trimEnd().endsWith(".") ? " " : ". "}${text}` : text);
