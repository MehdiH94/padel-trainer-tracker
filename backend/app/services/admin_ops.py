"""Gestion par l'administrateur: suppression complète d'un joueur ou d'un coach (avec tout son historique).

Un joueur peut avoir une fiche chez plusieurs coachs, reliées à la fiche « compte » (celle qui a le mot de passe).
Si on supprime la fiche compte, une autre fiche reliée devient le compte (e-mail et mot de passe recopiés):
le joueur garde l'accès à ses autres coachs.
"""
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from ..models import (Notification, PlayerEvent, Attendance, Availability, TimeOff, Booking, Club, Coach, CourtBooking, CreditTx, Exercise, HappyHour, Payment,
                      Player, Promotion, Proposal, ReminderLog, SessionReminder, SkillRating, TrainingSession)

PLAYER_TABLES = (SkillRating, Attendance, Payment, CreditTx, Booking, ReminderLog, Proposal, SessionReminder)


def _hand_over_account(db: Session, p: Player) -> None:
    """La fiche compte disparaît: la plus ancienne fiche reliée devient le compte."""
    others = list(db.scalars(select(Player).where(Player.account_id == p.id).order_by(Player.id)))
    if not others:
        return
    heir = others[0]
    heir.account_id = None
    heir.email, heir.password_hash, heir.email_verified_at = p.email, p.password_hash, p.email_verified_at
    heir.signup_status, heir.contact_channel = p.signup_status, p.contact_channel or heir.contact_channel
    p.email = p.password_hash = None  # libère l'e-mail (unique) avant de le donner à la nouvelle fiche
    db.flush()
    for o in others[1:]:
        o.account_id = heir.id
    for e in db.scalars(select(PlayerEvent).where(PlayerEvent.account_id == p.id)):  # son planning (matchs, tournois) suit le compte
        e.account_id = heir.id
    for n in db.scalars(select(Notification).where(Notification.account_id == p.id)):  # ses notifications aussi
        n.account_id = heir.id
    from ..models import DeviceToken, PushSubscription, Review, Waitlist
    db.execute(update(DeviceToken).where(DeviceToken.player_id == p.id).values(player_id=heir.id))
    db.execute(update(Review).where(Review.account_id == p.id).values(account_id=heir.id))  # ses avis
    db.execute(update(PushSubscription).where(PushSubscription.player_id == p.id).values(player_id=heir.id))
    db.execute(update(Waitlist).where(Waitlist.player_id == p.id).values(player_id=heir.id))
    db.flush()  # avant les suppressions groupées de delete_player (sinon elles effacent ce qui vient d'être transmis)


def _empty_sessions(db: Session, session_ids: set[int]) -> None:
    """Séances à venir restées sans joueur: annulées, leur terrain redevient libre."""
    for s in db.scalars(select(TrainingSession).where(TrainingSession.id.in_(session_ids))):
        if s.status == "prevue" and not s.attendances:
            s.status = "annulee"
            for cb in db.scalars(select(CourtBooking).where(CourtBooking.session_id == s.id)):
                if cb.status == "confirmee":
                    cb.session_id = None
                else:
                    cb.status = "annulee"


def delete_player(db: Session, p: Player) -> None:
    """Supprime cette fiche et tout ce qui la concerne (séances suivies, paiements, crédits, réservations…).
    Les références des autres lignes (notifications, crédits d'un remplaçant) vers ses réservations sont d'abord
    détachées, sinon la base refuse la suppression."""
    from ..models import AmericanoEntry, DeviceToken, PushSubscription, Review, Waitlist
    sessions = set(db.scalars(select(Attendance.session_id).where(Attendance.player_id == p.id)))
    _hand_over_account(db, p)
    mine = select(Booking.id).where(Booking.player_id == p.id)
    db.execute(update(Notification).where(Notification.booking_id.in_(mine)).values(booking_id=None))
    db.execute(update(CreditTx).where(CreditTx.booking_id.in_(mine), CreditTx.player_id != p.id).values(booking_id=None))
    db.execute(update(Booking).where(Booking.group_id.in_(mine), Booking.player_id != p.id).values(group_id=None))
    for table in PLAYER_TABLES:
        db.execute(delete(table).where(table.player_id == p.id))
    db.execute(delete(PlayerEvent).where(PlayerEvent.account_id == p.id))
    db.execute(delete(Notification).where(Notification.account_id == p.id))
    db.execute(delete(Review).where(Review.account_id == p.id))
    for table in (AmericanoEntry, PushSubscription, DeviceToken, Waitlist):
        db.execute(delete(table).where(table.player_id == p.id))
    db.execute(update(Player).where(Player.account_id == p.id).values(account_id=None))  # sécurité: plus aucune fiche reliée
    db.delete(p)
    db.flush()
    db.expire_all()
    _empty_sessions(db, sessions)


