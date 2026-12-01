"""Americano organisé par un coach.

Inscriptions: le coach ajoute ses joueurs (et des invités sans compte), partage un lien (n'importe qui le rejoint
directement; un nouveau joueur crée d'abord son compte) et annonce l'americano à ses joueurs, qui envoient une demande
depuis « Quoi de neuf » (le coach confirme ou refuse). Rejoindre par le lien rattache le joueur au coach (fiche chez
lui). Niveau: libre, ou une fourchette de 4 niveaux au plus (ex. P250- à P500+). Confirmé à partir de `min_players`.
Tournoi lancé: le téléphone génère tours et classement (moteur d'Americano Treffel), le serveur garde le JSON."""
import json
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import current_coach, current_player
from ..constants import CATEGORIES, step
from ..db import get_db
from ..models import Americano, AmericanoEntry, Coach, Player
from ..services import isolation
from ..services.accounts import account_of, has_account, linked, row_for_coach
from ..services.booking import app_notify, notify_coach
from ..services.common import aware, quand

router = APIRouter(tags=["americano"])

def is_match(a: Americano) -> bool:
    return (a.kind or "americano") == "match"


SAY = [("à l'americano", "au match"), ("dans l'americano", "dans le match"), ("l'americano", "le match"), ("Cet americano", "Ce match"),
       ("cet americano", "ce match"), ("un americano", "un match"), ("Nouvel americano", "Nouveau match"), ("Americano", "Match"), ("americano", "match")]


def say(a: Americano, text: str) -> str:
    """Même message, pour un match organisé (« le match ») au lieu d'un americano."""
    if not is_match(a):
        return text
    for old, new in SAY:
        text = text.replace(old, new)
    return text


MAX_BYTES = 300_000
MAX_LEVELS = 4  # mélange de 4 niveaux au plus (P250-, P250+, P500-, P500+)


# --- Outils ------------------------------------------------------------------------------------------------------

def level_ok(a: Americano, category: str | None) -> bool:
    if not a.level_min or not a.level_max:
        return True  # americano libre
    return step(a.level_min) <= step(category) <= step(a.level_max)


def level_label(a: Americano) -> str:
    if not a.level_min or not a.level_max:
        return "Libre (tous niveaux)"
    return a.level_min if a.level_min == a.level_max else f"{a.level_min} à {a.level_max}"


def entries(db: Session, a: Americano, status: str | None = None) -> list[AmericanoEntry]:
    q = select(AmericanoEntry).where(AmericanoEntry.americano_id == a.id).order_by(AmericanoEntry.id)
    if status:
        q = q.where(AmericanoEntry.status == status)
    return list(db.scalars(q))


def confirmed_count(db: Session, a: Americano) -> int:
    return len(entries(db, a, "confirme"))


def when(a: Americano) -> str:
    return quand(a.start, a.minutes) if a.start else ""


def where(a: Americano) -> str:
    return f"{when(a)}{' · ' + a.club if a.club else ''}"


def launched(a: Americano) -> bool:
    return bool(a.data and json.loads(a.data).get("rounds"))


def _entry_out(db: Session, e: AmericanoEntry) -> dict:
    p = db.get(Player, e.player_id) if e.player_id else None
    return {"id": e.id, "player_id": e.player_id, "name": p.name if p else e.guest_name, "category": p.category if p else None,
            "gender": p.gender if p else e.guest_gender, "status": e.status, "via": e.via, "guest": p is None, "created_at": e.created_at,
            "paid": bool(e.paid)}


def money(db: Session, a: Americano) -> dict:
    """Match organisé: ce que rapportent les places (prix x inscrits), moins le terrain; déjà payé sur place."""
    n = confirmed_count(db, a)
    paid = sum(1 for e in entries(db, a, "confirme") if e.paid)
    return {"players": n, "paid_players": paid, "expected_millimes": n * (a.price_millimes or 0),
            "paid_millimes": paid * (a.price_millimes or 0), "court_cost_millimes": a.court_cost_millimes or 0,
            "net_millimes": n * (a.price_millimes or 0) - (a.court_cost_millimes or 0)}


