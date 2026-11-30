"""Planning combiné (coach joueur) et lien d'abonnement pour Google Agenda / iPhone / Outlook (flux iCal)."""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import RedirectResponse, Response
from sqlalchemy.orm import Session

from ..auth import current_coach, current_player
from ..db import get_db
from ..models import Coach, Player
from ..services import agenda, gcal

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


# --- Google Agenda connecté (depuis l'appli) ---------------------------------------------------------------------

def _gstatus(owner) -> dict:
    return {"available": gcal.available(), "connected": bool(owner.gcal_refresh), "email": owner.gcal_email,
            "synced_at": owner.gcal_synced_at}


def _gstart(owner) -> dict:
    if not gcal.available():
        raise HTTPException(503, "La connexion à Google Agenda n'est pas encore disponible.")
    return {"url": gcal.auth_url(owner)}


def _gsync(db: Session, owner) -> dict:
    if not owner.gcal_refresh:
        raise HTTPException(409, "Google Agenda n'est pas connecté.")
    if not gcal.safe_sync(db, owner):
        raise HTTPException(502, "Google Agenda ne répond pas : réessayez dans un moment." if owner.gcal_refresh
                            else "Google Agenda a été retiré de votre compte Google : reconnectez-le.")
    return _gstatus(owner)


@router.get("/me/google-calendar")
def player_gcal(player: Player = Depends(current_player)):
    return _gstatus(player)


@router.post("/me/google-calendar/start")
def player_gcal_start(player: Player = Depends(current_player)):
    return _gstart(player)


@router.post("/me/google-calendar/sync")
def player_gcal_sync(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    return _gsync(db, player)


@router.delete("/me/google-calendar")
def player_gcal_off(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    gcal.disconnect(db, player)
    return _gstatus(player)


@router.get("/google-calendar")
def coach_gcal(coach: Coach = Depends(current_coach)):
    return _gstatus(coach)


@router.post("/google-calendar/start")
def coach_gcal_start(coach: Coach = Depends(current_coach)):
    return _gstart(coach)


@router.post("/google-calendar/sync")
def coach_gcal_sync(coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    return _gsync(db, coach)


@router.delete("/google-calendar")
def coach_gcal_off(coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    gcal.disconnect(db, coach)
    return _gstatus(coach)


@router.get("/google-calendar/callback")
def gcal_callback(state: str = "", code: str = "", error: str = "", db: Session = Depends(get_db)):
    """Retour de l'écran de Google: agenda « Padel Boost » créé et rempli, puis retour au planning de l'appli."""
    back = lambda r: RedirectResponse(f"/?gcal={r}#/planning", status_code=303)  # noqa: E731
    owner = gcal.owner_from_state(db, state)
    if owner is None:
        return back("erreur")
    if error or not code:
        return back("annule")
    if owner.gcal_refresh:  # déjà connecté: l'ancien agenda est remplacé
        gcal.disconnect(db, owner, remove_calendar=True)
    try:
        gcal.connect(db, owner, code)
    except PermissionError:
        return back("droit")
    except Exception:
        gcal.log.exception("Connexion Google Agenda impossible")
        db.rollback()
        return back("erreur")
    return back("ok")
