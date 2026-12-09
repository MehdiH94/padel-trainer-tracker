"""Compte: mot de passe oublié (coach et joueur) et suppression de son compte par le joueur."""
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import current_account, current_coach, hash_password, verify_password
from ..db import get_db
from ..models import Booking, Coach, Notification, Player, PlayerEvent, TrainingSession
from ..notify import letter, send_email
from ..services import antibot
from ..services.accounts import account_of, linked
from ..services.common import aware

router = APIRouter(tags=["compte"])
RESET_VALID = timedelta(hours=1)


class ForgotIn(BaseModel):
    email: str
    base: str = ""  # ignoré: le lien est toujours construit depuis l'adresse du serveur, jamais celle du navigateur


def site_url(request: Request) -> str:
    """Adresse du site pour les liens sensibles: APP_URL du serveur, sinon l'hôte de la requête (Caddy ne laisse
    passer que les domaines du site). Jamais une adresse fournie par le navigateur: un lien de réinitialisation qui
    pointerait ailleurs livrerait le jeton à un tiers."""
    import os
    app_url = os.getenv("APP_URL", "").strip().rstrip("/")
    if app_url:
        return app_url
    host = request.headers.get("host", "").strip()
    scheme = request.headers.get("x-forwarded-proto", request.url.scheme)
    return f"{scheme}://{host}" if host else ""


def _account(db: Session, email: str):
    email = email.strip().lower()
    return (db.scalar(select(Coach).where(Coach.email == email))
            or db.scalar(select(Player).where(Player.email == email, Player.password_hash.is_not(None))))


@router.post("/auth/password/forgot")
def forgot(body: ForgotIn, request: Request, db: Session = Depends(get_db)):
    """Envoie un lien pour choisir un nouveau mot de passe (valable 1 h). Toujours la même réponse, qu'un compte
    existe ou non: on ne révèle pas quelles adresses sont inscrites."""
    antibot.limit(request, "mot-de-passe", 5, 3600)
    user = _account(db, body.email)
    now = datetime.now(timezone.utc)
    if user and not (user.reset_sent_at and now - aware(user.reset_sent_at) < timedelta(minutes=1)):
        user.reset_token, user.reset_sent_at = secrets.token_urlsafe(24), now
        link = f"{site_url(request)}/reinitialiser/{user.reset_token}"
        send_email(user.email, "Nouveau mot de passe — Padel Boost", letter(
            user.name, "Vous avez demandé à changer votre mot de passe. Ouvrez ce lien pour en choisir un nouveau (valable 1 heure) :",
            link, "Si vous n'avez rien demandé, ignorez ce message : votre mot de passe ne change pas."))
        db.commit()
    return {"ok": True}


class ResetIn(BaseModel):
    token: str
    password: str


@router.post("/auth/password/reset")
def reset(body: ResetIn, request: Request, db: Session = Depends(get_db)):
    antibot.limit(request, "mot-de-passe-lien", 20, 3600)
    user = (db.scalar(select(Coach).where(Coach.reset_token == body.token))
            or db.scalar(select(Player).where(Player.reset_token == body.token))) if body.token else None
    if not user or not user.reset_sent_at or datetime.now(timezone.utc) - aware(user.reset_sent_at) > RESET_VALID:
        raise HTTPException(400, "Ce lien n'est plus valable : redemandez un nouveau mot de passe.")
    if len(body.password) < 6:
        raise HTTPException(422, "Mot de passe trop court : 6 caractères minimum.")
    user.password_hash, user.reset_token, user.reset_sent_at = hash_password(body.password), None, None
    db.commit()
    return {"ok": True}


class DeleteIn(BaseModel):
    password: str


