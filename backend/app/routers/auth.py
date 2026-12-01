from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from fastapi.security import HTTPAuthorizationCredentials

import secrets

from ..auth import _decode, bearer, create_token, current_coach, current_player, hash_password, verify_password
from ..db import get_db
from ..models import Coach, Player
from ..constants import CATEGORIES
from ..schemas import CHANNELS, Creds
from ..services import email_verification as verification
from ..errors import check_fields
from ..services import antibot, signups
from ..services import coachlink
from ..services.accounts import contact_conflicts, has_account

router = APIRouter(prefix="/auth", tags=["auth"])


def session_for(user_id: int, role: str) -> dict:
    return {"token": create_token(user_id, role), "role": role}


class RegisterIn(BaseModel):
    email: str
    password: str
    name: str = ""
    phone: str = ""
    base: str = ""  # adresse de l'application (lien de vérification)
    accept_terms: bool = False  # conditions d'utilisation acceptées (obligatoire)
    website: str = ""  # champ piège anti-robots (invisible, doit rester vide)


@router.post("/register")
def register(c: RegisterIn, request: Request, db: Session = Depends(get_db)):
    """Création d'un compte coach. Dès que l'application a un administrateur, le nouveau coach vérifie son e-mail
    puis attend qu'un administrateur confirme son compte (rien n'est possible avant)."""
    from ..schemas import normalize_tn_phone
    antibot.honeypot(c.website)
    antibot.limit(request, "inscription", 5, 3600)
    antibot.require_terms(c.accept_terms)
    email = c.email.strip().lower()
    check_fields(name=c.name or email, email=email, password=c.password)
    if db.scalar(select(Coach).where(Coach.email == email)) or db.scalar(select(Player).where(Player.email == email, Player.password_hash.is_not(None))):
        raise HTTPException(409, "Cette adresse e-mail a déjà un compte : connectez-vous, ou utilisez une autre adresse.")
    if not c.phone.strip():  # numéro tunisien obligatoire à l'inscription
        raise HTTPException(422, "Indiquez votre numéro de téléphone tunisien : 8 chiffres (ex. 22 123 456).")
    try:
        phone = normalize_tn_phone(c.phone)
    except ValueError as e:
        raise HTTPException(422, str(e))
    coach = Coach(email=email, password_hash=hash_password(c.password), name=c.name.strip() or email, phone=phone,
                  terms_accepted_at=datetime.now(timezone.utc))
    db.add(coach)
    db.flush()
    if signups.review_coaches(db) and email not in signups.admin_emails():
        verification.send_link(db, coach, c.base)
        signups.coach_submitted(db, coach, c.base)
    db.commit()
    return session_for(coach.id, "coach")


@router.get("/account")
def account(creds: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)):
    """État du compte connecté, lisible même en attente: e-mail à vérifier, confirmation de l'administrateur."""
    data = _decode(creds)
    uid, role = int(data["sub"]), data.get("role")
    user = db.get(Coach, uid) if role == "coach" else db.get(Player, uid) if role == "player" else None
    if user is None:
        raise HTTPException(401, "Session expirée : reconnectez-vous.")
    pending = (signups.coach_pending(user) if role == "coach" else signups.player_pending(user)) and not data.get("admin")
    return {"role": role, "name": user.name, "email": user.email, "pending": pending, "signup_status": user.signup_status,
            "email_verified": verification.is_verified(user),
            "email_required": verification.coach_required() if role == "coach" else verification.required()}


class BaseIn(BaseModel):
    base: str = ""


@router.post("/account/resend")
def resend(body: BaseIn, creds: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)):
    """Nouveau lien de vérification de l'e-mail (au plus un par minute), pour un compte en attente."""
    data = _decode(creds)
    uid, role = int(data["sub"]), data.get("role")
    user = db.get(Coach, uid) if role == "coach" else db.get(Player, uid) if role == "player" else None
    if user is None:
        raise HTTPException(401, "Session expirée : reconnectez-vous.")
    if verification.is_verified(user):
        return {"ok": True, "already_verified": True}
    if not verification.can_resend(user):
        raise HTTPException(429, "Un e-mail vient d'être envoyé. Patientez une minute avant d'en demander un autre.")
    verification.send_link(db, user, body.base)
    db.commit()
    return {"ok": True, "email": user.email}


