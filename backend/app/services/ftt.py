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


AJAX = {**HEADERS, "X-Requested-With": "XMLHttpRequest"}  # requêtes de la page elle-même: le site répond en JSON


def ajax(path: str) -> str | None:
    """Réponse JSON (texte) d'une requête GET de la page (équipes d'un tableau), None si le site ne répond pas.
    Remplacée dans les tests."""
    import httpx
    try:
        r = httpx.get(BASE + path, headers=AJAX, timeout=10, follow_redirects=True)
        r.raise_for_status()
        return r.text
    except Exception as e:
        log.warning("fttlp.com injoignable (%s): %s", path, e)
        return None


def post(path: str, body: dict) -> str | None:
    """Requête POST JSON au site (ordre de jeu d'un jour), None si le site ne répond pas. Remplacée dans les tests."""
    import httpx
    try:
        r = httpx.post(BASE + path, json=body, headers=AJAX, timeout=10, follow_redirects=True)
        r.raise_for_status()
        return r.text
    except Exception as e:
        log.warning("fttlp.com injoignable (POST %s): %s", path, e)
        return None


def now() -> datetime:
    """Heure de Tunis (remplacée dans les tests)."""
    from .common import TUNIS
    return datetime.now(TUNIS)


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


def parse_ongoing(page: str) -> list[dict]:
    """Cartes de la section « Tournois en cours » de /tournois (même forme que parse_tournaments)."""
    start = page.find("Tournois en cours")
    if start < 0:
        return []
    end = page.find("Tournois Clôturés", start)
    section = page[start:end if end > 0 else len(page)]
    out = []
    for card in section.split("event2-boxarea")[1:]:
        dates = re.search(r"Du\s+(\d{2}/\d{2}/\d{4})\s+au\s+(\d{2}/\d{2}/\d{4})", card)
        title = re.search(r'<a href="([^"]+/tournoi/[^"]+)"[^>]*class="head"[^>]*>(.*?)</a>', card, re.S)
        if not dates or not title:
            continue
        club = re.search(r"\|\s*</span>\s*</a>\s*</li>\s*<li>\s*<a[^>]*>(.*?)</a>", re.sub(r"<svg.*?</svg>", "", card, flags=re.S), re.S)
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
        _save(db, "ftt_tournaments", {"at": datetime.now(timezone.utc).isoformat(), "items": items, "ongoing": parse_ongoing(page)})
        return items
    return cached["items"] if cached else []  # site indisponible ou page changée: l'ancienne liste


def today() -> str:
    from .common import TUNIS
    return datetime.now(TUNIS).date().isoformat()


# --- Tableaux d'un tournoi (P50, P100F, P250 Mixte…): le joueur ne voit que ceux où il peut s'inscrire --------

LEVELS = [25, 50, 100, 250, 500, 1000]
CATS_TTL = timedelta(hours=24)


def categories(db: Session, slug: str) -> list[str] | None:
    """Tableaux du tournoi, tels que lus en tâche de fond (None: pas encore lus)."""
    data = _load(db, _key("ftt_c_", slug))
    return data.get("items") if data else None


def fill_categories(db: Session, items: list[dict]) -> None:
    """Lit (au plus une fois par jour) les tableaux des tournois donnés: page /tournoi/<slug>/players."""
    for t in items:
        key = _key("ftt_c_", t["slug"])
        if _fresh(_load(db, key), CATS_TTL):
            continue
        page = fetch(f"/tournoi/{t['slug']}/players")
        if page is not None:
            _save(db, key, {"at": datetime.now(timezone.utc).isoformat(), "items": [c for c, _ in parse_categories(page)]})


def table(label: str) -> tuple[int, str] | None:
    """« P500 » -> (500, M), « P100F » -> (100, F), « P250 Mixte » -> (250, X); autres tableaux (âge…): None."""
    m = re.match(r"^\s*P\s*(\d+)\s*(F|H|D)?\b\s*(mixte|mixed)?", label, re.I)
    if not m or int(m.group(1)) not in LEVELS:
        return None
    sex = "X" if m.group(3) else "F" if (m.group(2) or "").upper() in ("F", "D") else "M"
    return int(m.group(1)), sex


def level_of(category: str | None) -> int | None:
    m = re.match(r"^P(\d+)", category or "")
    return int(m.group(1)) if m and int(m.group(1)) in LEVELS else None


def tables_for(labels: list[str] | None, category: str | None, gender: str | None) -> list[str] | None:
    """Tableaux où ce joueur peut s'inscrire: son niveau ou celui juste au-dessus, de son genre ou mixte.
    None = on ne sait pas (tableaux pas encore lus, niveau inconnu, ou tournoi sans tableaux P: championnat…)."""
    lvl = level_of(category)
    parsed = [(x, table(x)) for x in labels or []]
    if labels is None or lvl is None or not any(t for _, t in parsed):
        return None
    i = LEVELS.index(lvl)
    ok = set(LEVELS[i:i + 2])
    return [x for x, t in parsed if t and t[0] in ok and t[1] in ("X", "F" if gender == "F" else "M")]


def other_tables(labels: list[str], gender: str | None, birth_year: int | None) -> list[str]:
    """Tournoi sans tableaux P (championnat…): ceux de son genre et de son âge (U12…U18 pour les jeunes seulement)."""
    from .common import TUNIS
    age = datetime.now(TUNIS).year - birth_year if birth_year else None
    other = ("dame", "fille", "femme") if gender != "F" else ("garçon", "garcon", "messieur", "homme")
    out = []
    for x in labels:
        low = x.lower()
        u = re.match(r"^u\s*(\d+)", low)
        if any(w in low for w in other) or (u and (age is None or age >= int(u.group(1)))) or ("vétéran" in low and (age is None or age < 35)):
            continue
        out.append(x)
    return out