def _summary(db: Session, a: Americano) -> dict:
    coach = db.get(Coach, a.coach_id)
    return {"id": a.id, "name": a.name, "start": a.start, "club": a.club, "courts": a.courts, "minutes": a.minutes,
            "level_min": a.level_min, "level_max": a.level_max, "level": level_label(a),
            "min_players": a.min_players, "max_players": a.max_players, "count": confirmed_count(db, a),
            "requests": len(entries(db, a, "demande")), "confirmed": a.confirmed_at is not None,
            "cancelled": a.cancelled_at is not None, "launched": launched(a),
            "gender_format": a.gender_format or "libre", "team_mode": a.team_mode or "tournant", "gender_counts": gender_counts(db, a),
            "coach": {"id": coach.id, "name": coach.name}, "join_path": f"/americano/{a.join_token}" if a.join_token else None,
            "kind": a.kind or "americano", "price_millimes": a.price_millimes or 0, "court_cost_millimes": a.court_cost_millimes or 0,
            **({"money": money(db, a)} if is_match(a) else {})}


def _out(db: Session, a: Americano) -> dict:
    return _summary(db, a) | {"entries": [_entry_out(db, e) for e in entries(db, a)], "data": json.loads(a.data) if a.data else None}


def _owned(db: Session, coach: Coach, aid: str) -> Americano:
    a = db.get(Americano, aid)
    if not a or a.coach_id != coach.id:
        raise HTTPException(404, "Americano introuvable")
    return a


GENDER_FORMATS = ("libre", "hommes", "femmes", "mixte")
TEAM_MODES = ("tournant", "fixe")
WHO = {"M": "hommes", "F": "femmes"}


def entry_gender(db: Session, e: AmericanoEntry) -> str | None:
    p = db.get(Player, e.player_id) if e.player_id else None
    return p.gender if p else e.guest_gender


def gender_counts(db: Session, a: Americano) -> dict:
    out = {"M": 0, "F": 0}
    for e in entries(db, a, "confirme"):
        g = entry_gender(db, e)
        if g in out:
            out[g] += 1
    return out


def gender_ok(a: Americano, gender: str | None) -> bool:
    """Format hommes / femmes: seulement ce genre (« Quoi de neuf », inscriptions)."""
    fmt = a.gender_format or "libre"
    return fmt in ("libre", "mixte") or gender == {"hommes": "M", "femmes": "F"}[fmt]


