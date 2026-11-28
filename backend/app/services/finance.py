from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models import Attendance, Booking, CreditTx, Payment, TrainingSession


def share(s: TrainingSession, index: int) -> int:
    """Part due par le joueur n°index (0-based) d'une séance, en millimes."""
    if s.attendances[index].credit_paid_millimes > 0 or s.attendances[index].refunded:  # payé en crédits, ou absent remboursé
        return 0
    if s.price_mode == "groupe":
        n = len(s.attendances) or 1
        # prix total partagé; le reste de la division va aux premiers joueurs
        return s.price_millimes // n + (1 if index < s.price_millimes % n else 0)
    own = s.attendances[index].price_millimes  # joueur VIP dans une séance du coach
    return own if own is not None else s.price_millimes


def billed_by_player(sessions: list[TrainingSession]) -> dict[int, int]:
    """Montant facturé par joueur (séances effectuées, hors séances prépayées)."""
    out: dict[int, int] = {}
    for s in sessions:
        if s.status != "effectuee":
            continue
        for i, a in enumerate(s.attendances):
            out[a.player_id] = out.get(a.player_id, 0) + share(s, i)
    return out


# Ce qui règle des séances: les paiements, et les gestes commerciaux (dette effacée par le coach: pas un paiement,
# pas de chiffre d'affaires, mais le joueur ne doit plus rien pour ces séances)
SETTLES = ("seance", "geste")


def paid_by_player(db: Session, coach_id: int) -> dict[int, int]:
    """Paiements de séances (et gestes commerciaux). Les recharges de crédits sont exclues: elles servent aux réservations."""
    out: dict[int, int] = {}
    for p in db.scalars(select(Payment).where(Payment.coach_id == coach_id, Payment.kind.in_(SETTLES))):
        out[p.player_id] = out.get(p.player_id, 0) + p.amount_millimes
    return out


def credit_balance(db: Session, player_id: int) -> int:
    return db.scalar(select(func.coalesce(func.sum(CreditTx.amount_millimes), 0)).where(CreditTx.player_id == player_id))


def debts(db: Session, coach_id: int) -> dict[int, int]:
    """Soldes de crédits négatifs (séances validées au-delà de ce qui a été prépayé): ce que le joueur doit au coach.
    Ces séances sont marquées payées en crédits, elles ne comptent donc pas aussi dans billed_by_player."""
    rows = db.execute(select(CreditTx.player_id, func.sum(CreditTx.amount_millimes)).where(CreditTx.coach_id == coach_id).group_by(CreditTx.player_id))
    return {pid: -total for pid, total in rows if total < 0}


def amounts_due(db: Session, coach_id: int, sessions: list[TrainingSession]) -> dict[int, int]:
    """Total dû par joueur: séances facturées non réglées + solde de crédits négatif."""
    billed, paid = billed_by_player(sessions), paid_by_player(db, coach_id)
    out = {pid: amt - paid.get(pid, 0) for pid, amt in billed.items() if amt - paid.get(pid, 0) > 0}
    for pid, debt in debts(db, coach_id).items():
        out[pid] = out.get(pid, 0) + debt
    return out


def session_payments(db: Session, coach_id: int) -> dict[tuple[int, int], int]:
    """Montant réglé par (séance, joueur). Un paiement rattaché à une séance compte pour elle; un paiement
    saisi sans séance (depuis la fiche joueur) couvre les plus anciennes séances effectuées encore dues."""
    out: dict[tuple[int, int], int] = {}
    loose: dict[int, int] = {}  # paiements sans séance, par joueur
    for p in db.scalars(select(Payment).where(Payment.coach_id == coach_id, Payment.kind.in_(SETTLES))):
        if p.session_id is None:
            loose[p.player_id] = loose.get(p.player_id, 0) + p.amount_millimes
        else:
            out[(p.session_id, p.player_id)] = out.get((p.session_id, p.player_id), 0) + p.amount_millimes
    if loose:
        q = select(TrainingSession).where(TrainingSession.coach_id == coach_id, TrainingSession.status == "effectuee")
        for s in db.scalars(q.order_by(TrainingSession.start)):
            for i, a in enumerate(s.attendances):
                left = share(s, i) - out.get((s.id, a.player_id), 0)
                use = min(left, loose.get(a.player_id, 0))
                if use > 0:
                    out[(s.id, a.player_id)] = out.get((s.id, a.player_id), 0) + use
                    loose[a.player_id] -= use
    return out