def upcoming(db: Session, limit: int = 3, player: Player | None = None) -> list[dict]:
    """Prochains tournois; pour un joueur, seulement ceux qui ont un tableau à son niveau (ou juste au-dessus)."""
    day = today()
    items = sorted((t for t in tournaments(db) if t["end"] >= day), key=lambda t: (t["start"], t["name"]))
    out = []
    for t in items:
        labels = categories(db, t["slug"])
        mine = tables_for(labels, player.category, player.gender) if player is not None else None
        if player is not None and mine is not None and not mine:
            continue  # aucun tableau pour lui
        shown = mine if mine is not None else (other_tables(labels or [], player.gender, player.birth_year) if player is not None else labels or [])
        out.append({**{k: t.get(k) for k in ("name", "club", "start", "end", "url", "slug")}, "tables": shown})
        if len(out) >= limit:
            break
    return out


def normalize_licence(code: str | None) -> str | None:
    code = re.sub(r"\s+", "", code or "").upper()
    return code or None


def ranking(db: Session, licence: str, gender: str) -> dict | None:
    """Rang et points d'une licence dans le classement de son genre (cache de 12 h par licence)."""
    key = (f"ftt_rank_{licence}" if gender != "F" else f"ftt_rank_F_{licence}")[:60]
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
    fill_categories(db, [t for t in items if t["end"] >= today()][:30])  # tableaux de chaque tournoi (1 fois par jour)
    seen = _load(db, "ftt_seen")
    slugs = [t["slug"] for t in items]
    if seen is None:
        _save(db, "ftt_seen", slugs)
        return 0
    new = [t for t in items if t["slug"] not in set(seen)]
    if not new:
        return 0
    accounts = db.scalars(select(Player).where(Player.password_hash.is_not(None), Player.account_id.is_(None))).all()
    from . import push
    for t in new:
        title = "Nouveau tournoi FTT"
        labels = categories(db, t["slug"])
        # seulement les joueurs qui ont un tableau à leur niveau (tableaux inconnus: tout le monde)
        to = [p.id for p in accounts if tables_for(labels, p.category, p.gender) != []]
        mine = lambda p: tables_for(labels, p.category, p.gender)  # noqa: E731
        body = f"Nouveau tournoi FTT : {t['name']}, du {_fr(t['start'])} au {_fr(t['end'])}" + (f" à {t['club']}" if t["club"] else "") + "."
        for p in accounts:
            if p.id in to:
                tabs = mine(p)
                db.add(Notification(account_id=p.id, coach_id=None, kind="ftt", title=title[:160],
                                    body=body + (f" Tableaux pour vous : {', '.join(tabs)}." if tabs else "")))
        if to:
            push.send(db, title, body, "/", player_ids=to)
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


# --- Prochain match d'un joueur dans un tournoi en cours ou imminent ----

SOON_DAYS = 3  # tournoi suivi à partir de 3 jours avant son début
SCHEDULE_TTL = timedelta(minutes=30)  # ordre de jeu relu au plus toutes les 30 min (publié la veille au soir, parfois tard)
TEAMS_TTL = timedelta(hours=6)  # équipes inscrites et jours du tournoi: toutes les 6 h
SCHEDULE_DAYS = 3  # ordre de jeu lu pour aujourd'hui et les 2 jours suivants (publié la veille en général)
PLAYED_AFTER = timedelta(minutes=60)  # un match commencé depuis plus d'1 h n'est plus « le prochain »


def pretty(name: str) -> str:
    """« BEN SALEM Montassar » (site) -> « Montassar Ben Salem »."""
    words = (name or "").split()
    last = [w for w in words if w.isupper() and len(w) > 1]
    first = [w for w in words if w not in last]
    if not last or not first:  # tout en majuscules (PDF: « BEN GHRIBA ») ou tout en minuscules
        return " ".join(w.title() if w.isupper() else w[:1].upper() + w[1:] for w in words)
    return " ".join([w[:1].upper() + w[1:] for w in first] + [w.title() for w in last])


def _ws(name: str) -> frozenset:
    return frozenset(_words(name))


def parse_days(page: str) -> list[str]:
    """Jours d'un tournoi: attributs data-date des liens .selected_date de /tournoi/<slug>/order-of-play."""
    return sorted(set(re.findall(r'selected_date"[^>]*data-date="(\d{4}-\d{2}-\d{2})"', page)))


def parse_categories(page: str) -> list[tuple[str, str]]:
    """Onglets des tableaux de /tournoi/<slug>/players: (libellé, adresse de la liste des équipes), actif en premier."""
    tabs = re.findall(r'<a class="([^"]*\bplayer\b[^"]*)"\s+data-action="([^"]*players-tableau/\d+)"[^>]*>(.*?)</a>', page, re.S)
    out = sorted(((_text(label), url, "active" in cls.split()) for cls, url, label in tabs), key=lambda x: not x[2])
    return [(label, url) for label, url, _ in out]


def parse_teams(fragment: str, category: str) -> list[dict]:
    """Équipes d'un tableau (liste #liste-joueurs): deux joueurs par ligne, nom et n° de licence (lien /player/<licence>)."""
    body = fragment[fragment.find("<tbody"):] if "<tbody" in fragment else fragment
    body = body[:body.find("</tbody>")] if "</tbody>" in body else body
    out = []
    for row in body.split("<tr")[1:]:
        players = [{"name": pretty(_text(n)), "licence": lic.upper()} for lic, n in re.findall(r'/player/([A-Za-z0-9]+)"[^>]*>(.*?)</a>', row, re.S)]
        if players:
            out.append({"category": category, "players": players})
    return out


