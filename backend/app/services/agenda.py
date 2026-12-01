"""Planning combiné et export vers un agenda (Google Agenda, iPhone, Outlook).

- Coach joueur (Coach.player_id): son planning de coach montre aussi ce qu'il fait comme joueur (entraînements chez
  d'autres coachs, matchs, tournois, americanos), et son planning de joueur montre ses séances de coach.
- Flux iCal: une adresse secrète par compte (/ical/<jeton>.ics) qu'un agenda lit et met à jour tout seul. Les
  séances pas encore confirmées y sont marquées « À confirmer ».
"""
import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import (Americano, AmericanoEntry, Attendance, Booking, Coach, CoachEvent, Player, PlayerEvent,
                      TrainingSession)
from .common import aware
from .accounts import account_of, linked

EV = {"match": "Match amical", "tournoi": "Tournoi", "autre": "Autre"}
PENDING = ("en_attente", "contre_proposition", "attente_joueurs", "acceptee", "en_formation", "invitation")
HORIZON = timedelta(days=60)  # passé gardé dans le flux


def own_coach(db: Session, player: Player) -> Coach | None:
    """Compte coach de ce joueur (coach en mode joueur), sinon None."""
    return db.scalar(select(Coach).where(Coach.player_id == account_of(db, player).id))


def player_of(db: Session, coach: Coach) -> Player | None:
    p = db.get(Player, coach.player_id) if coach.player_id else None
    return p if p is not None and p.password_hash else None


def _item(uid, start, minutes, kind, title, place="", confirmed=True, status=""):
    return {"uid": uid, "start": aware(start), "duration_min": int(minutes or 60), "kind": kind, "title": title,
            "place": place or "", "confirmed": confirmed, "status": status}


def player_items(db: Session, player: Player, skip_coach: int | None = None) -> list[dict]:
    """Ce que fait le joueur: séances (confirmées ou non), demandes en cours, matchs/tournois, americanos.
    skip_coach: séances et americanos de ce coach laissés de côté (déjà dans son planning de coach)."""
    since = datetime.now(timezone.utc) - HORIZON
    ids = {p.id for p in linked(db, player)}
    names = {c.id: c.name for c in db.scalars(select(Coach))}
    out = []
    bookings = {b.session_id: b for b in db.scalars(select(Booking).where(Booking.player_id.in_(ids), Booking.session_id.is_not(None),
                                                                          Booking.status.in_(("acceptee", "confirmee", "attente_joueurs"))))}
    for s in db.scalars(select(TrainingSession).join(Attendance, Attendance.session_id == TrainingSession.id)
                        .where(Attendance.player_id.in_(ids), TrainingSession.status != "annulee", TrainingSession.start >= since)):
        if s.coach_id == skip_coach:
            continue
        b = bookings.get(s.id)
        status = b.status if b else "confirmee"
        out.append(_item(f"s{s.id}", s.start, s.duration_min, "entrainement", f"Entraînement · {names.get(s.coach_id, 'coach')}",
                         s.club, status == "confirmee", status))
    for b in db.scalars(select(Booking).where(Booking.player_id.in_(ids), Booking.session_id.is_(None),
                                              Booking.status.in_(PENDING), Booking.start >= since)):
        if b.coach_id == skip_coach:
            continue
        start = b.proposed_start if b.status == "contre_proposition" and b.proposed_start else b.start
        out.append(_item(f"b{b.id}", start, b.duration_min, "entrainement", f"Entraînement · {names.get(b.coach_id, 'coach')}",
                         "", False, b.status))
    for e in db.scalars(select(PlayerEvent).where(PlayerEvent.account_id == account_of(db, player).id, PlayerEvent.start >= since)):
        title = e.title if e.kind == "autre" and e.title else f"{EV.get(e.kind, 'Autre')}{' · ' + e.title if e.title else ''}"
        out.append(_item(f"e{e.id}", e.start, e.duration_min, e.kind if e.kind in EV else "autre", title, e.place))
    for a, en in db.execute(select(Americano, AmericanoEntry).join(AmericanoEntry, AmericanoEntry.americano_id == Americano.id)
                            .where(AmericanoEntry.player_id.in_(ids), AmericanoEntry.status.in_(("confirme", "demande")),
                                   Americano.cancelled_at.is_(None), Americano.start.is_not(None), Americano.start >= since)):
        if a.coach_id == skip_coach:
            continue
        ok = en.status == "confirme" and a.confirmed_at is not None
        out.append(_item(f"a{a.id}", a.start, a.minutes or 120, "americano", f"{'Match organisé' if a.kind == 'match' else 'Americano'} · {a.name}", a.club, ok,
                         "confirme" if ok else "attente"))
    return out


