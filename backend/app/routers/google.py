"""Connexion et inscription avec un compte Google (« Continuer avec Google »).

Le téléphone (navigateur) obtient de Google un jeton d'identité signé (ID token); le serveur vérifie sa signature
(clés publiques de Google), son destinataire (notre ID client) et que Google a vérifié l'adresse e-mail.
- Adresse déjà connue (coach ou joueur): connexion à ce compte (Google prouve que la personne possède l'adresse).
- Fiche créée par un coach avec cette adresse, sans compte: la personne complète son profil, la fiche devient son compte.
- Adresse inconnue: la personne complète son profil (téléphone tunisien, genre, niveau…, conditions), puis le compte
  est créé, adresse e-mail déjà vérifiée par Google. Pas de mot de passe (« Mot de passe oublié » permet d'en choisir un).
iPhone, appli installée: Google renvoie le jeton par un formulaire (POST /auth/google), redirigé vers /google-retour.
"""
import os
import secrets
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..auth import SECRET, hash_password
from ..constants import CATEGORIES
from ..db import get_db
from ..models import Coach, Player
from ..services import antibot, coachlink, signups
from ..services.accounts import contact_conflicts
from .auth import _profile, session_for

router = APIRouter(prefix="/auth/google", tags=["auth"])

DEFAULT_CLIENT_ID = "984739273261-bsb8naicen09qe6crcjtmtd6224apv5i.apps.googleusercontent.com"  # public, pas un secret
ISSUERS = ["accounts.google.com", "https://accounts.google.com"]
_jwks = None


def client_id() -> str:
    return os.getenv("GOOGLE_CLIENT_ID", "").strip() or DEFAULT_CLIENT_ID


def verify(credential: str) -> dict:
    """Jeton d'identité Google vérifié (signature, destinataire, émetteur, expiration, adresse vérifiée)."""
    global _jwks
    try:
        if _jwks is None:
            _jwks = jwt.PyJWKClient("https://www.googleapis.com/oauth2/v3/certs", cache_keys=True)
        key = _jwks.get_signing_key_from_jwt(credential).key
        data = jwt.decode(credential, key, algorithms=["RS256"], audience=client_id(), issuer=ISSUERS)
    except Exception:
        raise HTTPException(401, "Connexion Google impossible : réessayez.")
    if not data.get("email") or not data.get("email_verified"):
        raise HTTPException(401, "Votre adresse Google n'est pas vérifiée.")
    return data


def _signup_token(email: str, name: str, fiche_id: int | None) -> str:
    exp = datetime.now(timezone.utc) + timedelta(minutes=30)
    return jwt.encode({"typ": "google_signup", "email": email, "name": name, "fiche": fiche_id, "exp": exp}, SECRET, algorithm="HS256")