def parse_schedule(tirage: str, day: str) -> list[dict]:
    """Ordre de jeu d'un jour, affichage « tableau »: une ligne par horaire (« #n | HH:MM »), une case par court
    (équipe A, « P100 / Tour 16 », équipe B)."""
    tirage = re.sub(r"<style.*?</style>", "", tirage, flags=re.S)
    head = tirage[:tirage.find("<tbody")] if "<tbody" in tirage else ""
    courts = [_text(c) for c in re.findall(r"<th[^>]*>(.*?)</th>", head, re.S)][1:]
    body = tirage[tirage.find("<tbody"):] if "<tbody" in tirage else tirage
    out = []
    for row in body.split("<tr")[1:]:
        cells = re.split(r"<td\b", row)[1:]
        if not cells:
            continue
        when = re.search(r"\b(\d{1,2}):(\d{2})\b", _text(re.sub(r"<[^>]+>", " ", "<td" + cells[0])))
        if not when:
            continue
        time = f"{int(when.group(1)):02d}:{when.group(2)}"
        for i, cell in enumerate(cells[1:]):
            blocks = re.findall(r'<div class="col-12 text-center ([^"]*)"[^>]*>(.*?)</div>', cell, re.S)
            teams = [[_text(n) for n in re.split(r"<br\s*/?>", b) if _text(n)] for cls, b in blocks if "text-secondary" in cls]
            label = next((_text(b) for cls, b in blocks if "text-secondary" not in cls), "")
            if len(teams) < 2 and not label:
                continue
            teams += [[]] * (2 - len(teams))
            out.append({"date": day, "time": time, "court": courts[i] if i < len(courts) else f"Court {i + 1}",
                        "label": label, "a": teams[0], "b": teams[1]})
    return out


MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"]


def _pdf_date(text: str) -> str | None:
    """« Programme du Mardi 15 Décembre 2026 » -> 2026-12-15 (première date écrite en toutes lettres du PDF)."""
    m = re.search(r"\b(\d{1,2}) (" + "|".join(MONTHS) + r") (\d{4})\b", " ".join(re.findall(r"[a-z]+|\d+", _plain(text))))
    if not m:
        return None
    try:
        return datetime(int(m.group(3)), MONTHS.index(m.group(2)) + 1, int(m.group(1))).date().isoformat()
    except ValueError:
        return None


def _plain(text: str) -> str:
    import unicodedata
    return unicodedata.normalize("NFD", text or "").encode("ascii", "ignore").decode().lower()


def parse_schedule_pdf(data: bytes, day: str) -> list[dict]:
    """Ordre de jeu publié seulement en PDF (« Programme du Mardi 15 Décembre 2026 »): une colonne par court
    (« COURT 1 »…), une ligne par horaire (« 17H » à gauche, au milieu de sa case). Dans chaque case: l'équipe A
    (deux joueurs, « NOM PRÉNOM »), le tableau au milieu (« Q Seniors »), puis l'équipe B, ou deux lignes « NOM / NOM »
    quand l'adversaire est le gagnant d'un match pas encore joué (winner_of). La date est celle écrite dans le PDF
    (le jour demandé sinon): après un report, le site peut ranger le programme sous un autre jour."""
    import io
    import pdfplumber
    out = []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            words = page.extract_words(keep_blank_chars=True, x_tolerance=1.5)
            date = _pdf_date(page.extract_text() or "") or day
            courts = sorted(((w["x0"] + w["x1"]) / 2, w, re.match(r"(?i)^\s*court\s*(\d+)\s*$", w["text"]).group(1))
                            for w in words if re.match(r"(?i)^\s*court\s*(\d+)\s*$", w["text"]))
            if not courts:
                continue
            head = max(w["bottom"] for _, w, _ in courts)
            left = min(w["x0"] for _, w, _ in courts) - 20
            hours = sorted(((w["top"] + w["bottom"]) / 2, re.match(r"(?i)^\s*(\d{1,2})\s*[h:]\s*(\d{2})?\s*$", w["text"]))
                           for w in words if w["top"] > head and w["x1"] < left
                           and re.match(r"(?i)^\s*(\d{1,2})\s*[h:]\s*(\d{2})?\s*$", w["text"]))
            if not hours:
                continue
            cuts = [(a[0] + b[0]) / 2 for a, b in zip(courts, courts[1:])]
            col_lo = [left] + cuts
            col_hi = cuts + [page.width]
            for k, (mid, m) in enumerate(hours):
                lo = (hours[k - 1][0] + mid) / 2 if k else head
                hi = (hours[k + 1][0] + mid) / 2 if k + 1 < len(hours) else mid + (mid - lo)
                time = f"{int(m.group(1)):02d}:{m.group(2) or '00'}"
                for i, (_, _, no) in enumerate(courts):
                    cell = [w for w in words if lo <= (w["top"] + w["bottom"]) / 2 < hi and col_lo[i] <= (w["x0"] + w["x1"]) / 2 < col_hi[i]]
                    lines: list[tuple[float, str]] = []
                    for w in sorted(cell, key=lambda w: (w["top"], w["x0"])):
                        y = (w["top"] + w["bottom"]) / 2
                        if lines and abs(lines[-1][0] - y) < 3:
                            lines[-1] = (lines[-1][0], lines[-1][1] + " " + w["text"].strip())
                        else:
                            lines.append((y, w["text"].strip()))
                    lines = [(y, " ".join(t.split())) for y, t in lines if t.strip()]
                    if len(lines) < 3:
                        continue
                    # le tableau est la ligne du milieu de la case (au niveau de l'horaire)
                    c = min(range(len(lines)), key=lambda j: abs(lines[j][0] - mid))
                    a, b = [t for _, t in lines[:c]][-2:], [t for _, t in lines[c + 1:]][:2]
                    match = {"date": date, "time": time, "court": f"Court {no}", "label": lines[c][1], "a": a, "b": b}
                    if b and all("/" in t for t in b):  # adversaire: gagnant de « A / B » contre « C / D »
                        match["b"], match["winner_of"] = [], [[x.strip() for x in t.split("/") if x.strip()] for t in b]
                    if a and all("/" in t for t in a):
                        match["a"] = []
                    out.append(match)
    return out


