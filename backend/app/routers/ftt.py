"""Fédération tunisienne (fttlp.com): prochains tournois FTT, classement par n° de licence (ou d'après le nom), son
évolution, et le prochain match dans un tournoi en cours ou imminent. Pour le joueur (/me/ftt) et pour le coach
(/coach/ftt: il est souvent licencié lui aussi)."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..auth import current_coach, current_player
from ..db import get_db
from ..models import Coach, Player
from ..services import ftt
from ..services.accounts import account_of

router = APIRouter(tags=["ftt"])


class LicenceIn(BaseModel):
    licence: str | None = None


def _licence(body: LicenceIn) -> str | None:
    licence = ftt.normalize_licence(body.licence)
    if licence and (len(licence) > 20 or not licence.isalnum()):
        raise HTTPException(422, "N° de licence invalide (lettres et chiffres, par ex. ELM1132Q).")
    return licence


@router.get("/me/ftt")
def ftt_info(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    acc = account_of(db, player)
    licence = acc.ftt_licence
    # sans n° de licence: retrouvé d'après son nom quand un seul joueur du classement porte exactement ce nom
    found = None if licence else ftt.find_by_name(db, acc.name, acc.gender)
    rank = ftt.ranking(db, licence, acc.gender) if licence else found
    lic, names = ftt.identity(db, acc, rank)
    st = ftt.player_status(db, lic or (rank or {}).get("licence"), names)
    ftt.notify_match(db, acc, st["next_match"])  # ouvert avant la tâche de fond: prévenu une seule fois quand même
    return {"next_tournaments": ftt.upcoming(db, 10, player=acc), "licence": licence, "auto": found is not None,
            "ranking": rank, "trend": ftt.trend(db, rank), **st, "uid": f"p{acc.id}"}


@router.put("/me/ftt")
def ftt_save(body: LicenceIn, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    licence = _licence(body)
    acc = account_of(db, player)
    acc.ftt_licence = licence
    db.commit()
    return ftt_info(player, db)


@router.get("/coach/ftt")
def coach_ftt(coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    """Même carte pour le coach: tournois à venir, son classement (licence, ou son nom: hommes puis femmes)."""
    licence = ftt.coach_licence(db, coach.id)
    if licence:
        found, rank = None, ftt.ranking(db, licence, "M") or ftt.ranking(db, licence, "F")
    else:
        found = ftt.find_by_name(db, coach.name, "M") or ftt.find_by_name(db, coach.name, "F")
        rank = found
    names = [coach.name] + ([rank["name"]] if rank and rank.get("name") else [])
    return {"next_tournaments": ftt.upcoming(db, 10), "licence": licence, "auto": found is not None, "ranking": rank,
            "trend": ftt.trend(db, rank), **ftt.player_status(db, licence or (rank or {}).get("licence"), names),
            "uid": f"c{coach.id}"}


@router.get("/coach/ftt/players")
def coach_players_matches(coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    """Matchs de tournoi FTT des joueurs du coach (prochain, en cours, dernier résultat)."""
    return ftt.players_matches(db, coach.id)


@router.put("/coach/ftt")
def coach_ftt_save(body: LicenceIn, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    ftt.set_coach_licence(db, coach.id, _licence(body))
    return coach_ftt(coach, db)
