"""Joueur: infos de la fédération tunisienne (prochains tournois FTT, son classement par n° de licence)."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..auth import current_player
from ..db import get_db
from ..models import Player
from ..services import ftt
from ..services.accounts import account_of

router = APIRouter(prefix="/me", tags=["joueur"])


@router.get("/ftt")
def ftt_info(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    acc = account_of(db, player)
    licence = acc.ftt_licence
    # sans n° de licence: retrouvé d'après son nom quand un seul joueur du classement porte exactement ce nom
    found = None if licence else ftt.find_by_name(db, acc.name, acc.gender)
    return {"next_tournaments": ftt.upcoming(db), "licence": licence, "auto": found is not None,
            "ranking": ftt.ranking(db, licence, acc.gender) if licence else found}


class LicenceIn(BaseModel):
    licence: str | None = None


@router.put("/ftt")
def ftt_save(body: LicenceIn, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    licence = ftt.normalize_licence(body.licence)
    if licence and (len(licence) > 20 or not licence.isalnum()):
        raise HTTPException(422, "N° de licence invalide (lettres et chiffres, par ex. ELM1132Q).")
    acc = account_of(db, player)
    acc.ftt_licence = licence
    db.commit()
    return ftt_info(player, db)