def _match_key(m: dict) -> tuple:
    """Même match (même heure, même court, mêmes joueurs), quel que soit le jour où le site l'a rangé."""
    names = frozenset(_ws(n) for n in (m.get("a") or []) + (m.get("b") or []))
    return m["time"], _court_no(m["court"]), names


def _pdf_link(tirage: str) -> str | None:
    found = re.search(r'href="(https?://[^"]+\.pdf)"', tirage or "")
    return html.unescape(found.group(1)) if found else None


# --- Résultats (« Affichage Résultats » de l'ordre de jeu) ------------------------------------------------

def _score(cell: str) -> int | None:
    t = _text(cell)
    return int(t) if t.isdigit() else None


def parse_results(tirage: str, day: str) -> list[dict]:
    """Matchs d'un jour en « Affichage Résultats » (une table w-100 par match): tableau et tour, les deux équipes
    (« NOM Prénom »), vainqueur (classe winner), jeux de chaque set, et état: termine (« Terminé », ou un vainqueur:
    forfait sans score), en_cours (« En cours », lien LIVE), a_venir (seulement l'heure). Un match resté « En cours »
    alors qu'une équipe a gagné deux sets est terminé (le site oublie parfois de le clore)."""
    out = []
    for block in (tirage or "").split('<table class="w-100"')[1:]:
        block = block[:block.find("</table>")] if "</table>" in block else block
        rows = re.split(r"<tr\b", block)[1:]
        teams = [r for r in rows if 'class="team"' in r]
        if len(teams) < 2:
            continue
        cat = re.search(r'class="court-name"[^>]*>(.*?)</span>', block, re.S)
        rnd = re.search(r'class="round-name[^"]*"[^>]*>.*?<div>(.*?)</div>', block, re.S)
        sides, sets = [], []
        for r in teams[:2]:
            names = [_text(" ".join(re.findall(r"<span[^>]*>(.*?)</span>", d, re.S)))
                     for d in re.findall(r'<div class="ms-2[^"]*line-thin[^"]*"[^>]*>(.*?)</div>', r, re.S)]
            sides.append({"names": [n for n in names if n], "winner": bool(re.search(r'class="ms-2 winner', r)),
                          "games": [_score(c) for c in re.findall(r'<td class="set[^"]*"[^>]*>(.*?)</td>', r, re.S)]})
        a, b = sides
        pairs = [[x, y] for x, y in zip(a["games"], b["games"]) if x is not None and y is not None]
        summary = _text(block[block.find('class="summary"'):]) if 'class="summary"' in block else ""
        winner = "a" if a["winner"] else "b" if b["winner"] else None
        won = [sum(1 for x, y in pairs if x > y), sum(1 for x, y in pairs if y > x)]
        if winner is None and "en cours" in summary.lower() and max(won) >= 2:
            winner = "a" if won[0] > won[1] else "b"
        status = "termine" if winner or "termin" in summary.lower() else "en_cours" if "en cours" in summary.lower() else "a_venir"
        when = re.search(r"\b(\d{1,2}):(\d{2})\b(?!:)", summary) if status == "a_venir" else None
        court = re.search(r"COURT\s*(\d+)", summary, re.I)
        live = re.search(r'href="([^"]*/score/match/\d+)"', block)
        out.append({"date": day, "label": _text(cat.group(1)) if cat else "", "round": _text(rnd.group(1)) if rnd else "",
                    "a": a["names"], "b": b["names"], "winner": winner, "sets": pairs, "status": status,
                    "time": f"{int(when.group(1)):02d}:{when.group(2)}" if when else None,
                    "court": f"Court {court.group(1)}" if court else "", "live_url": html.unescape(live.group(1)) if live and status == "en_cours" else None})
    return out


RESULTS_TTL = timedelta(minutes=30)  # résultats d'un joueur relus au plus toutes les 30 min…
LIVE_TTL = timedelta(minutes=3)  # … toutes les 3 min pendant son match (ou juste après l'heure prévue)


def player_results(db: Session, t: dict, licence: str, days: list[str]) -> list[dict]:
    """Matchs d'un licencié dans un tournoi (« Affichage Résultats » filtré par sa licence, un petit appel par jour),
    du premier jour du tournoi à aujourd'hui. Jours passés lus une fois tous leurs matchs terminés."""
    key = _key("ftt_r_", f"{t['slug']}_{licence}")
    data = _load(db, key) or {"days": {}}
    day, now_ = today(), datetime.now(timezone.utc)
    changed = False
    for d in [d for d in days if d <= day]:
        got = data["days"].get(d)
        if got is not None and d < day and got.get("done"):
            continue
        matches = (got or {}).get("items") or []
        hot = any(m["status"] == "en_cours" or (m["status"] == "a_venir" and m.get("time") and f"{d}T{m['time']}" <= now().strftime("%Y-%m-%dT%H:%M")) for m in matches)
        if got is not None and _fresh({"at": got.get("at")}, LIVE_TTL if hot else RESULTS_TTL):
            continue
        raw = post(f"/tournoi/order-of-play-date/{t['slug']}/{d}", {"court": "", "categorie": "", "player_licence": licence, "affichage": "resultat"})
        try:
            res = json.loads(raw) if raw else None
        except ValueError:
            res = None
        if res is None or res.get("error"):
            continue  # site muet: on garde ce qu'on avait
        items = parse_results(res.get("tirage") or "", d)
        data["days"][d] = {"at": now_.isoformat(), "items": items, "done": all(m["status"] == "termine" for m in items)}
        changed = True
    if changed:
        _save(db, key, data)
    return [m for d in sorted(data["days"]) for m in data["days"][d]["items"]]


