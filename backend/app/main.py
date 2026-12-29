import asyncio
import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError

from .errors import validation_handler
from sqlalchemy import inspect, select, text

from .db import Base, SessionLocal, engine
from .constants import TIERS
from .routers import admin, auth, replace, booking, clubs, dashboard, exercises, me, payments, players, profile, promotions, reminders, sessions, timeoff
from .routers import account, americano, coach_events, community, events, google, public_book, ftt
from .routers import agenda, flyers, session_link, voice
from .routers import finance as finance_router  # onglet Finance (le module services.finance garde son nom)
from .notify import Notifier
from .services import booking as booking_svc
from .services import courts, finance, ftt as ftt_svc, planner, session_reminders
from .models import Coach, Player
from .sms import get_sms_provider

# Journal de l'application (e-mails non envoyés sans SMTP, envois ratés…) visible dans la sortie du serveur.
# Niveau réglable par LOG_LEVEL (INFO par défaut); sans handler, Python ne montrait que les avertissements.
if not logging.getLogger().handlers:
    logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO").upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s")

Base.metadata.create_all(engine)

# Petites migrations pour une base déjà en service: create_all n'ajoute pas les colonnes aux tables existantes.
# Vidéos de présentation hébergées sur le site (nouvelle version sous-titrée…): posées une fois, sans remplacer une
# vidéo choisie par le coach lui-même (seulement vide, ou une ancienne version posée ici)
VIDEOS = [("video_hatem_v2", {"hatem", "zarrouk"}, "/videos/hatem-zarrouk-v2.mp4", {"/videos/hatem-zarrouk.mp4"}),
          ("video_omar_v1", {"omar", "mansour"}, "/videos/omar-ben-mansour.mp4", set()),
          # remise une fois: effacée par les Réglages, qui refusaient les vidéos hébergées sur le site (corrigé)
          ("video_hatem_v3", {"hatem", "zarrouk"}, "/videos/hatem-zarrouk-v2.mp4", {"/videos/hatem-zarrouk.mp4"})]


# Photos de profil (image de leur vidéo, recadrée en carré): posées une fois, sans remplacer une photo déjà choisie
PHOTOS = [("photo_hatem_v1", {"hatem", "zarrouk"}, "hatem-zarrouk.jpg"),
          ("photo_omar_v1", {"omar", "mansour"}, "omar-ben-mansour.jpg")]


def seed_photos(db) -> None:
    import base64
    from .models import AppSetting
    for key, who, name in PHOTOS:
        try:
            if not db.get(AppSetting, key):
                with open(os.path.join(os.path.dirname(__file__), "assets", name), "rb") as fh:
                    data = "data:image/jpeg;base64," + base64.b64encode(fh.read()).decode()
                for c in db.scalars(select(Coach)):
                    if who <= set((c.name or "").lower().split()) and not c.photo:
                        c.photo = data
                db.add(AppSetting(key=key, value="1"))
                db.commit()
        except Exception:
            db.rollback()


def seed_videos(db) -> None:
    from .models import AppSetting
    for key, who, path, old in VIDEOS:
        try:
            if not db.get(AppSetting, key):
                for c in db.scalars(select(Coach)):
                    if who <= set((c.name or "").lower().split()) and (not c.video_url or c.video_url in old):
                        c.video_url = path
                db.add(AppSetting(key=key, value="1"))
                db.commit()
        except Exception:
            db.rollback()


