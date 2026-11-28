"""Noms de clubs standard: chaque club est écrit pareil chez tous les coachs (majuscule à chaque mot), sans doublons
(« gammarth », « Gammarth Padel », « Club de Gammarth » = un seul club). Les coachs ont chacun leur ligne pour un même
club (téléphone, SMS): c'est le nom qui les relie (catalogue, filtres des joueurs, clubs favoris)."""
import re
import unicodedata

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Americano, AppSetting, Club, Player, TrainingSession

# mots qui ne distinguent pas un club d'un autre (« Club de Gammarth » = « Gammarth Padel »)
GENERIC = {"club", "padel", "de", "du", "des", "la", "le", "les", "l", "d", "the", "pc", "center", "centre"}
# orthographes d'un même lieu
ALIASES = {"gamart": "gammarth", "gamarth": "gammarth", "gammart": "gammarth", "gamarte": "gammarth"}
STANDARD = {"gammarth": "Club De Gammarth"}  # nom choisi pour les clubs les plus utilisés


def _plain(name: str) -> str:
    s = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def core(name: str) -> str:
    """Ce qui identifie le club: son nom sans accents, sans majuscules ni mots génériques, orthographes réunies."""
    words = [ALIASES.get(w, w) for w in _plain(name).split()]
    return " ".join(w for w in words if w not in GENERIC) or _plain(name)


def title(name: str) -> str:
    """Nom écrit avec une majuscule à chaque mot (« club de gammarth » -> « Club De Gammarth »)."""
    name = " ".join((name or "").split())
    return " ".join(w[:1].upper() + (w[1:].lower() if w.isupper() and len(w) > 3 else w[1:]) for w in name.split(" ") if w)


def standard(name: str) -> str:
    return STANDARD.get(core(name)) or title(name)


def rename(db: Session, rows: list[Club], new: str) -> None:
    """Renomme ces clubs (un même club chez plusieurs coachs) partout: séances, americanos, clubs favoris des joueurs.
    Un coach qui avait déjà ce club sous le nouveau nom garde une seule ligne (séances et terrains rattachés)."""
    from ..models import CourtBooking, CourtExpense
    for c in rows:
        old = c.name
        if old == new:
            continue
        twin = db.scalar(select(Club).where(Club.coach_id == c.coach_id, Club.name == new, Club.id != c.id, Club.removed.is_(False)))
        for s in db.scalars(select(TrainingSession).where(TrainingSession.coach_id == c.coach_id, TrainingSession.club == old)):
            s.club = new
        for a in db.scalars(select(Americano).where(Americano.coach_id == c.coach_id, Americano.club == old)):
            a.club = new
        if twin:  # même club deux fois chez ce coach: une seule ligne
            for model in (TrainingSession, CourtBooking, CourtExpense):
                for x in db.scalars(select(model).where(model.club_id == c.id)):
                    x.club_id = twin.id
            twin.active = twin.active or c.active
            twin.phone = twin.phone or c.phone
            c.removed, c.active = True, False
        else:
            c.name = new
        for p in db.scalars(select(Player).where(Player.fav_clubs.contains(old))):
            favs = [new if x == old else x for x in (p.fav_clubs or "").split("|") if x]
            p.fav_clubs = "|".join(dict.fromkeys(favs))
    db.flush()


def standardize(db: Session) -> int:
    """Une fois (au démarrage): chaque nom de club écrit de façon standard, et les doublons évidents réunis sous le
    même nom (même lieu écrit autrement). Rend le nombre de clubs renommés."""
    done = db.get(AppSetting, "clubs_standard_v1")
    if done:
        return 0
    groups: dict[str, list[Club]] = {}
    for c in db.scalars(select(Club).where(Club.removed.is_(False))):
        groups.setdefault(core(c.name), []).append(c)
    changed = 0
    for key, rows in groups.items():
        names = [c.name for c in rows]
        target = STANDARD.get(key) or title(max(set(names), key=names.count))  # le nom le plus utilisé, bien écrit
        todo = [c for c in rows if c.name != target]
        if todo:
            rename(db, todo, target)
            changed += len(todo)
    db.add(AppSetting(key="clubs_standard_v1", value="1"))
    db.commit()
    return changed