# --- Tableaux (tirages) publiés en PDF: équipes de chaque tableau et premier adversaire ----------------------

def parse_draw_pdf(data: bytes) -> list[dict]:
    """Tableaux d'un PDF de la fédération: une page par tableau (« Tableau de Qualification (Partie Haut) », « P500
    Hommes »…). Chaque ligne numérotée (colonne « St ») est une équipe de deux joueurs (NOM Prénom), ou BYE (exempt).
    Rend [{stage, category, teams: [[nom1, nom2] | None (BYE)]}], les parties haut et bas réunies."""
    import io
    import pdfplumber
    draws: dict[tuple, dict] = {}
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            words = page.extract_words(keep_blank_chars=True, x_tolerance=1.5)
            lines = (page.extract_text() or "").split("\n")
            if len(lines) < 2 or not lines[0].lower().startswith("tableau"):
                continue
            stage = "Qualifications" if "qualif" in lines[0].lower() else "Tableau final"
            cat = _draw_category(lines[1])
            if not cat:
                continue
            head = next((w for w in words if w["text"] == "Nom"), None)
            club = next((w for w in words if w["text"] == "Club"), None)
            if not head or not club:
                continue
            x_lo, x_hi, top0 = head["x0"] - 2, club["x0"] - 1, head["top"] + 5
            # numéros de ligne (colonne St, à gauche du nom)
            rows = sorted(((int(w["text"]), w["top"]) for w in words if w["x0"] < head["x0"] - 30 and w["top"] > top0
                           and w["text"].isdigit()), key=lambda r: r[1])
            names = [w for w in words if x_lo <= w["x0"] < x_hi and w["top"] > top0]
            key = (stage, cat)
            d = draws.setdefault(key, {"stage": stage, "category": cat, "rows": {}})
            for i, (n, top) in enumerate(rows):
                bottom = rows[i + 1][1] - 1 if i + 1 < len(rows) else top + 14
                mine = sorted((w for w in names if top - 3 <= w["top"] < bottom), key=lambda w: (round(w["top"]), w["x0"]))
                people: list[str] = []
                for t in sorted({round(w["top"]) for w in mine}):
                    people.append(" ".join(w["text"] for w in mine if round(w["top"]) == t).strip())
                people = [x for x in people if x][:2]
                d["rows"][n] = None if not people or all(x.upper() == "BYE" for x in people) else people
    out = []
    for d in draws.values():
        size = max(d["rows"]) if d["rows"] else 0
        out.append({"stage": d["stage"], "category": d["category"], "teams": [d["rows"].get(i) for i in range(1, size + 1)]})
    return out


def _draw_category(line: str) -> str | None:
    """« P500 Hommes » -> P500, « P100 Femmes » -> P100F, « P250 Mixtes » -> P250 Mixte."""
    m = re.match(r"\s*P\s*(\d+)\s*(\w*)", line or "")
    if not m:
        return None
    w = m.group(2).lower()
    return f"P{m.group(1)}" + ("F" if w.startswith(("fem", "dam")) else " Mixte" if w.startswith("mix") else "")


def draw_opponent(teams: list, index: int) -> dict:
    """Premier adversaire de l'équipe n° index, exemptions (BYE) comprises: une équipe, ou « vainqueur de A / B »
    (match pas encore joué). Les résultats ne sont pas lus: le tour du premier vrai match."""
    slots: list = list(teams)
    pos, rnd = index, 1
    while len(slots) > 1:
        other = slots[pos ^ 1] if (pos ^ 1) < len(slots) else None
        if other is not None:
            if isinstance(other, tuple):  # vainqueur d'un match à venir
                return {"round": rnd, "winner_of": [list(other[0]), list(other[1])]}
            return {"round": rnd, "team": list(other)}
        nxt = []
        for i in range(0, len(slots), 2):
            a, b = slots[i], slots[i + 1] if i + 1 < len(slots) else None
            nxt.append(a if b is None else b if a is None else (a, b))
        slots, pos, rnd = nxt, pos // 2, rnd + 1
    return {"round": rnd}


def _key(prefix: str, slug: str) -> str:
    if len(prefix + slug) <= 60:
        return prefix + slug
    import hashlib
    return prefix + hashlib.sha1(slug.encode()).hexdigest()[:24]


def followed(db: Session) -> list[dict]:
    """Tournois en cours ou qui commencent dans les 3 jours (sans doublon), par date de début."""
    tournaments(db)
    cached = _load(db, "ftt_tournaments") or {}
    day = today()
    soon = (datetime.fromisoformat(day) + timedelta(days=SOON_DAYS)).date().isoformat()
    seen, out = set(), []
    for t in (cached.get("ongoing") or []) + (cached.get("items") or []):
        if t.get("slug") and t["slug"] not in seen and t["start"] <= soon and t["end"] >= day:
            seen.add(t["slug"])
            out.append(t)
    return sorted(out, key=lambda t: (t["start"], t["name"]))


def fetch_draws(slug: str, known: str | None) -> tuple[str, list[dict]] | None:
    """PDF des tableaux du tournoi (lien dans un onglet de /tournoi/<slug>/tableaux), lu s'il a changé. None: rien de
    nouveau (ou site muet)."""
    page = fetch(f"/tournoi/{slug}/tableaux")
    tabs = re.findall(r'data-action="([^"]*/tableau/\d+)"', page or "")
    if not tabs:
        return None
    raw = ajax(tabs[0].replace(BASE, "", 1) if tabs[0].startswith(BASE) else tabs[0])
    try:
        html_part = json.loads(raw).get("tirage") or "" if raw else ""
    except ValueError:
        return None
    pdf = re.search(r'href="(https?://[^"]+\.pdf)"', html_part)
    if not pdf or pdf.group(1) == known:
        return None
    content = fetch_pdf(pdf.group(1))
    if not content:
        return None
    try:
        return pdf.group(1), parse_draw_pdf(content)
    except Exception:
        log.exception("Tableaux FTT illisibles (%s)", slug)
        return None