def unpaid_sessions(db: Session, p) -> int:
    """Séances effectuées de ce joueur (fiche chez un coach) qui restent à régler."""
    q = select(TrainingSession).join(Attendance).where(
        TrainingSession.coach_id == p.coach_id, TrainingSession.status == "effectuee", Attendance.player_id == p.id)
    billed = billed_by_player(list(db.scalars(q).unique())).get(p.id, 0)
    paid = db.scalar(select(func.coalesce(func.sum(Payment.amount_millimes), 0)).where(
        Payment.coach_id == p.coach_id, Payment.player_id == p.id, Payment.kind.in_(SETTLES)))
    return max(billed - paid, 0)


def net_balance(db: Session, p) -> int:
    """Solde unique du joueur chez ce coach: positif = crédits restants, négatif = impayé."""
    return credit_balance(db, p.id) - unpaid_sessions(db, p)


def settle(db: Session, coach_id: int, player_ids) -> None:
    """Les crédits paient automatiquement les séances effectuées encore dues (les plus anciennes d'abord).
    Tant que le solde est positif, la séance entière est payée en crédits, quitte à passer dans le rouge
    (dette comptée dans les impayés): le joueur a soit un solde, soit un impayé, jamais les deux.
    Famille (parent et enfants, services/family.py): cagnotte commune chez ce coach. Un membre sans assez de crédits
    prend ce qui manque aux autres (mouvements « famille »), sa séance reste dans son propre historique."""
    from ..models import Player
    from .family import rows_at
    fam: dict[int, list[int]] = {}  # fiche -> fiches des autres membres de sa famille chez ce coach
    for pid in set(player_ids):
        p = db.get(Player, pid)
        others = [r.id for r in rows_at(db, p, coach_id) if r.id != pid] if p else []
        fam[pid] = others
        for o in others:
            fam.setdefault(o, [x for x in [pid, *others] if x != o])
    bal = {pid: credit_balance(db, pid) for pid in fam}
    pool = lambda pid: sum(max(bal[o], 0) for o in fam.get(pid, []))  # noqa: E731
    if not any(v > 0 for v in bal.values()):
        return
    paid = session_payments(db, coach_id)
    q = select(TrainingSession).where(TrainingSession.coach_id == coach_id, TrainingSession.status == "effectuee")
    for s in db.scalars(q.order_by(TrainingSession.start)):
        for i, a in enumerate(s.attendances):
            pid = a.player_id
            if pid not in bal or bal[pid] + pool(pid) <= 0 or paid.get((s.id, pid), 0) > 0:
                continue
            due = share(s, i)
            if due <= 0:
                continue
            need = due - max(bal[pid], 0)
            for o in fam.get(pid, []):  # ce qui manque: pris aux autres membres de la famille
                if need <= 0:
                    break
                take = min(need, max(bal[o], 0))
                if take:
                    db.add(CreditTx(coach_id=coach_id, player_id=o, amount_millimes=-take, reason="famille"))
                    db.add(CreditTx(coach_id=coach_id, player_id=pid, amount_millimes=take, reason="famille"))
                    bal[o] -= take
                    bal[pid] += take
                    need -= take
            db.add(CreditTx(coach_id=coach_id, player_id=pid, amount_millimes=-due, reason="seance", session_id=s.id))
            a.credit_paid_millimes = due
            bal[pid] -= due
    db.flush()


def _credit_part(db: Session, s: TrainingSession, a: Attendance, mark: bool = False) -> int:
    """Crédits débités pour cette séance (débits à la validation, séance payée en crédits, ajustements de prix).
    mark: ces débits sont marqués pour ne pas être rendus une seconde fois (unsettle)."""
    amount = 0
    for t in db.scalars(select(CreditTx).where(CreditTx.player_id == a.player_id, CreditTx.reason.in_(("seance", "reservation", "ajustement")))):
        b = db.get(Booking, t.booking_id) if t.booking_id else None
        if t.session_id == s.id or (b and b.session_id == s.id):
            amount -= t.amount_millimes
            if mark:
                t.reason = {"seance": "seance_annulee"}.get(t.reason, t.reason)
    return amount


