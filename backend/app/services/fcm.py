"""Notifications natives des applications Android et iOS (Firebase Cloud Messaging, API HTTP v1).

Le compte de service Firebase (secret) vient de FIREBASE_SERVICE_ACCOUNT_JSON (le JSON complet) ; sans lui, rien
n'est envoyé. Jamais de clé dans le dépôt. Appelé depuis services/push.py, en arrière-plan: une erreur ne bloque rien."""
import json
import logging
import os
import threading
import time
import urllib.error
import urllib.request

import jwt

log = logging.getLogger(__name__)
SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
_cache = {"token": None, "exp": 0.0}
_lock = threading.Lock()


def account() -> dict | None:
    raw = os.getenv("FIREBASE_SERVICE_ACCOUNT_JSON", "").strip()
    if not raw:
        return None
    try:
        data = json.loads(raw)
        return data if data.get("private_key") and data.get("client_email") and data.get("project_id") else None
    except ValueError:
        return None


def enabled() -> bool:
    return account() is not None and os.getenv("PUSH_DISABLED") != "1"


def _post(url: str, body: bytes, headers: dict) -> tuple[int, dict]:
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"{}")
        except ValueError:
            return e.code, {}


def access_token() -> str:
    """Jeton OAuth2 du compte de service (valable 1 h, gardé en mémoire)."""
    with _lock:
        if _cache["token"] and time.time() < _cache["exp"] - 60:
            return _cache["token"]
        acc = account()
        now = int(time.time())
        assertion = jwt.encode({"iss": acc["client_email"], "scope": SCOPE, "aud": "https://oauth2.googleapis.com/token",
                                "iat": now, "exp": now + 3600}, acc["private_key"], algorithm="RS256")
        body = ("grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=" + assertion).encode()
        status, data = _post("https://oauth2.googleapis.com/token", body, {"Content-Type": "application/x-www-form-urlencoded"})
        if status != 200 or "access_token" not in data:
            raise RuntimeError(f"Jeton Firebase refusé ({status})")
        _cache["token"], _cache["exp"] = data["access_token"], time.time() + int(data.get("expires_in", 3600))
        return _cache["token"]


def send_one(token: str, title: str, body: str, url: str = "/") -> bool:
    """Envoie une notification à un appareil. Retourne False si le jeton n'existe plus (à supprimer)."""
    acc = account()
    msg = {"message": {"token": token, "notification": {"title": title[:120], "body": body[:240]}, "data": {"url": url},
                       "android": {"priority": "HIGH"}}}
    status, data = _post(f"https://fcm.googleapis.com/v1/projects/{acc['project_id']}/messages:send", json.dumps(msg).encode(),
                         {"Authorization": "Bearer " + access_token(), "Content-Type": "application/json"})
    if status == 200:
        return True
    err = (data.get("error") or {})
    if status == 404 or err.get("status") in ("NOT_FOUND", "UNREGISTERED") or (status == 400 and err.get("status") == "INVALID_ARGUMENT"):
        return False
    log.warning("Notification native non envoyée (%s): %s", status, err.get("message"))
    return True
