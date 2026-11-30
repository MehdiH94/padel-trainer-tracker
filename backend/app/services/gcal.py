"""Google Agenda connecté, depuis l'appli (sans ordinateur).

Le joueur (ou le coach) appuie sur « Connecter Google Agenda », accepte sur l'écran de Google: le serveur crée un
agenda « Padel Boost » dans son compte Google (droit limité aux agendas créés par l'appli: il ne voit pas le reste de
son agenda), le remplit avec son planning (agenda.for_player / for_coach) puis le tient à jour toutes les quelques
minutes: ajouts, changements d'horaire, annulations. Les séances pas encore confirmées y sont grises (« À confirmer »).

Configuration: GOOGLE_CLIENT_SECRET (client OAuth « Application Web » de GOOGLE_CLIENT_ID), API Google Calendar
activée, adresse de retour <APP_URL>/api/google-calendar/callback autorisée. Sans secret: option absente.
"""
import logging
import os
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

import httpx
import jwt
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import SECRET
from ..models import Coach, Player
from . import agenda
from .common import aware

log = logging.getLogger("gcal")
SCOPE = "openid email https://www.googleapis.com/auth/calendar.app.created"
CAL_SCOPE = "https://www.googleapis.com/auth/calendar.app.created"
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
API = "https://www.googleapis.com/calendar/v3"
GREY = "8"  # couleur Google « Graphite »: séance pas encore confirmée
_tokens: dict[tuple, tuple[str, float]] = {}  # (type, id) -> (jeton d'accès, expiration)


class Revoked(Exception):
    """Accès retiré par la personne (ou agenda supprimé chez Google): connexion oubliée."""


def client_id() -> str:
    from ..routers.google import client_id as cid
    return cid()


def secret() -> str:
    return os.getenv("GOOGLE_CLIENT_SECRET", "").strip()


def available() -> bool:
    return bool(secret())


def redirect_uri() -> str:
    return os.getenv("APP_URL", "http://localhost:5173").rstrip("/") + "/api/google-calendar/callback"


def _key(owner) -> tuple:
    return ("c" if isinstance(owner, Coach) else "p", owner.id)


def auth_url(owner) -> str:
    state = jwt.encode({"typ": "gcal", "k": _key(owner)[0], "id": owner.id,
                        "exp": datetime.now(timezone.utc) + timedelta(minutes=20)}, SECRET, algorithm="HS256")
    q = {"client_id": client_id(), "redirect_uri": redirect_uri(), "response_type": "code", "scope": SCOPE,
         "access_type": "offline", "prompt": "consent", "include_granted_scopes": "true", "state": state}
    if getattr(owner, "email", None):
        q["login_hint"] = owner.email
    return f"{AUTH_URL}?{urlencode(q)}"