NEW_COLUMNS = [
    ("clubs", "status", "VARCHAR(12)"),
    ("americanos", "kind", "VARCHAR(10) DEFAULT 'americano'"), ("americanos", "price_millimes", "INTEGER DEFAULT 0"),
    ("americanos", "court_cost_millimes", "INTEGER DEFAULT 0"), ("americano_entries", "paid", "BOOLEAN DEFAULT 0"),
    ("players", "access", "VARCHAR(10)"), ("players", "access_coaches", "TEXT DEFAULT ''"), ("players", "access_clubs", "TEXT DEFAULT ''"),
    ("players", "calendar_token", "VARCHAR(40)"), ("coaches", "calendar_token", "VARCHAR(40)"),
    *[(t, c, d) for t in ("players", "coaches") for c, d in (("gcal_refresh", "TEXT"), ("gcal_calendar", "VARCHAR(255)"),
                                                            ("gcal_email", "VARCHAR(255)"), ("gcal_synced_at", "DATETIME"))],
    ("bookings", "cancelled_at", "DATETIME"), ("bookings", "group_id", "INTEGER"), ("bookings", "group_token", "VARCHAR(24)"),
    ("coaches", "avoid_gaps", "BOOLEAN DEFAULT 1"), ("coaches", "price_grid", "TEXT"), ("coaches", "booking_horizon_days", "INTEGER DEFAULT 14"),
    ("players", "contact_channel", "VARCHAR(10)"), ("sessions", "plan", "TEXT"), ("players", "account_id", "INTEGER"),
    ("coaches", "bio", "TEXT DEFAULT ''"), ("coaches", "specialties", "VARCHAR(255) DEFAULT ''"),
    ("coaches", "duration_duo", "INTEGER"), ("coaches", "duration_groupe", "INTEGER"), ("bookings", "accepted_kinds", "VARCHAR(40) DEFAULT ''"),
    ("bookings", "price_millimes", "INTEGER DEFAULT 0"), ("clubs", "active", "BOOLEAN DEFAULT 1"),
    ("attendances", "accepted_kinds", "VARCHAR(40) DEFAULT ''"), ("bookings", "discount_pct", "INTEGER DEFAULT 0"),
    ("court_bookings", "series_id", "VARCHAR(36)"), ("coaches", "booking_mode", "VARCHAR(16) DEFAULT 'terrains'"),
    ("credit_tx", "session_id", "INTEGER"), ("clubs", "removed", "BOOLEAN DEFAULT 0"), ("bookings", "replace_token", "VARCHAR(40)"), ("players", "signup_status", "VARCHAR(12)"), ("players", "invited_category", "VARCHAR(6)"), ("players", "signup_at", "TIMESTAMP"),
    ("players", "email_verified_at", "TIMESTAMP"), ("players", "email_token", "VARCHAR(48)"), ("players", "email_token_sent_at", "TIMESTAMP"),
    ("coaches", "phone", "VARCHAR(20) DEFAULT ''"), ("coaches", "is_admin", "BOOLEAN DEFAULT 0"), ("coaches", "signup_status", "VARCHAR(12)"),
    ("coaches", "signup_at", "TIMESTAMP"), ("coaches", "email_verified_at", "TIMESTAMP"), ("coaches", "email_token", "VARCHAR(48)"),
    ("coaches", "email_token_sent_at", "TIMESTAMP"),
    ("happy_hours", "discount_millimes", "INTEGER DEFAULT 0"), ("promotions", "discount_millimes", "INTEGER DEFAULT 0"),
    ("bookings", "discount_millimes", "INTEGER DEFAULT 0"), ("skill_ratings", "value", "INTEGER"), ("coaches", "criteria", "TEXT"), ("players", "criteria", "TEXT"),
    ("coaches", "hourly_prices", "BOOLEAN DEFAULT 0"), ("attendances", "refunded", "BOOLEAN DEFAULT 0"),
    ("player_events", "court_reserved", "BOOLEAN DEFAULT 0"), ("players", "fav_coaches", "VARCHAR(120) DEFAULT ''"),
    ("players", "fav_clubs", "TEXT DEFAULT ''"), ("bookings", "accepted_opts", "VARCHAR(120) DEFAULT ''"),
    ("attendances", "accepted_opts", "VARCHAR(120) DEFAULT ''"), ("coaches", "join_token", "VARCHAR(32)"), ("players", "open_signup", "BOOLEAN DEFAULT 0"),
    ("bookings", "proposed_start", "TIMESTAMP"), ("bookings", "proposed_minutes", "INTEGER"),
    ("coaches", "vip_price_grid", "TEXT"), ("players", "vip", "BOOLEAN DEFAULT 0"), ("attendances", "price_millimes", "INTEGER"),
    ("coaches", "terms_accepted_at", "TIMESTAMP"), ("players", "terms_accepted_at", "TIMESTAMP"),
    ("coaches", "reset_token", "VARCHAR(48)"), ("coaches", "reset_sent_at", "TIMESTAMP"), ("players", "reset_token", "VARCHAR(48)"), ("players", "reset_sent_at", "TIMESTAMP"),
    ("coaches", "photo", "TEXT"), ("coaches", "video_url", "VARCHAR(300) DEFAULT ''"),
    ("notifications", "americano_id", "VARCHAR(64)"),
    ("americanos", "name", "VARCHAR(120) DEFAULT 'Americano'"), ("americanos", "start", "TIMESTAMP"), ("americanos", "club", "VARCHAR(120) DEFAULT ''"),
    ("americanos", "courts", "INTEGER DEFAULT 2"), ("americanos", "minutes", "INTEGER DEFAULT 120"), ("americanos", "level_min", "VARCHAR(6)"),
    ("americanos", "level_max", "VARCHAR(6)"), ("americanos", "min_players", "INTEGER DEFAULT 8"), ("americanos", "max_players", "INTEGER DEFAULT 8"),
    ("americanos", "join_token", "VARCHAR(40)"), ("americanos", "confirmed_at", "TIMESTAMP"), ("americanos", "cancelled_at", "TIMESTAMP"),
    ("americanos", "created_at", "TIMESTAMP"),
    ("sessions", "share_token", "VARCHAR(32)"),
    ("players", "ftt_licence", "VARCHAR(20)"),
    ("bookings", "cancel_seen_at", "TIMESTAMP"),
    ("coaches", "sessions_since", "TIMESTAMP"), ("players", "sessions_since", "TIMESTAMP"),
    ("players", "profile_done_at", "TIMESTAMP"),
    ("coaches", "link_slug", "VARCHAR(60)"), ("players", "merge_into", "INTEGER"),
    ("players", "guardian_id", "INTEGER"), ("players", "birth_year", "INTEGER"), ("players", "plays", "BOOLEAN DEFAULT 1"),
    ("americanos", "gender_format", "VARCHAR(10) DEFAULT 'libre'"), ("americanos", "team_mode", "VARCHAR(10) DEFAULT 'tournant'"),
    ("americano_entries", "guest_gender", "VARCHAR(1)"), ("coaches", "player_id", "INTEGER"),
]
def _ddl(ddl: str) -> str:
    """Types écrits pour SQLite, traduits pour PostgreSQL (sandbox et prod de l'usine)."""
    if engine.dialect.name != "postgresql":
        return ddl
    return ddl.replace("DATETIME", "TIMESTAMP").replace("BOOLEAN DEFAULT 1", "BOOLEAN DEFAULT TRUE").replace("BOOLEAN DEFAULT 0", "BOOLEAN DEFAULT FALSE")


