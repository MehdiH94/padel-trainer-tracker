"""Lien d'inscription d'un coach: /inscription/<nom-du-coach> (ex. /inscription/hatem-zarrouk), le même pour tous ses
joueurs. Les anciens liens à jeton aléatoire (/inscription/<jeton>) marchent toujours.

Le joueur qui s'inscrit par ce lien devient l'élève du coach (coach favori). Un joueur qui a déjà un compte et ouvre
le lien est rattaché au coach (fiche chez lui). Une fiche que le coach avait déjà créée pour lui n'est jamais reprise
sur un simple téléphone ou e-mail tapé (non vérifiés): elle rejoint le compte quand l'adresse e-mail est vérifiée
(même adresse), ou quand le coach confirme que c'est la même personne (« Fusionner », page Joueurs)."""
import re
import secrets
import unicodedata

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models import Coach, Player
from .accounts import account_of, has_account, row_for_coach


def slugify(name: str) -> str:
    s = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s[:50].strip("-") or "coach"


def ensure_link(db: Session, c: Coach) -> str:
    """Nom du lien du coach (créé la première fois, unique: hatem-zarrouk, sinon hatem-zarrouk-2…)."""
    if not c.join_token:
        c.join_token = secrets.token_urlsafe(12)  # ancien format, gardé pour les liens déjà envoyés
    if not c.link_slug:
        base, n = slugify(c.name), 1
        slug = base
        while db.scalar(select(Coach.id).where(func.lower(Coach.link_slug) == slug, Coach.id != c.id)):
            n += 1
            slug = f"{base}-{n}"
        c.link_slug = slug
    return c.link_slug


def path(db: Session, c: Coach) -> str:
    return f"/inscription/{ensure_link(db, c)}"


def find(db: Session, key: str | None) -> Coach | None:
    """Coach d'un lien: son nom de lien (sans tenir compte des majuscules) ou l'ancien jeton."""
    key = (key or "").strip()
    if not key:
        return None
    return db.scalar(select(Coach).where(func.lower(Coach.link_slug) == key.lower())) or \
        db.scalar(select(Coach).where(Coach.join_token == key))


def add_favorite(account: Player, coach: Coach) -> None:
    ids = [x for x in (account.fav_coaches or "").split(",") if x.isdigit()]
    if str(coach.id) not in ids:
        account.fav_coaches = ",".join([str(coach.id), *ids])[:120]


def attach(db: Session, player: Player, coach: Coach) -> Player:
    """Joueur qui a déjà un compte et ouvre le lien du coach: fiche chez ce coach (créée au besoin), coach favori."""
    acc = account_of(db, player)
    if acc.coach_id is None and row_for_coach(db, acc, coach, create=False) is None:
        acc.coach_id = coach.id  # compte sans coach (inscrit par le lien public): comme s'il était passé par ce lien
        row = acc
    else:
        row = row_for_coach(db, acc, coach)
    add_favorite(acc, coach)
    return row


def look_alike(db: Session, coach_id: int, p: Player) -> list[Player]:
    """Fiches de ce coach sans compte qui ressemblent à ce joueur (même téléphone, ou même e-mail)."""
    email = (p.email or "").strip().lower()
    out = []
    for o in db.scalars(select(Player).where(Player.coach_id == coach_id, Player.id != p.id)):
        if has_account(o):
            continue
        if (p.phone and o.phone == p.phone) or o.merge_into == p.id or (email and (o.email or "").strip().lower() == email):
            out.append(o)
    return out


def free_email(db: Session, email: str, account_id: int) -> None:
    """Nouveau compte avec l'adresse d'une ou plusieurs fiches sans compte (créées par des coachs): l'adresse passe au
    compte, les fiches attendent qu'elle soit vérifiée pour le rejoindre."""
    for o in db.scalars(select(Player).where(func.lower(Player.email) == email.strip().lower(), Player.id != account_id)):
        if not has_account(o):
            o.email, o.merge_into = None, account_id
    db.flush()


def merge_verified_email(db: Session, account: Player) -> int:
    """Adresse e-mail vérifiée: les fiches sans compte qui avaient cette adresse (créées par ses coachs) rejoignent son
    compte, historique compris: l'adresse prouve que c'est la même personne. Rend le nombre de fiches rattachées."""
    from .admin_ops import merge_player
    if not account.password_hash:
        return 0
    done = 0
    for o in list(db.scalars(select(Player).where(Player.merge_into == account.id))):
        if not has_account(o) and o.coach_id is not None:
            o.merge_into = None
            merge_player(db, o, account)
            done += 1
    return done


def tell_coach_new(db: Session, coach: Coach, p: Player) -> None:
    """Nouveau joueur inscrit par le lien du coach qui ressemble à une fiche que le coach avait créée: le coach est
    prévenu, pour fusionner (page Joueurs) et garder l'historique de la fiche."""
    same = look_alike(db, coach.id, p)
    if not same:
        return
    from .booking import notify_coach
    names = ", ".join(o.name for o in same)
    notify_coach(db, coach.id, f"{p.name} s'est inscrit avec votre lien",
                 f"{p.name} vient de créer son compte avec votre lien d'inscription. Vous aviez déjà une fiche qui lui "
                 f"ressemble ({names}, même téléphone ou même e-mail).",
                 "Si c'est la même personne, ouvrez Joueurs et touchez « Fusionner » : sa fiche et son historique "
                 "rejoignent son compte.")