def fetch_pdf(url: str) -> bytes | None:
    """PDF des tableaux (site de la fédération seulement, 15 Mo au plus). Remplacée dans les tests."""
    if not url.startswith(BASE + "/"):
        return None
    import httpx
    try:
        r = httpx.get(url, headers=HEADERS, timeout=30, follow_redirects=True)
        if r.status_code == 200 and r.content.startswith(b"%PDF") and len(r.content) <= 15_000_000:
            return r.content
    except Exception as e:
        log.warning("PDF des tableaux injoignable (%s): %s", url, e)
    return None


def tournament_data(db: Session, t: dict) -> dict:
    """Équipes inscrites (6 h) et ordre de jeu des prochains jours (2 h) d'un tournoi, gardés en base. Site muet:
    l'ancien contenu reste, nouvel essai après le délai (jamais de lectures en rafale)."""
    slug, key = t["slug"], _key("ftt_t_", t["slug"])
    data = _load(db, key) or {}
    stamp = datetime.now(timezone.utc).isoformat()
    changed = False
    if not _fresh({"at": data.get("teams_at")}, TEAMS_TTL):
        page = fetch(f"/tournoi/{slug}/players")
        if page is not None:
            cats = parse_categories(page)
            teams = parse_teams(page[page.find('id="liste-joueurs"'):] if 'id="liste-joueurs"' in page else "", cats[0][0] if cats else "")
            for label, url in cats[1:]:
                raw = ajax(url.replace(BASE, "", 1) if url.startswith(BASE) else url)
                try:
                    teams += parse_teams(json.loads(raw).get("players") or "", label) if raw else []
                except (ValueError, AttributeError):
                    continue
            data["teams"] = teams
        draws = fetch_draws(slug, data.get("draws_pdf"))
        if draws is not None:
            data["draws_pdf"], data["draws"] = draws
        oop = fetch(f"/tournoi/{slug}/order-of-play")
        if oop is not None:
            data["days"] = parse_days(oop)
        data["teams_at"], changed = stamp, True
    if not _fresh({"at": data.get("at")}, SCHEDULE_TTL):
        day = today()
        last = (datetime.fromisoformat(day) + timedelta(days=SCHEDULE_DAYS - 1)).date().isoformat()
        old = [m for m in data.get("matches") or [] if m["date"] >= day]
        matches, from_pdf = [], []
        for d in [d for d in data.get("days") or [] if day <= d <= last]:
            raw = post(f"/tournoi/order-of-play-date/{slug}/{d}", {"court": "", "categorie": "", "player_licence": "", "affichage": "tableau"})
            try:
                res = json.loads(raw) if raw else None
            except ValueError:
                res = None
            if res is None:
                matches += [m for m in old if m["date"] == d]  # jour illisible: on garde ce qu'on avait
            elif not res.get("error") and res.get("tirage"):
                found = parse_schedule(res["tirage"], d)
                link = None if found else _pdf_link(res["tirage"])
                if link:  # programme publié seulement en PDF (« Order of Play au format PDF »)
                    content = fetch_pdf(link)
                    try:
                        from_pdf += parse_schedule_pdf(content, d) if content else []
                    except Exception:
                        log.exception("Ordre de jeu FTT illisible (%s)", link)
                matches += found
        if from_pdf:  # le PDF fait foi: un match rangé par le site sous un autre jour (report) n'est gardé qu'une fois
            keys = {_match_key(m) for m in from_pdf}
            matches = [m for m in matches if _match_key(m) not in keys] + from_pdf
        data["matches"], data["at"], changed = matches, stamp, True
    if changed:
        _save(db, key, data)
    return data


def _me_in(side: list[str], mine: set, partners: set) -> bool:
    names = [_ws(n) for n in side]
    if not any(n in mine for n in names):
        return False
    others = [n for n in names if n not in mine]
    return not partners or not others or any(n in partners for n in others)  # partenaire connu: c'est bien son équipe


RESULT_DAYS = 2  # dernier résultat montré 2 jours


def next_match(db: Session, licence: str | None, names: list[str]) -> dict | None:
    return player_status(db, licence, names)["next_match"]