def refund_absent(db: Session, s: TrainingSession, a: Attendance) -> int:
    """Joueur absent d'une séance effectuée: le coach le rembourse. Ce qu'il a payé pour elle (crédits débités,
    argent réglé pour cette séance) lui revient en crédits, toujours en entier (tout ou rien),
    et la séance ne lui est plus facturée. Rend le montant remboursé."""
    if a.refunded:
        return 0
    cash = session_payments(db, s.coach_id).get((s.id, a.player_id), 0)  # argent réglé pour la séance (rattaché ou non)
    amount = _credit_part(db, s, a, mark=True) + cash
    attached = 0
    for p in db.scalars(select(Payment).where(Payment.session_id == s.id, Payment.player_id == a.player_id, Payment.kind == "seance")):
        attached += p.amount_millimes
        p.kind = "credit"  # l'argent versé pour la séance devient des crédits
    loose = cash - attached  # versement sans séance qui couvrait celle-ci: il devient lui aussi des crédits
    if loose > 0:
        db.add(Payment(coach_id=s.coach_id, player_id=a.player_id, amount_millimes=-loose, kind="seance"))
        db.add(Payment(coach_id=s.coach_id, player_id=a.player_id, amount_millimes=loose, kind="credit"))
    a.refunded, a.credit_paid_millimes = True, 0
    amount = max(amount, 0)
    if amount > 0:
        db.add(CreditTx(coach_id=s.coach_id, player_id=a.player_id, amount_millimes=amount, reason="remboursement", session_id=s.id))
    db.flush()
    return amount


def unsettle(db: Session, s: TrainingSession) -> None:
    """Séance remise à « prévue »: les crédits débités pour elle sont rendus."""
    for t in db.scalars(select(CreditTx).where(CreditTx.session_id == s.id, CreditTx.reason == "seance")):
        db.add(CreditTx(coach_id=t.coach_id, player_id=t.player_id, amount_millimes=-t.amount_millimes, reason="remboursement", session_id=s.id))
        for a in s.attendances:
            if a.player_id == t.player_id:
                a.credit_paid_millimes = 0
        t.reason = "seance_annulee"  # déjà rendu: ne plus le rendre une seconde fois


def forgive(db: Session, coach_id: int, p, amount: int) -> int:
    """Geste commercial: le coach efface tout ou partie de ce que le joueur lui doit. Ce n'est pas un paiement: rien
    d'encaissé, et le montant est retiré du chiffre d'affaires (Finance). Séances non réglées d'abord (geste rattaché
    comme un « paiement » de type geste), puis solde de crédits négatif. Rend le montant effacé."""
    debt = -net_balance(db, p)
    if debt <= 0:
        raise ValueError("Ce joueur ne vous doit rien.")
    amount = min(amount, debt)
    on_sessions = min(amount, unpaid_sessions(db, p))
    if on_sessions:
        db.add(Payment(coach_id=coach_id, player_id=p.id, amount_millimes=on_sessions, method="geste", kind="geste"))
    if amount - on_sessions:
        db.add(CreditTx(coach_id=coach_id, player_id=p.id, amount_millimes=amount - on_sessions, reason="geste"))
    db.flush()
    return amount


def gifts(db: Session, coach_id: int, lo=None, hi=None, player_id: int | None = None) -> int:
    """Total des gestes commerciaux (dettes effacées), sur une période ou pour un joueur."""
    q1 = select(func.coalesce(func.sum(Payment.amount_millimes), 0)).where(Payment.coach_id == coach_id, Payment.kind == "geste")
    q2 = select(func.coalesce(func.sum(CreditTx.amount_millimes), 0)).where(CreditTx.coach_id == coach_id, CreditTx.reason == "geste")
    if lo is not None:
        q1, q2 = q1.where(Payment.paid_at >= lo, Payment.paid_at < hi), q2.where(CreditTx.created_at >= lo, CreditTx.created_at < hi)
    if player_id is not None:
        q1, q2 = q1.where(Payment.player_id == player_id), q2.where(CreditTx.player_id == player_id)
    return db.scalar(q1) + db.scalar(q2)
