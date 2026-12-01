"""Dictée (voix -> texte) pour les notes du coach: l'audio enregistré par le téléphone est transcrit par le service
de transcription partagé de l'usine (faster-whisper, sur la même machine, jamais sur Internet): WHISPER_URL.
On lui donne le vocabulaire du padel, les critères de l'araignée du coach, les noms de ses joueurs et de ses clubs,
pour qu'ils soient bien écrits."""
import os

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import current_coach
from ..db import get_db
from ..models import Club, Coach, Player
from ..services import antibot

router = APIRouter(prefix="/voice", tags=["dictée"])

PADEL_WORDS = ["padel", "bandeja", "víbora", "bajada", "chiquita", "globo", "remate", "smash", "par 3", "par 4", "volée",
               "coup droit", "revers", "sortie de vitre", "vitre", "grille", "lob", "service", "retour", "drive", "revers",
               "filet", "fond de court", "americano", "P100", "P250", "P500", "P1000"]
MAX_BYTES = 15 * 1024 * 1024


def whisper_url() -> str:
    return os.getenv("WHISPER_URL", "http://whisper:8000").rstrip("/")


def vocabulary(db: Session, coach: Coach) -> str:
    from .profile import criteria_of
    names = [p.name for p in db.scalars(select(Player).where(Player.coach_id == coach.id).limit(150)) if p.name]
    clubs = [c.name for c in db.scalars(select(Club).where(Club.coach_id == coach.id, Club.removed.is_(False)))]
    words = dict.fromkeys(PADEL_WORDS + criteria_of(coach) + clubs + names)
    return ", ".join(words)


_status = {"at": 0.0, "ok": False}


@router.get("/status")
async def status(coach: Coach = Depends(current_coach)):
    """Dictée disponible ? (service de transcription joignable; vérifié au plus une fois par minute). Sans service
    (la prod pour l'instant): le micro n'est pas affiché."""
    import time
    if time.time() - _status["at"] > 60:
        try:
            async with httpx.AsyncClient(timeout=2) as h:
                _status["ok"] = (await h.get(whisper_url() + "/health")).status_code == 200
        except Exception:
            _status["ok"] = False
        _status["at"] = time.time()
    return {"available": _status["ok"]}


@router.post("/transcribe")
async def transcribe(request: Request, file: UploadFile = File(...), language: str = Form("fr"), context: str = Form(""),
                     coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    antibot.limit(request, f"dictee-{coach.id}", 200, 600)  # morceaux de dictée: 200 par 10 min au plus
    data = await file.read(MAX_BYTES + 1)
    if not data:
        raise HTTPException(422, "Rien n'a été enregistré : réessayez.")
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "Dictée trop longue : 3 minutes au plus.")
    files = {"file": (file.filename or "dictee.webm", data, file.content_type or "application/octet-stream")}
    # context: fin du texte déjà dicté (dictée envoyée morceau par morceau, à chaque pause)
    form = {"language": "en" if language == "en" else "fr", "vocabulary": vocabulary(db, coach), "context": context[-300:]}
    headers = {"X-Token": os.getenv("WHISPER_TOKEN", "")} if os.getenv("WHISPER_TOKEN") else {}
    try:
        async with httpx.AsyncClient(timeout=180) as client:
            r = await client.post(f"{whisper_url()}/transcribe", files=files, data=form, headers=headers)
    except httpx.HTTPError:
        raise HTTPException(503, "La dictée n'est pas disponible pour le moment.")
    if r.status_code == 413:
        raise HTTPException(413, "Dictée trop longue : 3 minutes au plus.")
    if r.status_code != 200:
        raise HTTPException(503 if r.status_code >= 500 else 422, "Dictée incompréhensible : réessayez, plus près du téléphone.")
    return {"text": r.json().get("text", "")}
