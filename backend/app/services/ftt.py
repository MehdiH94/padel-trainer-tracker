"""Fédération tunisienne de padel (site public https://fttlp.com, POC): prochains tournois et classement d'un joueur
par son n° de licence. Pages lues poliment (User-Agent sans donnée personnelle, 10 s au plus), résultats gardés en
base (AppSetting): tournois rafraîchis au plus toutes les 6 h, classement d'une licence toutes les 12 h. Site
indisponible = on sert ce qu'on a (ou rien), jamais d'erreur. Nouveau tournoi = notification à chaque compte joueur."""
import html
import json
import logging
import os
import re
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import AppSetting, Notification, Player

log = logging.getLogger(__name__)
BASE = "https://fttlp.com"
HEADERS = {"User-Agent": "PadelBoost/1.0"}
TOURNAMENTS_TTL = timedelta(hours=6)
RANKING_TTL = timedelta(hours=12)


def fetch(path: str, params: dict | None = None) -> str | None:
    """Page du site de la fédération (None si le site ne répond pas). Remplacée dans les tests: jamais de réseau."""
    import httpx
    try:
        r = httpx.get(BASE + path, params=params, headers=HEADERS, timeout=10, follow_redirects=True)
        r.raise_for_status()
        return r.text
    except Exception as e:
        log.warning("fttlp.com injoignable (%s): %s", path, e)
        return None


def _text(s: str) -> str:
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", s)).split())


def _day(s: str) -> str:
    return datetime.strptime(s, "%d/%m/%Y").date().isoformat()


def parse_tournaments(page: str) -> list[dict]:
    """Cartes de la section « Tournois à venir » de /tournois: nom, club, début, fin (ISO), lien, slug."""
    start = page.find("Tournois à venir")
    if start < 0:
        return []
    end = page.find("<h2", start + 20)
    section = page[start:end if end > 0 else len(page)]
    out = []
    for card in section.split("vl-blog-1-item")[1:]:
        dates = re.search(r"Du\s+(\d{2}/\d{2}/\d{4})\s+au\s+(\d{2}/\d{2}/\d{4})", card)
        title = re.search(r'vl-blog-1-title"[^>]*>\s*<a href="([^"]+)"[^>]*>(.*?)</a>', card, re.S)
        if not dates or not title:
            continue
        club = re.search(r"</svg>([^<]*)<div class=\"space22\"", card)
        url = html.unescape(title.group(1)).strip()
        out.append({"name": _text(title.group(2)), "club": _text(club.group(1)) if club else "",
                    "start": _day(dates.group(1)), "end": _day(dates.group(2)), "url": url,
                    "slug": url.rstrip("/").rsplit("/", 1)[-1]})
    return out


def parse_ranking(page: str) -> list[dict]:
    """Cartes joueurs d'une page /licences/hommes|femmes: nom, licence, rang, points."""
    out = []
    for card in page.split("team4-box")[1:]:
        name = re.search(r"<h4>\s*<a[^>]*>(.*?)</a>", card, re.S)
        lic = re.search(r"</h4>\s*<p>(.*?)</p>", card, re.S)
        rank = re.search(r'btn-primary"[^>]*>\s*<b>(\d+)</b>', card)
        pts = re.search(r'btn-warning"[^>]*>\s*<b>(\d+)</b>', card)
        if name and lic:
            out.append({"name": _text(name.group(1)), "licence": _text(lic.group(1)).upper(),
                        "rank": int(rank.group(1)) if rank else None, "points": int(pts.group(1)) if pts else None})
    return out


# --- Cache en base ------------------------------------------------------

def _load(db: Session, key: str) -> dict | None:
    row = db.get(AppSetting, key)
    try:
        return json.loads(row.value) if row else None
    except ValueError:
        return None


def _save(db: Session, key: str, data) -> None:
    row = db.get(AppSetting, key)
    value = json.dumps(data, ensure_ascii=False)
    if row:
        row.value = value
    else:
        db.add(AppSetting(key=key, value=value))
    db.commit()


def _fresh(cached: dict | None, ttl: timedelta) -> bool:
    try:
        return cached is not None and datetime.now(timezone.utc) - datetime.fromisoformat(cached["at"]) < ttl
    except (KeyError, ValueError, TypeError):
        return False


def tournaments(db: Session, force: bool = False) -> list[dict]:
    """Tous les tournois à venir (cache de 6 h)."""
    cached = _load(db, "ftt_tournaments")
    if not force and _fresh(cached, TOURNAMENTS_TTL):
        return cached["items"]
    page = fetch("/tournois")
    items = parse_tournaments(page) if page else []
    if page and (items or "Tournois à venir" in page):
        _save(db, "ftt_tournaments", {"at": datetime.now(timezone.utc).isoformat(), "items": items})
        return items
    return cached["items"] if cached else []  # site indisponible ou page changée: l'ancienne liste


