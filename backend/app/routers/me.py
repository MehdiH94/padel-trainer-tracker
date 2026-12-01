"""Côté joueur: l'application simplifiée (solde de crédits, réservation, séances, propositions, progression).
Le joueur peut réserver chez tous les coachs: ses fiches chez chaque coach sont reliées à son compte (services/accounts)."""
import secrets
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import current_account, current_player
from ..constants import CAPACITY
from ..db import get_db
from ..models import Attendance, Booking, Coach, CreditTx, Player, Proposal, TrainingSession
from ..services import affiliation, booking as svc
from ..services import family, group_booking, groups, isolation, marketplace
from ..services import email_verification as verification
from ..services.accounts import linked, row_for_coach
from ..services.common import TUNIS, aware
from ..services.finance import credit_balance, net_balance
from ..sms import get_sms_provider
from ..sms.base import SmsProvider
from ..schemas import CHANNELS
from .profile import build_profile, skills_of

router = APIRouter(prefix="/me", tags=["joueur"])
NOT_MY_COACH = "Ce coach ne fait pas partie de vos coachs : demandez-lui son lien d'inscription pour l'ajouter."


def _prices(coach: Coach) -> dict:
    return {"individuel": coach.price_individuel, "duo": coach.price_duo, "groupe": coach.price_groupe}