def player_status(db: Session, licence: str | None, names: list[str]) -> dict:
    """Prochain match du joueur (licence et/ou noms; le site écrit « NOM Prénom »: on compare les mots, sans accents
    ni ordre) dans les tournois en cours ou imminents, et son dernier résultat. Inscrit sans match programmé: date
    None. Un match terminé n'est plus « le prochain »; perdu (éliminé) et rien d'autre de programmé: plus de carte
    « Horaire à venir » pour ce tournoi, seulement le résultat. Match en cours: score en direct (live)."""
    base = {_ws(n) for n in names if len(_ws(n)) >= 2}
    if not licence and not base:
        return {"next_match": None, "last_result": None}
    cutoff = now() - PLAYED_AFTER
    from .common import TUNIS
    best, registered, last = None, None, None
    for t in followed(db):
        data = tournament_data(db, t)
        teams = data.get("teams") or []
        mine = [tm for tm in teams if licence and any(p["licence"] == licence for p in tm["players"])]
        if not mine:
            mine = [tm for tm in teams if any(_ws(p["name"]) in base for p in tm["players"])]
        me_sets = set(base)
        partners = set()
        lic = licence
        for tm in mine:
            for p in tm["players"]:
                if (licence and p["licence"] == licence) or _ws(p["name"]) in base:
                    me_sets.add(_ws(p["name"]))
                    lic = lic or p["licence"]
                else:
                    partners.add(_ws(p["name"]))
        known = {_ws(p["name"]): p["name"] for tm in mine for p in tm["players"]}  # « Prénom Nom » des inscriptions
        info = {"tournament": t["name"], "slug": t["slug"], "url": t["url"], "club": t.get("club", "")}
        side = lambda m: "a" if _me_in(m["a"], me_sets, partners) else "b" if _me_in(m["b"], me_sets, partners) else None  # noqa: E731
        # résultats du joueur (licence connue: il est inscrit à ce tournoi)
        results = [r for r in (player_results(db, t, lic, data.get("days") or []) if lic and mine else []) if side(r)]
        finished = [r for r in results if r["status"] == "termine"]
        done_by_day: dict[str, int] = {}
        for r in finished:
            done_by_day[r["date"]] = done_by_day.get(r["date"], 0) + 1
        live = next((r for r in results if r["status"] == "en_cours"), None)
        lost = bool(finished) and finished[-1]["winner"] not in (None, side(finished[-1]))
        if finished:
            r = finished[-1]
            me = side(r)
            if datetime.fromisoformat(r["date"]).date() >= (datetime.fromisoformat(today()) - timedelta(days=RESULT_DAYS)).date() \
                    and (last is None or r["date"] >= last["date"]):
                mine_side, other = (r["a"], r["b"]) if me == "a" else (r["b"], r["a"])
                last = {**info, "date": r["date"], "label": r["label"], "round": r["round"],
                        "partner": next((known.get(_ws(n), pretty(n)) for n in mine_side if _ws(n) not in me_sets), ""),
                        "opponents": [pretty(n) for n in other], "won": r["winner"] == me,
                        "walkover": not r["sets"], "sets": [x if me == "a" else x[::-1] for x in r["sets"]]}
        # matchs programmés: les premiers du jour sont ceux déjà joués (autant que de matchs terminés ce jour-là)
        scheduled: dict[str, list] = {}
        for m in sorted(data.get("matches") or [], key=lambda m: (m["date"], m["time"])):
            for mine_side, other in ((m["a"], m["b"]), (m["b"], m["a"])):
                if _me_in(mine_side, me_sets, partners):
                    scheduled.setdefault(m["date"], []).append((m, mine_side, other))
                    break
        for d, items in scheduled.items():
            for m, mine_side, other in items[done_by_day.get(d, 0):]:
                start = datetime.fromisoformat(f"{m['date']}T{m['time']}").replace(tzinfo=TUNIS)
                if start < cutoff and not (live and live["date"] == m["date"]):
                    continue
                if lost and live is None:
                    continue  # éliminé: l'ordre de jeu peut encore le montrer
                if best is None or (m["date"], m["time"]) < (best["date"], best["time"]):
                    best = {**info, "date": m["date"], "time": m["time"], "court": m["court"], "label": m["label"],
                            "partner": next((known.get(_ws(n), pretty(n)) for n in mine_side if _ws(n) not in me_sets), ""),
                            "opponents": [pretty(n) for n in other]}
                    if m.get("winner_of") and mine_side is m["a"]:  # adversaire pas encore connu (PDF)
                        best["winner_of"] = [[pretty(n) for n in x] for x in m["winner_of"]]
                    if live and live["date"] == m["date"]:
                        me = side(live)
                        best["live"] = {"sets": [x if me == "a" else x[::-1] for x in live["sets"]], "url": live.get("live_url")}
                        best["opponents"] = [pretty(n) for n in (live["b"] if me == "a" else live["a"])] or best["opponents"]
                break
        if lost or live:
            continue  # éliminé (pas de « Horaire à venir »), ou déjà en jeu
        if registered is None:  # dans un tableau publié (PDF): son premier adversaire
            for d in data.get("draws") or []:
                i = next((k for k, tm in enumerate(d["teams"]) if tm and _me_in(tm, me_sets, partners)), None)
                if i is None:
                    continue
                tm, opp = d["teams"][i], draw_opponent(d["teams"], i)
                vs = opp.get("team") or []
                registered = {**info, "date": None, "time": None, "court": None, "label": f"{d['category']} · {d['stage']}",
                              "partner": next((pretty(n) for n in tm if _ws(n) not in me_sets), ""),
                              "opponents": [pretty(n) for n in vs],
                              "winner_of": [[pretty(n) for n in x] for x in opp.get("winner_of") or []],
                              "bye": opp.get("round", 1) > 1}
                break
        if mine and registered is None and not finished:
            tm = mine[0]
            registered = {**info, "date": None, "time": None, "court": None, "label": tm["category"], "opponents": [],
                          "partner": next((p["name"] for p in tm["players"] if _ws(p["name"]) not in me_sets), "")}
        elif mine and registered is None:  # a gagné son dernier match, le suivant n'est pas encore programmé
            r = finished[-1]
            registered = {**info, "date": None, "time": None, "court": None, "label": " · ".join(x for x in (r["label"], r["round"]) if x),
                          "opponents": [], "partner": last["partner"] if last else ""}
    return {"next_match": best or registered, "last_result": last}


def _court_no(court: str) -> str:
    m = re.search(r"\d+", court or "")
    return m.group(0) if m else (court or "")


def match_text(m: dict) -> str:
    """« Votre prochain match : <tournoi>, samedi 29 novembre à 17h, court 2, avec X contre Y et Z »."""
    from .common import TUNIS, quand
    start = datetime.fromisoformat(f"{m['date']}T{m['time']}").replace(tzinfo=TUNIS)
    txt = f"Votre prochain match : {m['tournament']}, {quand(start)}, court {_court_no(m['court'])}"
    if m.get("partner"):
        txt += f", avec {m['partner']}"
    if m.get("opponents"):
        txt += " contre " + " et ".join(m["opponents"])
    return txt + (f" ({m['label']})" if m.get("label") else "") + "."