@router.post("/refresh")
def refresh(creds: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)):
    """« Rester connecté »: à chaque ouverture de l'appli, un nouveau jeton de 60 jours remplace l'ancien.
    L'accès d'un administrateur à un autre espace n'est pas prolongé."""
    data = _decode(creds)
    if data.get("admin"):
        raise HTTPException(409, "Accès administrateur limité à 12 h")
    uid, role = int(data["sub"]), data.get("role")
    user = db.get(Coach, uid) if role == "coach" else db.get(Player, uid) if role == "player" else None
    from ..auth import revoked
    if user is None or revoked(user, data) or (role == "player" and (user.password_hash is None or user.signup_status == "refusee")):
        raise HTTPException(401, "Session expirée : reconnectez-vous.")
    return session_for(uid, role)


@router.post("/login")
def login(c: Creds, request: Request, db: Session = Depends(get_db)):
    antibot.limit(request, "connexion", 20, 600)  # au plus 20 essais en 10 min par appareil
    """Connexion commune: le rôle (coach ou joueur) est déduit du compte."""
    email = c.email.strip().lower()
    coach = db.scalar(select(Coach).where(Coach.email == email))
    if coach and verify_password(c.password, coach.password_hash):
        return session_for(coach.id, "coach")
    player = db.scalar(select(Player).where(Player.email == email, Player.password_hash.is_not(None)))
    if player and verify_password(c.password, player.password_hash):
        return session_for(player.id, "player")
    raise HTTPException(401, "Identifiants incorrects")


class InviteAccept(BaseModel):
    email: str
    password: str
    base: str = ""  # adresse de l'application (pour le lien de vérification envoyé par e-mail)
    contact_channel: str | None = None  # whatsapp / sms / email: moyen choisi pour les rappels de séance
    # Fiche pré-remplie par le coach, complétée ou corrigée par le joueur
    name: str | None = None
    phone: str | None = None
    gender: str | None = None
    category: str | None = None
    dominant_hand: str | None = None  # droitier / gaucher
    side: str | None = None  # drive / revers / deux
    goals: str | None = None  # objectifs choisis à l'inscription (affichés sur sa fiche)
    accept_terms: bool = False  # conditions d'utilisation acceptées (obligatoire)
    website: str = ""  # champ piège anti-robots


HANDS, SIDES = ("droitier", "gaucher"), ("drive", "revers", "deux")


def _profile(p: Player, hand: str | None, side: str | None, goals: str | None) -> None:
    """Main forte, côté de jeu et objectifs déclarés à l'inscription."""
    if (hand and hand not in HANDS) or (side and side not in SIDES):
        raise HTTPException(422, "Main forte ou côté de jeu invalide.")
    p.dominant_hand, p.side = hand or p.dominant_hand, side or p.side
    if goals is not None and goals.strip():
        p.goals = goals.strip()[:500]


def _by_token(db: Session, token: str) -> Player:
    p = db.scalar(select(Player).where(Player.invite_token == token))
    if not p:
        raise HTTPException(404, "Invitation invalide ou déjà utilisée")
    return p


@router.get("/invite/{token}")
def invite_info(token: str, db: Session = Depends(get_db)):
    p = _by_token(db, token)
    return {"player_name": p.name, "coach_name": db.get(Coach, p.coach_id).name, "email": p.email,
            "phone": p.phone, "gender": p.gender, "category": p.category, "dominant_hand": p.dominant_hand, "side": p.side}


