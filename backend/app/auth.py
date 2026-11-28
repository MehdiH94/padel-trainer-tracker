import os
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from fastapi import Depends, Header, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .db import get_db
from .models import Coach, Player

SECRET = os.getenv("SECRET_KEY", "dev-secret-change-me-in-production-0123456789")
if os.getenv("COOKIE_SECURE") == "1" and SECRET.startswith("dev-secret"):
    raise RuntimeError("SECRET_KEY must be set in production")
bearer = HTTPBearer(auto_error=False)


def hash_password(pw: str) -> str:
    return bcrypt.hashpw(pw.encode(), bcrypt.gensalt()).decode()


def verify_password(pw: str, hashed: str) -> bool:
    return bcrypt.checkpw(pw.encode(), hashed.encode())


def create_token(user_id: int, role: str = "coach", admin_id: int | None = None) -> str:
    """Jeton de connexion. admin_id: l'administrateur agit dans l'espace de ce compte (valable 12 h)."""
    # 60 jours, renouvelés à chaque ouverture de l'appli (/auth/refresh): on reste connecté tant qu'on s'en sert
    exp = datetime.now(timezone.utc) + (timedelta(hours=12) if admin_id else timedelta(days=60))
    now = datetime.now(timezone.utc).timestamp()
    data = {"sub": str(user_id), "role": role, "exp": exp, "iat": int(now), "t": now}  # t: heure précise (sessions fermées)
    if admin_id:
        data["admin"] = admin_id
    return jwt.encode(data, SECRET, algorithm="HS256")


def _decode(creds: HTTPAuthorizationCredentials | None) -> dict:
    if creds is None:
        raise HTTPException(401, "Non authentifié")
    try:
        return jwt.decode(creds.credentials, SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(401, "Jeton invalide")


def revoked(user, data: dict) -> bool:
    """Jeton émis avant `sessions_since` (sessions fermées, ex. compte repris par son vrai propriétaire avec Google)."""
    since = getattr(user, "sessions_since", None)
    if not since or data.get("admin"):
        return False
    if since.tzinfo is None:
        since = since.replace(tzinfo=timezone.utc)
    return float(data.get("t", data.get("iat", 0))) < since.timestamp()


def current_coach(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> Coach:
    data = _decode(creds)
    coach = db.get(Coach, int(data["sub"])) if data.get("role") == "coach" else None
    if coach is None or revoked(coach, data):
        raise HTTPException(401, "Jeton invalide")
    from .services.signups import coach_pending
    if coach_pending(coach) and not data.get("admin"):  # l'administrateur peut ouvrir un compte en attente
        raise HTTPException(403, "Votre compte coach attend encore la vérification de votre e-mail ou la confirmation d'un administrateur.")
    return coach


def current_player(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
    x_profile: str | None = Header(None),
) -> Player:
    """Le joueur connecté, ou le profil d'un de ses enfants s'il l'a choisi (en-tête X-Profile, services/family.py)."""
    player = current_account(creds, db)
    if x_profile and x_profile.isdigit() and int(x_profile) != player.id:
        kid = db.get(Player, int(x_profile))
        if kid is None or kid.guardian_id != player.id:
            raise HTTPException(403, "Ce profil n'est pas dans votre famille.")
        return kid
    return player


def current_account(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> Player:
    """Le compte qui s'est connecté (le parent, jamais le profil d'un enfant): e-mail, mot de passe, compte."""
    data = _decode(creds)
    player = db.get(Player, int(data["sub"])) if data.get("role") == "player" else None
    if player is None or player.signup_status == "refusee" or revoked(player, data):  # refusée par l'administrateur, ou sessions fermées
        raise HTTPException(401, "Jeton invalide")
    from .services.signups import player_pending
    if player_pending(player) and not data.get("admin"):
        raise HTTPException(403, "Votre compte attend la confirmation d'un administrateur.")
    return player