# Colonnes existantes lues d'abord, avant toute modification: une lecture faite pendant la transaction (autre
# connexion) attendrait le verrou d'une table déjà modifiée et bloquerait le démarrage sous PostgreSQL.
_existing = {t: {c["name"] for c in inspect(engine).get_columns(t)} for t in {t for t, _, _ in NEW_COLUMNS}}
with engine.begin() as conn:
    for table, column, ddl in NEW_COLUMNS:
        if column not in _existing[table]:
            conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {_ddl(ddl)}"))
            if column == "hourly_prices":  # prix par séance de la durée de la formule -> prix par heure (une seule fois)
                conn.execute(text("UPDATE coaches SET price_individuel = ROUND(price_individuel * 60.0 / slot_minutes) WHERE slot_minutes > 0 AND slot_minutes != 60"))
                for k in ("duo", "groupe"):
                    conn.execute(text(f"UPDATE coaches SET price_{k} = ROUND(price_{k} * 60.0 / COALESCE(duration_{k}, slot_minutes)) "
                                      f"WHERE COALESCE(duration_{k}, slot_minutes) > 0 AND COALESCE(duration_{k}, slot_minutes) != 60"))
                conn.execute(text("UPDATE coaches SET hourly_prices = :oui"), {"oui": True})
            if column == "profile_done_at":  # comptes d'avant l'inscription rapide: profil déjà donné à l'inscription (une seule fois)
                conn.execute(text("UPDATE players SET profile_done_at = CURRENT_TIMESTAMP WHERE password_hash IS NOT NULL"))
            if column == "email_verified_at":  # comptes créés avant la vérification (DP-002): considérés comme vérifiés
                conn.execute(text("UPDATE players SET email_verified_at = CURRENT_TIMESTAMP WHERE password_hash IS NOT NULL"))
    # Joueurs: plus de confirmation de l'administrateur (anti-robots + e-mail): ceux encore en attente sont validés
    conn.execute(text("UPDATE players SET signup_status = 'validee' WHERE signup_status = 'a_valider'"))
    # Notes de 1 à 5 (avant) -> 0 à 100 (note sur 10 au dixième)
    conn.execute(text("UPDATE skill_ratings SET value = score * 20 WHERE value IS NULL"))
    # Classement en demi-tranches: un ancien « P100 » devient « P100- » (bas de la tranche)
    for t in TIERS:
        conn.execute(text("UPDATE players SET category = :new WHERE category = :old"), {"new": t + "-", "old": t})
        conn.execute(text("UPDATE sessions SET level = :new WHERE level = :old"), {"new": t + "-", "old": t})