def notify_match(db: Session, account: Player, m: dict | None) -> bool:
    """Nouveau prochain match (ou nouvel horaire): le joueur est prévenu une fois (appli, téléphone, e-mail)."""
    if not m or not m.get("date"):
        return False
    key = f"ftt_nm_{account.id}"
    sig = "|".join(str(m.get(k)) for k in ("slug", "date", "time", "court"))
    seen = _load(db, key)
    if seen and seen.get("sig") == sig:
        return False
    _save(db, key, {"sig": sig})
    from ..notify import letter
    from .booking import notify
    text = match_text(m)
    notify(db, [account], f"Prochain match : {m['tournament']}"[:160],
           lambda x: letter(x.name, text, "Bon match ! Toutes les infos du tournoi sur fttlp.com."), "ftt")
    db.commit()
    return True


def notify_coaches(db: Session, account: Player, m: dict | None) -> int:
    """Chaque coach du joueur (une fiche chez lui) est prévenu une fois d'un nouveau match programmé (ou d'un nouvel
    horaire): e-mail et téléphone. Retourne le nombre de coachs prévenus."""
    if not m or not m.get("date"):
        return 0
    from .accounts import linked
    from .booking import notify_coach
    sig = "|".join(str(m.get(k)) for k in ("slug", "date", "time", "court"))
    sent = 0
    for coach_id in sorted({p.coach_id for p in linked(db, account) if p.coach_id}):
        key = f"ftt_cm_{coach_id}_{account.id}"
        seen = _load(db, key)
        if seen and seen.get("sig") == sig:
            continue
        _save(db, key, {"sig": sig})
        text = match_text(m).replace("Votre prochain match", f"Prochain match de {account.name}", 1)
        notify_coach(db, coach_id, f"Match FTT de {account.name}"[:160], text, "Tous les matchs de vos joueurs : accueil › Matchs de mes joueurs.")
        sent += 1
    return sent


def players_matches(db: Session, coach_id: int) -> list[dict]:
    """Matchs FTT des joueurs du coach (comptes avec une fiche chez lui): prochain match (ou en cours) et dernier
    résultat, pour la liste « Matchs de mes joueurs ». Seulement ceux qui ont quelque chose à montrer."""
    if not followed(db):
        return []
    from .accounts import account_of
    seen, out = set(), []
    rows = db.scalars(select(Player).where(Player.coach_id == coach_id)).all()
    for p in rows:
        acc = account_of(db, p)
        if acc.id in seen or not acc.password_hash:
            continue
        seen.add(acc.id)
        licence, names = identity(db, acc)
        try:
            st = player_status(db, licence, names)
        except Exception:
            log.exception("Matchs FTT: échec pour le joueur %s", p.id)
            continue
        if st["next_match"] or st["last_result"]:
            out.append({"player_id": p.id, "name": p.name, "category": p.category, **st})
    key = lambda x: (x["next_match"] is None, (x["next_match"] or {}).get("date") or "9", (x["next_match"] or {}).get("time") or "", x["name"])  # noqa: E731
    return sorted(out, key=key)


def identity(db: Session, acc: Player, ranking_item: dict | None = None) -> tuple[str | None, list[str]]:
    """Licence et noms d'un compte pour le retrouver sur le site: son nom dans l'appli, et celui du classement."""
    names = [acc.name]
    item = ranking_item
    if item is None and acc.ftt_licence:
        cached = _load(db, (f"ftt_rank_{acc.ftt_licence}" if acc.gender != "F" else f"ftt_rank_F_{acc.ftt_licence}")[:60])
        item = cached.get("item") if cached else None
    if item and item.get("name"):
        names.append(item["name"])
    return acc.ftt_licence, names


def check_matches(db: Session) -> int:
    """Passage de la tâche de fond: prochain match de chaque compte joueur, s'il y a un tournoi en cours ou imminent.
    Retourne le nombre de joueurs prévenus."""
    if not followed(db):
        return 0
    sent = 0
    for acc in db.scalars(select(Player).where(Player.password_hash.is_not(None), Player.account_id.is_(None))).all():
        licence, names = identity(db, acc)
        try:
            m = next_match(db, licence, names)
            sent += notify_match(db, acc, m)
            notify_coaches(db, acc, m)
        except Exception:
            log.exception("Prochain match FTT: échec pour le compte %s", acc.id)
    return sent


def run_matches() -> int:
    from ..db import SessionLocal
    with SessionLocal() as db:
        return check_matches(db)


# --- Évolution du classement (comme un cours de bourse) ------------------

def trend(db: Session, item: dict | None) -> dict | None:
    """Rang précédent d'une licence: gardé à chaque changement de rang. change > 0 = places gagnées."""
    if not item or not item.get("licence") or item.get("rank") is None:
        return None
    key = f"ftt_hist_{item['licence']}"[:60]
    hist = _load(db, key) or {}
    if hist.get("rank") != item["rank"]:
        hist = {"rank": item["rank"], "prev": hist.get("rank")}
        _save(db, key, hist)
    prev = hist.get("prev")
    return {"prev_rank": prev, "change": (prev - item["rank"]) if prev is not None else 0}


# --- Coach: sa licence (il joue souvent lui aussi) ------------------------

def coach_licence(db: Session, coach_id: int) -> str | None:
    return (_load(db, f"ftt_coach_{coach_id}") or {}).get("licence")


def set_coach_licence(db: Session, coach_id: int, licence: str | None) -> None:
    _save(db, f"ftt_coach_{coach_id}", {"licence": licence})