def owner_from_state(db: Session, state: str):
    try:
        data = jwt.decode(state, SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        return None
    if data.get("typ") != "gcal":
        return None
    return db.get(Coach if data.get("k") == "c" else Player, data.get("id"))


def _http() -> httpx.Client:
    return httpx.Client(timeout=20)


def _access(owner) -> str:
    k = _key(owner)
    tok = _tokens.get(k)
    if tok and tok[1] > time.time() + 60:
        return tok[0]
    with _http() as h:
        r = h.post(TOKEN_URL, data={"client_id": client_id(), "client_secret": secret(), "grant_type": "refresh_token",
                                    "refresh_token": owner.gcal_refresh})
    if r.status_code in (400, 401) and "invalid_grant" in r.text:
        raise Revoked()
    r.raise_for_status()
    j = r.json()
    _tokens[k] = (j["access_token"], time.time() + int(j.get("expires_in", 3600)))
    return j["access_token"]


def _call(owner, method: str, path: str, **kw) -> httpx.Response:
    with _http() as h:
        r = h.request(method, API + path, headers={"Authorization": f"Bearer {_access(owner)}"}, **kw)
    if r.status_code == 401:
        _tokens.pop(_key(owner), None)
        raise Revoked()
    return r


def connect(db: Session, owner, code: str) -> None:
    """Retour de Google: jetons, agenda « Padel Boost » créé, premier remplissage."""
    with _http() as h:
        r = h.post(TOKEN_URL, data={"client_id": client_id(), "client_secret": secret(), "grant_type": "authorization_code",
                                    "code": code, "redirect_uri": redirect_uri()})
    r.raise_for_status()
    j = r.json()
    if CAL_SCOPE not in j.get("scope", "").split() or not j.get("refresh_token"):
        raise PermissionError("scope")
    email = None
    if j.get("id_token"):  # reçu directement de Google (TLS): l'adresse affichée à la personne
        email = jwt.decode(j["id_token"], options={"verify_signature": False}).get("email")
    owner.gcal_refresh, owner.gcal_email = j["refresh_token"], email
    _tokens[_key(owner)] = (j["access_token"], time.time() + int(j.get("expires_in", 3600)))
    name = "Padel Boost" if isinstance(owner, Coach) or not owner.guardian_id else f"Padel Boost · {owner.name.split(' ')[0]}"
    c = _call(owner, "POST", "/calendars", json={"summary": name, "timeZone": "Africa/Tunis",
                                                 "description": "Planning Padel Boost, mis à jour automatiquement."})
    c.raise_for_status()
    owner.gcal_calendar = c.json()["id"]
    db.commit()
    sync(db, owner)


def disconnect(db: Session, owner, remove_calendar: bool = True) -> None:
    if owner.gcal_refresh:
        try:
            if remove_calendar and owner.gcal_calendar:
                _call(owner, "DELETE", f"/calendars/{owner.gcal_calendar}")
            with _http() as h:
                h.post("https://oauth2.googleapis.com/revoke", data={"token": owner.gcal_refresh})
        except Exception:
            log.info("Déconnexion Google Agenda: Google injoignable, connexion oubliée quand même")
    _tokens.pop(_key(owner), None)
    owner.gcal_refresh = owner.gcal_calendar = owner.gcal_email = owner.gcal_synced_at = None
    db.commit()


def event_id(uid: str) -> str:
    return "pb" + uid.encode().hex()  # caractères permis par Google (base32hex), toujours le même pour un élément


def _utc(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(timezone.utc)


def body(it: dict) -> dict:
    title = it["title"] if it["confirmed"] else f"À confirmer · {it['title']}"
    out = {"summary": title, "location": it["place"], "status": "confirmed",
           "start": {"dateTime": aware(it["start"]).astimezone(timezone.utc).isoformat().replace("+00:00", "Z"), "timeZone": "Africa/Tunis"},
           "end": {"dateTime": (aware(it["start"]) + timedelta(minutes=it["duration_min"])).astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
                   "timeZone": "Africa/Tunis"},
           "description": "" if it["confirmed"] else "Pas encore confirmé : suivez-le dans Padel Boost.",
           "reminders": {"useDefault": True}}
    if not it["confirmed"]:
        out["colorId"] = GREY
    return out


def _same(ev: dict, b: dict) -> bool:
    try:
        return (ev.get("summary", "") == b["summary"] and ev.get("location", "") == b["location"]
                and ev.get("colorId") == b.get("colorId") and ev.get("description", "") == b["description"]
                and _utc(ev["start"]["dateTime"]) == _utc(b["start"]["dateTime"])
                and _utc(ev["end"]["dateTime"]) == _utc(b["end"]["dateTime"]))
    except (KeyError, ValueError):
        return False


def sync(db: Session, owner) -> dict:
    """Met l'agenda Google au niveau du planning: ajoute, modifie, retire (sur la période suivie)."""
    since = datetime.now(timezone.utc) - agenda.HORIZON
    items = agenda.for_coach(db, owner) if isinstance(owner, Coach) else agenda.for_player(db, owner)
    want = {event_id(it["uid"]): body(it) for it in items}
    cal = f"/calendars/{owner.gcal_calendar}/events"
    have, page = {}, None
    while True:
        params = {"maxResults": 2500, "timeMin": since.isoformat().replace("+00:00", "Z"), "singleEvents": "true"}
        if page:
            params["pageToken"] = page
        r = _call(owner, "GET", cal, params=params)
        if r.status_code in (404, 410):  # agenda supprimé par la personne chez Google
            raise Revoked()
        r.raise_for_status()
        j = r.json()
        have.update({e["id"]: e for e in j.get("items", []) if e.get("status") != "cancelled"})
        page = j.get("nextPageToken")
        if not page:
            break
    done = {"added": 0, "changed": 0, "removed": 0}
    for eid, b in want.items():
        if eid in have:
            if not _same(have[eid], b):
                _call(owner, "PUT", f"{cal}/{eid}", json=b).raise_for_status()
                done["changed"] += 1
            continue
        r = _call(owner, "POST", cal, json={"id": eid, **b})
        if r.status_code == 409:  # déjà existé (supprimé avant): on le remet
            r = _call(owner, "PUT", f"{cal}/{eid}", json=b)
        r.raise_for_status()
        done["added"] += 1
    for eid in set(have) - set(want):
        if eid.startswith("pb"):
            r = _call(owner, "DELETE", f"{cal}/{eid}")
            if r.status_code not in (200, 204, 404, 410):
                r.raise_for_status()
            done["removed"] += 1
    owner.gcal_synced_at = datetime.now(timezone.utc)
    db.commit()
    return done


def safe_sync(db: Session, owner) -> bool:
    try:
        sync(db, owner)
        return True
    except Revoked:
        log.info("Google Agenda retiré par %s %s: connexion oubliée", *_key(owner))
        disconnect(db, owner, remove_calendar=False)
    except Exception:
        log.exception("Échec de la mise à jour de Google Agenda (%s %s)", *_key(owner))
        db.rollback()
    return False


def sync_all(db: Session) -> int:
    if not available():
        return 0
    n = 0
    for model in (Player, Coach):
        for owner in db.scalars(select(model).where(model.gcal_refresh.is_not(None))):
            n += safe_sync(db, owner)
    return n