def _player_coach_optional() -> None:
    """Comptes joueurs sans coach: players.coach_id devient facultatif. SQLite ne sait pas modifier une colonne:
    la table est reconstruite (une seule fois), les données recopiées telles quelles."""
    if not str(engine.url).startswith("sqlite"):
        return
    cols = inspect(engine).get_columns("players")
    if next(c for c in cols if c["name"] == "coach_id")["nullable"]:
        return
    names = ", ".join(c["name"] for c in cols)
    with engine.connect() as conn:
        conn.exec_driver_sql("PRAGMA foreign_keys=OFF")
        conn.exec_driver_sql("PRAGMA legacy_alter_table=ON")  # les autres tables gardent leur lien vers « players »
        conn.commit()
        conn.exec_driver_sql("ALTER TABLE players RENAME TO players_old")
        for (idx,) in conn.exec_driver_sql("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='players_old' AND name NOT LIKE 'sqlite_autoindex%'").all():
            conn.exec_driver_sql(f"DROP INDEX {idx}")
        Player.__table__.create(conn)
        conn.exec_driver_sql(f"INSERT INTO players ({names}) SELECT {names} FROM players_old")
        conn.exec_driver_sql("DROP TABLE players_old")
        conn.commit()
        conn.exec_driver_sql("PRAGMA legacy_alter_table=OFF")
        conn.commit()


_player_coach_optional()
with SessionLocal() as _db:
    planner.ensure_builtin(_db)  # exercices proposés par l'application
    from .services import clubs as _clubs
    _clubs.standardize(_db)  # noms de clubs standard, doublons réunis (une fois)
    # Vidéo de présentation de Hatem Zarrouk, hébergée sur le site (une fois; sans remplacer une vidéo déjà choisie)
    try:
        from .models import AppSetting as _AS
        if not _db.get(_AS, "video_hatem_v1"):
            for _c in _db.scalars(select(Coach)):
                if {"hatem", "zarrouk"} <= set((_c.name or "").lower().split()) and not _c.video_url:
                    _c.video_url = "/videos/hatem-zarrouk-v2.mp4"
            _db.add(_AS(key="video_hatem_v1", value="1"))
            _db.commit()
    except Exception:
        _db.rollback()
    seed_videos(_db)
    seed_photos(_db)
    # Mode joueur d'un coach: plus de fiche chez lui-même (une erreur ici n'empêche jamais le démarrage)
    try:
        from .services.admin_ops import remove_coach_self_rows
        remove_coach_self_rows(_db)
        _db.commit()
    except Exception:
        _db.rollback()
        logging.getLogger("demarrage").exception("Nettoyage des fiches des coachs en mode joueur impossible")
    _db.commit()
    # Crédits restants et séances encore dues en même temps (données d'avant la règle): les crédits les règlent
    for _c in _db.scalars(select(Coach)):
        finance.settle(_db, _c.id, _db.scalars(select(Player.id).where(Player.coach_id == _c.id)).all())
    _db.commit()