def _read_signup(token: str) -> dict:
    try:
        data = jwt.decode(token, SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(401, "Inscription expirée : recommencez avec Google.")
    if data.get("typ") != "google_signup":
        raise HTTPException(401, "Inscription expirée : recommencez avec Google.")
    return data


def _take_back(user) -> None:
    """Compte dont l'adresse n'avait jamais été vérifiée: quelqu'un d'autre a pu le créer avec l'adresse de cette
    personne. Google prouve qu'elle en est propriétaire: l'ancien mot de passe est annulé et les sessions déjà
    ouvertes sont fermées avant de l'y connecter (« Mot de passe oublié » pour en choisir un nouveau)."""
    now = datetime.now(timezone.utc)
    user.password_hash = hash_password(secrets.token_urlsafe(32))
    user.sessions_since = now
    user.email_verified_at = now


@router.get("/config")
def config():
    return {"client_id": client_id()}


class GoogleIn(BaseModel):
    credential: str


@router.post("/login")
def google_login(body: GoogleIn, request: Request, db: Session = Depends(get_db)):
    antibot.limit(request, "connexion", 20, 600)
    data = verify(body.credential)
    email = data["email"].strip().lower()
    coach = db.scalar(select(Coach).where(func.lower(Coach.email) == email))
    if coach:
        taken = not coach.email_verified_at
        if taken:
            _take_back(coach)
            db.commit()
        return session_for(coach.id, "coach") | ({"taken_back": True} if taken else {})
    # le compte d'abord (une fiche créée par un coach peut avoir la même adresse)
    player = db.scalar(select(Player).where(func.lower(Player.email) == email).order_by(Player.password_hash.is_(None), Player.id))
    if player and player.signup_status == "refusee":
        raise HTTPException(403, "Ce compte a été fermé.")
    if player and player.password_hash:  # compte existant: même adresse, vérifiée par Google
        taken = not player.email_verified_at
        if taken:
            _take_back(player)
            db.commit()
        return session_for(player.id, "player") | ({"taken_back": True} if taken else {})
    name = (data.get("name") or "").strip()
    prefill = {"name": name, "phone": "", "gender": "M", "category": "P100-"}
    if player:  # fiche créée par un coach avec cette adresse: elle devient son compte
        prefill = {"name": player.name, "phone": player.phone or "", "gender": player.gender, "category": player.category}
    return {"need_profile": True, "signup": _signup_token(email, prefill["name"], player.id if player else None), "email": email, **prefill}


class GoogleSignupIn(BaseModel):
    signup: str
    name: str
    phone: str
    gender: str = "M"
    category: str = "P100-"
    dominant_hand: str = "droitier"
    side: str = "drive"
    goals: str = ""
    coach_token: str | None = None
    accept_terms: bool = False
    website: str = ""
    base: str = ""


@router.post("/signup")
def google_signup(body: GoogleSignupIn, request: Request, db: Session = Depends(get_db)):
    """Profil complété après Google: le compte est créé (ou la fiche du coach devient le compte), e-mail déjà vérifié."""
    from ..schemas import normalize_tn_phone
    antibot.honeypot(body.website)
    antibot.limit(request, "inscription", 5, 3600)
    antibot.require_terms(body.accept_terms)
    data = _read_signup(body.signup)
    email = data["email"]
    try:
        phone = normalize_tn_phone(body.phone)
    except ValueError as e:
        raise HTTPException(422, str(e))
    name = body.name.strip()[:120]
    if not name:
        raise HTTPException(422, "Indiquez votre nom.")
    if body.gender not in ("M", "F"):
        raise HTTPException(422, "Genre : choisissez Homme ou Dame.")
    if body.category not in CATEGORIES:
        raise HTTPException(422, "Niveau invalide : choisissez un niveau de P25- à P1000+.")
    if db.scalar(select(Coach).where(func.lower(Coach.email) == email)) or db.scalar(
            select(Player).where(func.lower(Player.email) == email, Player.password_hash.is_not(None))):
        raise HTTPException(409, "Cette adresse e-mail a déjà un compte : connectez-vous avec Google.")
    now = datetime.now(timezone.utc)
    coach = None
    if body.coach_token:
        coach = coachlink.find(db, body.coach_token)
        if not coach:
            raise HTTPException(404, "Ce lien d'inscription n'est plus valide.")
    p = db.get(Player, data["fiche"]) if data.get("fiche") else None
    if p is not None and (p.password_hash or (p.email or "").lower() != email):
        raise HTTPException(409, "Cette fiche a déjà un compte : connectez-vous.")
    if p is None:
        taken = db.scalar(select(Player).where(Player.coach_id == coach.id, Player.phone == phone)) if coach else None
        if taken and (taken.password_hash or taken.account_id):
            raise HTTPException(409, "Ce numéro a déjà un compte chez ce coach : connectez-vous (ou « Mot de passe oublié »).")
        p = Player(coach_id=coach.id if coach else None, email=email, fav_coaches=str(coach.id) if coach else "", open_signup=True)
        db.add(p)
    elif contact_conflicts(db, p.coach_id, None, phone, exclude_id=p.id)["phone"]:
        raise HTTPException(409, "Ce numéro est déjà celui d'un autre élève de ce coach.")
    p.name, p.phone, p.gender, p.category = name, phone, body.gender, body.category
    p.password_hash = hash_password(secrets.token_urlsafe(32))  # pas de mot de passe connu: Google, ou « mot de passe oublié »
    p.email_verified_at, p.terms_accepted_at, p.contact_channel, p.invite_token = now, now, "email", None
    _profile(p, body.dominant_hand, body.side, body.goals)
    db.flush()
    signups.submitted(db, p, body.base)
    coachlink.merge_verified_email(db, p)  # adresse vérifiée par Google: fiches de son coach à cette adresse rattachées
    if coach:
        coachlink.tell_coach_new(db, coach, p)
    db.commit()
    return session_for(p.id, "player")


@router.post("")
async def google_redirect(request: Request):
    """Mode « redirection » (iPhone, appli installée): Google poste le jeton ici (formulaire encodé comme une adresse);
    il repart vers l'appli dans le fragment de l'adresse (jamais envoyé au serveur ni gardé dans les journaux)."""
    from urllib.parse import parse_qs, quote
    form = parse_qs((await request.body()).decode("utf-8", "ignore"))
    if "id_token" in form or "state" in form or "error" in form:
        # Connexion directe chez Google (appli installée sur iPhone, sans le script de Google): jeton d'identité
        # renvoyé ici par Google; « state » doit être celui que l'appli a mis dans son cookie avant de partir
        # (et « nonce » dans le jeton), pour qu'on ne puisse pas y glisser le jeton de quelqu'un d'autre.
        token = (form.get("id_token") or [""])[0]
        state = (form.get("state") or [""])[0]
        expected = request.cookies.get("g_state", "")
        if not token or not state or not expected or not secrets.compare_digest(state, expected):
            return RedirectResponse("/google-retour#e=1", status_code=303)
        try:
            data = jwt.decode(token, options={"verify_signature": False})  # signature vérifiée à la connexion
        except jwt.PyJWTError:
            return RedirectResponse("/google-retour#e=1", status_code=303)
        if not secrets.compare_digest(str(data.get("nonce", "")), expected):
            return RedirectResponse("/google-retour#e=1", status_code=303)
        res = RedirectResponse(f"/google-retour#c={quote(token)}", status_code=303)
        res.delete_cookie("g_state", path="/api/auth/google")
        return res
    credential = (form.get("credential") or [""])[0]
    csrf = (form.get("g_csrf_token") or [""])[0]
    if not credential or not csrf or request.cookies.get("g_csrf_token") != csrf:
        raise HTTPException(400, "Connexion Google impossible : réessayez.")
    return RedirectResponse(f"/google-retour#c={quote(credential)}", status_code=303)
