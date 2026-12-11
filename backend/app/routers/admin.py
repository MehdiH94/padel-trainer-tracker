from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

import re
import secrets

from sqlalchemy import delete, func

from ..auth import create_token, current_coach, hash_password
from ..constants import CATEGORIES
from ..db import get_db
from ..models import Attendance, Club, Coach, CourtBooking, Player, Promotion, Review, TrainingSession
from ..services import clubs as clubs_svc
from ..services.common import aware
from ..schemas import PlayerIn
from ..errors import check_fields
from ..services import admin_ops, isolation, signups
from ..services.accounts import account_of, contact_conflicts, has_account, share_profile

router = APIRouter(prefix="/admin", tags=["admin"])


def current_admin(coach: Coach = Depends(current_coach)) -> Coach:
    if not signups.is_admin(coach):
        raise HTTPException(403, "Réservé à l'administrateur")
    return coach


@router.get("/signups")
def list_signups(status: str = "a_valider", admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    q = select(Player).where(Player.signup_status == status).order_by(Player.signup_at.desc())
    return [signups.out(db, p) for p in db.scalars(q.limit(100))]


def _signup(db: Session, player_id: int) -> Player:
    p = db.get(Player, player_id)
    if not p or not p.signup_status:
        raise HTTPException(404, "Inscription introuvable")
    return p


class ValidateIn(BaseModel):
    category: str | None = None  # niveau corrigé par l'administrateur
    base: str = ""  # adresse du site (lien de l'e-mail de confirmation)


@router.post("/signups/{player_id}/validate")
def validate(player_id: int, body: ValidateIn, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    p = _signup(db, player_id)
    if body.category:
        if body.category not in CATEGORIES:
            raise HTTPException(422, "Niveau invalide")
        p.category = body.category
    p.signup_status = "validee"
    db.commit()
    signups.confirmed(p.email, p.name, "joueur", body.base)
    return signups.out(db, p)


@router.post("/signups/{player_id}/refuse")
def refuse(player_id: int, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Doublon ou fausse inscription: le compte est fermé (connexion impossible), la fiche reste chez le coach,
    qui peut renvoyer un lien plus tard."""
    p = _signup(db, player_id)
    p.signup_status, p.password_hash, p.email, p.email_token = "refusee", None, None, None
    db.commit()
    return {"ok": True}


# --- Coachs inscrits eux-mêmes, à confirmer ---------------------------------------------------

@router.get("/coach-signups")
def coach_signups(admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    q = select(Coach).where(Coach.signup_status == "a_valider").order_by(Coach.signup_at.desc())
    return [signups.coach_out(c) for c in db.scalars(q)]


def _coach_signup(db: Session, coach_id: int) -> Coach:
    c = db.get(Coach, coach_id)
    if not c or not c.signup_status:
        raise HTTPException(404, "Inscription introuvable")
    return c


@router.post("/coach-signups/{coach_id}/validate")
def validate_coach(coach_id: int, body: ValidateIn | None = None, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Le coach peut utiliser l'application (une fois son e-mail vérifié): il est prévenu par e-mail."""
    c = _coach_signup(db, coach_id)
    c.signup_status = "validee"
    from ..services.affiliation import sync_coach_club
    sync_coach_club(db, c)  # confirmé: les joueurs venus par le lien de ses clubs rejoignent sa liste
    db.commit()
    signups.confirmed(c.email, c.name, "coach", body.base if body else "")
    return signups.coach_out(c)


@router.post("/coach-signups/{coach_id}/refuse")
def refuse_coach(coach_id: int, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    c = _coach_signup(db, coach_id)
    c.signup_status = "refusee"
    db.commit()
    return {"ok": True}


class AdminRoleIn(BaseModel):
    admin: bool


@router.put("/coaches/{coach_id}/admin")
def set_admin(coach_id: int, body: AdminRoleIn, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Nommer un coach administrateur (ou lui retirer ce droit). Les e-mails de ADMIN_EMAILS le restent toujours."""
    c = db.get(Coach, coach_id)
    if not c:
        raise HTTPException(404, "Coach introuvable")
    if not body.admin and c.email.lower() in signups.admin_emails():
        raise HTTPException(409, "Cet administrateur est fixé dans la configuration du serveur (ADMIN_EMAILS) : il le reste.")
    if not body.admin and c.id == admin.id:
        raise HTTPException(409, "Vous ne pouvez pas retirer vos propres droits d'administrateur.")
    c.is_admin = body.admin
    if body.admin and c.signup_status == "a_valider":
        c.signup_status = "validee"  # nommé administrateur = compte confirmé
    db.commit()
    return {"ok": True, "admin": signups.is_admin(c)}


# --- Joueurs, coachs et clubs de toute l'application -----------------------------------------

@router.get("/players")
def all_players(admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Toutes les fiches joueurs (une par coach), avec leur coach et leur compte."""
    coaches = {c.id: c.name for c in db.scalars(select(Coach))}
    counts = dict(db.execute(select(Attendance.player_id, func.count()).group_by(Attendance.player_id)).all())
    return [{"id": p.id, "name": p.name, "phone": p.phone, "email": account_of(db, p).email, "account_id": account_of(db, p).id, "gender": p.gender, "category": p.category,
             "coach_id": p.coach_id, "coach_name": coaches.get(p.coach_id, "?") if p.coach_id else "Sans coach", "has_account": has_account(p),
             "signup_status": p.signup_status, "sessions": counts.get(p.id, 0), "is_test": isolation.is_test_player(db, p),
             "dominant_hand": p.dominant_hand, "side": p.side, "goals": p.goals, "notes": p.notes}
            for p in db.scalars(select(Player).order_by(Player.name))]


class AdminPlayerIn(PlayerIn):
    coach_id: int


@router.post("/players", status_code=201)
def add_player(body: AdminPlayerIn, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Ajoute un élève chez un coach; le lien d'inscription pré-rempli est créé (comme quand le coach l'ajoute)."""
    if not db.get(Coach, body.coach_id):
        raise HTTPException(404, "Coach introuvable")
    errors = contact_conflicts(db, body.coach_id, body.email, body.phone)
    if errors["email"] or errors["phone"]:
        raise HTTPException(409, errors["email"] or errors["phone"])
    p = Player(invite_token=secrets.token_urlsafe(16), **body.model_dump())
    db.add(p)
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise HTTPException(409, "Cet e-mail est déjà utilisé par un autre joueur")
    return {"id": p.id, "invite_path": f"/invite/{p.invite_token}"}


@router.delete("/players/{player_id}")
def remove_player(player_id: int, all: bool = False, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Supprime une fiche (chez un coach), ou avec all=true le joueur entier (son compte et toutes ses fiches)."""
    p = db.get(Player, player_id)
    if not p:
        raise HTTPException(404, "Joueur introuvable")
    (admin_ops.delete_person if all else admin_ops.delete_player)(db, p)
    db.commit()
    return {"ok": True}


class MergeIn(BaseModel):
    into: int  # compte joueur (fiche avec mot de passe) qui est la même personne


@router.post("/players/{player_id}/merge")
def merge_player(player_id: int, body: MergeIn, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Doublon: la fiche créée par un coach (sans compte) est rattachée au compte du joueur, historique compris."""
    src, acc = db.get(Player, player_id), db.get(Player, body.into)
    if not src or not acc:
        raise HTTPException(404, "Joueur introuvable")
    try:
        kept = admin_ops.merge_player(db, src, acc)
    except ValueError as e:
        raise HTTPException(409, str(e))
    db.commit()
    return {"ok": True, "id": kept.id}


@router.get("/coaches")
def all_coaches(admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    players = dict(db.execute(select(Player.coach_id, func.count()).group_by(Player.coach_id)).all())
    sessions = dict(db.execute(select(TrainingSession.coach_id, func.count()).group_by(TrainingSession.coach_id)).all())
    return [{"id": c.id, "name": c.name, "email": c.email, "players": players.get(c.id, 0), "sessions": sessions.get(c.id, 0),
             "admin": signups.is_admin(c), "admin_fixed": c.email.lower() in signups.admin_emails(), "phone": c.phone,
             "signup_status": c.signup_status, "is_test": isolation.is_test_coach(c), "clubs": sorted(x.name for x in db.scalars(select(Club).where(Club.coach_id == c.id, Club.active.is_(True), Club.removed.is_(False))))}
            for c in db.scalars(select(Coach).order_by(Coach.name))]


class CoachIn(BaseModel):
    name: str
    email: str
    password: str = ""  # vide = mot de passe provisoire généré


@router.post("/coaches", status_code=201)
def add_coach(body: CoachIn, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    check_fields(name=body.name, email=email, password=body.password, password_required=False)
    if db.scalar(select(Coach).where(Coach.email == email)) or db.scalar(select(Player).where(Player.email == email)):
        raise HTTPException(409, "Cet e-mail est déjà utilisé")
    password = body.password or secrets.token_urlsafe(6)
    if len(password) < 6:
        raise HTTPException(422, "Mot de passe de 6 caractères minimum")
    c = Coach(email=email, name=body.name.strip(), password_hash=hash_password(password))
    db.add(c)
    db.commit()
    return {"id": c.id, "email": email, "password": password}  # à transmettre au coach


@router.delete("/coaches/{coach_id}")
def remove_coach(coach_id: int, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    c = db.get(Coach, coach_id)
    if not c:
        raise HTTPException(404, "Coach introuvable")
    if c.id == admin.id:
        raise HTTPException(409, "Vous ne pouvez pas supprimer votre propre compte")
    admin_ops.delete_coach(db, c)
    db.commit()
    return {"ok": True}


def _key(name: str) -> str:
    return " ".join(name.lower().split())


@router.get("/clubs")
def all_clubs(admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Clubs de l'application, regroupés par nom (chaque coach a sa propre ligne pour un même club)."""
    out: dict[str, dict] = {}
    coaches = {c.id: c.name for c in db.scalars(select(Coach))}
    for c in db.scalars(select(Club).where(Club.removed.is_(False)).order_by(Club.name)):
        x = out.setdefault(_key(c.name), {"key": _key(c.name), "name": c.name.strip(), "phone": c.phone, "coaches": [], "core": clubs_svc.core(c.name)})
        x["phone"] = x["phone"] or c.phone
        if c.active:  # coachs qui y entraînent
            x["coaches"].append(coaches.get(c.coach_id, "?"))
    # doublons possibles: même club écrit autrement (« Gammarth Padel » et « Club De Gammarth »)
    by_core: dict[str, list[str]] = {}
    for x in out.values():
        by_core.setdefault(x["core"], []).append(x["name"])
    for x in out.values():
        x["same_as"] = [n for n in by_core[x["core"]] if n != x["name"]]
    return sorted(out.values(), key=lambda x: x["key"])


class ClubIn(BaseModel):
    name: str
    phone: str = ""


@router.post("/clubs", status_code=201)
def add_club(body: ClubIn, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Ajoute un club au catalogue: les coachs pourront le choisir dans Réglages › Mes clubs.
    Il est rangé chez l'administrateur, inactif (il n'apparaît pas dans ses propres clubs)."""
    name = clubs_svc.standard(body.name)
    if not name:
        raise HTTPException(422, "Nom du club requis")
    if any(clubs_svc.core(c.name) == clubs_svc.core(name) for c in db.scalars(select(Club).where(Club.removed.is_(False)))):
        raise HTTPException(409, "Ce club existe déjà")
    phone = re.sub(r"[\s.\-()]", "", body.phone)
    if phone:
        from ..schemas import normalize_tn_phone
        try:
            phone = normalize_tn_phone(phone)
        except ValueError as e:
            raise HTTPException(422, str(e))
    db.add(Club(coach_id=admin.id, name=name, phone=phone, active=False))
    db.commit()
    return {"ok": True}


@router.delete("/clubs/{key}")
def remove_club(key: str, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Retire le club de l'application: plus proposé aux coachs ni aux joueurs. L'historique (séances, terrains passés)
    est gardé; les terrains à venir encore libres dans ce club sont supprimés."""
    rows = [c for c in db.scalars(select(Club).where(Club.removed.is_(False))) if _key(c.name) == _key(key)]
    if not rows:
        raise HTTPException(404, "Club introuvable")
    from datetime import datetime, timezone
    now = datetime.now(timezone.utc)
    for c in rows:
        c.removed, c.active = True, False
        for cb in db.scalars(select(CourtBooking).where(CourtBooking.club_id == c.id, CourtBooking.session_id.is_(None))):
            if cb.start and aware(cb.start) > now:
                db.execute(delete(Promotion).where(Promotion.court_booking_id == cb.id))
                db.delete(cb)
    db.commit()
    return {"ok": True}


# --- Tous les droits: agir dans l'espace d'un coach ou d'un joueur, tout modifier ---------------

@router.post("/coaches/{coach_id}/act")
def act_as_coach(coach_id: int, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """L'administrateur ouvre l'espace de ce coach et peut y faire tout ce que le coach fait (jeton de 12 h)."""
    c = db.get(Coach, coach_id)
    if not c:
        raise HTTPException(404, "Coach introuvable")
    return {"token": create_token(c.id, "coach", admin_id=admin.id), "role": "coach", "label": f"coach {c.name}"}


@router.post("/players/{player_id}/act")
def act_as_player(player_id: int, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """L'administrateur ouvre l'espace joueur (réserver, annuler, céder sa place… comme le joueur)."""
    p = db.get(Player, player_id)
    if not p or not has_account(p):
        raise HTTPException(404, "Ce joueur n'a pas encore de compte")
    acc = account_of(db, p)
    return {"token": create_token(acc.id, "player", admin_id=admin.id), "role": "player", "label": f"joueur {acc.name}"}


class AdminPlayerEdit(BaseModel):
    name: str
    phone: str
    email: str | None = None
    gender: str = "M"
    category: str = "P100-"
    dominant_hand: str = "droitier"
    side: str = "drive"
    goals: str = ""
    notes: str = ""
    password: str = ""  # vide = inchangé; avec un e-mail, crée le compte si le joueur n'en a pas


@router.put("/players/{player_id}")
def edit_player(player_id: int, body: AdminPlayerEdit, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Tout modifier, y compris l'e-mail de connexion et le mot de passe (la fiche est la même chez tous ses coachs)."""
    from ..schemas import normalize_tn_phone
    p = db.get(Player, player_id)
    if not p:
        raise HTTPException(404, "Joueur introuvable")
    try:
        phone = normalize_tn_phone(body.phone)
    except ValueError as e:
        raise HTTPException(422, str(e))
    email = (body.email or "").strip().lower() or None
    check_fields(name=body.name, email=email, password=body.password, email_required=False, password_required=False)
    if body.gender not in ("M", "F"):
        raise HTTPException(422, "Genre : choisissez Homme ou Dame.")
    if body.category not in CATEGORIES:
        raise HTTPException(422, "Niveau invalide : choisissez un niveau de P25- à P1000+.")
    coach_self = db.scalar(select(Coach).where(Coach.player_id == account_of(db, p).id))
    if coach_self:  # profil joueur d'un coach: son e-mail et son mot de passe restent ceux du compte coach
        email, body.password = account_of(db, p).email, None
    errors = contact_conflicts(db, p.coach_id, email, phone, p.id)
    if errors["email"] or errors["phone"]:
        raise HTTPException(409, errors["email"] or errors["phone"])
    if body.password and len(body.password) < 6:
        raise HTTPException(422, "Mot de passe de 6 caractères minimum")
    acc = account_of(db, p)
    p.name, p.phone, p.gender, p.category = body.name.strip() or p.name, phone, body.gender, body.category
    p.dominant_hand, p.side, p.goals, p.notes = body.dominant_hand, body.side, body.goals, body.notes
    if has_account(p):
        acc.email = email or acc.email  # e-mail de connexion (sur la fiche compte)
        if body.password:
            acc.password_hash = hash_password(body.password)
    else:
        p.email = email
        if body.password and email:  # l'administrateur crée directement le compte
            p.password_hash, p.invite_token, p.signup_status = hash_password(body.password), None, "validee"
    share_profile(db, p)
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise HTTPException(409, "Cet e-mail est déjà utilisé")
    return {"ok": True}


class CoachEdit(BaseModel):
    name: str
    email: str
    password: str = ""  # vide = inchangé


@router.put("/coaches/{coach_id}")
def edit_coach(coach_id: int, body: CoachEdit, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    c = db.get(Coach, coach_id)
    if not c:
        raise HTTPException(404, "Coach introuvable")
    email = body.email.strip().lower()
    check_fields(name=body.name, email=email, password=body.password, password_required=False)
    if db.scalar(select(Coach).where(func.lower(Coach.email) == email, Coach.id != c.id)) or db.scalar(select(Player).where(func.lower(Player.email) == email)):
        raise HTTPException(409, "Cet e-mail est déjà utilisé")
    if body.password and len(body.password) < 6:
        raise HTTPException(422, "Mot de passe de 6 caractères minimum")
    c.name, c.email = body.name.strip(), email
    if body.password:
        c.password_hash = hash_password(body.password)
    db.commit()
    return {"ok": True}


@router.put("/clubs/{key}")
def edit_club(key: str, body: ClubIn, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Renomme le club ou change son téléphone, chez tous les coachs (et sur leurs séances)."""
    from ..schemas import normalize_tn_phone
    rows = [c for c in db.scalars(select(Club).where(Club.removed.is_(False))) if _key(c.name) == _key(key)]
    if not rows:
        raise HTTPException(404, "Club introuvable")
    name = clubs_svc.title(body.name)
    if not name:
        raise HTTPException(422, "Nom du club requis")
    try:
        phone = normalize_tn_phone(body.phone) if body.phone.strip() else ""
    except ValueError as e:
        raise HTTPException(422, str(e))
    # nom d'un autre club = les deux sont réunis sous ce nom (doublon), chez tous les coachs
    existing = next((c.name for c in db.scalars(select(Club).where(Club.removed.is_(False))) if _key(c.name) == _key(name)), None)
    clubs_svc.rename(db, rows, existing or name)
    for c in rows:
        c.phone = phone or c.phone
    db.commit()
    return {"ok": True}


# --- Clubs ajoutés par les coachs: confirmés par l'administrateur avant de compter --------------------------------

def _club_request(db: Session, club_id: int) -> Club:
    c = db.get(Club, club_id)
    if not c or c.removed or c.status not in ("a_valider", "refuse"):
        raise HTTPException(404, "Demande introuvable")
    return c


@router.get("/club-requests")
def club_requests(admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Clubs qu'un coach a ajoutés (« j'entraîne à… »): à confirmer avant d'être montrés aux joueurs."""
    from ..services import affiliation
    out = []
    for c in db.scalars(select(Club).where(Club.status == "a_valider", Club.removed.is_(False), Club.active.is_(True)).order_by(Club.id)):
        coach = db.get(Coach, c.coach_id)
        others = [x.name for x in affiliation.coaches_at(db, c.name) if x.id != coach.id]
        out.append({"id": c.id, "club": c.name, "coach_id": coach.id, "coach_name": coach.name, "coach_email": coach.email,
                    "other_coaches": others, "new_club": not others and c.name not in affiliation.all_club_names(db)})
    return out


@router.post("/club-requests/{club_id}/validate")
def validate_club(club_id: int, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    from ..services.affiliation import sync_coach_club
    from ..services.booking import notify_coach
    c = _club_request(db, club_id)
    c.status = None
    db.flush()
    sync_coach_club(db, db.get(Coach, c.coach_id))  # joueurs venus par le lien du club: dans sa liste
    notify_coach(db, c.coach_id, f"Club confirmé : {c.name}", f"Votre club {c.name} est confirmé : vos joueurs peuvent réserver avec vous dans ce club.")
    db.commit()
    return {"ok": True}


@router.post("/club-requests/{club_id}/refuse")
def refuse_club(club_id: int, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    from ..services.booking import notify_coach
    c = _club_request(db, club_id)
    c.status = "refuse"
    notify_coach(db, c.coach_id, f"Club non confirmé : {c.name}",
                 f"L'administrateur n'a pas confirmé {c.name} dans vos clubs. Écrivez-lui si c'est une erreur.")
    db.commit()
    return {"ok": True}


@router.get("/reviews")
def all_reviews(admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Derniers avis des joueurs sur les coachs (modération: boutiques d'applications)."""
    coaches = {c.id: c.name for c in db.scalars(select(Coach))}
    return [{"id": r.id, "coach": coaches.get(r.coach_id, "?"), "author": (db.get(Player, r.account_id).name if db.get(Player, r.account_id) else "?"),
             "rating": r.rating, "comment": r.comment, "date": r.updated_at}
            for r in db.scalars(select(Review).order_by(Review.updated_at.desc()).limit(100))]


@router.delete("/reviews/{review_id}")
def remove_review(review_id: int, admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    r = db.get(Review, review_id)
    if not r:
        raise HTTPException(404, "Avis introuvable")
    db.delete(r)
    db.commit()
    return {"ok": True}