@router.post("/invite/{token}")
def invite_accept(token: str, body: InviteAccept, request: Request, db: Session = Depends(get_db)):
    """Le joueur crée son compte depuis le lien d'invitation envoyé par le coach."""
    antibot.honeypot(body.website)
    antibot.limit(request, "inscription", 5, 3600)
    antibot.require_terms(body.accept_terms)
    p = _by_token(db, token)
    email = body.email.strip().lower()
    check_fields(email=email, password=body.password)
    if contact_conflicts(db, p.coach_id, email, None, p.id)["email"]:
        raise HTTPException(409, "Cette adresse e-mail est déjà utilisée par un autre compte. Utilisez-en une autre, ou connectez-vous avec ce compte.")
    if body.contact_channel is not None and body.contact_channel not in CHANNELS:
        raise HTTPException(422, "Moyen de contact invalide")
    if (body.gender and body.gender not in ("M", "F")) or (body.category and body.category not in CATEGORIES):
        raise HTTPException(422, "Genre ou niveau invalide")
    p.invited_category = p.category  # niveau indiqué par le coach, comparé par l'administrateur
    p.name = (body.name or "").strip() or p.name
    if (body.phone or "").strip():  # numéro tunisien seulement
        from ..schemas import normalize_tn_phone
        try:
            p.phone = normalize_tn_phone(body.phone)
        except ValueError as e:
            raise HTTPException(422, str(e))
    if not p.phone:  # fiche créée sans numéro par le coach: le joueur le donne en créant son compte
        raise HTTPException(422, "Indiquez votre numéro de téléphone tunisien : 8 chiffres (ex. 22 123 456).")
    p.gender, p.category = body.gender or p.gender, body.category or p.category
    _profile(p, body.dominant_hand, body.side, body.goals)
    p.fav_coaches = str(p.coach_id)  # son coach: favori d'office (choisi d'office dans Réserver)
    if not p.access:  # invité par son coach: comme le lien de ce coach, il ne voit que lui (et ceux qu'il ajoutera)
        from ..services import affiliation
        affiliation.restrict_new(db, p, "coach", db.get(Coach, p.coach_id))
    p.email, p.password_hash, p.invite_token = email, hash_password(body.password), None
    p.terms_accepted_at = datetime.now(timezone.utc)
    p.contact_channel = body.contact_channel or p.contact_channel or "email"  # version bêta: tout par e-mail
    verification.send_link(db, p, body.base)  # DP-002: lien de vérification de l'adresse
    signups.submitted(db, p, body.base)  # compte validé tout de suite (anti-robots + e-mail)
    db.commit()
    return session_for(p.id, "player")


class SignupIn(BaseModel):
    name: str
    phone: str
    email: str
    password: str
    gender: str = "M"
    category: str = "P100-"
    base: str = ""
    dominant_hand: str = "droitier"
    side: str = "drive"
    goals: str = ""
    plays: bool = True  # False: parent inscrit seulement pour ses enfants (il ne joue pas)
    coach_token: str | None = None  # lien d'inscription d'un coach: le joueur devient son élève
    accept_terms: bool = False  # conditions d'utilisation acceptées (obligatoire)
    website: str = ""  # champ piège anti-robots


class PlayerModeIn(BaseModel):
    gender: str | None = None  # première fois: genre et niveau du coach joueur
    category: str | None = None


