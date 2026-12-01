"""Liens d'affiliation: d'un coach (/inscription/<nom-du-coach>) ou d'un club (/inscription/club/<nom-du-club>).

- Joueur inscrit par le lien d'un coach: il ne voit que ce coach (réserver, coachs, clubs: ceux de ce coach).
- Joueur inscrit par le lien d'un club: il ne voit que les coachs qui entraînent dans ce club, et seulement ce club.
- Joueur inscrit sans lien (lien public, appli): il voit tous les coachs, comme avant. Les comptes créés avant les
  liens d'affiliation restent ainsi.
- Un joueur restreint qui ouvre le lien d'un autre coach (ou club) l'ajoute à ses coachs, après confirmation.
  Il garde aussi les coachs chez qui il a une fiche (le coach l'a ajouté, ou il s'est déjà entraîné chez lui).
- Un joueur « public » qui ouvre le lien d'un coach reste public et devient aussi son élève.
Clé d'un lien: le nom de lien du coach (coachlink), ou « club:<nom-du-club> » pour un club.
"""
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Club, Coach, Player
from . import clubs as clubs_svc
from .accounts import account_of, linked
from .coachlink import find as find_coach
from .coachlink import slugify

RESTRICTED = "lien"


def account_for_access(db: Session, p: Player) -> Player:
    """Compte qui porte les droits: le compte du joueur, ou celui du parent pour un profil enfant."""
    acc = account_of(db, p)
    if acc.guardian_id:
        parent = db.get(Player, acc.guardian_id)
        if parent is not None:
            return account_of(db, parent)
    return acc


def _ids(s: str | None) -> list[int]:
    return [int(x) for x in (s or "").split(",") if x.strip().isdigit()]


def _names(s: str | None) -> list[str]:
    return [x for x in (s or "").split("|") if x.strip()]


# --- Clubs ------------------------------------------------------------------------------------------------------

def all_club_names(db: Session) -> list[str]:
    """Clubs de l'application (un nom par club, chez au moins un coach qui y entraîne)."""
    out: dict[str, str] = {}
    for n in db.scalars(select(Club.name).where(Club.active.is_(True), Club.removed.is_(False))):
        out.setdefault(clubs_svc.core(n), n.strip())
    return sorted(out.values())


def club_slug(name: str) -> str:
    return slugify(name)


def find_club(db: Session, key: str) -> str | None:
    key = (key or "").strip().lower()
    for n in all_club_names(db):
        if club_slug(n) == key or clubs_svc.core(n) == clubs_svc.core(key.replace("-", " ")):
            return n
    return None


def coaches_at(db: Session, club: str) -> list[Coach]:
    ids = {c.coach_id for c in db.scalars(select(Club).where(Club.active.is_(True), Club.removed.is_(False)))
           if clubs_svc.core(c.name) == clubs_svc.core(club)}
    return [c for c in db.scalars(select(Coach).where(Coach.id.in_(ids)).order_by(Coach.name))] if ids else []


def club_path(name: str) -> str:
    return f"/inscription/club/{club_slug(name)}"


# --- Liens --------------------------------------------------------------------------------------------------------

def resolve(db: Session, key: str | None):
    """(« coach », Coach) ou (« club », nom du club), ou (None, None)."""
    key = (key or "").strip()
    if key.lower().startswith("club:"):
        name = find_club(db, key[5:])
        return ("club", name) if name else (None, None)
    c = find_coach(db, key)
    return ("coach", c) if c else (None, None)


def scope(db: Session, p: Player) -> dict[int, set[str] | None] | None:
    """Coachs permis à ce joueur: {id du coach: clubs permis (None = tous ses clubs)}; None = tous les coachs."""
    acc = account_for_access(db, p)
    if acc.access != RESTRICTED:
        return None
    allowed: dict[int, set[str] | None] = {cid: None for cid in _ids(acc.access_coaches)}
    for club in _names(acc.access_clubs):
        for c in coaches_at(db, club):
            if c.id not in allowed:
                allowed[c.id] = set()
            if allowed[c.id] is not None:
                allowed[c.id].add(club)
    rows = linked(db, acc) + [r for k in db.scalars(select(Player).where(Player.guardian_id == acc.id)) for r in linked(db, k)]
    for r in rows:  # coachs chez qui il (ou un de ses enfants) a une fiche
        if r.coach_id and r.coach_id not in allowed:
            allowed[r.coach_id] = None
    return allowed


def allows(db: Session, coach: Coach, p: Player) -> bool:
    s = scope(db, p)
    return s is None or coach.id in s


def clubs_for(db: Session, coach: Coach, p: Player) -> set[str] | None:
    """Clubs où ce joueur peut réserver chez ce coach (None = tous)."""
    s = scope(db, p)
    return None if s is None else s.get(coach.id, set())


def covered(db: Session, p: Player, kind: str, target) -> str | None:
    """Déjà associé ? Rend la raison (« par le club X ») ou None."""
    s = scope(db, p)
    acc = account_for_access(db, p)
    if kind == "coach":
        if any(r.coach_id == target.id for r in linked(db, acc)) or target.id in _ids(acc.access_coaches):
            return "coach"
        if s is not None and target.id in s:
            return next((c for c in _names(acc.access_clubs) if target.id in {x.id for x in coaches_at(db, c)}), "coach")
        return None
    return "club" if any(clubs_svc.core(c) == clubs_svc.core(target) for c in _names(acc.access_clubs)) else None


def restrict_new(db: Session, p: Player, kind: str, target) -> None:
    """Nouveau compte arrivé par un lien: il ne verra que ce coach, ou les coachs de ce club."""
    p.access = RESTRICTED
    if kind == "coach":
        p.access_coaches = str(target.id)
    else:
        p.access_clubs = target
        favs = _names(p.fav_clubs)
        if target not in favs:
            p.fav_clubs = "|".join([target, *favs])


def join(db: Session, p: Player, kind: str, target) -> None:
    """Compte existant qui ouvre un lien et confirme: ce coach (ou ce club) s'ajoute à ses coachs."""
    from .coachlink import attach
    acc = account_for_access(db, p)
    if kind == "coach":
        attach(db, p, target)  # fiche chez ce coach, coach favori
        if acc.access == RESTRICTED and target.id not in _ids(acc.access_coaches):
            acc.access_coaches = ",".join(str(i) for i in [*_ids(acc.access_coaches), target.id])
        return
    if acc.access == RESTRICTED and not covered(db, p, "club", target):
        acc.access_clubs = "|".join([*_names(acc.access_clubs), target])
    favs = _names(acc.fav_clubs)
    if target not in favs:
        acc.fav_clubs = "|".join([target, *favs])


def summary(db: Session, p: Player) -> dict:
    """Ce que le joueur voit: tous les coachs, ou ses coachs (et clubs) à lui."""
    s = scope(db, p)
    if s is None:
        return {"restricted": False}
    acc = account_for_access(db, p)
    return {"restricted": True, "coach_ids": sorted(s), "clubs": _names(acc.access_clubs)}
