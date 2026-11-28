"""Famille: un parent gère les profils de ses enfants (moins de 16 ans) avec un seul compte (un e-mail, un mot de
passe). Il choisit le profil en haut de l'appli; chaque requête porte alors l'en-tête X-Profile (voir auth.py) et tout
se fait pour l'enfant: réserver, planning, progression, americanos.

Chaque enfant a ses propres fiches chez les coachs (séances, notes, araignée, crédits consommés). Les crédits de la
famille forment une cagnotte chez chaque coach: une séance d'un enfant sans assez de crédits est payée avec ceux d'un
autre membre de la famille (mouvement « famille », visible dans l'historique de chacun); le parent voit le solde de
chacun et le total de la famille."""
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Player
from .accounts import account_of, linked
from .common import TUNIS

KID_MAX_AGE = 16


def age_ok(birth_year: int) -> bool:
    year = datetime.now(TUNIS).year
    return year - KID_MAX_AGE < birth_year <= year


def guardian_of(db: Session, p: Player) -> Player | None:
    """Parent qui gère ce joueur (enfant), sinon None."""
    acc = account_of(db, p)
    return db.get(Player, acc.guardian_id) if acc.guardian_id else None


def head_of(db: Session, p: Player) -> Player:
    """Compte qui se connecte pour ce joueur: le parent pour un enfant, sinon son propre compte."""
    return guardian_of(db, p) or account_of(db, p)


def kids_of(db: Session, account: Player) -> list[Player]:
    return list(db.scalars(select(Player).where(Player.guardian_id == account.id).order_by(Player.id)))


def members(db: Session, p: Player) -> list[Player]:
    """La famille: le compte du parent puis ses enfants (fiches « compte » de chacun)."""
    head = head_of(db, p)
    return [head, *kids_of(db, head)]


def rows_at(db: Session, p: Player, coach_id: int) -> list[Player]:
    """Fiches chez ce coach de tous les membres de la famille de ce joueur."""
    out = []
    for m in members(db, p):
        out += [r for r in linked(db, m) if r.coach_id == coach_id]
    return out
