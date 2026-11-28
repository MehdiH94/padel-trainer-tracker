"""Vérification de l'adresse e-mail des joueurs (DP-002).

Les rappels de séance partent par e-mail: une adresse fausse fait rater ses rappels au joueur.
À la création du compte, un lien de vérification est envoyé; tant que l'adresse n'est pas vérifiée,
le joueur voit l'application mais ne peut pas réserver.
La vérification est exigée dès que l'envoi d'e-mails est possible (SMTP_HOST réglé), ou si
REQUIRE_EMAIL_VERIFICATION=1; REQUIRE_EMAIL_VERIFICATION=0 la désactive.
"""
import os
import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from ..models import Coach, Player
from ..notify import letter, send_email
from .common import aware

APP_URL = os.getenv("APP_URL", "http://localhost:5173")
RESEND_DELAY = timedelta(seconds=60)


def required() -> bool:
    flag = os.getenv("REQUIRE_EMAIL_VERIFICATION")
    return flag == "1" if flag in ("0", "1") else bool(os.getenv("SMTP_HOST"))


def coach_required() -> bool:
    """Nouveau coach: e-mail toujours à vérifier dès que l'application envoie des e-mails (SMTP_HOST réglé),
    même si REQUIRE_EMAIL_VERIFICATION=0 (qui ne concerne que la réservation des joueurs)."""
    return bool(os.getenv("SMTP_HOST")) or os.getenv("REQUIRE_EMAIL_VERIFICATION") == "1"


def is_verified(p: Player | Coach) -> bool:
    if isinstance(p, Player) and p.guardian_id and not p.email:  # enfant: l'adresse de son parent
        from sqlalchemy.orm import object_session
        parent = object_session(p).get(Player, p.guardian_id)
        return parent is not None and parent.email_verified_at is not None
    return p.email_verified_at is not None


def can_book(p: Player) -> bool:
    return is_verified(p) or not required()


def send_link(db: Session, p: Player | Coach, base: str = "") -> None:
    """Nouveau lien (l'ancien ne marche plus) envoyé à l'adresse du compte (joueur ou coach)."""
    if not p.email:
        return
    p.email_token = secrets.token_urlsafe(24)
    p.email_token_sent_at = datetime.now(timezone.utc)
    # adresse du serveur (APP_URL) en priorité: jamais un lien vers un site choisi par le navigateur
    link = f"{(os.getenv('APP_URL') or base or APP_URL).rstrip('/')}/verify/{p.email_token}"
    if isinstance(p, Coach):
        intro = ("Bienvenue sur Padel Boost !",
                 "Pour activer votre espace coach, confirmez votre adresse e-mail en ouvrant ce lien :", link,
                 "Ensuite, un administrateur confirmera votre compte et vous pourrez commencer.")
    else:
        coach = db.get(Coach, p.coach_id) if p.coach_id else None  # inscription publique: pas encore de coach
        intro = (f"Bienvenue sur Padel Boost{f' avec {coach.name}' if coach else ''} !",
                 "Pour recevoir les rappels de vos séances et pouvoir réserver, confirmez votre adresse e-mail en ouvrant ce lien :", link)
    send_email(p.email, "Vérifiez votre adresse e-mail — Padel Boost", letter(p.name, *intro, "Si vous n'avez pas créé de compte, ignorez ce message."))


def can_resend(p: Player | Coach) -> bool:
    return not p.email_token_sent_at or datetime.now(timezone.utc) - aware(p.email_token_sent_at) >= RESEND_DELAY