def today() -> str:
    from .common import TUNIS
    return datetime.now(TUNIS).date().isoformat()


def upcoming(db: Session, limit: int = 3) -> list[dict]:
    day = today()
    items = sorted((t for t in tournaments(db) if t["end"] >= day), key=lambda t: (t["start"], t["name"]))
    return [{k: t[k] for k in ("name", "club", "start", "end", "url")} for t in items[:limit]]


def normalize_licence(code: str | None) -> str | None:
    code = re.sub(r"\s+", "", code or "").upper()
    return code or None


def ranking(db: Session, licence: str, gender: str) -> dict | None:
    """Rang et points d'une licence dans le classement de son genre (cache de 12 h par licence)."""
    key = f"ftt_rank_{licence}"[:60]
    cached = _load(db, key)
    if _fresh(cached, RANKING_TTL):
        return cached["item"]
    page = fetch("/licences/" + ("femmes" if gender == "F" else "hommes"), {"search": licence, "show": 20, "page": 1})
    if page is None:
        return cached["item"] if cached else None
    item = next((r for r in parse_ranking(page) if r["licence"] == licence), None)
    _save(db, key, {"at": datetime.now(timezone.utc).isoformat(), "item": item})
    return item


def _words(name: str) -> list[str]:
    import unicodedata
    t = unicodedata.normalize("NFD", name or "").encode("ascii", "ignore").decode().lower()
    return [w for w in re.split(r"[^a-z]+", t) if w]


def find_by_name(db: Session, name: str, gender: str) -> dict | None:
    """Classement retrouvé d'après le nom du joueur (sans n° de licence): une recherche par mot du nom sur le site,
    puis un seul joueur dont le nom a exactement les mêmes mots (ordre, accents et majuscules ignorés).
    Aucun ou plusieurs candidats: None (le joueur entre alors son n° de licence). Cache de 12 h par nom."""
    words = _words(name)
    if len(words) < 2:
        return None
    key = f"ftt_name_{gender}_{'-'.join(sorted(words))}"[:60]
    cached = _load(db, key)
    if _fresh(cached, RANKING_TTL):
        return cached["item"]
    found, ok = {}, False
    for w in sorted(set(words), key=len, reverse=True)[:2]:  # les deux mots les plus longs (souvent le nom de famille)
        if len(w) < 3:
            continue
        page = fetch("/licences/" + ("femmes" if gender == "F" else "hommes"), {"search": w, "show": 100, "page": 1})
        if page is None:
            continue
        ok = True
        for r in parse_ranking(page):
            if sorted(_words(r["name"])) == sorted(words):
                found[r["licence"]] = r
    if not ok:
        return cached["item"] if cached else None
    item = next(iter(found.values())) if len(found) == 1 else None
    _save(db, key, {"at": datetime.now(timezone.utc).isoformat(), "item": item})
    return item


# --- Nouveaux tournois: notification ------------------------------------

def check_new(db: Session) -> int:
    """Tournois apparus depuis la dernière fois: une notification à chaque compte joueur. Premier passage: on retient
    seulement les tournois déjà publiés. Retourne le nombre de nouveaux tournois."""
    items = tournaments(db, force=True)
    if not items:
        return 0
    seen = _load(db, "ftt_seen")
    slugs = [t["slug"] for t in items]
    if seen is None:
        _save(db, "ftt_seen", slugs)
        return 0
    new = [t for t in items if t["slug"] not in set(seen)]
    if not new:
        return 0
    accounts = db.scalars(select(Player.id).where(Player.password_hash.is_not(None), Player.account_id.is_(None))).all()
    from . import push
    for t in new:
        title = "Nouveau tournoi FTT"
        body = f"Nouveau tournoi FTT : {t['name']}, du {_fr(t['start'])} au {_fr(t['end'])}" + (f" à {t['club']}" if t["club"] else "") + "."
        for pid in accounts:
            db.add(Notification(account_id=pid, coach_id=None, kind="ftt", title=title[:160], body=body))
        push.send(db, title, body, "/", player_ids=accounts)
    db.commit()
    _save(db, "ftt_seen", list(dict.fromkeys(seen + slugs))[-200:])
    return len(new)


def _fr(iso: str) -> str:
    return datetime.fromisoformat(iso).strftime("%d/%m/%Y")


def run_check() -> int:
    """Passage de la tâche de fond (dans un fil à part: la lecture du site ne bloque pas le serveur)."""
    from ..db import SessionLocal
    with SessionLocal() as db:
        return check_new(db)


def disabled() -> bool:
    return os.getenv("FTT_DISABLED") == "1" or "PYTEST_CURRENT_TEST" in os.environ
