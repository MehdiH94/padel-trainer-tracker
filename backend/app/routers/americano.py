"""Americano du coach: tournoi où les partenaires changent à chaque tour. Le téléphone génère les tours et calcule
le classement; le serveur garde chaque tournoi (un objet JSON) pour le coach, pour le retrouver sur tous ses appareils."""
import json
import re

from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import current_coach
from ..db import get_db
from ..models import Americano, Coach

router = APIRouter(prefix="/americanos", tags=["americano"])

ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
MAX_BYTES = 300_000


@router.get("")
def list_americanos(coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    rows = db.scalars(select(Americano).where(Americano.coach_id == coach.id))
    return [json.loads(a.data) for a in rows]


def _check(tid: str, t: dict) -> None:
    if not ID_RE.match(tid) or t.get("id") != tid:
        raise HTTPException(422, "Tournoi invalide")
    players, rounds = t.get("players"), t.get("rounds")
    if not isinstance(t.get("name"), str) or not isinstance(players, list) or not isinstance(rounds, list) or len(players) < 4:
        raise HTTPException(422, "Il faut un nom et au moins 4 joueurs.")
    ids = {p.get("id") for p in players if isinstance(p, dict)}
    if len(ids) != len(players):
        raise HTTPException(422, "Joueurs invalides")
    for r in rounds:
        for m in (r.get("matches") or []) if isinstance(r, dict) else [None]:
            if not isinstance(m, dict) or not set(m.get("a", []) + m.get("b", [])) <= ids:
                raise HTTPException(422, "Tours invalides")


@router.put("/{tid}")
def save_americano(tid: str, t: dict = Body(...), coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    _check(tid, t)
    data = json.dumps(t, ensure_ascii=False, separators=(",", ":"))
    if len(data.encode()) > MAX_BYTES:
        raise HTTPException(413, "Tournoi trop grand")
    a = db.get(Americano, tid)
    if a and a.coach_id != coach.id:
        raise HTTPException(404, "Tournoi introuvable")
    if not a:
        a = Americano(id=tid, coach_id=coach.id)
        db.add(a)
    a.data = data
    db.commit()
    return {"ok": True}


@router.delete("/{tid}")
def delete_americano(tid: str, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    a = db.get(Americano, tid)
    if a and a.coach_id == coach.id:
        db.delete(a)
        db.commit()
    return {"ok": True}