@router.get("/player-mode")
def player_mode_info(coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    p = db.get(Player, coach.player_id) if coach.player_id else None
    return {"exists": p is not None and p.password_hash is not None}


@router.post("/player-mode")
def player_mode(body: PlayerModeIn, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    """Mode joueur (comme passer de « hôte » à « voyageur »): le coach devient joueur avec le même compte, sans autre
    mot de passe. Son profil joueur est créé la première fois (genre et niveau); il réserve chez d'autres coachs et
    s'inscrit à ses americanos et à ceux des autres. Rend une connexion joueur; l'appli garde celle du coach pour revenir."""
    p = db.get(Player, coach.player_id) if coach.player_id else None
    if p is None or p.password_hash is None:
        if body.gender not in ("M", "F") or body.category not in CATEGORIES:
            raise HTTPException(422, "Indiquez votre genre et votre niveau de joueur.")
        if not coach.email_verified_at:  # profil joueur à cette adresse: seulement si elle est prouvée
            raise HTTPException(409, "Vérifiez d'abord l'e-mail de votre compte coach (lien reçu par e-mail).")
        email = coach.email.strip().lower()
        p = db.scalar(select(Player).where(func.lower(Player.email) == email))
        now = datetime.now(timezone.utc)
        if p is None:
            from ..schemas import normalize_tn_phone
            try:
                phone = normalize_tn_phone(coach.phone) if coach.phone else ""
            except ValueError:
                phone = ""
            p = Player(coach_id=None, name=coach.name, phone=phone, email=email, gender=body.gender, category=body.category,
                       password_hash=hash_password(secrets.token_urlsafe(32)), contact_channel="email", open_signup=True,
                       signup_status="validee", signup_at=now, terms_accepted_at=now,
                       email_verified_at=coach.email_verified_at)
            db.add(p)
            db.flush()
        coach.player_id = p.id  # pas de fiche chez lui-même: ses propres americanos passent par ce lien
        db.commit()
    return session_for(p.id, "player") | {"player_mode": True}


@router.get("/coach-link")
def coach_link(coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    """Lien d'inscription du coach, le même pour tous ses joueurs (à envoyer à un groupe): /inscription/<son-nom>.
    Le joueur qui s'inscrit devient son élève (coach favori); un joueur qui a déjà un compte y est rattaché."""
    out = coachlink.path(db, coach)
    db.commit()
    return {"path": out}


def _link(db: Session, token: str):
    from ..services import affiliation
    kind, target = affiliation.resolve(db, token)
    if kind is None:
        raise HTTPException(404, "Ce lien d'inscription n'est plus valide.")
    return kind, target


@router.get("/join/{token}")
def join_info(token: str, db: Session = Depends(get_db)):
    """Lien d'affiliation: d'un coach (/inscription/<nom>), ou d'un club (/inscription/club/<nom>, clé « club:<nom> »)."""
    from ..services import affiliation
    kind, target = _link(db, token)
    if kind == "coach":
        return {"kind": "coach", "coach_name": target.name, "coach_id": target.id}
    return {"kind": "club", "club_name": target, "coach_name": target,
            "coaches": [c.name for c in affiliation.coaches_at(db, target)]}


@router.get("/join/{token}/me")
def join_check(token: str, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Avant de confirmer: déjà associé à ce coach (ou à ce club) ?"""
    from ..services import affiliation
    kind, target = _link(db, token)
    why = affiliation.covered(db, player, kind, target)
    name = target.name if kind == "coach" else target
    if why is None:
        return {"kind": kind, "name": name, "already": False, "restricted": affiliation.scope(db, player) is not None}
    msg = (f"Vous êtes déjà associé à {name}." if why in ("coach", "club")
           else f"Vous êtes déjà associé à {name}, par le club {why}.")
    return {"kind": kind, "name": name, "already": True, "message": msg}


@router.post("/join/{token}")
def join_coach(token: str, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Joueur déjà inscrit qui ouvre un lien et confirme: le coach (ou les coachs du club) s'ajoute à ses coachs."""
    from ..services import affiliation, isolation
    kind, target = _link(db, token)
    if kind == "coach" and not isolation.same_world(db, target, player):
        raise HTTPException(404, "Ce lien d'inscription n'est plus valide.")
    affiliation.join(db, player, kind, target)
    db.commit()
    return {"ok": True, "kind": kind, "coach_name": target.name if kind == "coach" else target}


@router.post("/signup")
def public_signup(body: SignupIn, request: Request, db: Session = Depends(get_db)):
    """Inscription par le lien public (publicité, page de l'administrateur): compte sans coach.
    Le joueur voit tous les coachs et en choisit un en réservant; l'administrateur est prévenu et vérifie après coup."""
    from ..schemas import normalize_tn_phone
    antibot.honeypot(body.website)
    antibot.limit(request, "inscription", 5, 3600)
    antibot.require_terms(body.accept_terms)
    email = body.email.strip().lower()
    check_fields(name=body.name, email=email, password=body.password)
    try:
        phone = normalize_tn_phone(body.phone)
    except ValueError as e:
        raise HTTPException(422, str(e))
    if body.gender not in ("M", "F"):
        raise HTTPException(422, "Genre : choisissez Homme ou Dame.")
    if body.category not in CATEGORIES:
        raise HTTPException(422, "Niveau invalide : choisissez un niveau de P25- à P1000+.")
    # Adresse déjà prise par un compte (coach ou joueur). Une fiche créée par un coach, sans compte, ne bloque pas:
    # elle rejoindra ce compte quand l'adresse sera vérifiée (voir services/coachlink.py).
    if db.scalar(select(Coach.id).where(func.lower(Coach.email) == email)) or \
            db.scalar(select(Player.id).where(func.lower(Player.email) == email, Player.password_hash.is_not(None))):
        raise HTTPException(409, "Cette adresse e-mail a déjà un compte : connectez-vous, ou utilisez une autre adresse.")
    coach, club = None, None
    if body.coach_token:
        from ..services import affiliation
        kind, target = _link(db, body.coach_token)
        coach, club = (target, None) if kind == "coach" else (None, target)
    if coach:
        taken = db.scalar(select(Player).where(Player.coach_id == coach.id, Player.phone == phone))
        if taken and has_account(taken):
            raise HTTPException(409, "Ce numéro a déjà un compte chez ce coach : connectez-vous (ou « Mot de passe oublié »).")
    p = Player(coach_id=coach.id if coach else None, name=body.name.strip(), phone=phone, email=None, password_hash=hash_password(body.password),
               gender=body.gender, category=body.category, contact_channel="email", fav_coaches=str(coach.id) if coach else "", open_signup=True,
               terms_accepted_at=datetime.now(timezone.utc), plays=body.plays)
    _profile(p, body.dominant_hand, body.side, body.goals)
    if coach or club:  # lien d'un coach ou d'un club: il ne verra que ce coach, ou les coachs de ce club
        from ..services import affiliation
        affiliation.restrict_new(db, p, "coach" if coach else "club", coach or club)
    db.add(p)
    db.flush()
    coachlink.free_email(db, email, p.id)
    if club:  # lien d'un club: dans la liste de joueurs de chacun de ses coachs
        affiliation.attach_club(db, p, club)
    p.email = email
    verification.send_link(db, p, body.base)
    signups.submitted(db, p, body.base)  # compte validé tout de suite (anti-robots + e-mail)
    if coach:
        coachlink.tell_coach_new(db, coach, p)
    db.commit()
    return session_for(p.id, "player")


@router.post("/verify/{token}")
def verify_email(token: str, db: Session = Depends(get_db)):
    """Lien reçu par e-mail: l'adresse du compte est vérifiée."""
    p = db.scalar(select(Player).where(Player.email_token == token)) or db.scalar(select(Coach).where(Coach.email_token == token))
    if not p:
        raise HTTPException(404, "Lien invalide ou déjà utilisé. Demandez un nouveau lien depuis l'application.")
    p.email_verified_at, p.email_token = datetime.now(timezone.utc), None
    if isinstance(p, Player):
        coachlink.merge_verified_email(db, p)  # fiches créées par ses coachs avec cette adresse: rejoignent son compte
    db.commit()
    waiting = signups.coach_pending(p) if isinstance(p, Coach) else signups.player_pending(p)  # reste la confirmation
    return {"ok": True, "email": p.email, "name": p.name, "coach": isinstance(p, Coach), "waiting_admin": waiting}