def _erase(db: Session, rows: list[Player], account_ids: set[int], what: str) -> None:
    """Efface les données personnelles de ces fiches (nom remplacé, e-mail, téléphone, objectifs, planning,
    notifications); l'historique des séances reste chez les coachs, anonyme. Refusé s'il reste des séances ou des
    demandes à venir (à annuler d'abord)."""
    from ..services.booking import ACTIVE
    ids = {p.id for p in rows}
    now = datetime.now(timezone.utc)
    if any(aware(b.start) > now for b in db.scalars(select(Booking).where(Booking.player_id.in_(ids), Booking.status.in_(ACTIVE + ("en_formation",))))):
        raise HTTPException(409, f"Il reste des séances ou des demandes à venir : annulez-les d'abord, puis supprimez {what}.")
    for e in db.scalars(select(PlayerEvent).where(PlayerEvent.account_id.in_(account_ids))):
        db.delete(e)
    for n in db.scalars(select(Notification).where(Notification.account_id.in_(account_ids))):
        db.delete(n)
    from ..models import DeviceToken, PushSubscription, Review, Waitlist  # noqa: F401 (tables ajoutées avec ces fonctions)
    for model, col in ((PushSubscription, PushSubscription.player_id), (DeviceToken, DeviceToken.player_id), (Review, Review.account_id), (Waitlist, Waitlist.player_id)):
        for x in db.scalars(select(model).where(col.in_(ids))):
            db.delete(x)
    for p in rows:
        p.name, p.email, p.phone, p.password_hash = "Joueur supprimé", None, "", None
        p.goals, p.invite_token, p.email_token, p.reset_token, p.fav_coaches, p.fav_clubs = "", None, None, None, "", ""
        p.signup_status = "refusee"  # plus de connexion possible
        p.guardian_id = None


def _check_password(acc: Player, password: str) -> None:
    if not acc.password_hash or not verify_password(password, acc.password_hash):
        raise HTTPException(403, "Mot de passe incorrect.")


@router.post("/me/account/delete")
def delete_account(body: DeleteIn, player: Player = Depends(current_account), db: Session = Depends(get_db)):
    """Le joueur supprime son compte, et avec lui les profils de ses enfants (données effacées, historique anonyme
    chez les coachs)."""
    acc = account_of(db, player)
    _check_password(acc, body.password)
    from ..services.family import kids_of
    members = [acc, *kids_of(db, acc)]
    _erase(db, [r for m in members for r in linked(db, m)], {m.id for m in members}, "le compte")
    db.commit()
    return {"ok": True}


@router.post("/me/kids/{kid_id}/delete")
def delete_kid(kid_id: int, body: DeleteIn, parent: Player = Depends(current_account), db: Session = Depends(get_db)):
    """Le parent supprime le profil d'un de ses enfants (même règles que pour un compte)."""
    _check_password(parent, body.password)
    kid = db.get(Player, kid_id)
    if not kid or kid.guardian_id != parent.id:
        raise HTTPException(404, "Profil introuvable")
    _erase(db, linked(db, kid), {kid.id}, "son profil")
    db.commit()
    return {"ok": True}


@router.post("/me/coach/delete")
def delete_coach_account(body: DeleteIn, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    """Le coach supprime son compte (exigé par les boutiques d'applications): ses séances, joueurs (fiches chez lui),
    terrains, clubs, paiements et réglages sont effacés; son profil joueur éventuel est effacé comme un compte joueur.
    Refusé pour un administrateur, avec des séances à venir, ou sans le bon mot de passe."""
    from ..services import admin_ops, signups
    if not verify_password(body.password, coach.password_hash):
        raise HTTPException(403, "Mot de passe incorrect.")
    if signups.is_admin(coach):
        raise HTTPException(409, "Un administrateur ne peut pas supprimer son compte ici : demandez à un autre administrateur.")
    now = datetime.now(timezone.utc)
    if any(aware(s.start) > now for s in db.scalars(select(TrainingSession).where(TrainingSession.coach_id == coach.id, TrainingSession.status == "prevue"))):
        raise HTTPException(409, "Il reste des séances à venir : annulez-les d'abord, puis supprimez votre compte.")
    me_player = db.get(Player, coach.player_id) if coach.player_id else None
    if me_player is not None:
        members = linked(db, me_player)
        _erase(db, members, {me_player.id}, "le compte")  # 409 s'il reste des séances à venir comme joueur
    admin_ops.delete_coach(db, coach)
    db.commit()
    return {"ok": True}