def _check_gender(db: Session, a: Americano, gender: str | None) -> None:
    """Hommes / femmes: ce genre seulement. Mixte: autant d'hommes que de femmes (un de plus si le nombre de places est
    impair): plus de place pour un genre quand il a atteint la moitié des places."""
    fmt = a.gender_format or "libre"
    if fmt in ("hommes", "femmes") and not gender_ok(a, gender):
        raise HTTPException(409, say(a, f"Cet americano est réservé aux {fmt}."))
    if fmt == "mixte":
        if gender not in ("M", "F"):
            raise HTTPException(422, "Format mixte : indiquez si l'invité est un homme ou une femme.")
        if gender_counts(db, a)[gender] >= -(-a.max_players // 2):
            raise HTTPException(409, f"Plus de place pour les {WHO[gender]} : format mixte, autant d'hommes que de femmes.")


def _check_full(db: Session, a: Americano) -> None:
    if confirmed_count(db, a) >= a.max_players:
        raise HTTPException(409, say(a, "Cet americano est complet."))


def _maybe_confirmed(db: Session, a: Americano) -> None:
    """Le nombre minimum vient d'être atteint: americano confirmé, inscrits et coach prévenus."""
    db.flush()
    if a.confirmed_at or a.cancelled_at or confirmed_count(db, a) < a.min_players:
        return
    a.confirmed_at = datetime.now(timezone.utc)
    for e in entries(db, a, "confirme"):
        p = db.get(Player, e.player_id) if e.player_id else None
        if p:
            app_notify(db, p, say(a, f"Americano confirmé : {a.name}"), say(a, f"Assez de joueurs sont inscrits : l'americano aura bien lieu. {where(a)}"),
                       "americano", americano_id=a.id)
    notify_coach(db, a.coach_id, say(a, f"Americano confirmé : {a.name}"), say(a, f"{confirmed_count(db, a)} joueurs sont inscrits : l'americano est confirmé."))


def _announce(db: Session, a: Americano, skip: set[int]) -> int:
    """Annonce aux joueurs du coach qui ont un compte et le bon niveau: notification dans l'appli (et le téléphone)."""
    coach, n = db.get(Coach, a.coach_id), 0
    for p in list(db.scalars(select(Player).where(Player.coach_id == a.coach_id))):
        if p.id in skip or not account_of(db, p).password_hash or not level_ok(a, p.category) or not gender_ok(a, p.gender):
            continue
        app_notify(db, p, say(a, f"Nouvel americano : {a.name}"),
                   say(a, f"{coach.name} organise un americano ({level_label(a)}). {where(a)}. Ça pourrait vous intéresser : demandez votre place."),
                   "americano", americano_id=a.id)
        n += 1
    return n


def _add_player(db: Session, a: Americano, p: Player, via: str, status: str = "confirme") -> AmericanoEntry:
    e = db.scalar(select(AmericanoEntry).where(AmericanoEntry.americano_id == a.id, AmericanoEntry.player_id == p.id))
    if not e:
        e = AmericanoEntry(americano_id=a.id, player_id=p.id, via=via)
        db.add(e)
    e.status = status
    db.flush()
    return e


# --- Coach -------------------------------------------------------------------------------------------------------

class GuestIn(BaseModel):
    name: str
    gender: str | None = None  # M / F


class AmericanoIn(BaseModel):
    name: str
    start: datetime | None = None
    club: str = ""
    courts: int = 2
    minutes: int = 120
    level_min: str | None = None  # None = libre
    level_max: str | None = None
    min_players: int = 8
    max_players: int | None = None  # par défaut: 4 par terrain
    player_ids: list[int] = []  # joueurs du coach inscrits d'office
    guests: list[str | GuestIn] = []  # invités sans compte (nom seul, ou nom et genre)
    announce: bool = True  # prévenir ses joueurs (notification dans l'appli)
    gender_format: str = "libre"  # libre / hommes / femmes / mixte
    team_mode: str = "tournant"  # tournant / fixe
    kind: str | None = None  # americano / match (match organisé: sans tournoi, prix par joueur et prix du terrain)
    price_millimes: int = 0
    court_cost_millimes: int = 0


def _apply(a: Americano, body: AmericanoIn) -> None:
    kind = body.kind or a.kind or "americano"  # modification sans type: il ne change pas
    if kind not in ("americano", "match"):
        raise HTTPException(422, "Type invalide.")
    a.kind = kind
    a.name = body.name.strip()[:120] or ("Match" if kind == "match" else "Americano")
    if body.price_millimes < 0 or body.court_cost_millimes < 0 or body.price_millimes > 1_000_000 or body.court_cost_millimes > 5_000_000:
        raise HTTPException(422, "Prix invalide.")
    a.price_millimes, a.court_cost_millimes = body.price_millimes, body.court_cost_millimes
    a.start = body.start
    a.club = body.club.strip()[:120]
    a.courts = max(1, min(20, body.courts))
    a.minutes = max(30, min(600, body.minutes))
    lo, hi = body.level_min or None, body.level_max or None
    if (lo is None) != (hi is None) or (lo and (lo not in CATEGORIES or hi not in CATEGORIES)):
        raise HTTPException(422, "Niveau : choisissez le plus bas et le plus haut, ou « Libre ».")
    if lo and step(lo) > step(hi):
        lo, hi = hi, lo
    if lo and step(hi) - step(lo) > MAX_LEVELS - 1:
        raise HTTPException(422, f"Niveau : {MAX_LEVELS} niveaux au plus (par exemple de P250- à P500+).")
    a.level_min, a.level_max = lo, hi
    if body.gender_format not in GENDER_FORMATS or body.team_mode not in TEAM_MODES:
        raise HTTPException(422, "Format invalide.")
    a.gender_format, a.team_mode = body.gender_format, body.team_mode
    a.min_players = max(4, min(64, body.min_players))
    a.max_players = max(a.min_players, min(64, body.max_players or 4 * a.courts))
    if kind == "match":  # match organisé: toujours 4 joueurs, 1 h 30, un terrain
        a.min_players = a.max_players = 4
        a.minutes, a.courts, a.team_mode = 90, 1, "tournant"


def _add_entries(db: Session, coach: Coach, a: Americano, player_ids: list[int], guests: list) -> None:
    for pid in dict.fromkeys(player_ids):
        p = db.get(Player, pid)
        other = db.scalar(select(Coach).where(Coach.player_id == pid, Coach.id != coach.id)) if p else None
        if other and isolation.same_world(db, coach, p):  # un autre coach, en mode joueur: il devient l'un de ses joueurs
            p = row_for_coach(db, p, coach)
        elif not p or p.coach_id != coach.id:
            raise HTTPException(404, "Joueur introuvable")
        e = db.scalar(select(AmericanoEntry).where(AmericanoEntry.americano_id == a.id, AmericanoEntry.player_id == p.id))
        if e and e.status == "confirme":
            continue
        _check_full(db, a)
        _check_gender(db, a, p.gender)
        _add_player(db, a, p, "coach")
        if has_account(account_of(db, p)):
            app_notify(db, p, say(a, f"Vous êtes inscrit à l'americano {a.name}"), f"{coach.name} vous a inscrit. {where(a)}.", say(a, "americano"), americano_id=a.id)
    for g in guests:
        name, gender = (g, None) if isinstance(g, str) else (g.name, g.gender)
        name = name.strip()[:120]
        if gender not in ("M", "F"):  # format hommes / femmes: l'invité est de ce genre
            gender = {"hommes": "M", "femmes": "F"}.get(a.gender_format or "libre")
        if name:
            _check_full(db, a)
            _check_gender(db, a, gender)
            db.add(AmericanoEntry(americano_id=a.id, guest_name=name, guest_gender=gender, via="coach", status="confirme"))
            db.flush()


@router.get("/americanos/coach-players")
def coach_players(coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    """Les autres coachs qui jouent aussi (mode joueur): le coach peut les inscrire à son americano."""
    out = []
    for c in db.scalars(select(Coach).where(Coach.player_id.is_not(None), Coach.id != coach.id).order_by(Coach.name)):
        p = db.get(Player, c.player_id)
        if p and p.password_hash and isolation.same_world(db, coach, p):
            out.append({"id": p.id, "name": p.name, "category": p.category, "gender": p.gender, "coach": True})
    return out


@router.get("/americanos")
def list_americanos(coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    rows = db.scalars(select(Americano).where(Americano.coach_id == coach.id).order_by(Americano.created_at.desc()))
    return [_summary(db, a) for a in rows]


@router.post("/americanos", status_code=201)
def create_americano(body: AmericanoIn, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    a = Americano(id=secrets.token_urlsafe(9), coach_id=coach.id, join_token=secrets.token_urlsafe(12), data="",
                  created_at=datetime.now(timezone.utc))
    _apply(a, body)
    db.add(a)
    db.flush()
    _add_entries(db, coach, a, body.player_ids, body.guests)
    if body.announce:
        _announce(db, a, set(body.player_ids))
    _maybe_confirmed(db, a)
    db.commit()
    return _out(db, a)


@router.get("/americanos/{aid}")
def get_americano(aid: str, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    return _out(db, _owned(db, coach, aid))


@router.put("/americanos/{aid}")
def update_americano(aid: str, body: AmericanoIn, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    a = _owned(db, coach, aid)
    _apply(a, body)
    if confirmed_count(db, a) > a.max_players:
        raise HTTPException(422, "Il y a déjà plus d'inscrits que ce nombre maximum.")
    _maybe_confirmed(db, a)
    db.commit()
    return _out(db, a)


class EntriesIn(BaseModel):
    player_ids: list[int] = []
    guests: list[str | GuestIn] = []


@router.post("/americanos/{aid}/entries")
def add_entries(aid: str, body: EntriesIn, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    a = _owned(db, coach, aid)
    if launched(a):
        raise HTTPException(409, "Le tournoi a déjà commencé.")
    _add_entries(db, coach, a, body.player_ids, body.guests)
    _maybe_confirmed(db, a)
    db.commit()
    return _out(db, a)


def _entry(db: Session, a: Americano, eid: int) -> AmericanoEntry:
    e = db.get(AmericanoEntry, eid)
    if not e or e.americano_id != a.id:
        raise HTTPException(404, "Inscription introuvable")
    return e


@router.post("/americanos/{aid}/entries/{eid}/accept")
def accept_entry(aid: str, eid: int, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    a = _owned(db, coach, aid)
    e = _entry(db, a, eid)
    if e.status != "confirme":
        _check_full(db, a)
        _check_gender(db, a, entry_gender(db, e))
        e.status = "confirme"
        p = db.get(Player, e.player_id) if e.player_id else None
        if p:
            app_notify(db, p, f"Votre place est validée : {a.name}", say(a, f"{coach.name} a validé votre place dans l'americano. {where(a)}."),
                       "americano", americano_id=a.id)
        _maybe_confirmed(db, a)
    db.commit()
    return _out(db, a)


class PaidIn(BaseModel):
    paid: bool


@router.post("/americanos/{aid}/entries/{eid}/paid")
def entry_paid(aid: str, eid: int, body: PaidIn, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    """Match organisé: le joueur a payé sa place sur place (ou plus)."""
    a = _owned(db, coach, aid)
    e = _entry(db, a, eid)
    e.paid = body.paid
    db.commit()
    return _out(db, a)


@router.post("/americanos/{aid}/entries/{eid}/refuse")
def refuse_entry(aid: str, eid: int, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    a = _owned(db, coach, aid)
    e = _entry(db, a, eid)
    if e.status == "demande":
        e.status = "refuse"
        p = db.get(Player, e.player_id) if e.player_id else None
        if p:
            app_notify(db, p, say(a, f"Americano {a.name}"), "Le coach n'a pas pu vous donner de place cette fois-ci.", say(a, "americano"), americano_id=a.id)
    db.commit()
    return _out(db, a)


@router.delete("/americanos/{aid}/entries/{eid}")
def remove_entry(aid: str, eid: int, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    a = _owned(db, coach, aid)
    db.delete(_entry(db, a, eid))
    db.commit()
    return _out(db, a)


@router.post("/americanos/{aid}/cancel")
def cancel_americano(aid: str, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    a = _owned(db, coach, aid)
    if not a.cancelled_at:
        a.cancelled_at = datetime.now(timezone.utc)
        for e in entries(db, a):
            p = db.get(Player, e.player_id) if e.player_id else None
            if p and e.status in ("confirme", "demande"):
                app_notify(db, p, say(a, f"Americano annulé : {a.name}"), say(a, f"{coach.name} a annulé l'americano. {when(a)}"), say(a, "americano"), americano_id=a.id)
    db.commit()
    return _out(db, a)


@router.delete("/americanos/{aid}")
def delete_americano(aid: str, coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    a = db.get(Americano, aid)
    if a and a.coach_id == coach.id:
        for e in entries(db, a):
            db.delete(e)
        db.delete(a)
        db.commit()
    return {"ok": True}


@router.put("/americanos/{aid}/play")
def save_play(aid: str, t: dict = Body(...), coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    """Tournoi lancé (joueurs, tours, scores), tel que l'écran le construit; renvoyé à chaque score saisi."""
    a = _owned(db, coach, aid)
    players, rounds = t.get("players"), t.get("rounds")
    if t.get("id") != aid or not isinstance(players, list) or not isinstance(rounds, list) or len(players) < 4:
        raise HTTPException(422, "Tournoi invalide")
    ids = {p.get("id") for p in players if isinstance(p, dict)}
    if len(ids) != len(players):
        raise HTTPException(422, "Joueurs invalides")
    for r in rounds:
        for m in (r.get("matches") or []) if isinstance(r, dict) else [None]:
            if not isinstance(m, dict) or not set(m.get("a", []) + m.get("b", [])) <= ids:
                raise HTTPException(422, "Tours invalides")
    data = json.dumps(t, ensure_ascii=False, separators=(",", ":"))
    if len(data.encode()) > MAX_BYTES:
        raise HTTPException(413, "Tournoi trop grand")
    a.data = data
    db.commit()
    return {"ok": True}


@router.get("/americano-requests")
def pending_requests(coach: Coach = Depends(current_coach), db: Session = Depends(get_db)):
    """Demandes de joueurs à traiter, tous americanos confondus (onglet Demandes)."""
    out = []
    for a in db.scalars(select(Americano).where(Americano.coach_id == coach.id, Americano.cancelled_at.is_(None))):
        for e in entries(db, a, "demande"):
            out.append(_entry_out(db, e) | {"americano": _summary(db, a)})
    return out


# --- Lien partagé (public, puis le joueur connecté) --------------------------------------------------------------

def _by_token(db: Session, token: str) -> Americano:
    a = db.scalar(select(Americano).where(Americano.join_token == token)) if token else None
    if not a:
        raise HTTPException(404, "Americano introuvable")
    return a


def _public(db: Session, a: Americano) -> dict:
    coach = db.get(Coach, a.coach_id)
    from ..services import coachlink
    signup_path = coachlink.path(db, coach)
    db.commit()
    names = [_entry_out(db, e)["name"].split(" ")[0] for e in entries(db, a, "confirme")]
    return _summary(db, a) | {"signup_path": signup_path, "players": names, "join_path": None}


@router.get("/public/americano/{token}")
def public_americano(token: str, db: Session = Depends(get_db)):
    return _public(db, _by_token(db, token))


def _my_entry(db: Session, player: Player, a: Americano) -> AmericanoEntry | None:
    ids = [p.id for p in linked(db, player)]
    return db.scalar(select(AmericanoEntry).where(AmericanoEntry.americano_id == a.id, AmericanoEntry.player_id.in_(ids)))


def _open_for(db: Session, a: Americano, row: Player) -> None:
    if a.cancelled_at:
        raise HTTPException(409, say(a, "Cet americano a été annulé."))
    if a.start and aware(a.start) < datetime.now(timezone.utc):
        raise HTTPException(409, say(a, "Cet americano est déjà passé."))
    if launched(a):
        raise HTTPException(409, "Le tournoi a déjà commencé.")
    if not level_ok(a, row.category):
        raise HTTPException(409, say(a, f"Votre niveau ({row.category}) ne correspond pas à cet americano ({level_label(a)})."))
    _check_gender(db, a, row.gender)


@router.get("/me/americano/{token}")
def my_americano_by_link(token: str, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    a = _by_token(db, token)
    e = _my_entry(db, player, a)
    return _public(db, a) | {"my_status": e.status if e else None}


@router.post("/me/americano/{token}/join")
def join_by_link(token: str, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Lien envoyé par le coach: le joueur rejoint directement et devient l'un de ses joueurs."""
    a = _by_token(db, token)
    coach = db.get(Coach, a.coach_id)
    if not isolation.same_world(db, coach, player):
        raise HTTPException(404, "Americano introuvable")
    e = _my_entry(db, player, a)
    if e and e.status == "confirme":
        return {"ok": True, "status": "confirme", "id": a.id}
    row = row_for_coach(db, player, coach, create=False) or account_of(db, player)
    _open_for(db, a, row)
    _check_full(db, a)
    c = own_coach(db, player)
    row = account_of(db, player) if c and c.id == coach.id else row_for_coach(db, player, coach)  # fiche chez ce coach (sauf lui-même)
    _add_player(db, a, row, "lien")
    notify_coach(db, coach.id, f"{row.name} a rejoint votre americano", f"{row.name} ({row.category}) a rejoint « {a.name} » avec votre lien.",
                 f"Inscrits : {confirmed_count(db, a)} / {a.max_players} (confirmé à partir de {a.min_players}).")
    _maybe_confirmed(db, a)
    db.commit()
    return {"ok": True, "status": "confirme", "id": a.id}


# --- Joueur: americanos de ses coachs (« Quoi de neuf »), demande de place --------------------------------------

def own_coach(db: Session, player: Player) -> Coach | None:
    """Coach en mode joueur: son compte coach (ses propres americanos), sinon None."""
    return db.scalar(select(Coach).where(Coach.player_id == account_of(db, player).id))


@router.get("/me/americanos")
def my_americanos(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    rows = {p.coach_id: p for p in linked(db, player) if p.coach_id}
    me_coach = own_coach(db, player)
    if me_coach:  # ses propres americanos, avec son profil joueur (pas de fiche chez lui-même)
        rows.setdefault(me_coach.id, account_of(db, player))
    now = datetime.now(timezone.utc)
    out = []
    for a in db.scalars(select(Americano).where(Americano.coach_id.in_(list(rows)), Americano.cancelled_at.is_(None)).order_by(Americano.created_at.desc())):
        e = _my_entry(db, player, a)
        if launched(a) and e and e.status == "confirme" and not (a.start and aware(a.start) < now - LIVE_FOR):
            out.append(_summary(db, a) | {"my_status": e.status, "join_path": None})  # tournoi en cours: il suit ses matchs
            continue
        if (a.start and aware(a.start) < now) or launched(a):
            continue
        if not e and (not level_ok(a, rows[a.coach_id].category) or not gender_ok(a, rows[a.coach_id].gender)):
            continue  # pas son niveau, ou americano réservé à l'autre genre: il ne le voit pas
        out.append(_summary(db, a) | {"my_status": e.status if e else None, "join_path": None})
    return out


LIVE_FOR = timedelta(days=2)  # tournoi lancé: visible par ses joueurs jusqu'à 2 jours après la date


@router.get("/me/americanos/{aid}/live")
def my_live(aid: str, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Tournoi lancé, en lecture seule pour un joueur inscrit: tours, terrains, partenaires, scores et classement
    (calculé par l'écran). « me »: ses identifiants dans le tournoi."""
    a = db.get(Americano, aid)
    e = _my_entry(db, player, a) if a else None
    if not a or not e or e.status != "confirme" or a.cancelled_at:
        raise HTTPException(404, "Americano introuvable")
    t = json.loads(a.data) if a.data else None
    mine = {p.id for p in linked(db, player)}
    me = [x.get("id") for x in (t or {}).get("players", []) if x.get("player_id") in mine]
    return _summary(db, a) | {"data": t if t and t.get("rounds") else None, "me": me}


@router.post("/me/americanos/{aid}/request")
def request_place(aid: str, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    a = db.get(Americano, aid)
    row = next((p for p in linked(db, player) if a and p.coach_id == a.coach_id), None)
    mine = a is not None and (c := own_coach(db, player)) is not None and c.id == a.coach_id  # son propre americano
    if mine and row is None:
        row = account_of(db, player)
    if not a or not row:
        raise HTTPException(404, "Americano introuvable")
    e = _my_entry(db, player, a)
    if e and e.status in ("demande", "confirme"):
        return {"ok": True, "status": e.status}
    _open_for(db, a, row)
    _check_full(db, a)
    if mine:  # l'organisateur s'inscrit lui-même: rien à confirmer
        _add_player(db, a, row, "coach")
        _maybe_confirmed(db, a)
        db.commit()
        return {"ok": True, "status": "confirme"}
    _add_player(db, a, row, "demande", "demande")
    notify_coach(db, a.coach_id, f"{row.name} souhaite rejoindre l'americano", f"{row.name} ({row.category}) souhaite rejoindre « {a.name} ».",
                 "Confirmez ou refusez dans l'onglet Demandes.")
    db.commit()
    return {"ok": True, "status": "demande"}


@router.delete("/me/americanos/{aid}/entry")
def withdraw(aid: str, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    a = db.get(Americano, aid)
    e = _my_entry(db, player, a) if a else None
    if e:
        if launched(a):
            raise HTTPException(409, "Le tournoi a déjà commencé.")
        was, name = e.status, db.get(Player, e.player_id).name
        db.delete(e)
        db.flush()
        if was == "confirme":
            notify_coach(db, a.coach_id, f"{name} se retire de l'americano", f"{name} ne participera pas à « {a.name} ».",
                         f"Inscrits : {confirmed_count(db, a)} / {a.max_players}.")
        db.commit()
    return {"ok": True}