@router.get("")
def me(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    coach = _main_coach(db, player)  # None: compte créé sans coach (lien public), il en choisit un en réservant
    return {
        "name": player.name, "phone": player.phone, "email": player.email, "category": player.category, "gender": player.gender,
        "pref_kinds": player.pref_kinds.split(","),
        "favorites": {"coach_ids": [int(x) for x in (player.fav_coaches or "").split(",") if x.isdigit()],
                      "clubs": [c for c in (player.fav_clubs or "").split("|") if c]}, "coach_name": coach.name if coach else "", "coach_id": coach.id if coach else None,
        "credits_millimes": credit_balance(db, player.id),
        "contact_channel": player.contact_channel,
        "email_verified": verification.is_verified(player), "can_book": verification.can_book(player),
        "slot_minutes": coach.slot_minutes if coach else 60, "prices": _prices(coach) if coach else {"individuel": 0, "duo": 0, "groupe": 0},
        "auto_confirm": coach.auto_confirm if coach else False, "cancel_hours": coach.cancel_hours if coach else 24,
        "signup_status": player.signup_status,
        # inscription rapide: main, côté et objectifs demandés ensuite (carte « Complétez votre profil »)
        "profile_done": player.profile_done_at is not None, "dominant_hand": player.dominant_hand, "side": player.side, "goals": player.goals,
        # Un solde par coach (pas de solde global): soit des crédits, soit un impayé, jamais les deux
        "wallets": [_wallet(db, p) for p in linked(db, player) if p.coach_id],
        "absences": _absences(db, player),
        # Famille: profil affiché (lui-même ou un enfant), et les profils entre lesquels le parent peut passer
        "profile_id": player.id, "kid": player.guardian_id is not None, "birth_year": player.birth_year,
        "family": [{"id": m.id, "name": m.name, "kid": m.guardian_id is not None, "birth_year": m.birth_year,
                    "gender": m.gender, "category": m.category, "plays": m.plays is not False} for m in family.members(db, player)],
        "access": affiliation.summary(db, player),  # inscrit par un lien de coach ou de club: ses coachs seulement
    }


def _absences(db: Session, player: Player) -> list[dict]:
    """Absences à venir (dans les 30 jours) des coachs chez qui le joueur s'entraîne: petit message à l'accueil."""
    from datetime import timedelta
    from ..models import TimeOff
    from ..services.common import TUNIS
    today = datetime.now(TUNIS).date()
    coach_ids = {p.coach_id for p in linked(db, player) if p.coach_id}
    out = []
    for t in db.scalars(select(TimeOff).where(TimeOff.coach_id.in_(coach_ids), TimeOff.end_date >= today,
                                              TimeOff.start_date <= today + timedelta(days=30)).order_by(TimeOff.start_date)):
        out.append({"coach_name": db.get(Coach, t.coach_id).name, "start_date": t.start_date.isoformat(), "end_date": t.end_date.isoformat(),
                    "reason": t.reason, "now": t.start_date <= today})
    return out


def _main_coach(db: Session, player: Player) -> Coach | None:
    """Coach du compte, sinon celui de sa première fiche chez un coach (compte créé par le lien public)."""
    for p in linked(db, player):
        coach = db.get(Coach, p.coach_id) if p.coach_id else None
        if coach and coach.player_id == player.id:
            continue  # coach en mode joueur: sa fiche chez lui-même n'en fait pas « son coach »
        if coach and isolation.same_world(db, coach, player):  # jamais un coach d'un autre monde (comptes test)
            return coach
    return None


def _wallet(db: Session, p: Player) -> dict:
    net = net_balance(db, p)
    return {"coach_id": p.coach_id, "coach_name": db.get(Coach, p.coach_id).name, "credits_millimes": max(net, 0), "due_millimes": max(-net, 0)}


class ContactIn(BaseModel):
    contact_channel: str


@router.put("/contact")
def set_contact(body: ContactIn, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Le joueur choisit comment recevoir ses rappels de séance: WhatsApp, SMS ou e-mail."""
    if body.contact_channel not in CHANNELS:
        raise HTTPException(422, "Moyen de contact invalide")
    for p in linked(db, player):
        p.contact_channel = body.contact_channel
    db.commit()
    return {"contact_channel": player.contact_channel}


class ResendIn(BaseModel):
    base: str = ""


@router.post("/verify-email/resend")
def resend_verification(body: ResendIn, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Nouveau lien de vérification (au plus un par minute)."""
    if verification.is_verified(player):
        return {"ok": True, "already_verified": True}
    if not verification.can_resend(player):
        raise HTTPException(429, "Un e-mail vient d'être envoyé. Patientez une minute avant d'en demander un autre.")
    verification.send_link(db, player, body.base)
    db.commit()
    return {"ok": True, "email": player.email}


def _require_verified(player: Player) -> None:
    if not verification.can_book(player):
        raise HTTPException(403, "Vérifiez d'abord votre adresse e-mail (lien reçu par e-mail) pour pouvoir réserver.")


@router.get("/slots")
def slots(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    coach = _main_coach(db, player)
    return [s.isoformat() for s in svc.free_slots(db, coach)] if coach else []


@router.get("/suggestions")
def suggestions(kinds: str = "individuel,duo,groupe", player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Séances déjà montées qui correspondent au classement et aux types de séance choisis."""
    wanted = [k for k in kinds.split(",") if k in CAPACITY] or list(CAPACITY)
    player.pref_kinds = ",".join(wanted)  # on retient les préférences du joueur (utilisées pour lui proposer des groupes)
    db.commit()
    coach = _main_coach(db, player)
    return svc.suggestions(db, coach, row_for_coach(db, player, coach, create=False) or player, wanted) if coach else []


class FavoritesIn(BaseModel):
    coach_ids: list[int] = []
    clubs: list[str] = []


class ProfileIn(BaseModel):
    dominant_hand: str = "droitier"
    side: str = "drive"
    goals: str = ""


@router.put("/profile")
def update_profile(body: ProfileIn, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Après l'inscription rapide: main forte, côté de jeu et objectifs (recopiés sur toutes ses fiches, vus par ses coachs)."""
    from .auth import _profile
    from ..services.accounts import account_of, share_profile
    acc = account_of(db, player)
    _profile(acc, body.dominant_hand, body.side, body.goals)
    acc.profile_done_at = datetime.now(timezone.utc)
    share_profile(db, acc)
    db.commit()
    return {"ok": True}


@router.put("/favorites")
def set_favorites(body: FavoritesIn, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Coachs et clubs favoris du joueur: choisis d'office quand il ouvre Réserver."""
    player.fav_coaches = ",".join(str(i) for i in dict.fromkeys(body.coach_ids))[:120]
    player.fav_clubs = "|".join(c.replace("|", " ").strip() for c in dict.fromkeys(body.clubs) if c.strip())
    db.commit()
    return {"coach_ids": body.coach_ids, "clubs": [c for c in player.fav_clubs.split("|") if c]}


@router.get("/notifications")
def notifications(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Notifications de l'appli (messages des coachs, promotions, places libres, horaires proposés, réservations)."""
    from ..models import Notification
    rows = db.scalars(select(Notification).where(Notification.account_id == player.id).order_by(Notification.id.desc()).limit(50)).all()
    out = []
    for n in rows:
        b = db.get(Booking, n.booking_id) if n.booking_id else None
        coach = db.get(Coach, n.coach_id) if n.coach_id else None
        out.append({"id": n.id, "kind": n.kind, "title": n.title, "body": n.body, "created_at": n.created_at, "read": n.read_at is not None,
                    "coach_id": n.coach_id, "coach_name": coach.name if coach else "", "promotion_id": n.promotion_id,
                    # autre horaire proposé: encore à répondre ?
                    "proposal": {"booking_id": b.id, "start": b.proposed_start, "minutes": b.proposed_minutes, "old_start": b.start,
                                 "kind": b.kind, "open": b.status == "contre_proposition"} if b and n.kind == "contre_proposition" else None,
                    "group_token": _group_token(db, b) if b and n.kind == "invitation_groupe" else None})
    return {"items": out, "unread": sum(1 for n in rows if n.read_at is None)}


def _group_token(db: Session, b: Booking) -> str | None:
    org = db.get(Booking, b.group_id) if b.group_id else None
    return org.group_token if org else None


@router.post("/notifications/read")
def notifications_read(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    from ..models import Notification
    now = datetime.now(timezone.utc)
    for n in db.scalars(select(Notification).where(Notification.account_id == player.id, Notification.read_at.is_(None))):
        n.read_at = now
    db.commit()
    return {"ok": True}


class AnswerIn(BaseModel):
    accept: bool


@router.post("/bookings/{booking_id}/proposal")
def answer_proposal(booking_id: int, body: AnswerIn, player: Player = Depends(current_player), db: Session = Depends(get_db),
                    sms: SmsProvider = Depends(get_sms_provider)):
    """Réponse à l'autre horaire proposé par le coach: oui = séance acceptée à ce nouvel horaire, non = demande abandonnée."""
    b = db.get(Booking, booking_id)
    if not b or b.player_id not in {p.id for p in linked(db, player)}:
        raise HTTPException(404, "Réservation introuvable")
    try:
        svc.answer_proposal(db, b, body.accept, sms)
    except svc.BookingError as e:
        raise HTTPException(409, str(e))
    db.commit()
    return {"status": b.status, "start": b.start}


class BookIn(BaseModel):
    kind: str | None = None
    start: datetime | None = None  # nouveau créneau
    coach_id: int | None = None  # coach du nouveau créneau (par défaut: le coach qui a invité le joueur)
    kinds: list[str] = []  # toutes les formules acceptées par le joueur (montrées au coach)
    minutes: int | None = None  # durée du nouveau créneau (60 ou 90)
    durations: dict[str, list[int]] | None = None  # durées acceptées par formule ({"duo": [60, 90]}; seul = toujours 60)
    session_id: int | None = None  # ou rejoindre une séance existante


@router.post("/book", status_code=201)
def book(body: BookIn, player: Player = Depends(current_player), db: Session = Depends(get_db), sms: SmsProvider = Depends(get_sms_provider)):
    _require_verified(player)
    s = db.get(TrainingSession, body.session_id) if body.session_id else None
    main = _main_coach(db, player)
    coach_id = s.coach_id if s else body.coach_id or (main.id if main else None)
    if body.session_id and not s:
        raise HTTPException(404, "Séance introuvable")
    coach = db.get(Coach, coach_id) if coach_id else None
    if not coach:
        raise HTTPException(422, "Choisissez d'abord un coach.")
    if not isolation.same_world(db, coach, player):  # compte test chez un vrai coach (ou l'inverse)
        raise HTTPException(404, "Coach introuvable")
    if not isolation.can_use(db, coach, player):
        raise HTTPException(403, NOT_MY_COACH)
    row = row_for_coach(db, player, coach)  # fiche du joueur chez ce coach (créée au besoin)
    try:
        if s:
            b = svc.request_join(db, coach, row, s, sms, kinds=body.kinds, durations=body.durations)
        elif body.start and body.kind:
            b = svc.request_new(db, coach, row, body.kind, body.start, sms, accepted_kinds=body.kinds, minutes=body.minutes, durations=body.durations)
        else:
            raise HTTPException(422, "Choisissez une séance ou un créneau")
    except svc.BookingError as e:
        db.rollback()
        raise HTTPException(409, str(e))
    return {"id": b.id, "status": b.status, "kind": b.kind, "start": b.start, "coach_name": coach.name,
            "price_millimes": b.price_millimes, "charged_millimes": b.charged_millimes, "credits_millimes": credit_balance(db, row.id)}


def _partners(db: Session, s: TrainingSession, me_ids: int | set[int]) -> list[dict]:
    me_ids = me_ids if isinstance(me_ids, set) else {me_ids}
    return [{"name": p.name, "category": p.category, "gender": p.gender} for p in (db.get(Player, i) for i in svc.attendee_ids(s)) if p.id not in me_ids]


@router.get("/sessions")
def my_sessions(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc)
    ids = {p.id for p in linked(db, player)}
    coach_names = {c.id: c.name for c in db.scalars(select(Coach))}
    rows = db.execute(
        select(TrainingSession, Attendance).join(Attendance, Attendance.session_id == TrainingSession.id)
        .where(Attendance.player_id.in_(ids)).order_by(TrainingSession.start)
    ).all()
    bookings = list(db.scalars(select(Booking).where(Booking.player_id.in_(ids), Booking.status.in_(svc.ACTIVE))))
    by_session = {b.session_id: b for b in bookings if b.session_id and b.status != "en_attente"}
    upcoming, history = [], []
    for s, a in rows:
        b = by_session.get(s.id)
        # séance montée par le coach (pas de réservation): mêmes règles d'annulation, d'après le type de séance
        deadline = svc.cancel_deadline(b) if b else aware(s.start) - svc.CANCEL_BEFORE.get(s.kind, svc.CANCEL_BEFORE["groupe"])
        item = {
            # durée jouée à la taille actuelle (seul = 1 h); « jusqu'à » = durée gardée si d'autres joueurs le rejoignent
            "session_id": s.id, "booking_id": b.id if b else None, "start": s.start,
            "duration_min": groups.played_minutes(s) if groups.is_dynamic(s) else s.duration_min, "held_min": s.duration_min,
            "kind": s.kind, "club": s.club, "court_state": svc.court_state(db, s), "spots_left": svc.spots_left(db, s) if s.open else 0,
            "partners": _partners(db, s, ids), "status": b.status if b else "confirmee", "session_status": s.status,
            "coach_name": coach_names.get(s.coach_id, ""), "players_count": len(s.attendances), "min_needed": groups.min_needed(s),
            "booking_kind": b.kind if b else s.kind, "accepted_kinds": groups.split(b.accepted_kinds) if b else [],
            "can_cancel": svc.can_cancel(b) if b else now <= deadline, "cancel_until": deadline,
            "worked_on": [t for t in a.worked_on.split(",") if t], "note": a.note, "to_improve": a.to_improve,
        }
        (upcoming if s.status == "prevue" and aware(s.start) >= now else history).append(item)
    for b in db.scalars(select(Booking).where(Booking.player_id.in_(ids), Booking.status.in_((group_booking.FORMING, group_booking.INVITED)))):
        org = db.get(Booking, b.group_id) if b.group_id else None
        if org and aware(b.start) >= now:  # réservation en groupe pas encore envoyée au coach (ou invitation à répondre)
            g = group_booking.summary(db, org, player)
            upcoming.append({
                "session_id": None, "booking_id": b.id, "start": b.start, "duration_min": b.duration_min, "kind": b.kind,
                "club": "", "court_state": None, "spots_left": 0, "partners": [], "coach_name": coach_names.get(b.coach_id, db.get(Coach, b.coach_id).name),
                "can_cancel": True, "cancel_until": None, "status": b.status, "session_status": "prevue", "worked_on": [], "note": "", "to_improve": "",
                "group": {k: g[k] for k in ("token", "host", "is_host", "count", "min", "max", "kinds")},
            })
    for b in bookings:  # demandes pas encore traitées par le coach (ou autre horaire proposé)
        if b.status in ("en_attente", "contre_proposition") and aware(b.proposed_start if b.status == "contre_proposition" else b.start) >= now:
            s = db.get(TrainingSession, b.session_id) if b.session_id else None
            upcoming.append({
                "session_id": None, "booking_id": b.id, "start": b.start, "duration_min": b.duration_min, "kind": b.kind,
                "club": s.club if s else "", "court_state": None, "spots_left": 0, "partners": _partners(db, s, ids) if s else [],
                "coach_name": coach_names.get(b.coach_id, ""), "can_cancel": True, "cancel_until": None,
                "status": b.status, "session_status": "prevue", "worked_on": [], "note": "", "to_improve": "",
                "proposed_start": b.proposed_start, "proposed_minutes": b.proposed_minutes,
            })
    return {"upcoming": sorted(upcoming, key=lambda x: aware(x["start"])), "history": history[::-1][:60]}


@router.post("/bookings/{booking_id}/cancel")
def cancel(booking_id: int, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    b = db.get(Booking, booking_id)
    if not b or b.player_id not in {p.id for p in linked(db, player)}:
        raise HTTPException(404, "Réservation introuvable")
    try:
        if b.status in (group_booking.FORMING, group_booking.INVITED):  # groupe pas encore envoyé au coach
            org = db.get(Booking, b.group_id)
            group_booking.cancel(db, org) if org.id == b.id else group_booking.decline(db, player, org)
            return {"refunded": False, "refunded_millimes": 0, "credits_millimes": credit_balance(db, b.player_id)}
        refunded = svc.cancel_booking(db, db.get(Coach, b.coach_id), b)
    except svc.BookingError as e:
        raise HTTPException(409, str(e))
    db.commit()
    return {"refunded": refunded, "refunded_millimes": b.charged_millimes if refunded else 0, "credits_millimes": credit_balance(db, b.player_id)}


@router.post("/sessions/{session_id}/booking")
def session_booking(session_id: int, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Séance montée par le coach: réservation créée à la demande, pour annuler ou se faire remplacer."""
    s = db.get(TrainingSession, session_id)
    ids = {p.id for p in linked(db, player)}
    a = next((x for x in s.attendances if x.player_id in ids), None) if s else None
    if not a:
        raise HTTPException(404, "Séance introuvable")
    try:
        b = svc.ensure_booking(db, s, a.player_id)
    except svc.BookingError as e:
        raise HTTPException(409, str(e))
    db.commit()
    return {"booking_id": b.id}


@router.post("/bookings/{booking_id}/replacement")
def replacement_link(booking_id: int, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Trop tard pour annuler: lien de la séance à envoyer à un joueur qui prendra la place."""
    b = db.get(Booking, booking_id)
    if not b or b.player_id not in {p.id for p in linked(db, player)}:
        raise HTTPException(404, "Réservation introuvable")
    if b.status not in ("acceptee", "confirmee", "attente_joueurs") or not b.session_id or aware(b.start) <= datetime.now(timezone.utc):
        raise HTTPException(409, "Cette réservation ne peut plus être cédée")
    if not b.replace_token:
        b.replace_token = secrets.token_urlsafe(16)
        db.commit()
    return {"path": f"/remplacer/{b.replace_token}"}


class FormulaIn(BaseModel):
    kind: str


@router.post("/bookings/{booking_id}/formula")
def change_formula(booking_id: int, body: FormulaIn, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Le joueur reconsidère son choix (ex. passer de « à deux » à « seul » si personne ne l'a rejoint)."""
    b = db.get(Booking, booking_id)
    if not b or b.player_id not in {p.id for p in linked(db, player)}:
        raise HTTPException(404, "Réservation introuvable")
    try:
        svc.reconsider(db, db.get(Coach, b.coach_id), b, body.kind)
    except svc.BookingError as e:
        db.rollback()
        raise HTTPException(409, str(e))
    db.commit()
    return {"status": b.status, "kind": b.kind, "price_millimes": b.price_millimes, "credits_millimes": credit_balance(db, b.player_id)}


@router.get("/proposals")
def proposals(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Séances que le coach propose au joueur."""
    ids = {x.id for x in linked(db, player)}
    out = []
    for p in db.scalars(select(Proposal).where(Proposal.player_id.in_(ids), Proposal.status == "proposee")):
        s = db.get(TrainingSession, p.session_id)
        coach = db.get(Coach, s.coach_id)
        if not isolation.same_world(db, coach, player):  # comptes test à part
            continue
        if s.status != "prevue" or aware(s.start) < datetime.now(timezone.utc) or svc.spots_left(db, s) <= 0:
            continue
        out.append({
            "id": p.id, "session_id": s.id, "start": s.start, "duration_min": s.duration_min, "kind": s.kind, "club": s.club,
            "price_millimes": svc.join_price(coach, s, len(s.attendances) + 1, svc.vip(db, coach, p.player_id)), "partners": _partners(db, s, ids), "coach_name": coach.name,
            "spots_left": svc.spots_left(db, s),
        })
    return sorted(out, key=lambda x: aware(x["start"]))


def _own_proposal(db: Session, player: Player, proposal_id: int) -> Proposal:
    p = db.get(Proposal, proposal_id)
    if not p or p.player_id not in {x.id for x in linked(db, player)} or p.status != "proposee":
        raise HTTPException(404, "Proposition introuvable")
    return p


@router.post("/proposals/{proposal_id}/accept")
def accept_proposal(proposal_id: int, player: Player = Depends(current_player), db: Session = Depends(get_db), sms: SmsProvider = Depends(get_sms_provider)):
    _require_verified(player)
    p = _own_proposal(db, player, proposal_id)
    row = db.get(Player, p.player_id)
    coach = db.get(Coach, row.coach_id)
    if not isolation.same_world(db, coach, player):
        raise HTTPException(404, "Proposition introuvable")
    try:
        b = svc.request_join(db, coach, row, db.get(TrainingSession, p.session_id), sms, force_accept=True)  # le coach l'a proposé: acceptation directe
    except svc.BookingError as e:
        raise HTTPException(409, str(e))
    p.status = "acceptee"
    db.commit()
    return {"id": b.id, "status": b.status, "price_millimes": b.price_millimes, "charged_millimes": b.charged_millimes, "credits_millimes": credit_balance(db, row.id)}


@router.post("/proposals/{proposal_id}/decline")
def decline_proposal(proposal_id: int, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    _own_proposal(db, player, proposal_id).status = "refusee"
    db.commit()
    return {"ok": True}


@router.get("/credits")
def credits(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    ids = {p.id for p in linked(db, player)}
    rows = db.scalars(select(CreditTx).where(CreditTx.player_id.in_(ids)).order_by(CreditTx.id.desc()).limit(60)).all()
    out = []
    for t in rows:
        s = db.get(TrainingSession, t.session_id) if t.session_id else None
        if not s and t.booking_id:  # réservation débitée à la validation: la séance de la réservation
            b = db.get(Booking, t.booking_id)
            s = db.get(TrainingSession, b.session_id) if b and b.session_id else None
        out.append({"id": t.id, "amount_millimes": t.amount_millimes, "reason": t.reason, "created_at": t.created_at,
                    "coach_id": t.coach_id, "coach_name": db.get(Coach, t.coach_id).name,
                    "session": {"start": s.start, "kind": s.kind, "duration_min": s.duration_min} if s else None})
    return out


@router.get("/progress")
def progress(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Progression du joueur, tous coachs confondus: séances de chacune de ses fiches, et la dernière note
    de chaque coup quel que soit le coach qui l'a donnée (radar visible dès la première évaluation)."""
    rows = [p for p in linked(db, player) if p.coach_id]  # sans coach: pas encore d'historique
    profiles = [build_profile(db, p.coach_id, p) for p in rows]
    stats = {k: sum(pr["stats"][k] for pr in profiles) for k in ("done_count", "cancelled_count", "upcoming_count")}
    stats["hours"] = round(sum(pr["stats"]["hours"] for pr in profiles), 1)
    stats["since"] = min((pr["stats"]["since"] for pr in profiles if pr["stats"]["since"]), default=None)
    # critères des coachs du joueur (dans l'ordre de ses fiches), sans doublon
    from ..models import Coach as _Coach
    from .profile import criteria_for
    crit: list[str] = []
    for p in rows:
        crit += [c for c in criteria_for(db.get(_Coach, p.coach_id), p) if c not in crit]
    skills = skills_of(db, [p.id for p in rows] or [player.id], crit or None)
    lasts = [pr["last_session"] for pr in profiles if pr["last_session"]]
    # Une araignée par coach (couleurs superposées) et ses notes sur le joueur
    by_coach = []
    for p in rows:
        c = db.get(_Coach, p.coach_id)
        sk = skills_of(db, [p.id], criteria_for(c, p))
        if any(x["score"] is not None for x in sk["skills"]) or p.notes:
            by_coach.append({"coach_id": c.id, "coach_name": c.name, "skills": sk["skills"], "notes": p.notes})
    return {"stats": stats, **skills, "last_session": max(lasts, key=lambda h: aware(h["start"]), default=None), "goals": player.goals,
            "by_coach": by_coach, "play": _play_time(db, player, rows)}


def _play_time(db: Session, player: Player, rows: list[Player]) -> dict:
    """Heures de padel du mois et au total: entraînements effectués, matchs amicaux, tournois."""
    from ..models import PlayerEvent
    from ..services.common import TUNIS
    month = datetime.now(TUNIS).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    now = datetime.now(timezone.utc)
    out = {k: {"month": 0.0, "total": 0.0, "count": 0} for k in ("entrainement", "match", "tournoi")}
    for k in ("match", "tournoi"):  # matchs et tournois: joués, gagnés, perdus (ce mois-ci et au total)
        out[k].update({"won": 0, "lost": 0, "month_count": 0, "month_won": 0, "month_lost": 0})

    def add(k, start, minutes, result=""):
        out[k]["total"] += minutes / 60
        out[k]["count"] += 1
        this_month = aware(start) >= month
        if this_month:
            out[k]["month"] += minutes / 60
        if k != "entrainement":
            out[k]["month_count"] += int(this_month)
            for res, field in (("victoire", "won"), ("defaite", "lost")):
                if result == res:
                    out[k][field] += 1
                    out[k]["month_" + field] += int(this_month)
    ids = {p.id for p in rows}
    for s in db.scalars(select(TrainingSession).join(Attendance).where(Attendance.player_id.in_(ids), TrainingSession.status == "effectuee")):
        add("entrainement", s.start, s.duration_min)
    for e in db.scalars(select(PlayerEvent).where(PlayerEvent.account_id == player.id)):
        if aware(e.start) <= now and e.kind in out:  # « autre » (kiné, physique…) n'est pas du temps de jeu
            add(e.kind, e.start, e.duration_min, e.result)
    return {k: {kk: round(v, 1) if isinstance(v, float) else v for kk, v in d.items()} for k, d in out.items()}


# --- Prise de rendez-vous tous coachs confondus ------------------------------

@router.get("/coaches")
def coaches(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Tous les coachs de l'application (les « miens » en premier)."""
    out = [marketplace.coach_summary(db, c, player) for c in isolation.visible_coaches(db, player)]
    return sorted(out, key=lambda c: not c["mine"])


@router.get("/days")
def days(coach_ids: str = "", player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Jours où les coachs choisis (tous s'il n'y en a pas) n'ont plus rien à proposer: « absent » si tous sont
    absents, sinon « complet » (chacun absent ou complet). Les jours encore possibles ne sont pas listés."""
    ids = {int(x) for x in coach_ids.split(",") if x.strip().isdigit()}
    chosen = [c for c in isolation.visible_coaches(db, player) if not ids or c.id in ids]
    if not chosen:
        return {"days": {}}
    today = datetime.now(TUNIS).date()
    span = [today + timedelta(days=i) for i in range(max(svc.horizon(c) for c in chosen) + 1)]
    states = [svc.day_states(db, c, span) for c in chosen]
    out = {}
    for d in span:
        st = [x.get(d) for x in states]
        if all(st):
            out[d.isoformat()] = "absent" if all(v == "absent" for v in st) else "complet"
    return {"days": out}


@router.get("/coach-absences")
def coach_absences(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Absences des coachs du joueur (ceux chez qui il a une fiche), pour son planning."""
    from ..models import TimeOff
    ids = {p.coach_id for p in linked(db, player) if p.coach_id}
    since = datetime.now(TUNIS).date() - timedelta(days=100)
    out = []
    for t in db.scalars(select(TimeOff).where(TimeOff.coach_id.in_(ids), TimeOff.end_date >= since).order_by(TimeOff.start_date)):
        c = db.get(Coach, t.coach_id)
        out.append({"coach_id": c.id, "coach_name": c.name, "start_date": t.start_date.isoformat(), "end_date": t.end_date.isoformat()})
    return out


@router.get("/coaches/{coach_id}")
def coach_page(coach_id: int, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    coach = db.get(Coach, coach_id)
    if not coach or not isolation.can_use(db, coach, player):
        raise HTTPException(404, "Coach introuvable")
    row = row_for_coach(db, player, coach, create=False)
    return marketplace.coach_profile(db, coach, player) | {"credits_millimes": credit_balance(db, row.id) if row else 0}


@router.get("/clubs")
def clubs(player: Player = Depends(current_player), db: Session = Depends(get_db)):
    return marketplace.all_clubs(db, isolation.visible_coaches(db, player), player)


@router.get("/offers")
def offers(day: date, kinds: str = "", kind: str = "", coach_id: int | None = None, coach_ids: str = "", club: str | None = None, clubs: str = "", period: str | None = None,
           hour: int | None = None, duo_min: str = "", groupe_min: str = "", individuel_min: str = "", group: bool = False,
           player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Pour le jour choisi: groupes à rejoindre et créneaux à créer, selon le coach, le club et les formules acceptées
    (kinds=individuel,duo: plusieurs choix possibles)."""
    wanted = [k for k in (kinds or kind or "groupe").split(",") if k]
    if any(k not in CAPACITY for k in wanted):
        raise HTTPException(422, "Type de séance invalide")
    player.pref_kinds = ",".join(wanted)  # préférences retenues (groupes proposés par le coach)
    db.commit()
    chosen = {int(x) for x in coach_ids.split(",") if x.strip().isdigit()} or ({coach_id} if coach_id else None)  # un ou plusieurs coachs
    durations = {k: [int(x) for x in v.split(",") if x.strip().isdigit()] for k, v in (("individuel", individuel_min), ("duo", duo_min), ("groupe", groupe_min))}  # ex. duo_min=60,90
    places = [c for c in clubs.split("|") if c.strip()] or ([club] if club else [])  # clubs=La Marsa|Gammarth
    return marketplace.offers(db, player, day, wanted, chosen, places, period or None, hour, durations, group=group)


# --- Réservation en groupe montée par un joueur (services/group_booking) ----------------------------------------

class GroupIn(BaseModel):
    coach_id: int
    start: datetime
    kinds: list[str]
    durations: dict[str, list[int]] | None = None


class GroupInviteIn(BaseModel):
    player_ids: list[int]
    base: str = ""  # adresse du site vue par le joueur (lien d'invitation)


def _group(db: Session, token: str):
    org = group_booking.by_token(db, token)
    if not org:
        raise HTTPException(404, "Invitation introuvable")
    return org


def _host(db: Session, player: Player, org: Booking) -> None:
    if org.player_id not in {p.id for p in linked(db, player)}:
        raise HTTPException(403, "Seul l'organisateur peut faire cela.")


@router.post("/group-bookings", status_code=201)
def create_group(body: GroupIn, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """L'organisateur choisit un créneau et les formules (à deux, en groupe): il invite ensuite ses partenaires."""
    _require_verified(player)
    coach = db.get(Coach, body.coach_id)
    if not coach or not isolation.can_use(db, coach, player):
        raise HTTPException(404, "Coach introuvable")
    start = body.start if body.start.tzinfo else body.start.replace(tzinfo=timezone.utc)
    try:
        org = group_booking.create(db, coach, row_for_coach(db, player, coach), start, body.kinds, body.durations)
    except svc.BookingError as e:
        raise HTTPException(409, str(e))
    return group_booking.summary(db, org, player)


@router.get("/groups/{token}")
def group_detail(token: str, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    org = _group(db, token)
    if not isolation.same_world(db, db.get(Coach, org.coach_id), player):
        raise HTTPException(404, "Invitation introuvable")
    return group_booking.summary(db, org, player)


@router.get("/groups/{token}/invitable")
def group_invitable(token: str, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    org = _group(db, token)
    _host(db, player, org)
    return group_booking.invitable(db, org)


@router.post("/groups/{token}/invite")
def group_invite(token: str, body: GroupInviteIn, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    org = _group(db, token)
    _host(db, player, org)
    return {"sent": group_booking.invite(db, org, body.player_ids, body.base.rstrip("/"))}


@router.post("/groups/{token}/join")
def group_join(token: str, player: Player = Depends(current_player), db: Session = Depends(get_db), sms: SmsProvider = Depends(get_sms_provider)):
    _require_verified(player)
    org = _group(db, token)
    try:
        group_booking.join(db, player, org, sms)
    except svc.BookingError as e:
        raise HTTPException(409, str(e))
    return group_booking.summary(db, org, player)


@router.post("/groups/{token}/decline")
def group_decline(token: str, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    org = _group(db, token)
    group_booking.decline(db, player, org)
    return group_booking.summary(db, org, player)


@router.post("/groups/{token}/cancel")
def group_cancel(token: str, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    org = _group(db, token)
    _host(db, player, org)
    try:
        group_booking.cancel(db, org)
    except svc.BookingError as e:
        raise HTTPException(409, str(e))
    return {"ok": True}


# --- Rejoindre la demande d'un autre joueur (pas encore traitée par le coach) --------------------------------------

class JoinRequestIn(BaseModel):
    kinds: list[str]
    durations: dict[str, list[int]] | None = None


@router.post("/requests/{booking_id}/join", status_code=201)
def join_request(booking_id: int, body: JoinRequestIn, player: Player = Depends(current_player), db: Session = Depends(get_db)):
    """Le joueur se joint à la demande d'un autre (même créneau, formules communes): le coach reçoit une demande
    groupée et les accepte ensemble. L'autre joueur est prévenu (il ne peut pas refuser)."""
    from ..constants import compatible
    from ..notify import letter
    from ..services.common import quand
    from ..services.pricing import player_durations
    _require_verified(player)
    b = db.get(Booking, booking_id)
    root = marketplace.request_root(db, b) if b else None
    if not root or root.status != "en_attente" or root.session_id or root.group_token:
        raise HTTPException(409, "Cette demande n'est plus ouverte : le coach l'a déjà traitée.")
    coach = db.get(Coach, root.coach_id)
    if not isolation.same_world(db, coach, player):
        raise HTTPException(404, "Demande introuvable")
    if not isolation.can_use(db, coach, player):
        raise HTTPException(403, NOT_MY_COACH)
    others = [db.get(Player, x.player_id) for x in db.scalars(select(Booking).where(
        Booking.status == "en_attente", (Booking.id == root.id) | (Booking.group_id == root.id)))]
    if any(o.id in {p.id for p in linked(db, player)} for o in others):
        raise HTTPException(409, "Vous faites déjà partie de cette demande.")
    if not all(compatible(player.category, player.gender, o.category, o.gender) for o in others):
        raise HTTPException(409, "Votre classement n'est pas compatible avec les joueurs de cette demande.")
    opts = marketplace.join_opts(db, coach, root, body.kinds, player_durations(body.durations))
    if not opts:
        raise HTTPException(409, "Aucune formule ni durée en commun avec cette demande.")
    kinds = [k for k in groups.ORDER if any(o[0] == k for o in opts)]
    durations = {k: sorted({m for kk, m in opts if kk == k}) for k in kinds}
    row = row_for_coach(db, player, coach)
    try:
        nb = svc.request_new(db, coach, row, kinds[0], root.start, accepted_kinds=kinds, durations=durations, partner=root)
    except svc.BookingError as e:
        raise HTTPException(409, str(e))
    svc.notify(db, others, f"{player.name} rejoint votre demande", lambda o: letter(
        o.name, f"{player.name} ({player.category}) rejoint votre demande d'entraînement {quand(root.start, root.duration_min)} chez {coach.name}.",
        "Le coach recevra vos demandes ensemble."), "message", booking_id=root.id)
    db.commit()
    return {"id": nb.id, "status": nb.status, "start": nb.start, "price_millimes": nb.price_millimes, "charged_millimes": nb.charged_millimes,
            "coach_name": coach.name}


# --- Famille: profils des enfants (moins de 16 ans), un seul compte pour le parent ---------------------------------

class KidIn(BaseModel):
    name: str
    birth_year: int
    gender: str = "M"
    category: str = "P100-"


def _check_kid(body: KidIn) -> str:
    from ..constants import CATEGORIES
    name = " ".join(body.name.split())[:120]
    if len(name) < 2:
        raise HTTPException(422, "Indiquez le prénom et le nom de l'enfant.")
    if not family.age_ok(body.birth_year):
        raise HTTPException(422, f"Profil enfant jusqu'à {family.KID_MAX_AGE} ans : à partir de {family.KID_MAX_AGE} ans, il crée son propre compte.")
    if body.gender not in ("M", "F"):
        raise HTTPException(422, "Genre : choisissez Garçon ou Fille.")
    if body.category not in CATEGORIES:
        raise HTTPException(422, "Niveau invalide : choisissez un niveau de P25- à P1000+.")
    return name


@router.post("/kids", status_code=201)
def add_kid(body: KidIn, parent: Player = Depends(current_account), db: Session = Depends(get_db)):
    """Le parent ajoute le profil d'un enfant: pas d'e-mail ni de mot de passe, il le gère depuis son compte.
    L'enfant s'entraîne chez le coach du parent (s'il en a un), et peut réserver chez tous les coachs."""
    if parent.guardian_id:
        raise HTTPException(403, "Seul le parent peut ajouter un enfant.")
    name = _check_kid(body)
    now = datetime.now(timezone.utc)
    kid = Player(coach_id=parent.coach_id, name=name, phone="", email=None, gender=body.gender, category=body.category,
                 contact_channel="email", guardian_id=parent.id, birth_year=body.birth_year, fav_coaches=parent.fav_coaches or "",
                 fav_clubs=parent.fav_clubs or "", open_signup=True, signup_status="validee", signup_at=now, terms_accepted_at=now,
                 pref_kinds=parent.pref_kinds or "individuel,duo,groupe")
    db.add(kid)
    db.commit()
    return {"id": kid.id, "name": kid.name}


@router.put("/kids/{kid_id}")
def edit_kid(kid_id: int, body: KidIn, parent: Player = Depends(current_account), db: Session = Depends(get_db)):
    kid = db.get(Player, kid_id)
    if not kid or kid.guardian_id != parent.id:
        raise HTTPException(404, "Profil introuvable")
    from ..services.accounts import share_profile
    kid.name, kid.birth_year, kid.gender, kid.category = _check_kid(body), body.birth_year, body.gender, body.category
    share_profile(db, kid)  # ses fiches chez les coachs suivent
    db.commit()
    return {"ok": True}


@router.get("/family/wallets")
def family_wallets(parent: Player = Depends(current_account), db: Session = Depends(get_db)):
    """Soldes de la famille chez chaque coach: celui de chacun (crédits ou impayé) et le total de la famille."""
    out: dict[int, dict] = {}
    for m in family.members(db, parent):
        for r in linked(db, m):
            if not r.coach_id:
                continue
            w = out.setdefault(r.coach_id, {"coach_id": r.coach_id, "coach_name": db.get(Coach, r.coach_id).name, "members": [], "total_millimes": 0})
            net = net_balance(db, r)
            w["members"].append({"id": m.id, "name": m.name, "kid": m.guardian_id is not None, "balance_millimes": net})
            w["total_millimes"] += net
    return list(out.values())


class PlaysIn(BaseModel):
    plays: bool


@router.put("/plays")
def set_plays(body: PlaysIn, parent: Player = Depends(current_account), db: Session = Depends(get_db)):
    """Le parent joue aussi (sa fiche apparaît chez ses coachs), ou gère seulement ses enfants."""
    if not body.plays and not family.kids_of(db, parent):
        raise HTTPException(409, "Ajoutez d'abord le profil d'un enfant.")
    from ..services.accounts import linked as rows_of
    for r in rows_of(db, parent):
        r.plays = body.plays
    db.commit()
    return {"plays": body.plays}
