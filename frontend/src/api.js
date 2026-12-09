import { useEffect, useRef, useState } from "react";
import { LOCALE, t, tErr } from "./i18n.js";
const TZ = "Africa/Tunis";

// « Rester connecté » (par défaut): la connexion est gardée sur l'appareil (localStorage) et renouvelée à chaque
// ouverture (refreshSession). Sinon elle ne dure que le temps de la session du navigateur (sessionStorage).
const store = () => (localStorage.getItem("remember") === "0" ? sessionStorage : localStorage);
export const getToken = () => sessionStorage.getItem("token") || localStorage.getItem("token");
export const setToken = (t) => {
  if (t) return store().setItem("token", t);
  const admin = localStorage.getItem("admin_token");
  if (admin) { // l'administrateur quitte l'espace qu'il avait ouvert: il retrouve son compte
    for (const s of [localStorage, sessionStorage]) { s.removeItem("token"); s.removeItem("role"); }
    store().setItem("token", admin);
    store().setItem("role", "coach");
    localStorage.removeItem("admin_token");
    localStorage.removeItem("admin_label");
    location.hash = "admin";
    return;
  }
  for (const s of [localStorage, sessionStorage]) { s.removeItem("token"); s.removeItem("role"); }
  localStorage.removeItem("coach_token"); // déconnexion depuis le mode joueur: tout le compte
  window.caches?.delete("api"); // données hors-ligne du compte précédent
};
// Compte connecté (identifiant du jeton): pour mémoriser des préférences par compte sur un même appareil
export function accountKey() {
  try { return JSON.parse(atob(getToken().split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub; } catch { return ""; }
}
// Famille: profil choisi par le parent (lui-même, ou un de ses enfants), envoyé au serveur avec chaque requête
const profileKey = () => `profile:${accountKey()}`;
export const getProfile = () => { try { return localStorage.getItem(profileKey()) || null; } catch { return null; } };
export function setProfile(id) {
  try { id ? localStorage.setItem(profileKey(), String(id)) : localStorage.removeItem(profileKey()); } catch { /* stockage indisponible */ }
}
export const getRole = () => sessionStorage.getItem("role") || localStorage.getItem("role") || "coach";
export const setSession = (r, remember) => {
  if (remember !== undefined) {
    for (const s of [localStorage, sessionStorage]) { s.removeItem("token"); s.removeItem("role"); }
    localStorage.setItem("remember", remember ? "1" : "0");
  }
  setToken(r.token);
  store().setItem("role", r.role);
};

// À l'ouverture de l'appli: nouveau jeton de 60 jours (on reste connecté tant qu'on s'en sert)
export function refreshSession() {
  if (!getToken() || localStorage.getItem("admin_token") || localStorage.getItem("remember") === "0") return;
  api("/auth/refresh", { method: "POST" }).then((r) => setToken(r.token)).catch(() => {});
}

// Mode joueur d'un coach (même compte): on garde sa connexion de coach pour revenir d'un toucher
export const inPlayerMode = () => { try { return !!localStorage.getItem("coach_token"); } catch { return false; } };
export function enterPlayerMode(r) {
  localStorage.setItem("coach_token", getToken());
  setSession(r);
  location.href = "/";
}
export function exitPlayerMode() {
  const tok = localStorage.getItem("coach_token");
  if (!tok) return;
  for (const s of [localStorage, sessionStorage]) { s.removeItem("token"); s.removeItem("role"); }
  localStorage.removeItem("coach_token");
  store().setItem("token", tok);
  store().setItem("role", "coach");
  location.href = "/";
}

// Administrateur: ouvrir l'espace d'un coach ou d'un joueur (tous ses droits), puis revenir
export const actingAs = () => localStorage.getItem("admin_label");
export function actAs(r, hash = "") {
  if (!localStorage.getItem("admin_token")) localStorage.setItem("admin_token", getToken());
  localStorage.setItem("admin_label", r.label);
  setSession(r);
  location.hash = hash; // ex. « players/12 »: la fiche du joueur chez ce coach
  location.reload();
}
export function stopActing() {
  setToken(null); // rend la main au compte administrateur
  location.reload();
}

// Message d'erreur compréhensible, jamais un simple code (« Erreur 422 »)
const BY_STATUS = {
  400: t("Demande incorrecte. Vérifiez les informations saisies."),
  401: t("Identifiants incorrects ou session expirée. Reconnectez-vous."),
  403: t("Vous n'avez pas le droit de faire cette action."),
  404: t("Élément introuvable : il a peut-être été supprimé. Rechargez la page."),
  409: t("Cette action n'est plus possible : les informations ont changé entre-temps. Rechargez la page."),
  413: t("Fichier ou texte trop volumineux."),
  422: t("Certaines informations sont invalides. Vérifiez le formulaire."),
  429: t("Trop de tentatives. Patientez une minute puis réessayez."),
};
function explain(status, detail) {
  if (typeof detail === "string" && detail) return detail;
  if (Array.isArray(detail) && detail.length) return detail.map((d) => d.msg?.replace(/^Value error, /, "") ?? String(d)).join(" ");
  if (status >= 500) return t("Le serveur a rencontré un problème. Réessayez dans un instant ; si cela continue, prévenez l'administrateur.");
  return BY_STATUS[status] ?? t("Action impossible pour le moment. Réessayez.");
}

// Dernière réponse de chaque lecture (GET): un écran déjà visité s'affiche tout de suite avec ces données,
// puis se met à jour dès que la nouvelle réponse arrive (pas de page blanche en changeant d'onglet).
const memo = new Map();
export const peek = (path) => memo.get(path);
// Charger à l'avance les données d'un écran (ex. le planning pendant qu'on est sur l'accueil)
export const prefetch = (paths) => paths.forEach((p) => { if (!memo.has(p)) api(p).catch(() => {}); });

export async function api(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch("/api" + path, {
      method,
      headers: { "Content-Type": "application/json", ...(getToken() && { Authorization: `Bearer ${getToken()}` }),
        ...(getToken() && getRole() === "player" && getProfile() && { "X-Profile": getProfile() }) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(t("Pas de connexion internet. Réessayez une fois connecté."));
  }
  if (res.status === 403 && getProfile() && !path.startsWith("/auth/")) { setProfile(null); location.reload(); } // profil qui n'existe plus
  if (res.status === 401 && !path.startsWith("/auth/")) {
    setToken(null);
    location.reload();
  }
  if (!res.ok) {
    const e = await res.json().catch(() => ({}));
    throw new Error(tErr(explain(res.status, e.detail))); // message du serveur, traduit si l'anglais est choisi
  }
  if (method !== "GET") {
    window.dispatchEvent(new Event("data:changed")); // ex. guide « Bien démarrer »
    return res.json();
  }
  const data = await res.json();
  memo.set(path, data);
  return data;
}

// Les montants sont en millimes (entiers); le TND s'affiche avec 3 décimales.
export const tnd = (m) => (m / 1000).toFixed(3).replace(".", ",") + " TND";

const asUtc = (iso) => (/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : iso + "Z");
export const toDate = (iso) => new Date(asUtc(iso));
export const shortDate = (iso) =>
  toDate(iso).toLocaleDateString(LOCALE, { day: "numeric", month: "short", timeZone: TZ });
export const hhmm = (iso) =>
  new Date(asUtc(iso)).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", timeZone: TZ });
export const dayLabel = (iso) =>
  new Date(asUtc(iso)).toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long", timeZone: TZ });
export const dayKey = (iso) => new Date(asUtc(iso)).toLocaleDateString("fr-CA", { timeZone: TZ });


// Données toujours à jour sans bouton « recharger »: toutes les 15 s tant que l'appli est affichée,
// et tout de suite quand on y revient (téléphone rallumé, retour sur l'onglet, connexion retrouvée).
export function useLive(load, ms = 15000) {
  const ref = useRef(load);
  ref.current = load;
  useEffect(() => {
    const run = () => {
      if (document.visibilityState !== "visible") return;
      try { Promise.resolve(ref.current()).catch(() => {}); } catch { /* hors ligne: on réessaiera */ }
    };
    const t = setInterval(run, ms);
    document.addEventListener("visibilitychange", run);
    window.addEventListener("focus", run);
    window.addEventListener("online", run);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", run);
      window.removeEventListener("focus", run);
      window.removeEventListener("online", run);
    };
  }, [ms]);
}


// Pendant la saisie d'un joueur: e-mail ou téléphone déjà utilisés ? (vérifié un instant après la frappe)
export function useContactCheck(email, phone, exclude) {
  const [errs, setErrs] = useState({ email: null, phone: null });
  useEffect(() => {
    const digits = (phone || "").replace(/\D/g, "");
    const mail = (email || "").includes("@") ? email.trim() : "";
    const tel = digits.length >= 8 ? phone : ""; // numéro complet seulement
    if (!mail && !tel) { setErrs({ email: null, phone: null }); return undefined; }
    const t = setTimeout(() => {
      const q = new URLSearchParams({ email: mail, phone: tel, ...(exclude ? { exclude } : {}) });
      api(`/players/check?${q}`).then(setErrs).catch(() => {});
    }, 450);
    return () => clearTimeout(t);
  }, [email, phone, exclude]);
  return errs;
}

// Format d'e-mail (vérifié pendant la saisie, avant l'envoi): message en clair, ou null si correct
export const emailProblem = (v) => (v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim()) ? t("Adresse e-mail invalide : elle doit être de la forme nom@exemple.com.") : null);

// --- Notifications du téléphone (Web Push): Android (Chrome), iPhone avec l'appli ajoutée à l'écran d'accueil (iOS 16.4+)
const b64ToBytes = (s) => { const p = "=".repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
export const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
// Application Android ou iOS (coquille Capacitor, `mobile/`): connexion Google masquée (Google refuse ses écrans dans une
// WebView; e-mail et mot de passe seulement, donc pas de « Se connecter avec Apple » exigé), notifications natives (Firebase), pas de Web Push.
export const isNative = () => !!window.Capacitor?.isNativePlatform?.();
const nativePush = () => (window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.PushNotifications ?? null : null);
const DEVICE_KEY = "native-push-token";
const devicePlatform = () => (window.Capacitor?.getPlatform?.() === "ios" ? "ios" : "android");
let nativeListening = false;
function listenNative(P) {
  if (nativeListening) return;
  nativeListening = true;
  P.addListener("registration", (r) => {
    try { localStorage.setItem(DEVICE_KEY, r.value); } catch { /* stockage indisponible */ }
    api("/push/device", { method: "POST", body: { token: r.value, platform: devicePlatform() } }).catch(() => {});
  });
  P.addListener("pushNotificationActionPerformed", (a) => { // toucher une notification ouvre la page prévue
    const url = a?.notification?.data?.url;
    if (url && url.startsWith("/")) location.href = url;
  });
}
async function nativeState(P) {
  const perm = (await P.checkPermissions()).receive;
  if (perm === "denied") return "denied";
  if (perm !== "granted") return "off";
  listenNative(P);
  await P.register(); // renvoie le jeton: rattaché au compte connecté (même appareil, autre compte)
  return localStorage.getItem(DEVICE_KEY) ? "on" : "off";
}
export async function pushState() {
  const P = nativePush();
  if (P) return nativeState(P);
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return isIos() && !isStandalone() ? "ios-install" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && (await reg.pushManager.getSubscription());
  return sub ? "on" : "off";
}
export async function enablePush() {
  const P = nativePush();
  if (P) {
    listenNative(P);
    if ((await P.requestPermissions()).receive !== "granted") throw new Error(t("Notifications refusées : autorisez-les dans les réglages du téléphone."));
    await P.register();
    return;
  }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error(t("Notifications refusées : autorisez-les dans les réglages du téléphone."));
  const reg = await navigator.serviceWorker.ready;
  const { key } = await api("/push/key");
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) }));
  await api("/push/subscribe", { method: "POST", body: sub.toJSON() });
}
export async function disablePush() {
  const P = nativePush();
  if (P) {
    const token = localStorage.getItem(DEVICE_KEY);
    if (token) await api("/push/device/remove", { method: "POST", body: { token, platform: devicePlatform() } }).catch(() => {});
    try { localStorage.removeItem(DEVICE_KEY); } catch { /* stockage indisponible */ }
    return;
  }
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && (await reg.pushManager.getSubscription());
  if (sub) { await api("/push/unsubscribe", { method: "POST", body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe(); }
}

// Revenir à une page après la connexion ou l'inscription (lien d'une séance, d'un americano…)
// Coach par qui le visiteur est arrivé (son lien d'inscription, sa page): retenu 30 jours, pour qu'une inscription
// faite plus tard (Réserver, Google, e-mail) le rattache quand même à ce coach.
const VIA = "via_coach";
export function rememberCoach(key) {
  if (!key) return;
  try { localStorage.setItem(VIA, JSON.stringify({ key, at: Date.now() })); } catch { /* stockage indisponible */ }
}
export function viaCoach() {
  try {
    const v = JSON.parse(localStorage.getItem(VIA) || "null");
    return v && Date.now() - v.at < 30 * 86400000 ? v.key : null;
  } catch { return null; }
}
// Adresse d'un lien d'affiliation: coach (/inscription/<nom>) ou club (clé « club:<nom> » -> /inscription/club/<nom>)
export const linkPath = (key) => (key?.startsWith("club:") ? `/inscription/club/${key.slice(5)}` : `/inscription/${key}`);
export function forgetCoach() {
  try { localStorage.removeItem(VIA); } catch { /* stockage indisponible */ }
}

export function setNext(path) {
  try { sessionStorage.setItem("next", path); localStorage.setItem("next", path); } catch { /* stockage indisponible */ }
}
export function takeNext() {
  try {
    const p = sessionStorage.getItem("next") || localStorage.getItem("next");
    sessionStorage.removeItem("next"); localStorage.removeItem("next");
    return p && p.startsWith("/") && !p.startsWith("//") ? p : null;
  } catch { return null; }
}