async def _court_sender():
    """Toutes les 10 minutes, envoie aux clubs les demandes de terrain devenues « dues » (séance dans moins de 7 jours)."""
    while True:
        await asyncio.sleep(600)
        with SessionLocal() as db:
            courts.send_due(db, None, get_sms_provider())


async def _session_reminders():
    """Toutes les 5 minutes, envoie aux joueurs les rappels de séance (24 h et 2 h avant)."""
    while True:
        await asyncio.sleep(300)
        try:
            with SessionLocal() as db:
                session_reminders.send_due(db, Notifier(get_sms_provider()))
                booking_svc.settle_durations(db)  # moins de 24 h: durée réellement jouée (seul = 1 h)
                booking_svc.remind_incomplete(db)  # 6 h avant: séance pas encore assez remplie
                booking_svc.repair_waiting(db)  # séance complétée à la main: plus « en attente d'autres joueurs »
                booking_svc.complete_finished(db)  # séances terminées: effectuées automatiquement
        except Exception:
            logging.getLogger("rappels").exception("Échec de l'envoi des rappels")


async def _gcal_watch():
    """Toutes les 5 minutes, les agendas Google connectés sont mis au niveau du planning (ajouts, changements, annulations)."""
    from .services import gcal
    await asyncio.sleep(60)
    while True:
        try:
            def run():
                with SessionLocal() as db:
                    gcal.sync_all(db)
            await asyncio.to_thread(run)
        except Exception:
            logging.getLogger("gcal").exception("Échec de la mise à jour des agendas Google")
        await asyncio.sleep(300)


async def _ftt_watch():
    """Fédération (fttlp.com): toutes les 6 h, prochains tournois (un nouveau tournoi = notification aux joueurs);
    toutes les 30 min, prochain match de chaque joueur pendant un tournoi en cours ou imminent (ordre de jeu relu
    au plus toutes les 30 min, en ligne ou en PDF, nouveau match ou nouvel horaire = notification, une fois)."""
    await asyncio.sleep(120)
    tick = 0
    while True:
        if tick % 12 == 0:
            try:
                await asyncio.to_thread(ftt_svc.run_check)
            except Exception:
                logging.getLogger("ftt").exception("Échec de la lecture des tournois FTT")
        try:
            await asyncio.to_thread(ftt_svc.run_matches)
        except Exception:
            logging.getLogger("ftt").exception("Échec de la lecture des matchs FTT")
        tick += 1
        await asyncio.sleep(1800)


@asynccontextmanager
async def lifespan(_: FastAPI):
    tasks = [asyncio.create_task(_court_sender()), asyncio.create_task(_session_reminders()), asyncio.create_task(_gcal_watch())]
    if not ftt_svc.disabled():
        tasks.append(asyncio.create_task(_ftt_watch()))
    yield
    for t in tasks:
        t.cancel()


app = FastAPI(title="Padel Trainer Tracker", lifespan=lifespan)
app.add_exception_handler(RequestValidationError, validation_handler)  # erreurs de formulaire expliquées en français
for r in (admin, auth, replace, players, sessions, payments, dashboard, booking, profile, clubs, reminders, promotions, me, exercises, timeoff, finance_router, events, coach_events, account, community, americano, google, session_link, ftt, public_book, voice, agenda, flyers):
    app.include_router(r.router)


@app.get("/health")
def health():
    return {"ok": True}
