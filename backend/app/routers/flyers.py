"""Flyers A5 avec QR code: un par coach, un par club, et celui du lien public (services/flyer).
Pages publiques: elles ne montrent que des liens d'inscription, déjà publics."""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from .admin import current_admin
from ..models import Coach
from ..services import affiliation, coachlink, flyer, isolation
from ..services.marketplace import coach_clubs

router = APIRouter(prefix="/flyer", tags=["flyers"])


def _ok(c: Coach) -> bool:
    return not isolation.is_test_coach(c) and c.signup_status in (None, "validee")


@router.get("/coach/{slug}", response_class=HTMLResponse)
def coach_flyer(slug: str, db: Session = Depends(get_db)):
    c = db.scalar(select(Coach).where(func.lower(Coach.link_slug) == slug.lower()))
    if not c or not _ok(c):
        raise HTTPException(404, "Coach introuvable")
    from .community import photo_url
    first = c.name.split(" ")[0]
    clubs = coach_clubs(db, c)
    return flyer.page(f"Flyer {c.name}", "Entraînez-vous avec", c.name, ["Gratuit", *clubs[:3]] if clubs else ["Gratuit", "En 30 secondes"],
                      "Scannez,<br>inscrivez-vous", f"Créez votre compte en 30 secondes et réservez vos séances avec {first}.",
                      coachlink.path(db, c), photo_url(c) or "")


@router.get("/club/{slug}", response_class=HTMLResponse)
def club_flyer(slug: str, db: Session = Depends(get_db)):
    name = affiliation.find_club(db, slug)
    if not name:
        raise HTTPException(404, "Club introuvable")
    coaches = [c for c in affiliation.coaches_at(db, name) if _ok(c)]
    return flyer.page(f"Flyer {name}", "Réservez votre coach", name, ["Gratuit", *[c.name.split(" ")[0] for c in coaches[:3]]],
                      "Scannez,<br>réservez", "Créez votre compte et réservez votre entraînement avec les coachs du club.",
                      affiliation.club_path(name))


@router.get("/public", response_class=HTMLResponse)
def public_flyer():
    return flyer.page("Flyer Padel Boost", "Réservez votre prochain entraînement", "de padel", ["Gratuit", "En 30 secondes", "Seul, à deux ou en groupe"],
                      "Scannez,<br>réservez", "Choisissez votre coach, le jour et l'heure. Il confirme, vous jouez.", "/inscription")


@router.get("/list")
def flyer_list(admin: Coach = Depends(current_admin), db: Session = Depends(get_db)):
    """Tous les flyers (page de l'administrateur): coachs, clubs, lien public."""
    coaches = [c for c in db.scalars(select(Coach).order_by(Coach.name)) if _ok(c)]
    out_c = []
    for c in coaches:
        coachlink.ensure_link(db, c)
        out_c.append({"name": c.name, "link": coachlink.path(db, c), "flyer": f"/api/flyer/coach/{c.link_slug}"})
    db.commit()
    clubs = [{"name": n, "link": affiliation.club_path(n), "flyer": f"/api/flyer/club/{affiliation.club_slug(n)}",
              "coaches": [c.name for c in affiliation.coaches_at(db, n) if _ok(c)]} for n in affiliation.all_club_names(db)]
    return {"public": {"link": "/inscription", "flyer": "/api/flyer/public"}, "coaches": out_c, "clubs": [x for x in clubs if x["coaches"]]}
