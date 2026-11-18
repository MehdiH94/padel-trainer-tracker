"""Lien d'invitation d'une séance: le coach copie /seance/<jeton> et l'envoie à un joueur qui n'est pas (encore)
dans sa liste. Le joueur voit le résumé de la séance (sans connexion), se connecte ou crée son compte, puis envoie
une demande normale (POST /me/book). Le jeton est la seule porte: rien d'autre (autres séances, autres joueurs)."""
import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import current_coach, current_player
from ..db import get_db
from ..models import Coach, Player, TrainingSession
from ..services import booking as svc
from ..services import groups, isolation
from ..services.accounts import linked, row_for_coach
from ..services.common import aware
from .sessions import get_owned_session

router = APIRouter(tags=["lien de séance"])


@router.post("/sessions/{session_id}/share-link")
def share_link(session_id: int, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    """Crée (ou reprend) le jeton de la séance et l'ouvre aux demandes, comme une invitation."""
    s = get_owned_session(db, coach, session_id)
    if s.status != "prevue" or aware(s.start) <= datetime.now(timezone.utc):
        raise HTTPException(409, "Seule une séance à venir peut être partagée.")
    if len(s.attendances) >= groups.capacity(s):
        raise HTTPException(409, "Cette séance est complète.")
    if not s.share_token:
        s.share_token = secrets.token_urlsafe(16)
    s.open = True  # request_join exige une séance ouverte
    db.commit()
    return {"path": f"/seance/{s.share_token}"}


def _session(db: Session, token: str) -> TrainingSession:
    s = db.scalar(select(TrainingSession).where(TrainingSession.share_token == token)) if token else None
    if not s:
        raise HTTPException(404, "Ce lien n'existe pas ou n'est plus valable.")
    return s


def _summary(db: Session, s: TrainingSession) -> dict:
    coach = db.get(Coach, s.coach_id)
    players = [db.get(Player, pid) for pid in svc.attendee_ids(s)]
    spots = max(svc.spots_left(db, s), 0)
    if s.status != "prevue" or aware(s.start) <= datetime.now(timezone.utc):
        state = "passee" if s.status != "annulee" else "annulee"
    else:
        state = "ouverte" if spots > 0 else "complete"
    return {
        "coach_name": coach.name, "start": s.start, "duration_min": s.duration_min, "kind": s.kind,
        "club": s.club, "level": s.level, "spots_left": spots, "state": state,
        # prénoms et niveaux seulement: pas d'autre donnée personnelle
        "players": [{"first_name": (p.name or "").split()[0] if p.name else "", "category": p.category} for p in players if p],
    }


@router.get("/public/session-link/{token}")
def public_session_link(token: str, db: Session = Depends(get_db)):
    return _summary(db, _session(db, token))


@router.get("/me/session-link/{token}")
def my_session_link(token: str, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Même résumé, avec le prix pour ce joueur et de quoi envoyer la demande."""
    s = _session(db, token)
    coach = db.get(Coach, s.coach_id)
    if not isolation.same_world(db, coach, player):  # compte test chez un vrai coach (ou l'inverse)
        raise HTTPException(404, "Ce lien n'existe pas ou n'est plus valable.")
    row = row_for_coach(db, player, coach, create=False)
    mine = {p.id for p in linked(db, player)}
    target = svc.join_target(db, s, None) or len(s.attendances) + 1
    price = svc.join_price(coach, s, target, svc.vip(db, coach, row))
    return _summary(db, s) | {"session_id": s.id, "price_millimes": price, "already_in": bool(mine & set(svc.attendee_ids(s)))}
