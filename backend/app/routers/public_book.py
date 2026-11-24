"""Réserver sans compte: un visiteur parcourt l'écran Réserver comme un joueur (coachs, clubs, jours, créneaux,
séances à rejoindre); réserver demande ensuite un compte. Même calcul que /me/offers, avec un joueur fictif jamais
enregistré (« visiteur »): pas de règle de niveau (elle s'applique au moment de réserver), ni demandes d'autres
joueurs, et jamais de nom de joueur (seulement le niveau)."""
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..constants import CAPACITY
from ..db import get_db
from ..models import Player
from ..services import booking as svc
from ..services import isolation, marketplace
from ..services.common import TUNIS

router = APIRouter(prefix="/public/book", tags=["public"])
ALL_KINDS = ",".join(CAPACITY)


def public_coaches(db: Session):
    """Coachs montrés à un visiteur: les mêmes que la page publique « Nos coachs » (confirmés, avec des tarifs)."""
    from .community import _public
    return [c for c in isolation.visible_coaches(db, visitor()) if _public(c)]


def visitor() -> Player:
    p = Player(id=-1, name="Visiteur", phone="", gender="M", category="P100-", pref_kinds=ALL_KINDS, fav_coaches="", fav_clubs="")
    p._guest = True
    return p


def _anon(items: list[dict]) -> list[dict]:
    for x in items:
        if "players" in x:
            x["players"] = [{"name": "", "category": p.get("category"), "gender": p.get("gender")} for p in x["players"]]
    return items


@router.get("/coaches")
def coaches(db: Session = Depends(get_db)):
    g = visitor()
    return [marketplace.coach_summary(db, c, g) for c in public_coaches(db)]


@router.get("/clubs")
def clubs(db: Session = Depends(get_db)):
    return marketplace.all_clubs(db, public_coaches(db))


@router.get("/days")
def days(coach_ids: str = "", db: Session = Depends(get_db)):
    ids = {int(x) for x in coach_ids.split(",") if x.strip().isdigit()}
    chosen = [c for c in public_coaches(db) if not ids or c.id in ids]
    if not chosen:
        return {"days": {}}
    today = datetime.now(TUNIS).date()
    span = [today + timedelta(days=i) for i in range(max(svc.horizon(c) for c in chosen) + 1)]
    states = [svc.day_states(db, c, span) for c in chosen]
    out = {}
    for d in span:
        st = [x.get(d) for x in states]
        if all(st):
            out[d.isoformat()] = "absent" if all(v == "absent" for v in st) else "complet"
    return {"days": out}


@router.get("/offers")
def offers(day: date, kinds: str = "", coach_ids: str = "", clubs: str = "", period: str | None = None, hour: int | None = None,
           duo_min: str = "", groupe_min: str = "", individuel_min: str = "", db: Session = Depends(get_db)):
    wanted = [k for k in (kinds or ALL_KINDS).split(",") if k]
    if any(k not in CAPACITY for k in wanted):
        raise HTTPException(422, "Type de séance invalide")
    allowed = {c.id for c in public_coaches(db)}
    chosen = ({int(x) for x in coach_ids.split(",") if x.strip().isdigit()} & allowed) or allowed  # jamais un coach non public
    durations = {k: [int(x) for x in v.split(",") if x.strip().isdigit()] for k, v in (("individuel", individuel_min), ("duo", duo_min), ("groupe", groupe_min))}
    places = [c for c in clubs.split("|") if c.strip()]
    out = marketplace.offers(db, visitor(), day, wanted, chosen, places, period or None, hour, durations)
    db.rollback()  # rien n'est enregistré pour un visiteur
    for key in ("groups", "full", "requests"):
        _anon(out.get(key, []))
    out["requests"], out["my_day"] = [], []
    return out