def delete_person(db: Session, p: Player) -> None:
    """Supprime le joueur entièrement: son compte et toutes ses fiches chez les coachs."""
    from .accounts import account_of, linked
    acc = account_of(db, p)
    for f in [x for x in linked(db, acc) if x.id != acc.id]:
        delete_player(db, f)
    delete_player(db, db.get(Player, acc.id))


def merge_player(db: Session, src: Player, account: Player) -> Player:
    """Doublon: la fiche `src` (créée par un coach, sans compte) est la même personne que le compte `account`.
    Si le compte n'a pas encore de fiche chez ce coach, `src` lui est simplement reliée. Sinon tout l'historique de
    `src` (séances, paiements, crédits, réservations, notes…) passe sur la fiche existante, puis `src` est supprimée.
    Rend la fiche gardée."""
    from ..models import AmericanoEntry, Waitlist
    from .accounts import linked, share_profile
    if src.password_hash or src.account_id:
        raise ValueError("Cette fiche appartient déjà à un compte.")
    if not account.password_hash or account.account_id:
        raise ValueError("Choisissez un compte joueur (avec mot de passe).")
    if src.coach_id is None:
        raise ValueError("Cette fiche n'est chez aucun coach.")
    keep = next((f for f in linked(db, account) if f.coach_id == src.coach_id), None)
    if keep is None:
        src.account_id = account.id
        src.invite_token = None
        db.flush()
        share_profile(db, account)  # identité et profil sportif du compte recopiés
        return src
    sessions_kept = set(db.scalars(select(Attendance.session_id).where(Attendance.player_id == keep.id)))
    db.execute(delete(Attendance).where(Attendance.player_id == src.id, Attendance.session_id.in_(sessions_kept)))  # déjà inscrit: une fois
    for table in (*PLAYER_TABLES, AmericanoEntry, Waitlist):
        db.execute(update(table).where(table.player_id == src.id).values(player_id=keep.id))
    if src.notes and src.notes not in (keep.notes or ""):
        keep.notes = ((keep.notes or "") + "\n" + src.notes).strip()
    keep.vip = keep.vip or src.vip
    db.flush()
    db.expire_all()
    delete_player(db, db.get(Player, src.id))
    return db.get(Player, keep.id)


def delete_coach(db: Session, coach: Coach) -> None:
    """Supprime le coach, ses élèves (fiches chez lui), séances, terrains, clubs, paiements et réglages."""
    for p in list(db.scalars(select(Player).where(Player.coach_id == coach.id))):
        delete_player(db, p)
    sessions = [s.id for s in db.scalars(select(TrainingSession).where(TrainingSession.coach_id == coach.id))]
    db.execute(update(PlayerEvent).where(PlayerEvent.coach_id == coach.id).values(coach_id=None, coach_feedback=""))
    db.execute(update(Notification).where(Notification.coach_id == coach.id).values(coach_id=None, booking_id=None, promotion_id=None))
    for table in (Payment, CreditTx, Booking, ReminderLog, Proposal, SessionReminder):  # restes liés à ses séances
        db.execute(delete(table).where(table.coach_id == coach.id))
    db.execute(delete(Attendance).where(Attendance.session_id.in_(sessions)))
    from ..models import Americano, AmericanoEntry, DeviceToken, PushSubscription
    for table in (PushSubscription, DeviceToken):  # téléphones du coach
        db.execute(delete(table).where(table.coach_id == coach.id))
    db.execute(delete(AmericanoEntry).where(AmericanoEntry.americano_id.in_(select(Americano.id).where(Americano.coach_id == coach.id))))
    for table in (Promotion, CourtBooking, HappyHour, Availability, TimeOff, Exercise, TrainingSession, Club, Americano):
        db.execute(delete(table).where(table.coach_id == coach.id))
    db.delete(coach)
    db.flush()


def remove_coach_self_rows(db: Session) -> int:
    """Coach en mode joueur: sa fiche chez lui-même (créée par les premières versions) est retirée; ses inscriptions aux
    americanos passent sur son profil joueur. Une fiche qui a déjà un historique (séances, paiements) est gardée.
    Rend le nombre de fiches retirées."""
    from ..models import AmericanoEntry, Coach, Payment
    done = 0
    for c in list(db.scalars(select(Coach).where(Coach.player_id.is_not(None)))):
        for f in list(db.scalars(select(Player).where(Player.account_id == c.player_id, Player.coach_id == c.id))):
            if any(db.scalar(select(m.id).where(m.player_id == f.id).limit(1)) for m in (Attendance, Booking, CreditTx, Payment)):
                continue
            for e in db.scalars(select(AmericanoEntry).where(AmericanoEntry.player_id == f.id)):
                e.player_id = c.player_id
            db.flush()  # inscriptions passées sur son profil joueur avant d'effacer la fiche
            delete_player(db, f)
            done += 1
    return done
