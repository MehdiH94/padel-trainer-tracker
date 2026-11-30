"""Planning combiné (coach joueur) et lien d'abonnement pour Google Agenda / iPhone / Outlook (flux iCal)."""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy.orm import Session

from ..auth import current_coach, current_player
from ..db import get_db
from ..models import Coach, Player
from ..services import agenda

router = APIRouter(tags=["agenda"])


def _out(items: list[dict]) -> list[dict]:
    return sorted(items, key=lambda x: x["start"])


@router.get("/me/coach-agenda")
def my_coach_agenda(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Coach en mode joueur: ses séances de coach, ses événements et americanos (lecture seule dans son planning)."""
    c = agenda.own_coach(db, player)
    return _out(agenda.coach_items(db, c)) if c else []


@router.get("/player-agenda")
def coach_player_agenda(coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    """Coach joueur: ce qu'il fait comme joueur (entraînements chez d'autres coachs, matchs, americanos)."""
    p = agenda.player_of(db, coach)
    return _out(agenda.player_items(db, p, skip_coach=coach.id)) if p else []


@router.get("/me/calendar-link")
def player_link(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    return {"path": f"/api/ical/{agenda.token_for(db, player)}.ics"}


@router.post("/me/calendar-link/reset")
def player_link_reset(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    return {"path": f"/api/ical/{agenda.reset_token(db, player)}.ics"}


@router.get("/calendar-link")
def coach_link(coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    return {"path": f"/api/ical/{agenda.token_for(db, coach)}.ics"}


@router.post("/calendar-link/reset")
def coach_link_reset(coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    return {"path": f"/api/ical/{agenda.reset_token(db, coach)}.ics"}


@router.get("/ical/{token}.ics")
def ical_feed(token: str, db: Session = Depends(get_db)):
    """Lu par l'agenda (Google, iPhone…), sans connexion: l'adresse secrète suffit (« Changer le lien » l'annule)."""
    owner = agenda.owner_of(db, token)
    if owner is None or getattr(owner, "signup_status", None) == "refusee":
        raise HTTPException(404, "Lien d'agenda inconnu.")
    return Response(agenda.feed(db, owner), media_type="text/calendar; charset=utf-8",
                    headers={"Cache-Control": "private, max-age=300", "Content-Disposition": 'inline; filename="padel-boost.ics"'})