def coach_items(db: Session, coach: Coach) -> list[dict]:
    """Planning du coach: ses séances, ses autres événements et ses americanos."""
    since = datetime.now(timezone.utc) - HORIZON
    out = []
    for s in db.scalars(select(TrainingSession).where(TrainingSession.coach_id == coach.id, TrainingSession.status != "annulee",
                                                      TrainingSession.start >= since)):
        who = [p.name.split(" ")[0] for p in (db.get(Player, a.player_id) for a in s.attendances) if p]
        title = "Coaching" + (f" · {', '.join(who)}" if who else "")
        out.append(_item(f"cs{s.id}", s.start, s.duration_min, "coaching", title, s.club))
    for e in db.scalars(select(CoachEvent).where(CoachEvent.coach_id == coach.id, CoachEvent.start >= since)):
        out.append(_item(f"ce{e.id}", e.start, e.duration_min, "evenement", e.title))
    for a in db.scalars(select(Americano).where(Americano.coach_id == coach.id, Americano.cancelled_at.is_(None),
                                                Americano.start.is_not(None), Americano.start >= since)):
        out.append(_item(f"ca{a.id}", a.start, a.minutes or 120, "americano_coach", f"{'Match organisé' if a.kind == 'match' else 'Americano (organisé)'} · {a.name}", a.club,
                         a.confirmed_at is not None, "confirme" if a.confirmed_at else "attente"))
    return out


def for_player(db: Session, player: Player) -> list[dict]:
    c = own_coach(db, player)
    return player_items(db, player, skip_coach=c.id if c else None) + (coach_items(db, c) if c else [])


def for_coach(db: Session, coach: Coach) -> list[dict]:
    p = player_of(db, coach)
    return coach_items(db, coach) + (player_items(db, p, skip_coach=coach.id) if p else [])


# --- Flux iCal --------------------------------------------------------------------------------------------------

def token_for(db: Session, owner) -> str:
    if not owner.calendar_token:
        owner.calendar_token = secrets.token_urlsafe(24)
        db.commit()
    return owner.calendar_token


def reset_token(db: Session, owner) -> str:
    owner.calendar_token = secrets.token_urlsafe(24)
    db.commit()
    return owner.calendar_token


def owner_of(db: Session, token: str):
    if not token or len(token) < 20:
        return None
    return (db.scalar(select(Coach).where(Coach.calendar_token == token))
            or db.scalar(select(Player).where(Player.calendar_token == token)))


def _esc(s: str) -> str:
    return s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r", "").replace("\n", "\\n")


def _fold(line: str) -> list[str]:
    """Lignes de 75 octets au plus (RFC 5545), suite précédée d'une espace."""
    out, cur = [], b""
    for ch in line:
        c = ch.encode()
        if len(cur) + len(c) > (75 if not out else 74):
            out.append(cur.decode())
            cur = b""
        cur += c
    out.append(cur.decode())
    return [out[0], *(" " + x for x in out[1:])]


def _dt(d: datetime) -> str:
    return aware(d).astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def ical(items: list[dict], name: str, host: str = "padel-boost") -> str:
    now = _dt(datetime.now(timezone.utc))
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Padel Boost//Planning//FR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
             f"X-WR-CALNAME:{_esc(name)}", "X-WR-TIMEZONE:Africa/Tunis", "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
             "X-PUBLISHED-TTL:PT1H"]
    for it in sorted(items, key=lambda x: x["start"]):
        title = it["title"] if it["confirmed"] else f"À confirmer · {it['title']}"
        lines += ["BEGIN:VEVENT", f"UID:{it['uid']}@{host}", f"DTSTAMP:{now}", f"DTSTART:{_dt(it['start'])}",
                  f"DTEND:{_dt(it['start'] + timedelta(minutes=it['duration_min']))}", f"SUMMARY:{_esc(title)}",
                  f"STATUS:{'CONFIRMED' if it['confirmed'] else 'TENTATIVE'}"]
        if it["place"]:
            lines.append(f"LOCATION:{_esc(it['place'])}")
        if not it["confirmed"]:
            lines.append(f"DESCRIPTION:{_esc('Pas encore confirmé : suivez-le dans Padel Boost.')}")
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return "\r\n".join(x for line in lines for x in _fold(line)) + "\r\n"


def feed(db: Session, owner) -> str:
    if isinstance(owner, Coach):
        return ical(for_coach(db, owner), f"Padel Boost · {owner.name}")
    return ical(for_player(db, owner), f"Padel Boost · {owner.name}")

