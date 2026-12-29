import os
os.environ.setdefault("ANTIBOT", "0")  # limites anti-robots coupées pendant les tests (testées à part)
os.environ.setdefault("PUSH_DISABLED", "1")  # pas d'envoi réel de notifications pendant les tests
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import db as dbmod
from app.main import app
from app.services.courts import parse_reply
from app.sms.fake import FakeSmsProvider

import os

# Base des tests: SQLite en mémoire par défaut; TEST_DATABASE_URL=postgresql+psycopg://… pour PostgreSQL (comme la sandbox et la prod)
TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL", "")
if TEST_DATABASE_URL:
    engine = create_engine(TEST_DATABASE_URL)
else:
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
TestSession = sessionmaker(bind=engine, autoflush=False)


def _db():
    d = TestSession()
    try:
        yield d
    finally:
        d.close()


def login_as(c, token):
    c.headers["Authorization"] = f"Bearer {token}"
    return c


def confirm_coach(boss, email):
    """L'administrateur confirme un coach inscrit lui-même (en attente dès qu'il y a un administrateur)."""
    cid = next(c["id"] for c in boss.get("/admin/coach-signups").json() if c["email"] == email)
    assert boss.post(f"/admin/coach-signups/{cid}/validate").json()["status"] == "validee"


def register(email="a@b.tn"):
    c = TestClient(app)
    r = c.post("/auth/register", json={"accept_terms": True, "email": email, "password": "secret1", "name": "Coach Test", "phone": "22 000 111"}).json()
    return login_as(c, r["token"])


@pytest.fixture
def client():
    dbmod.Base.metadata.drop_all(engine)
    dbmod.Base.metadata.create_all(engine)
    app.dependency_overrides[dbmod.get_db] = _db
    FakeSmsProvider.sent.clear()
    yield register()
    app.dependency_overrides.clear()


_phones = iter(range(30000000, 39999999))


def mkplayer(c, phone=None, name="Sami", **extra):
    """Sans numéro précisé: 22 123 456 pour le premier joueur du coach, puis un numéro libre (un numéro par joueur)."""
    if phone is None:
        taken = {x["phone"] for x in c.get("/players").json()}
        phone = "22 123 456" if "+21622123456" not in taken else str(next(_phones))
    return c.post("/players", json={"name": name, "phone": phone, **extra}).json()


def open_week(c, auto_confirm=True):
    """Disponible tous les jours de 9h à 21h, créneaux d'1h. Prix: 60 / 40 / 30 TND par joueur."""
    c.put("/booking/settings", json={
        "auto_confirm": auto_confirm, "slot_minutes": 60, "price_individuel": 60000, "price_duo": 40000, "price_groupe": 30000,
        "cancel_hours": 24, "availability": [{"weekday": d, "start_time": "09:00", "end_time": "21:00"} for d in range(7)],
        "booking_mode": "disponibilites",
    })


def confirm_clubs():
    """L'administrateur confirme les clubs ajoutés par les coachs (comptent ensuite pour les joueurs)."""
    from app.models import Club
    with TestSession() as db:
        for c in db.query(Club).filter(Club.status == "a_valider"):
            c.status = None
        db.commit()


def mkclub(c, **extra):
    r = c.post("/clubs", json={"name": "Padel Club La Marsa", "phone": "71 123 456", **extra}).json()
    confirm_clubs()
    return r


def free_court(c, start, minutes=120, club=None):
    """Terrain réservé à la main, libre, qui couvre [start, start+minutes]."""
    club = club or mkclub(c)
    return c.post("/court-bookings/manual", json={"club_id": club["id"], "start": start, "duration_min": minutes, "court_label": "Terrain 2"}).json()


def player_client(c, restricted=False, **extra):
    """Crée un joueur, l'invite et retourne (player, client connecté en tant que joueur).
    Invité par son coach, il ne voit que lui (affiliation); restricted=False: compte « public » (voit tous les coachs),
    comme les comptes créés avant les liens d'affiliation."""
    p = mkplayer(c, **extra)
    token = c.post(f"/players/{p['id']}/invite").json()["token"]
    pc = TestClient(app)
    r = pc.post(f"/auth/invite/{token}", json={"accept_terms": True, "email": f"p{p['id']}@x.tn", "password": "secret1"}).json()
    assert r["role"] == "player"
    if not restricted:
        from app.models import Player
        with TestSession() as db:
            db.get(Player, p["id"]).access = None
            db.commit()
    return p, login_as(pc, r["token"])


# --- Base ---------------------------------------------------------------

def test_phone_normalised_and_validated(client):
    assert mkplayer(client)["phone"] == "+21622123456"
    assert client.post("/players", json={"name": "X", "phone": "123"}).status_code == 422


def test_auth_required(client):
    assert TestClient(app).get("/players").status_code == 401


def test_recurring_sessions(client):
    r = client.post("/sessions", json={"start": "2026-11-03T17:00:00Z", "repeat_weeks": 4})
    assert len(r.json()) == 4
    assert len({s["recurrence_id"] for s in r.json()}) == 1


def test_player_limit_per_kind(client):
    ids = [mkplayer(client, name=n)["id"] for n in "AB"]
    assert client.post("/sessions", json={"start": "2026-01-05T10:00:00Z", "kind": "individuel", "player_ids": ids}).status_code == 422
    assert client.post("/sessions", json={"start": "2026-01-05T10:00:00Z", "kind": "duo", "player_ids": ids}).status_code == 201


def test_group_price_is_split(client):
    ids = [mkplayer(client, name=n)["id"] for n in "ABC"]
    s = client.post("/sessions", json={"start": "2026-01-05T10:00:00Z", "kind": "groupe", "player_ids": ids, "price_millimes": 100000, "price_mode": "groupe"}).json()[0]
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    unpaid = sorted(u["amount_millimes"] for u in client.get("/dashboard").json()["unpaid"])
    assert unpaid == [33333, 33333, 33334]


def test_unpaid_then_paid(client):
    p = mkplayer(client)
    s = client.post("/sessions", json={"start": "2026-01-05T10:00:00Z", "player_ids": [p["id"]], "price_millimes": 60000}).json()[0]
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    assert client.get("/dashboard").json()["unpaid"][0]["amount_millimes"] == 60000
    client.post("/payments", json={"player_id": p["id"], "amount_millimes": 60000})
    assert client.get("/dashboard").json()["unpaid"] == []


def test_coach_isolation(client):
    p = mkplayer(client)
    other = register("c@d.tn")
    assert other.get("/players").json() == []
    assert other.get(f"/players/{p['id']}/profile").status_code == 404
    assert other.post(f"/players/{p['id']}/credits", json={"amount_millimes": 1000}).status_code == 404


def test_player_profile(client):
    p = mkplayer(client)
    s = client.post("/sessions", json={"start": "2026-01-05T10:00:00Z", "player_ids": [p["id"]], "price_millimes": 60000}).json()[0]
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    client.put(f"/sessions/{s['id']}/feedback/{p['id']}", json={"worked_on": ["Bandeja", "Volée"], "note": "Bien", "to_improve": "Placement"})
    for stroke, score in [("Balles hautes", 2), ("Balles hautes", 3), ("Coup droit", 5), ("Smash", 1)]:
        assert client.post(f"/players/{p['id']}/skills", json={"stroke": stroke, "score": score}).status_code == 201
    client.post("/payments", json={"player_id": p["id"], "amount_millimes": 20000})
    prof = client.get(f"/players/{p['id']}/profile").json()
    assert prof["finance"]["due_millimes"] == 40000
    assert prof["last_session"]["worked_on"] == ["Bandeja", "Volée"]
    bandeja = next(s for s in prof["skills"] if s["stroke"] == "Balles hautes")
    assert (bandeja["score"], bandeja["previous"]) == (6.0, 4.0)  # anciennes notes sur 5 ramenées sur 10
    assert prof["strengths"] == ["Coup droit"] and prof["weaknesses"] == ["Smash"]


# --- Comptes joueurs ----------------------------------------------------

def test_invite_flow_and_roles(client):
    p = mkplayer(client)
    assert client.get("/players").json()[0]["has_account"] is False
    token = client.post(f"/players/{p['id']}/invite").json()["token"]
    anon = TestClient(app)
    assert anon.get(f"/auth/invite/{token}").json()["player_name"] == "Sami"
    assert anon.post(f"/auth/invite/{token}", json={"accept_terms": True, "email": "sami@x.tn", "password": "123"}).status_code == 422  # trop court
    r = anon.post(f"/auth/invite/{token}", json={"accept_terms": True, "email": "Sami@X.tn", "password": "secret1"}).json()
    assert r["role"] == "player"
    assert anon.get(f"/auth/invite/{token}").status_code == 404  # lien à usage unique
    assert client.get("/players").json()[0]["has_account"] is True
    assert client.post(f"/players/{p['id']}/invite").status_code == 409
    again = TestClient(app).post("/auth/login", json={"email": "sami@x.tn", "password": "secret1"}).json()
    assert again["role"] == "player"
    # un joueur n'accède pas aux routes du coach, et inversement
    pc = login_as(TestClient(app), again["token"])
    assert pc.get("/players").status_code == 401
    assert client.get("/me").status_code == 401


# --- Crédits et réservation --------------------------------------------

def book_new(pc, kind="individuel", index=0):
    slot = pc.get("/me/slots").json()[index]
    return slot, pc.post("/me/book", json={"kind": kind, "start": slot})


def test_booking_auto_confirmed_when_a_court_is_free(client):
    open_week(client)
    p, pc = player_client(client)
    slot = pc.get("/me/slots").json()[0]
    free_court(client, slot)
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 150000, "method": "especes"})
    r = pc.post("/me/book", json={"kind": "individuel", "start": slot})
    assert r.status_code == 201 and r.json()["status"] == "confirmee" and r.json()["credits_millimes"] == 150000  # payé après la séance
    s = client.get("/sessions").json()[0]
    assert s["player_ids"] == [p["id"]] and s["club"] == "Padel Club La Marsa" and s["open"] is False
    assert client.get("/court-bookings").json()[0]["free"] is False  # le terrain est attribué
    # confirmée: le joueur reçoit l'e-mail de confirmation, le coach n'a plus rien à envoyer
    from app.notify import OUTBOX
    assert any(to == f"p{p['id']}@x.tn" and "confirmée" in subj for to, subj, _ in OUTBOX)
    assert client.get("/booking/requests").json() == []
    # séance payée en crédits: rien à facturer
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    assert client.get("/dashboard").json()["unpaid"] == []
    prof = client.get(f"/players/{p['id']}/profile").json()["finance"]
    assert prof["due_millimes"] == 0 and prof["credits_balance_millimes"] == 90000


def test_no_court_request_waits_for_coach_then_court_confirmed(client):
    open_week(client, auto_confirm=False)
    club = mkclub(client)
    p, pc = player_client(client)
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 60000})
    _, r = book_new(pc)
    assert r.json()["status"] == "en_attente" and pc.get("/me").json()["credits_millimes"] == 60000  # débité à la validation
    req = client.get("/booking/requests").json()[0]
    assert req["courts_available"] == [] and req["name"] == "Sami"
    assert client.get("/booking/summary").json() == {"pending": 1, "waiting_court": 0, "to_notify": 0, "waiting_players": 0, "americano": 0}
    # le coach accepte en attendant le terrain: SMS au club
    out = client.post(f"/booking/requests/{req['id']}/accept", json={"club_id": club["id"]}).json()
    assert out["status"] == "acceptee" and pc.get("/me").json()["credits_millimes"] == 60000  # rien de débité avant la séance
    assert FakeSmsProvider.sent[-1][0] == "+21671123456"
    assert client.get("/booking/summary").json() == {"pending": 0, "waiting_court": 1, "to_notify": 0, "waiting_players": 0, "americano": 0}
    cb = client.get("/court-bookings").json()[0]
    assert cb["status"] == "en_attente" and cb["players"] == ["Sami"]
    # le club confirme: la réservation devient « confirmée », le joueur est prévenu par e-mail
    from app.notify import OUTBOX
    OUTBOX.clear()
    client.post(f"/court-bookings/{cb['id']}/reply", json={"text": "OUI c'est bon"})
    assert client.get("/booking/summary").json() == {"pending": 0, "waiting_court": 0, "to_notify": 0, "waiting_players": 0, "americano": 0}
    assert [subj for _, subj, _ in OUTBOX] == ["Votre séance de padel est confirmée"]


def test_pending_request_shows_free_court_and_accepts_with_it(client):
    open_week(client, auto_confirm=False)
    p, pc = player_client(client)
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 60000})
    slot = pc.get("/me/slots").json()[0]
    court = free_court(client, slot)
    assert pc.post("/me/book", json={"kind": "individuel", "start": slot}).json()["status"] == "en_attente"  # auto désactivé
    req = client.get("/booking/requests").json()[0]
    assert [c["id"] for c in req["courts_available"]] == [court["id"]]
    assert client.post(f"/booking/requests/{req['id']}/accept", json={"court_booking_id": court["id"]}).json()["status"] == "confirmee"
    assert client.get("/court-bookings").json()[0]["free"] is False
    # le même terrain ne peut pas servir deux fois
    p2, pc2 = player_client(client, name="B", phone="20222222")
    client.post(f"/players/{p2['id']}/credits", json={"amount_millimes": 60000})
    slot2 = pc2.get("/me/slots").json()[0]
    pc2.post("/me/book", json={"kind": "individuel", "start": slot2})
    req2 = next(r for r in client.get("/booking/requests").json() if r["status"] == "en_attente")
    assert client.post(f"/booking/requests/{req2['id']}/accept", json={"court_booking_id": court["id"]}).status_code == 409


def test_double_booking_prevented(client):
    open_week(client)
    p1, c1 = player_client(client, name="A", phone="20111111")
    p2, c2 = player_client(client, name="B", phone="20222222")
    for p in (p1, p2):
        client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 60000})
    slot = c1.get("/me/slots").json()[0]
    r1 = c1.post("/me/book", json={"kind": "individuel", "start": slot})
    assert r1.status_code == 201
    # une demande pas encore traitée ne bloque pas le créneau: le coach voit les deux ensemble et choisit
    r2 = c2.post("/me/book", json={"kind": "individuel", "start": slot})
    assert r2.status_code == 201
    assert client.post(f"/booking/requests/{r1.json()['id']}/accept", json={}).status_code == 200
    r = client.post(f"/booking/requests/{r2.json()['id']}/accept", json={})
    assert r.status_code == 409 and "déjà pris" in r.json()["detail"]  # deux joueurs seuls: jamais en même temps


def test_refusal_refunds(client):
    open_week(client, auto_confirm=False)
    p, pc = player_client(client)
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 60000})
    book_new(pc)
    req = client.get("/booking/requests").json()[0]
    client.post(f"/booking/requests/{req['id']}/refuse")
    assert pc.get("/me").json()["credits_millimes"] == 60000
    assert client.get("/sessions").json() == []


def test_cancellation_policy(client):
    open_week(client)
    p, pc = player_client(client)
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 120000})
    slots = pc.get("/me/slots").json()
    far = next(s for s in slots if datetime.fromisoformat(s) > datetime.now(timezone.utc) + timedelta(hours=30))
    near = next(s for s in slots if datetime.fromisoformat(s) < datetime.now(timezone.utc) + timedelta(hours=23))
    for s in (far, near):
        free_court(client, s)
    far_id = pc.post("/me/book", json={"kind": "individuel", "start": far}).json()["id"]
    near_id = pc.post("/me/book", json={"kind": "individuel", "start": near}).json()["id"]
    assert pc.get("/me").json()["credits_millimes"] == 120000  # rien de débité avant la séance
    assert pc.post(f"/me/bookings/{far_id}/cancel").json()["refunded"] is True
    assert pc.get("/me").json()["credits_millimes"] == 120000
    # moins de 24 h avant une séance seul: annulation impossible, il peut se faire remplacer
    r = pc.post(f"/me/bookings/{near_id}/cancel")
    assert r.status_code == 409 and "remplacer" in r.json()["detail"]
    near_item = next(x for x in pc.get("/me/sessions").json()["upcoming"] if x["booking_id"] == near_id)
    assert near_item["can_cancel"] is False
    assert pc.get("/me").json()["credits_millimes"] == 120000
    assert pc.post(f"/me/bookings/{far_id}/cancel").status_code == 409  # déjà annulée
    assert sum(not c["free"] for c in client.get("/court-bookings").json()) == 1  # seul le terrain de la séance maintenue est pris


def test_coach_cancelling_booked_session_refunds(client):
    open_week(client)
    p, pc = player_client(client)
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 60000})
    slot = pc.get("/me/slots").json()[0]
    free_court(client, slot)
    pc.post("/me/book", json={"kind": "individuel", "start": slot})
    sid = client.get("/sessions").json()[0]["id"]
    client.patch(f"/sessions/{sid}", json={"status": "annulee"})
    assert pc.get("/me").json()["credits_millimes"] == 60000
    assert client.get("/court-bookings").json()[0]["free"] is True


def test_player_sees_history_and_progress(client):
    p, pc = player_client(client)
    s = client.post("/sessions", json={"start": "2026-01-05T10:00:00Z", "player_ids": [p["id"]]}).json()[0]
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    client.put(f"/sessions/{s['id']}/feedback/{p['id']}", json={"worked_on": ["Service"], "note": "Top", "to_improve": ""})
    client.post(f"/players/{p['id']}/skills", json={"stroke": "Revers", "score": 5})
    assert pc.get("/me/sessions").json()["history"][0]["note"] == "Top"
    prog = pc.get("/me/progress").json()
    assert prog["strengths"] == ["Revers"] and "finance" not in prog


# --- Classement, suggestions et groupes ----------------------------------

def open_duo(client, host, hours=48, **extra):
    start = (datetime.now(timezone.utc) + timedelta(hours=hours)).replace(minute=0, second=0, microsecond=0)
    return client.post("/sessions", json={"start": start.isoformat(), "kind": "duo", "open": True, "player_ids": [host["id"]], "price_millimes": 40000, **extra}).json()[0]


def test_ranking_validation(client):
    p = client.post("/players", json={"name": "Lina", "phone": "22123456", "gender": "F", "category": "P250"}).json()
    assert (p["gender"], p["category"]) == ("F", "P250-")  # ancien code sans +/- -> bas de la tranche
    assert client.post("/players", json={"name": "X", "phone": "22123456", "category": "P999"}).status_code == 422
    assert client.post("/players", json={"name": "X", "phone": "22123456", "gender": "Z"}).status_code == 422


def test_suggestions_rank_by_level_and_type(client):
    open_week(client)
    host = mkplayer(client, name="Host", category="P100")
    s = open_duo(client, host)
    _, near = player_client(client, name="Near", phone="20111111", category="P100+")
    _, far = player_client(client, name="Far", phone="20222222", category="P1000")
    sug = near.get("/me/suggestions", params={"kinds": "duo"}).json()
    assert [x["session_id"] for x in sug] == [s["id"]] and sug[0]["match"] == "ideal" and sug[0]["spots_left"] == 1
    # formule non choisie (seul): la séance de duo n'est pas proposée
    assert near.get("/me/suggestions", params={"kinds": "individuel"}).json() == []
    assert far.get("/me/suggestions").json() == []  # P1000 trop éloigné de P100
    assert near.get("/me").json()["pref_kinds"] == ["individuel"]  # préférences mémorisées


def test_join_open_session(client):
    open_week(client)
    host = mkplayer(client, name="Host")
    s = open_duo(client, host)
    p, pc = player_client(client, name="Joiner", phone="20111111")
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 100000})
    r = pc.post("/me/book", json={"session_id": s["id"]})
    assert r.status_code == 201 and r.json()["status"] == "confirmee" and r.json()["credits_millimes"] == 100000  # payé après la séance
    assert sorted(client.get("/sessions").json()[0]["player_ids"]) == sorted([host["id"], p["id"]])
    p2, pc2 = player_client(client, name="Late", phone="20222222")
    client.post(f"/players/{p2['id']}/credits", json={"amount_millimes": 100000})
    assert pc2.post("/me/book", json={"session_id": s["id"]}).status_code == 409  # complète
    assert pc.post("/me/book", json={"session_id": s["id"]}).status_code == 409  # déjà inscrit
    # l'hôte (payant à la séance) reste facturé, pas le joueur prépayé
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    unpaid = {u["name"]: u["amount_millimes"] for u in client.get("/dashboard").json()["unpaid"]}
    assert unpaid == {"Host": 40000}


def test_join_waits_for_coach_when_manual(client):
    open_week(client, auto_confirm=False)
    host = mkplayer(client, name="Host")
    s = open_duo(client, host)
    p, pc = player_client(client, name="Joiner", phone="20111111")
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 40000})
    assert pc.post("/me/book", json={"session_id": s["id"]}).json()["status"] == "en_attente"
    assert len(client.get("/sessions").json()[0]["player_ids"]) == 1
    req = client.get("/booking/requests").json()[0]
    assert req["join"] is True and req["partners"] == ["Host"]
    assert client.post(f"/booking/requests/{req['id']}/accept", json={}).json()["status"] == "confirmee"  # séance sans suivi de terrain
    assert len(client.get("/sessions").json()[0]["player_ids"]) == 2


def test_coach_groups_and_proposals(client):
    open_week(client)
    host = mkplayer(client, name="Host", category="P100")
    s = open_duo(client, host)
    p, pc = player_client(client, name="Cand", phone="20111111", category="P100")
    mkplayer(client, name="Wrong", phone="20333333", category="P1000")
    g = client.get("/groups").json()
    assert [c["name"] for c in g[0]["candidates"]] == ["Cand"] and g[0]["spots_left"] == 1
    assert client.post("/proposals", json={"session_id": s["id"], "player_id": p["id"]}).status_code == 201
    assert client.post("/proposals", json={"session_id": s["id"], "player_id": p["id"]}).status_code == 409
    prop = pc.get("/me/proposals").json()
    assert len(prop) == 1 and prop[0]["partners"][0]["name"] == "Host"
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 40000})
    r = pc.post(f"/me/proposals/{prop[0]['id']}/accept")
    assert r.status_code == 200 and r.json()["status"] == "confirmee"
    assert pc.get("/me/proposals").json() == []
    assert client.get("/groups").json() == []  # séance complète


def test_declined_proposal_disappears(client):
    host = mkplayer(client, name="Host")
    s = open_duo(client, host)
    p, pc = player_client(client, name="Cand", phone="20111111")
    client.post("/proposals", json={"session_id": s["id"], "player_id": p["id"]})
    pid = pc.get("/me/proposals").json()[0]["id"]
    pc.post(f"/me/proposals/{pid}/decline")
    assert pc.get("/me/proposals").json() == []


# --- Terrains réservés à la main -----------------------------------------

def test_manual_courts_crud_and_session_with_booked_court(client):
    club = mkclub(client)
    start = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
    c = free_court(client, start, 90, club)
    assert c["status"] == "confirmee" and c["free"] is True and c["court_label"] == "Terrain 2"
    assert client.delete(f"/court-bookings/{c['id']}").status_code == 200
    assert client.get("/court-bookings").json() == []
    # séance avec « terrain déjà réservé »: confirmé tout de suite, aucun SMS
    n = len(FakeSmsProvider.sent)
    s = client.post("/sessions", json={"start": start, "club_id": club["id"], "court_booked": True, "court": "Terrain 1"}).json()[0]
    assert s["court_status"] == "confirmee" and len(FakeSmsProvider.sent) == n
    cb = client.get("/court-bookings").json()[0]
    assert cb["source"] == "manuel" and cb["free"] is False
    assert client.delete(f"/court-bookings/{cb['id']}").status_code == 409  # lié à une séance


# --- Réservation des terrains par SMS ----------------------------------

def mkclub(c, **extra):
    r = c.post("/clubs", json={"name": "Padel Club La Marsa", "phone": "71 123 456", **extra}).json()
    confirm_clubs()
    return r


def test_court_sms_sent_when_session_created(client):
    club = mkclub(client)
    p = mkplayer(client)
    start = (datetime.now(timezone.utc) + timedelta(days=2)).replace(hour=17, minute=0, second=0, microsecond=0)
    s = client.post("/sessions", json={"start": start.isoformat(), "club_id": club["id"], "player_ids": [p["id"]]}).json()[0]
    assert s["club"] == "Padel Club La Marsa" and s["court_status"] == "en_attente"
    to, body = FakeSmsProvider.sent[-1]
    assert to == "+21671123456" and "Sami" in body and "réserver un terrain" in body
    cb = client.get("/court-bookings").json()[0]
    assert cb["status"] == "en_attente" and cb["sent_at"]


def test_court_request_for_far_session_waits_then_sends(client):
    club = mkclub(client)
    far = datetime.now(timezone.utc) + timedelta(days=30)
    client.post("/sessions", json={"start": far.isoformat(), "club_id": club["id"], "repeat_weeks": 2})
    assert client.get("/court-bookings").json()[0]["status"] == "a_envoyer"
    assert FakeSmsProvider.sent == []
    assert client.post("/court-bookings/send-due").json()["sent"] == 0  # trop tôt


def test_custom_template_and_club_without_phone(client):
    club = mkclub(client, sms_template="Réservation {club}: {date} {debut}-{fin}")
    start = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
    client.post("/sessions", json={"start": start, "club_id": club["id"]})
    assert FakeSmsProvider.sent[-1][1].startswith("Réservation Padel Club La Marsa:")
    nophone = client.post("/clubs", json={"name": "Sans tel"}).json()
    later = (datetime.now(timezone.utc) + timedelta(days=1, hours=3)).isoformat()  # un seul terrain à la fois: autre heure
    client.post("/sessions", json={"start": later, "club_id": nophone["id"]})
    cb = next(c for c in client.get("/court-bookings").json() if c["club_name"] == "Sans Tel")
    assert cb["status"] == "a_envoyer"
    assert client.post(f"/court-bookings/{cb['id']}/send").status_code == 422


@pytest.mark.parametrize("text,verdict", [
    ("OUI c'est bon", "confirmee"), ("Ok réservé ✅", "confirmee"), ("Confirmé", "confirmee"),
    ("Non, complet à cette heure", "refusee"), ("Désolé terrain occupé", "refusee"), ("oui mais complet", "refusee"),
    ("Pas disponible", "refusee"), ("Rappelez-moi demain", None),
])
def test_parse_reply(text, verdict):
    assert parse_reply(text) == verdict


def test_court_reply_via_paste_and_webhook(client):
    club = mkclub(client)
    start = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
    client.post("/sessions", json={"start": start, "club_id": club["id"]})
    cb_id = client.get("/court-bookings").json()[0]["id"]
    r = client.post(f"/court-bookings/{cb_id}/reply", json={"text": "Rappelez-moi"}).json()
    assert r["understood"] is False and r["status"] == "en_attente"
    anon = TestClient(app)
    assert anon.post("/courts/inbound", json={"phone": "71123456", "text": "oui"}).status_code == 403
    r = anon.post("/courts/inbound", json={"phone": "71123456", "text": "OUI c'est bon"}, headers={"X-Webhook-Secret": "dev-webhook-secret"}).json()
    assert r["matched"] and r["status"] == "confirmee"
    assert client.get("/sessions").json()[0]["court_status"] == "confirmee"


def test_cancelling_session_notifies_club(client):
    club = mkclub(client)
    start = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
    s = client.post("/sessions", json={"start": start, "club_id": club["id"]}).json()[0]
    n = len(FakeSmsProvider.sent)
    client.patch(f"/sessions/{s['id']}", json={"status": "annulee"})
    assert len(FakeSmsProvider.sent) == n + 1 and "annuler" in FakeSmsProvider.sent[-1][1]


# --- Relances ----------------------------------------------------------

def test_reminders(client):
    open_week(client)
    p = mkplayer(client, email="sami@x.tn")
    s = client.post("/sessions", json={"start": "2026-01-05T10:00:00Z", "player_ids": [p["id"]], "price_millimes": 60000}).json()[0]
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    from zoneinfo import ZoneInfo  # « demain » à Tunis (et non en UTC, sinon le test échoue entre 23 h et minuit UTC)
    tomorrow = (datetime.now(ZoneInfo("Africa/Tunis")) + timedelta(days=1)).replace(hour=10, minute=0).isoformat()
    client.post("/sessions", json={"start": tomorrow, "player_ids": [p["id"]]})
    items = {i["kind"]: i for i in client.get("/reminders", params={"base": "https://app.test"}).json()}
    assert "60,000 TND" in items["impaye"]["message"] and items["impaye"]["email"] == "sami@x.tn"
    assert "demain" in items["seance"]["message"]
    assert "https://app.test/invite/" in items["invitation"]["message"]
    client.post("/reminders/log", json={"player_id": p["id"], "kind": "impaye", "channel": "whatsapp"})
    again = {i["kind"]: i for i in client.get("/reminders").json()}
    assert again["impaye"]["last_sent"]["channel"] == "whatsapp"
    # le joueur invité n'a plus de relance « invitation »
    token = items["invitation"]["message"].rsplit("/", 1)[1].split(" ")[0]
    TestClient(app).post(f"/auth/invite/{token}", json={"accept_terms": True, "email": "sami@x.tn", "password": "secret1"})
    assert "invitation" not in {i["kind"] for i in client.get("/reminders").json()}


# --- Règles de niveau, fiches modifiables, notes --------------------------

from app.constants import compatible  # noqa: E402


@pytest.mark.parametrize("a,ga,b,gb,ok", [
    # même sexe: un cran (demi-tranche) d'écart au plus
    ("P250-", "M", "P250-", "M", True), ("P250-", "M", "P100+", "M", True), ("P250-", "M", "P250+", "M", True),
    ("P250-", "M", "P100-", "M", False), ("P250-", "M", "P500-", "M", False),
    ("P500+", "F", "P500-", "F", True), ("P500+", "F", "P250+", "F", False),
    # une joueuse et un homme: l'homme a 1 à 3 crans de moins
    ("P1000+", "F", "P1000-", "M", True), ("P1000+", "F", "P500+", "M", True), ("P1000+", "F", "P500-", "M", True),
    ("P1000+", "F", "P250+", "M", False), ("P1000+", "F", "P1000+", "M", False),
    ("P250+", "F", "P250-", "M", True), ("P250+", "F", "P100+", "M", True), ("P250+", "F", "P100-", "M", True),
    ("P250+", "F", "P50+", "M", False), ("P250-", "F", "P250+", "M", False), ("P250-", "F", "P500-", "M", False),
    ("P100", "M", "P100-", "M", True),  # ancien code sans +/- = bas de tranche
])
def test_level_compatibility(a, ga, b, gb, ok):
    assert compatible(a, ga, b, gb) is ok
    assert compatible(b, gb, a, ga) is ok  # la règle est symétrique


def test_suggestions_respect_every_player_and_gender_rule(client):
    open_week(client)
    # séance avec une P500 dame et un P250 homme: écart d'un cran entre eux, il reste 2 places
    w = mkplayer(client, name="Woman500", phone="20111111", gender="F", category="P500")
    m = mkplayer(client, name="Man250", phone="20222222", gender="M", category="P250")
    start = (datetime.now(timezone.utc) + timedelta(hours=48)).replace(minute=0, second=0, microsecond=0).isoformat()
    s = client.post("/sessions", json={"start": start, "kind": "groupe", "open": True, "player_ids": [w["id"], m["id"]], "price_millimes": 30000}).json()[0]
    _, ok_p = player_client(client, name="Man500", phone="20333333", category="P250+", gender="M")  # P250+ H: 1 cran sous la P500- D, 1 cran au-dessus du P250- H
    _, ko_high = player_client(client, name="Man1000", phone="20444444", category="P1000", gender="M")  # 2 crans au-dessus de P250
    _, ko_low = player_client(client, name="Man100", phone="20555555", category="P100", gender="M")  # 2 crans sous P500
    assert [x["session_id"] for x in ok_p.get("/me/suggestions").json()] == [s["id"]]
    assert ko_high.get("/me/suggestions").json() == []
    assert ko_low.get("/me/suggestions").json() == []
    assert ko_low.post("/me/book", json={"session_id": s["id"]}).status_code == 409
    cands = [c["name"] for c in client.get("/groups").json()[0]["candidates"]]
    assert "Man500" in cands and "Man1000" not in cands and "Man100" not in cands


def test_edit_player_profile(client):
    p = mkplayer(client, email="old@x.tn")
    body = {"name": "Sami Ben Ali", "phone": "98 765 432", "email": "new@x.tn", "gender": "M", "category": "P500+",
            "dominant_hand": "gaucher", "side": "revers", "goals": "Gagner un tournoi", "notes": "Épaule fragile"}
    out = client.put(f"/players/{p['id']}", json=body).json()
    assert (out["name"], out["phone"], out["category"], out["dominant_hand"], out["notes"]) == ("Sami Ben Ali", "+21698765432", "P500+", "gaucher", "Épaule fragile")
    prof = client.get(f"/players/{p['id']}/profile").json()["player"]
    assert prof["goals"] == "Gagner un tournoi" and prof["email"] == "new@x.tn"
    assert client.put(f"/players/{p['id']}", json={**body, "phone": "12"}).status_code == 422


def test_session_feedback_listing(client):
    p = mkplayer(client)
    s = client.post("/sessions", json={"start": "2026-11-03T17:00:00Z", "player_ids": [p["id"]]}).json()[0]
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    assert client.get("/sessions").json()[0]["feedback_missing"] is True
    assert client.get(f"/sessions/{s['id']}/feedback").json()[0]["note"] == ""
    client.put(f"/sessions/{s['id']}/feedback/{p['id']}", json={"worked_on": ["Lob"], "note": "Top", "to_improve": ""})
    assert client.get("/sessions").json()[0]["feedback_missing"] is False
    fb = client.get(f"/sessions/{s['id']}/feedback").json()[0]
    assert (fb["name"], fb["worked_on"], fb["note"]) == ("Sami", ["Lob"], "Top")
    assert register("z@z.tn").get(f"/sessions/{s['id']}/feedback").status_code == 404


# --- Paiement par joueur et rappels automatiques -------------------------

def test_completed_session_shows_what_each_player_paid(client):
    a, b = mkplayer(client, name="Ali")["id"], mkplayer(client, phone="22 000 111", name="Bea")["id"]
    future = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()  # pas encore passée (sinon effectuée d'office)
    s = client.post("/sessions", json={"start": future, "kind": "duo", "player_ids": [a, b], "price_millimes": 40000}).json()[0]
    assert client.get("/sessions").json()[0]["payments"] == []  # pas encore effectuée
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    client.post("/payments", json={"player_id": a, "amount_millimes": 25000, "session_id": s["id"]})
    client.post("/payments", json={"player_id": a, "amount_millimes": 15000, "session_id": s["id"]})
    pay = {x["player_id"]: x for x in client.get("/sessions").json()[0]["payments"]}
    assert pay[a] == {"player_id": a, "due_millimes": 40000, "credit_millimes": 0, "paid_millimes": 40000, "refunded": False}
    assert pay[b]["paid_millimes"] == 0 and pay[b]["due_millimes"] == 40000
    other = mkplayer(client, phone="22 000 222", name="Cyr")["id"]  # pas dans la séance
    assert client.post("/payments", json={"player_id": other, "amount_millimes": 1000, "session_id": s["id"]}).status_code == 404


def test_contact_channel_at_signup_and_first_login(client):
    p = mkplayer(client)
    token = client.post(f"/players/{p['id']}/invite").json()["token"]
    anon = TestClient(app)
    assert anon.post(f"/auth/invite/{token}", json={"accept_terms": True, "email": "s@x.tn", "password": "secret1", "contact_channel": "pigeon"}).status_code == 422
    r = anon.post(f"/auth/invite/{token}", json={"accept_terms": True, "email": "s@x.tn", "password": "secret1", "contact_channel": "whatsapp"}).json()
    pc = login_as(TestClient(app), r["token"])
    assert pc.get("/me").json()["contact_channel"] == "whatsapp"
    assert pc.put("/me/contact", json={"contact_channel": "email"}).json()["contact_channel"] == "email"
    assert pc.put("/me/contact", json={"contact_channel": "fax"}).status_code == 422
    # joueur sans choix: la question lui est posée à la première connexion
    q = mkplayer(client, phone="22 999 888", name="Nour")
    t2 = client.post(f"/players/{q['id']}/invite").json()["token"]
    r2 = TestClient(app).post(f"/auth/invite/{t2}", json={"accept_terms": True, "email": "n@x.tn", "password": "secret1"}).json()
    assert login_as(TestClient(app), r2["token"]).get("/me").json()["contact_channel"] == "email"  # version bêta: e-mail par défaut


def test_automatic_reminders_24h_and_2h(client, monkeypatch):
    monkeypatch.setattr('app.notify.EMAIL_ONLY', False)  # choix du joueur (WhatsApp, SMS, e-mail): version après la bêta
    from app.models import SessionReminder
    from app.notify import Notifier
    from app.services.session_reminders import send_due

    Notifier.sent.clear()
    wa = mkplayer(client, name="Sami Ben", contact_channel="whatsapp")["id"]
    mail = mkplayer(client, phone="22 000 333", name="Lina", email="lina@x.tn", contact_channel="email")["id"]
    nochoice = mkplayer(client, phone="22 000 444", name="Omar")["id"]
    start = datetime(2026, 3, 10, 17, 0, tzinfo=timezone.utc)  # 18h00 à Tunis
    client.post("/sessions", json={"start": start.isoformat(), "kind": "groupe", "club": "Club X", "player_ids": [wa, mail, nochoice]})
    db = TestSession()
    notifier = Notifier(FakeSmsProvider())
    assert send_due(db, notifier, now=start - timedelta(hours=30)) == 0  # trop tôt
    assert send_due(db, notifier, now=start - timedelta(hours=23)) == 3  # rappel de la veille
    assert send_due(db, notifier, now=start - timedelta(hours=20)) == 0  # pas deux fois
    assert sorted(ch for ch, _, _ in Notifier.sent) == ["email", "sms", "whatsapp"]  # sans choix: SMS
    body = next(body for _, to, body in Notifier.sent if to == "lina@x.tn")
    # mise en page: salutation, phrase, détails ligne par ligne, signature
    assert body.startswith("Bonjour Lina,\n\nPetit rappel : vous avez une séance de padel demain.")
    assert "Quand : mardi 10 mars, de 18h à 19h\nOù : Club X" in body and body.endswith("À bientôt,\nCoach Test")
    assert send_due(db, notifier, now=start - timedelta(minutes=110)) == 3  # 2 h avant
    assert "commence bientôt" in Notifier.sent[-1][2] and "de 18h à 19h" in Notifier.sent[-1][2]
    assert send_due(db, notifier, now=start - timedelta(minutes=30)) == 0
    assert send_due(db, notifier, now=start + timedelta(minutes=5)) == 0  # séance commencée
    assert sorted(r.kind for r in db.query(SessionReminder)) == ["24h"] * 3 + ["2h"] * 3
    db.close()


def test_no_reminder_for_cancelled_session(client):
    from app.notify import Notifier
    from app.services.session_reminders import send_due

    p = mkplayer(client)["id"]
    start = datetime(2026, 3, 10, 17, 0, tzinfo=timezone.utc)
    s = client.post("/sessions", json={"start": start.isoformat(), "player_ids": [p]}).json()[0]
    client.patch(f"/sessions/{s['id']}", json={"status": "annulee"})
    db = TestSession()
    assert send_due(db, Notifier(FakeSmsProvider()), now=start - timedelta(hours=3)) == 0
    db.close()


def test_payment_without_session_covers_oldest_sessions(client):
    p = mkplayer(client)["id"]
    ids = [client.post("/sessions", json={"start": f"2026-01-0{d}T10:00:00Z", "player_ids": [p], "price_millimes": 60000}).json()[0]["id"] for d in (5, 6)]
    for i in ids:
        client.patch(f"/sessions/{i}", json={"status": "effectuee"})
    client.post("/payments", json={"player_id": p, "amount_millimes": 80000})  # saisi depuis la fiche joueur
    paid = [s["payments"][0]["paid_millimes"] for s in client.get("/sessions").json()]
    assert paid == [60000, 20000]


def test_index_is_never_cached(tmp_path, monkeypatch):
    """Après un déploiement, le navigateur doit recharger index.html (sinon il garde l'ancien design)."""
    import importlib
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<html>app</html>")
    (tmp_path / "assets" / "a-123.js").write_text("x")
    monkeypatch.setenv("STATIC_DIR", str(tmp_path))
    from app import web
    web = importlib.reload(web)
    c = TestClient(web.web)
    assert c.get("/").headers["cache-control"] == "no-cache"
    assert c.get("/invite/abc").headers["cache-control"] == "no-cache"  # route du navigateur -> index.html
    assert "immutable" in c.get("/assets/a-123.js").headers["cache-control"]


def test_undo_completed_session_until_paid(client):
    """Ticket coach n°12: une séance passée devient effectuée toute seule (crédits débités); le coach peut quand
    même l'annuler si elle n'a pas eu lieu (crédits rendus), sauf si un paiement a été encaissé pour elle."""
    p = mkplayer(client)["id"]
    client.post(f"/players/{p}/credits", json={"amount_millimes": 100000, "method": "especes"})
    s = client.post("/sessions", json={"start": "2026-01-05T10:00:00Z", "player_ids": [p], "price_millimes": 60000}).json()[0]
    assert next(x for x in client.get("/sessions").json() if x["id"] == s["id"])["status"] == "effectuee"  # automatiquement
    assert client.get(f"/players/{p}/credits").json()["balance_millimes"] == 40000
    assert client.patch(f"/sessions/{s['id']}", json={"status": "annulee"}).json()["status"] == "annulee"  # pas eu lieu
    assert client.get(f"/players/{p}/credits").json()["balance_millimes"] == 100000  # crédits rendus
    q = mkplayer(client, name="Sans crédits")["id"]  # séance payée en argent (pas en crédits)
    s2 = client.post("/sessions", json={"start": "2026-01-06T10:00:00Z", "player_ids": [q], "price_millimes": 60000}).json()[0]
    client.get("/sessions")
    client.post("/payments", json={"player_id": q, "amount_millimes": 60000, "session_id": s2["id"], "method": "especes"})
    assert client.patch(f"/sessions/{s2['id']}", json={"status": "annulee"}).status_code == 409  # déjà réglée


def test_coach_adds_player_to_session(client):
    a, b, c = (mkplayer(client, phone=f"22 000 00{i}", name=n)["id"] for i, n in enumerate("ABC"))
    s = client.post("/sessions", json={"start": "2026-01-05T10:00:00Z", "kind": "duo", "player_ids": [a]}).json()[0]
    assert client.post(f"/sessions/{s['id']}/players", json={"player_id": b}).json()["player_ids"] == [a, b]
    assert client.post(f"/sessions/{s['id']}/players", json={"player_id": b}).status_code == 409  # déjà dedans
    assert client.post(f"/sessions/{s['id']}/players", json={"player_id": c}).status_code == 409  # complète


# --- Demi-tranches, exercices et préparation de séance ----------------------

@pytest.mark.parametrize("a, ga, b, gb, ok", [
    ("P100+", "M", "P250-", "M", True), ("P100-", "M", "P250+", "M", False),  # tranches voisines: le +/- compte maintenant
    ("P25+", "M", "P50-", "M", True), ("P25-", "F", "P50+", "F", False),
    ("P500-", "F", "P500+", "M", False),  # un homme au-dessus d'une joueuse: non
    ("P500+", "F", "P250+", "M", True),
])
def test_half_tier_compatibility(a, ga, b, gb, ok):
    from app.constants import compatible
    assert compatible(a, ga, b, gb) is ok


def test_half_tier_categories(client):
    for cat in ("P25-", "P25+", "P1000+"):
        assert mkplayer(client, name=cat, category=cat)["category"] == cat
    assert client.post("/players", json={"name": "X", "phone": "22123456", "category": "P2000+"}).status_code == 422


def test_exercise_library(client):
    lib = client.get("/exercises").json()
    assert len(lib) >= 30 and not any(e["mine"] for e in lib)  # exercices proposés par l'application
    builtin = lib[0]["id"]
    assert client.put(f"/exercises/{builtin}", json={"name": "x", "themes": ["Smash"]}).status_code == 404  # non modifiable
    e = client.post("/exercises", json={"name": "Smash sur cible", "description": "Cerceau au sol", "themes": ["Smash", "Physique"], "duration_min": 20}).json()
    assert e["mine"] and e["themes"] == ["Smash", "Physique"]
    assert client.post("/exercises", json={"name": "Sans thème", "themes": []}).status_code == 422
    assert client.put(f"/exercises/{e['id']}", json={"name": "Smash sur cible", "themes": ["Smash"], "max_players": 2}).json()["max_players"] == 2
    other = register("other@b.tn")
    assert all(not x["mine"] for x in other.get("/exercises").json())  # chacun ses exercices
    assert other.delete(f"/exercises/{e['id']}").status_code == 404
    assert client.delete(f"/exercises/{e['id']}").status_code == 200


def test_session_plan_from_weaknesses(client):
    a, b = mkplayer(client, name="Ali")["id"], mkplayer(client, phone="22 000 111", name="Bea")["id"]
    for pid, stroke, score in ((a, "Bandeja", 1), (a, "Smash", 4), (b, "Bandeja", 2), (b, "Lob", 2), (b, "Volée", 3)):
        client.post(f"/players/{pid}/skills", json={"stroke": stroke, "score": score})
    s = client.post("/sessions", json={"start": "2026-03-10T17:00:00Z", "kind": "duo", "duration_min": 90, "player_ids": [a, b]}).json()[0]
    info = client.get(f"/sessions/{s['id']}/plan").json()
    assert info["recommended"][:2] == ["Bandeja", "Lob"] and info["plan"] is None
    assert {p["name"]: [w["theme"] for w in p["weak"]] for p in info["players"]} == {"Ali": ["Bandeja"], "Bea": ["Bandeja", "Lob"]}
    mine = client.post("/exercises", json={"name": "Ma bandeja", "themes": ["Bandeja"], "min_players": 2, "max_players": 2}).json()
    plan = client.post(f"/sessions/{s['id']}/plan/generate", json={"themes": info["recommended"], "seed": 1}).json()
    items = plan["items"]
    assert sum(i["duration_min"] for i in items) == 90 and items[0]["kind"] == "echauffement" and items[-1]["kind"] == "retour"
    assert [i["start_min"] for i in items] == [sum(x["duration_min"] for x in items[:k]) for k in range(len(items))]
    assert mine["id"] in [i["exercise_id"] for i in items]  # les exercices du coach passent en premier
    assert len({i["exercise_id"] for i in items}) == len(items)  # pas deux fois le même
    # le coach ignore la recommandation et choisit lui-même; séance individuelle de 60 min
    solo = client.post("/sessions", json={"start": "2026-03-11T17:00:00Z", "duration_min": 60, "player_ids": [a]}).json()[0]
    p2 = client.post(f"/sessions/{solo['id']}/plan/generate", json={"themes": ["Service"]}).json()
    assert sum(i["duration_min"] for i in p2["items"]) == 60 and all(i["theme"] in ("Échauffement", "Service", "Jeu") for i in p2["items"])
    assert all(i["kind"] != "jeu" or "1 contre" not in i["name"] for i in p2["items"])
    assert client.put(f"/sessions/{s['id']}/plan", json=plan).json() == {"ok": True}
    assert client.get(f"/sessions/{s['id']}/plan").json()["plan"]["items"] == items


# --- Prise de rendez-vous tous coachs, page coach ---------------------------

def _day_of(iso):
    from app.services.common import TUNIS
    return datetime.fromisoformat(iso).astimezone(TUNIS).date().isoformat()


def test_booking_without_credits_makes_balance_negative(client):
    open_week(client)
    p, pc = player_client(client)
    slot = pc.get("/me/slots").json()[0]
    free_court(client, slot)
    r = pc.post("/me/book", json={"kind": "individuel", "start": slot}).json()  # validation automatique (terrain libre)
    assert r["status"] == "confirmee" and r["charged_millimes"] == 0 and r["credits_millimes"] == 0  # payé après la séance
    s = client.get("/sessions").json()[0]
    assert s["price_millimes"] == 60000
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    unpaid = client.get("/dashboard").json()["unpaid"]
    assert [(u["amount_millimes"], u["negative_balance_millimes"]) for u in unpaid] == [(60000, 0)]  # dû une seule fois, pas de dette de crédits


def test_player_books_with_another_coach_and_sees_coach_page(client):
    open_week(client)
    p, pc = player_client(client, name="Sami Ben", gender="M", category="P250+")
    # un second coach, avec son club et un terrain déjà réservé
    other = register("coach2@b.tn")
    open_week(other)
    other.put("/booking/settings", json={**other.get("/booking/settings").json(), "bio": "Ancien joueur pro.", "specialties": ["Smash", "Bandeja", "Inconnu"]})
    club = other.post("/clubs", json={"name": "Club Carthage", "phone": "71 000 000"}).json()
    confirm_clubs()
    slots = pc.get("/me/slots").json()
    day = _day_of(slots[3])
    coaches = pc.get("/me/coaches").json()
    assert [c["mine"] for c in coaches] == [True, False] and coaches[1]["clubs"] == ["Club Carthage"]
    page = pc.get(f"/me/coaches/{coaches[1]['id']}").json()
    assert page["bio"] == "Ancien joueur pro." and page["specialties"] == ["Smash", "Bandeja"] and len(page["availability"]) == 7
    assert "Club Carthage" in pc.get("/me/clubs").json()
    # seul: d'abord les créneaux où le coach a déjà un terrain
    target = next(x for x in slots if _day_of(x) == day and datetime.fromisoformat(x).astimezone(timezone.utc).hour >= 15)
    other.post("/court-bookings/manual", json={"club_id": club["id"], "start": target, "duration_min": 60})
    off = pc.get(f"/me/offers?day={day}&kind=individuel&club=club carthage").json()
    assert [x["start"][:16] for x in off["slots_with_court"]] == [target[:16]] and off["slots_with_court"][0]["coach"]["name"] == "Coach Test"
    assert all(x["coach"]["id"] == coaches[1]["id"] for x in off["slots_other"])  # filtre club: seul ce coach y travaille
    assert pc.get(f"/me/offers?day={day}&kind=individuel&period=matin").json()["slots_with_court"] == []
    # réservation chez le second coach: une fiche est créée chez lui, reliée au compte
    r = pc.post("/me/book", json={"kind": "individuel", "start": off["slots_with_court"][0]["start"], "coach_id": coaches[1]["id"]}).json()
    assert r["status"] == "confirmee" and r["coach_name"] == "Coach Test" and r["credits_millimes"] == 0
    theirs = other.get("/players").json()
    assert [(x["name"], x["category"], x["has_account"]) for x in theirs] == [("Sami Ben", "P250+", True)]
    mine = pc.get("/me/sessions").json()["upcoming"]
    assert len(mine) == 1 and mine[0]["club"] == "Club Carthage"
    assert {w["coach_id"] for w in pc.get("/me").json()["wallets"]} == {coaches[0]["id"], coaches[1]["id"]}
    # en groupe: le groupe déjà formé chez le second coach est proposé, avec de nouveaux créneaux
    host = other.post("/players", json={"name": "Host", "phone": "22 999 999", "category": "P250-"}).json()
    t0 = datetime.fromisoformat(target)
    g_start = next(x for x in slots if _day_of(x) == day and abs(datetime.fromisoformat(x) - t0) >= timedelta(hours=2))
    g = other.post("/sessions", json={"start": g_start, "kind": "groupe", "open": True, "player_ids": [host["id"]], "price_millimes": 30000, "club_id": club["id"]}).json()[0]
    # (à moins de 24 h, il faut accepter d'être 2: plus le temps de compléter un groupe de 3)
    off = pc.get(f"/me/offers?day={day}&kinds=duo,groupe").json()
    assert [x["session_id"] for x in off["groups"]] == [g["id"]]
    if not off["slots_other"]:  # jour à moins de 24 h: on ne peut pas ouvrir seul un nouveau duo/groupe
        assert off["too_late"] == ["duo", "groupe"]
    assert pc.post("/me/book", json={"session_id": g["id"], "kinds": ["duo", "groupe"]}).json()["status"] in ("confirmee", "acceptee")
    assert pc.get(f"/me/offers?day={day}&kinds=duo,groupe").json()["groups"] == []  # déjà inscrit


# --- Formules multiples, durées par formule, happy hours, promotions ---------

def test_player_chooses_duration_happy_hours_and_multiple_kinds(client):
    """Le joueur choisit la durée: seul = toujours 1 h; à deux / en groupe = 1 h, 1 h 30 (par défaut) ou les deux.
    Prix du coach par heure et par joueur, 1 h 30 au prorata (x 1,5)."""
    open_week(client)  # 60 / 40 / 30 TND l'heure
    st = client.get("/booking/settings").json()
    hh = [{"weekday": d, "start_time": "09:00", "end_time": "12:00", "discount_millimes": 15000} for d in range(7)]  # heures creuses: -15 TND
    st = client.put("/booking/settings", json={**st, "happy_hours": hh}).json()
    assert client.put("/booking/settings", json={**st, "happy_hours": [{**hh[0], "discount_millimes": 0}]}).status_code == 422
    p, pc = player_client(client)
    day = _day_of(pc.get("/me/slots").json()[-1])
    utc = lambda x: datetime.fromisoformat(x["start"].replace("Z", "+00:00")).astimezone(timezone.utc)  # noqa: E731
    off = pc.get(f"/me/offers?day={day}&kinds=individuel,groupe&groupe_min=90").json()
    morning = next(x for x in off["slots_other"] if utc(x).hour == 8 and utc(x).minute == 0)  # 9 h à Tunis
    opts = {(o["kind"], o["duration_min"]): o for o in morning["options"]}
    assert set(opts) == {("individuel", 60), ("groupe", 90)}  # jamais seul 1 h 30, groupe seulement 1 h 30 (son choix)
    assert opts[("individuel", 60)]["price_millimes"] == 45000 and opts[("individuel", 60)]["reason"] == "happy_hour"  # 60 - 15
    assert opts[("groupe", 90)]["base_millimes"] == 45000 and opts[("groupe", 90)]["price_millimes"] == 30000  # 30 TND/h x 1,5 - 15
    both = pc.get(f"/me/offers?day={day}&kinds=groupe&groupe_min=60,90").json()["slots_other"]
    assert {o["duration_min"] for x in both for o in x["options"]} == {60, 90}  # les deux durées, chacune son prix
    last = [x for x in off["slots_other"] if any(o["duration_min"] == 90 for o in x["options"])][-1]
    assert utc(last).strftime("%H:%M") == "18:30"  # un groupe d'1 h 30 ne dépasse pas 21 h
    # seul: toujours 1 h
    assert pc.post("/me/book", json={"kind": "individuel", "start": morning["start"], "kinds": ["individuel"], "minutes": 90}).status_code == 409
    # 1 h: seul ou groupe d'1 h 30 -> à 1 h seule la formule « seul » reste
    r = pc.post("/me/book", json={"kind": "individuel", "start": morning["start"], "kinds": ["individuel", "groupe"], "minutes": 60, "durations": {"groupe": [90]}}).json()
    req = client.get("/booking/requests").json()[0]
    assert req["accepted_kinds"] == ["individuel"] and req["kind"] == "individuel" and req["duration_min"] == 60 and req["price_millimes"] == 45000
    # en groupe 1 h 30, juste après (sans trou)
    p2, pc2 = player_client(client, name="Gaby", phone="20444555")
    t0 = utc(morning)
    later = [x for x in pc2.get(f"/me/offers?day={day}&kinds=groupe&groupe_min=90").json()["slots_other"] if utc(x) > t0]
    assert utc(later[0]) == t0 + timedelta(minutes=60)
    r2 = pc2.post("/me/book", json={"kind": "groupe", "start": later[0]["start"], "kinds": ["groupe"], "minutes": 90, "durations": {"groupe": [90]}}).json()
    req2 = next(x for x in client.get("/booking/requests").json() if x["id"] == r2["id"])
    assert (req2["kind"], req2["duration_min"], req2["price_millimes"]) == ("groupe", 90, 30000)
    assert r["status"] == "en_attente" and r["charged_millimes"] == 0  # validation par le coach, rien de débité avant


def test_session_of_another_duration_is_shown_with_a_note(client):
    """Duo d'1 h 30 demandé: une séance à deux d'1 h existante est quand même montrée (« autre durée »);
    le joueur peut la rejoindre en acceptant cette durée."""
    open_week(client)
    a, b = mkplayer(client, name="Host"), None
    start = (datetime.now(timezone.utc) + timedelta(days=3)).replace(hour=9, minute=0, second=0, microsecond=0)
    s = client.post("/sessions", json={"start": start.isoformat(), "kind": "duo", "duration_min": 60, "open": True, "player_ids": [a["id"]]}).json()[0]
    p, pc = player_client(client, phone="20555666")
    g = pc.get(f"/me/offers?day={_day_of(start.isoformat())}&kinds=duo&duo_min=90").json()["groups"]
    assert [(x["session_id"], x["other_duration"]) for x in g] == [(s["id"], True)]
    assert pc.post("/me/book", json={"session_id": s["id"], "kinds": ["duo"], "durations": {"duo": [90]}}).status_code == 409
    r = pc.post("/me/book", json={"session_id": s["id"], "kinds": ["duo"], "durations": {"duo": [60, 90]}})
    assert r.status_code == 201 and r.json()["price_millimes"] == 40000  # 1 h à deux


def test_coach_refunds_an_absent_player(client):
    """Séance effectuée, un joueur n'est pas venu: le coach le rembourse, ses crédits lui reviennent."""
    open_week(client)  # 40 TND l'heure à deux
    a, b = mkplayer(client, name="Ali"), mkplayer(client, name="Bea")
    start = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
    s = client.post("/sessions", json={"start": start, "kind": "duo", "player_ids": [a["id"], b["id"]], "discount_millimes": 0}).json()[0]
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    for x in (a, b):  # la recharge règle d'abord la séance effectuée
        client.post(f"/players/{x['id']}/credits", json={"amount_millimes": 100000})
    bal = lambda x: client.get(f"/players/{x['id']}/credits").json()["balance_millimes"]  # noqa: E731
    assert bal(a) == bal(b) == 60000  # 40 TND l'heure, à deux
    out = client.post(f"/sessions/{s['id']}/refund/{b['id']}").json()
    assert next(x for x in out["payments"] if x["player_id"] == b["id"])["refunded"] is True
    assert bal(b) == 100000 and bal(a) == 60000
    assert client.post(f"/sessions/{s['id']}/refund/{b['id']}").status_code == 409  # pas deux fois
    # toujours tout ce qu'il a payé (même si une somme est envoyée)
    client.post(f"/sessions/{s['id']}/refund/{a['id']}", json={"amount_millimes": 15000})
    assert bal(a) == 100000
    client.patch(f"/sessions/{s['id']}", json={"status": "prevue"})  # retour à « prévue »: rien n'est rendu deux fois
    assert bal(b) == 100000


def test_promotion_on_reserved_court_notifies_players(client, monkeypatch):
    monkeypatch.setattr('app.notify.EMAIL_ONLY', False)  # choix du joueur (WhatsApp, SMS, e-mail): version après la bêta
    from app.notify import Notifier
    open_week(client)
    p, pc = player_client(client, contact_channel="whatsapp")
    mkplayer(client, phone="22 000 999", name="Sans compte")
    slot = pc.get("/me/slots").json()[5]
    court = free_court(client, slot, minutes=60)
    Notifier.sent.clear()
    assert client.get(f"/promotions/preview?court_booking_id={court['id']}&discount_millimes=18000").json()["recipients"] == 2
    promo = client.post("/promotions", json={"court_booking_id": court["id"], "discount_millimes": 18000}).json()
    assert promo["notified_count"] == 2 and promo["prices"]["individuel"] == 42000
    assert sorted(ch for ch, _, _ in Notifier.sent) == ["sms", "whatsapp"] and "-18 TND" in Notifier.sent[0][2]
    assert [x["id"] for x in pc.get("/me/promotions").json()] == [promo["id"]]
    off = pc.get(f"/me/offers?day={_day_of(slot)}&kinds=individuel").json()
    top = off["slots_with_court"][0]
    assert top["start"][:16] == slot[:16] and top["reason"] == "promo" and top["price_millimes"] == 42000
    pc.post("/me/book", json={"kind": "individuel", "start": top["start"]})
    assert pc.get("/me/promotions").json() == []  # terrain pris: la promotion s'arrête
    assert client.get("/sessions").json()[0]["price_millimes"] == 42000
    other = free_court(client, pc.get("/me/slots").json()[8], minutes=60)
    assert client.post("/promotions", json={"court_booking_id": other["id"], "discount_millimes": 0}).status_code == 422


def test_coach_chooses_clubs(client):
    mkclub(client)  # Padel Club La Marsa
    other = register("coach2@b.tn")
    other.post("/clubs", json={"name": "Club Carthage", "phone": "71 000 000"})
    cat = client.get("/clubs/catalog").json()
    assert cat["mine"] == ["Padel Club La Marsa"] and [k["name"] for k in cat["known"]] == ["Club Carthage"]
    # il rejoint un club connu (téléphone repris), en ajoute un nouveau et quitte La Marsa
    cat = client.put("/clubs/selection", json={"names": ["club carthage"], "new": [{"name": "Hammamet Padel", "phone": "72 111 222"}]}).json()
    assert cat["mine"] == ["Club Carthage", "Hammamet Padel"] and cat["known"] == [{"name": "Padel Club La Marsa", "phone": "+21671123456"}]
    assert [(c["name"], c["phone"]) for c in client.get("/clubs").json()] == [("Club Carthage", "+21671000000"), ("Hammamet Padel", "+21672111222")]
    assert len(client.get("/clubs?all=true").json()) == 3  # La Marsa reste en base (historique)
    confirm_clubs()
    _, pc = player_client(client)
    me_coach = next(c for c in pc.get("/me/coaches").json() if c["mine"])
    assert me_coach["clubs"] == ["Club Carthage", "Hammamet Padel"]
    client.put("/clubs/selection", json={"names": ["Padel Club La Marsa", "Club Carthage", "Hammamet Padel"]})
    assert len(client.get("/clubs").json()) == 3  # réactivé, pas dupliqué



# --- DP-001: débit à la validation du coach, solde négatif autorisé ------------

def test_credits_paid_only_30_min_after_the_session(client):
    """Rien n'est débité à la demande ni à la validation: les crédits paient la séance 30 min après sa fin
    (le temps de payer sur place, de changer le prix ou d'annuler)."""
    from app.models import TrainingSession
    from app.services.booking import complete_finished
    open_week(client, auto_confirm=False)
    p, pc = player_client(client)
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 120000})
    slots = [s for s in pc.get("/me/slots").json() if s[14:16] == "00"]  # heures pleines (grille de 30 min)
    ids = [pc.post("/me/book", json={"kind": "individuel", "start": slots[i]}).json()["id"] for i in (-1, -3, -5)]  # loin: annulable
    bal = lambda: pc.get("/me").json()["credits_millimes"]  # noqa: E731
    for i in ids:
        client.post(f"/booking/requests/{i}/accept", json={})
    assert bal() == 120000 and client.get("/dashboard").json()["unpaid"] == []  # validées: rien de débité, rien de dû
    out = pc.post(f"/me/bookings/{ids[0]}/cancel").json()
    assert out["refunded_millimes"] == 0 and bal() == 120000  # annulée: rien à rendre
    sessions = sorted((x for x in client.get("/sessions").json() if x["status"] == "prevue"), key=lambda x: x["start"])
    first, second = sessions[0], sessions[1]
    # la seconde séance est payée en espèces à la fin (pendant la demi-heure): l'argent s'ajoute aux crédits, qui la paient
    assert client.post("/payments", json={"player_id": p["id"], "amount_millimes": 60000, "session_id": second["id"]}).status_code in (200, 201)
    db = TestSession()
    try:
        ends = []
        for x in (first, second):
            e = datetime.fromisoformat(x["start"].replace("Z", "+00:00")) + timedelta(minutes=x["duration_min"])
            ends.append(e if e.tzinfo else e.replace(tzinfo=timezone.utc))
        assert complete_finished(db, now=ends[0] + timedelta(minutes=10)) == 0  # moins de 30 min après la fin: rien
        assert db.get(TrainingSession, first["id"]).status == "prevue" and bal() == 180000
        assert complete_finished(db, now=ends[0] + timedelta(minutes=31)) == 1  # 30 min passées: effectuée, payée
        assert bal() == 120000
        assert complete_finished(db, now=ends[1] + timedelta(minutes=31)) == 1
    finally:
        db.close()
    assert bal() == 60000  # 120 de crédits + 60 en espèces - 2 séances de 60
    assert client.get("/dashboard").json()["unpaid"] == []

# --- DP-002: vérification de l'e-mail des joueurs ------------------------------

def test_dp002_email_verification(client, monkeypatch):
    from app.notify import OUTBOX
    monkeypatch.setenv("REQUIRE_EMAIL_VERIFICATION", "1")
    OUTBOX.clear()
    open_week(client)
    p = mkplayer(client)
    token = client.post(f"/players/{p['id']}/invite").json()["token"]
    anon = TestClient(app)
    r = anon.post(f"/auth/invite/{token}", json={"accept_terms": True, "email": "sami@x.tn", "password": "secret1", "base": "https://padel.example.tn"}).json()
    pc = login_as(TestClient(app), r["token"])
    # un e-mail avec le lien est parti vers l'adresse du compte
    to, subject, body = OUTBOX[-1]
    assert to == "sami@x.tn" and "Vérifiez" in subject and "https://padel.example.tn/verify/" in body
    me = pc.get("/me").json()
    assert me["email_verified"] is False and me["can_book"] is False
    assert client.get("/players").json()[0]["email_verified"] is False
    # non vérifié: il voit l'appli mais ne peut pas réserver
    slot = pc.get("/me/slots").json()[0]
    assert pc.post("/me/book", json={"kind": "individuel", "start": slot}).status_code == 403
    # renvoi du lien: limité à un par minute, l'ancien lien ne marche plus
    assert pc.post("/me/verify-email/resend", json={}).status_code == 429
    from app.models import Player
    db = TestSession()
    row = db.get(Player, p["id"])
    row.email_token_sent_at = datetime.now(timezone.utc) - timedelta(minutes=2)
    db.commit()
    db.close()
    old_link = body.split("/verify/")[1].split()[0]
    assert pc.post("/me/verify-email/resend", json={}).json()["email"] == "sami@x.tn"
    new_link = OUTBOX[-1][2].split("/verify/")[1].split()[0]
    assert old_link != new_link and anon.post(f"/auth/verify/{old_link}").status_code == 404
    # clic sur le lien: compte vérifié, réservation possible
    assert anon.post(f"/auth/verify/{new_link}").json()["ok"] is True
    assert anon.post(f"/auth/verify/{new_link}").status_code == 404  # usage unique
    assert pc.get("/me").json()["email_verified"] is True
    assert client.get("/players").json()[0]["email_verified"] is True
    assert pc.post("/me/book", json={"kind": "individuel", "start": slot}).status_code == 201


def test_dp002_not_enforced_without_email_sending(client, monkeypatch):
    monkeypatch.delenv("REQUIRE_EMAIL_VERIFICATION", raising=False)
    monkeypatch.delenv("SMTP_HOST", raising=False)
    open_week(client)
    _, pc = player_client(client)
    assert pc.get("/me").json()["can_book"] is True  # aucun e-mail ne peut partir: on ne bloque pas


def test_dp003_old_address_redirects_to_canonical_domain(tmp_path, monkeypatch):
    import importlib
    (tmp_path / "index.html").write_text("<html>app</html>")
    monkeypatch.setenv("STATIC_DIR", str(tmp_path))
    monkeypatch.setenv("CANONICAL_HOST", "padel.exemple.tn")
    from app import web
    web = importlib.reload(web)
    c = TestClient(web.web, base_url="http://141.95.86.176")
    r = c.get("/invite/abc?x=1", follow_redirects=False)
    assert r.status_code == 301 and r.headers["location"] == "https://padel.exemple.tn/invite/abc?x=1"
    assert TestClient(web.web, base_url="https://padel.exemple.tn").get("/").status_code == 200
    assert TestClient(web.web, base_url="http://127.0.0.1:8000").get("/api/health").json() == {"ok": True}  # vérification interne
    monkeypatch.delenv("CANONICAL_HOST")
    importlib.reload(web)


# --- Formules choisies: jamais de séance d'une autre formule ------------------

def test_formulas_are_respected_when_matching_groups(client):
    open_week(client)
    a, pa = player_client(client, name="Ali", phone="20111111")
    b, pb = player_client(client, name="Bea", phone="20222222")
    slots = pa.get("/me/slots").json()
    day = _day_of(slots[-1])
    start = next(x for x in slots if _day_of(x) == day)
    # Ali ne veut que seul ou à deux: il prend le créneau en duo
    r = pa.post("/me/book", json={"kind": "duo", "start": start, "kinds": ["individuel", "duo"]}).json()
    assert r["status"] == "en_attente" or r["status"] == "confirmee"
    req = next(x for x in client.get("/booking/requests").json() if x["name"] == "Ali")
    assert req["accepted_kinds"] == ["individuel", "duo"] and req["max_players"] == 2  # clair pour le coach
    if req["status"] == "en_attente":
        client.post(f"/booking/requests/{req['id']}/accept", json={})
    sid = next(s["id"] for s in client.get("/sessions").json() if s["player_ids"] == [a["id"]])
    # 1. Bea cherche un groupe: la séance d'Ali (duo) ne lui est pas proposée, seulement signalée
    off = pb.get(f"/me/offers?day={day}&kinds=groupe").json()
    assert off["groups"] == [] and off["other_kinds"] == {"duo": 1}
    assert pb.post("/me/book", json={"session_id": sid, "kinds": ["groupe"]}).status_code == 409
    # 2. Bea veut s'entraîner seule: aucun groupe proposé, mais on lui signale ce qui existe
    off = pb.get(f"/me/offers?day={day}&kinds=individuel").json()
    assert off["groups"] == [] and off["other_kinds"] == {"duo": 1}
    assert pb.get("/me/suggestions?kinds=individuel").json() == []
    # si elle reconsidère (duo coché), la séance d'Ali apparaît, et c'est un duo: 1 place, pas plus
    off = pb.get(f"/me/offers?day={day}&kinds=individuel,duo").json()
    assert [g["session_id"] for g in off["groups"]] == [sid] and off["groups"][0]["spots_left"] == 1 and off["other_kinds"] == {}
    rb = pb.post("/me/book", json={"session_id": sid, "kinds": ["individuel", "duo"]})
    assert rb.status_code == 201
    if rb.json()["status"] == "en_attente":
        client.post(f"/booking/requests/{rb.json()['id']}/accept", json={})
    # ils jouent à deux: chacun paie le prix du duo (Ali, seul jusque-là, payait le prix solo)
    prices = {x["name"]: x["price_millimes"] for x in client.get("/booking/requests").json() if x["name"] in ("Ali", "Bea")}
    sess = next(x for x in client.get("/sessions").json() if x["id"] == sid)
    assert sess["kind"] == "duo" and all(v == 40000 for v in prices.values()) or prices == {}
    c, pc = player_client(client, name="Cyr", phone="20333333")
    assert pc.post("/me/book", json={"session_id": sid}).status_code == 409  # complète: le duo reste à 2


# --- Groupes formés par les joueurs: minimum de joueurs, 24 h, 6 h, invitations ----

def _future_slot(pc, min_hours, hour_utc=None):
    now = datetime.now(timezone.utc)
    for x in pc.get("/me/slots").json():
        t = datetime.fromisoformat(x.replace("Z", "+00:00"))
        t = t if t.tzinfo else t.replace(tzinfo=timezone.utc)
        if t - now >= timedelta(hours=min_hours) and (hour_utc is None or t.hour == hour_utc):
            return x


def test_group_waits_for_minimum_then_confirms_and_notifies(client):
    from app.notify import Notifier
    open_week(client, auto_confirm=False)
    a, pa = player_client(client, name="Amel", phone="20111111", gender="F", category="P250+")  # les hommes P250-: 1 cran de moins
    b, pb = player_client(client, name="Bilel", phone="20222222", category="P250-")
    c, pc = player_client(client, name="Chedly", phone="20333333", category="P250-")
    start = _future_slot(pa, 30)
    day = _day_of(start)
    free_court(client, start)
    # Amel veut s'entraîner à deux ou plus: elle prend le créneau (terrain réservé) en duo, le coach accepte
    r = pa.post("/me/book", json={"kind": "duo", "start": start, "kinds": ["duo", "groupe"]}).json()
    client.post(f"/booking/requests/{r['id']}/accept", json={})
    req = next(x for x in client.get("/booking/requests").json() if x["id"] == r["id"])
    assert req["status"] == "attente_joueurs" and (req["players_count"], req["min_needed"]) == (1, 2)
    assert client.get("/booking/summary").json()["waiting_players"] == 1
    assert pa.get("/me/sessions").json()["upcoming"][0]["status"] == "attente_joueurs"
    # une joueuse qui veut s'entraîner seule ne se voit pas proposer cette séance
    solo = pc.get(f"/me/offers?day={day}&kinds=individuel").json()
    assert solo["groups"] == [] and solo["other_kinds"] == {"duo": 1}
    # Bilel (à deux ou plus) la rejoint, le coach accepte: la séance atteint le minimum, Amel est prévenue
    g = pb.get(f"/me/offers?day={day}&kinds=duo,groupe").json()["groups"]
    assert len(g) == 1 and g[0]["missing"] == 0 and g[0]["kind"] == "duo"
    Notifier.sent.clear()
    rb = pb.post("/me/book", json={"session_id": g[0]["session_id"], "kinds": ["duo", "groupe"]}).json()
    client.post(f"/booking/requests/{rb['id']}/accept", json={})
    assert pa.get("/me/sessions").json()["upcoming"][0]["status"] == "confirmee"
    assert any("1 joueur a rejoint" in body and "confirmée" in body for _, _, body in Notifier.sent)
    # les deux acceptent un groupe: la séance reste visible pour qui cherche un groupe (3e joueur)
    g = pc.get(f"/me/offers?day={day}&kinds=groupe").json()["groups"]
    assert len(g) == 1 and g[0]["kind"] == "groupe" and g[0]["spots_left"] == 2


def test_cannot_open_group_alone_within_24h(client):
    open_week(client)
    p, pc = player_client(client)
    soon = pc.get("/me/slots").json()[0]  # dans moins de 24 h
    off = pc.get(f"/me/offers?day={_day_of(soon)}&kinds=groupe").json()
    assert soon[:16] not in [x["start"][:16] for x in off["slots_with_court"] + off["slots_other"]] and "groupe" in off["too_late"]
    assert pc.post("/me/book", json={"kind": "groupe", "start": soon, "kinds": ["groupe"]}).status_code == 409
    assert pc.post("/me/book", json={"kind": "individuel", "start": soon, "kinds": ["individuel", "groupe"]}).status_code == 201


def test_six_hours_before_players_can_reconsider(client):
    from app.notify import Notifier
    from app.services.booking import remind_incomplete
    open_week(client, auto_confirm=False)
    p, pc = player_client(client)
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 100000})
    start = _future_slot(pc, 30)
    r = pc.post("/me/book", json={"kind": "duo", "start": start, "kinds": ["duo"]}).json()  # à deux uniquement
    client.post(f"/booking/requests/{r['id']}/accept", json={})
    assert pc.get("/me").json()["credits_millimes"] == 100000  # rien de débité avant la séance
    Notifier.sent.clear()
    db = TestSession()
    when = datetime.fromisoformat(start.replace("Z", "+00:00"))
    when = when if when.tzinfo else when.replace(tzinfo=timezone.utc)
    assert remind_incomplete(db, now=when - timedelta(hours=7)) == 0  # trop tôt
    assert remind_incomplete(db, now=when - timedelta(hours=5)) == 1
    assert remind_incomplete(db, now=when - timedelta(hours=4)) == 0  # une seule fois
    db.close()
    assert "pas encore assez de joueurs (1/2)" in Notifier.sent[-1][2]
    # il passe en solo: la séance est confirmée, prix du solo (60 TND), différence débitée
    out = pc.post(f"/me/bookings/{r['id']}/formula", json={"kind": "individuel"}).json()
    assert out["status"] == "confirmee" and out["price_millimes"] == 60000 and out["credits_millimes"] == 100000  # prix du solo, payé après la séance
    # annuler une demande dont le groupe ne s'est pas formé est toujours remboursé
    p2, pc2 = player_client(client, name="Ines", phone="20999999")
    r2 = pc2.post("/me/book", json={"kind": "duo", "start": _future_slot(pc2, 30), "kinds": ["duo"]}).json()
    client.post(f"/booking/requests/{r2['id']}/accept", json={})
    assert pc2.post(f"/me/bookings/{r2['id']}/cancel").json()["refunded"] is True


def test_coach_invites_players_who_trained_with_him(client, monkeypatch):
    monkeypatch.setattr('app.notify.EMAIL_ONLY', False)  # choix du joueur (WhatsApp, SMS, e-mail): version après la bêta
    from app.notify import Notifier
    open_week(client)
    host = mkplayer(client, name="Host", category="P250-")
    ok = mkplayer(client, phone="22 000 001", name="Ancien", category="P250+", contact_channel="whatsapp")
    far = mkplayer(client, phone="22 000 002", name="TropFort", category="P1000-")
    mkplayer(client, phone="22 000 003", name="Nouveau", category="P250-")  # jamais entraîné
    for h, pid in ((10, ok["id"]), (12, far["id"])):  # le coach n'est pas à deux séances en même temps
        s = client.post("/sessions", json={"start": f"2026-01-05T{h}:00:00Z", "player_ids": [pid]}).json()[0]
        client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    g = open_duo(client, host, hours=72, kind="groupe")
    inv = client.get(f"/sessions/{g['id']}/invitable").json()
    # tous les joueurs de niveau compatible, ceux déjà entraînés chez lui d'abord (TropFort: trop d'écart)
    assert [(p["name"], p["trained"]) for p in inv["players"]] == [("Ancien", True), ("Nouveau", False)] and inv["spots_left"] == 3
    Notifier.sent.clear()
    assert client.post(f"/sessions/{g['id']}/invite", json={"player_ids": [ok["id"], far["id"]]}).json()["sent"] == 1  # TropFort ignoré
    assert Notifier.sent[0][0] == "whatsapp" and "en groupe" in Notifier.sent[0][2]
    assert [p["name"] for p in client.get("/groups").json()[0]["proposed"]] == ["Ancien"]  # proposition visible dans son appli



def test_price_follows_the_formula_actually_played(client):
    open_week(client, auto_confirm=False)
    a, pa = player_client(client, name="Ali", phone="20111111")
    b, pb = player_client(client, name="Bea", phone="20222222")
    s, ps = player_client(client, name="Solo", phone="20333333")
    for p in (a, b, s):
        client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 100000})
    start = _future_slot(pa, 54)  # à plus de 48 h: un duo peut encore être annulé
    bal = lambda pc: pc.get("/me").json()["credits_millimes"]  # noqa: E731
    # Ali accepte seul ou à deux: validé seul, il paie le solo (60)
    r = pa.post("/me/book", json={"kind": "individuel", "start": start, "kinds": ["individuel", "duo"]}).json()
    client.post(f"/booking/requests/{r['id']}/accept", json={})
    assert pa.get("/me/sessions").json()["upcoming"][0]["status"] in ("confirmee", "acceptee") and bal(pa) == 100000  # payé après la séance
    # Bea le rejoint: ils jouent à deux, chacun paie le duo (40): Ali récupère 20
    sid = next(x["id"] for x in client.get("/sessions").json() if x["player_ids"] == [a["id"]])
    rb = pb.post("/me/book", json={"session_id": sid, "kinds": ["duo"]}).json()
    assert rb["price_millimes"] == 40000
    client.post(f"/booking/requests/{rb['id']}/accept", json={})
    assert bal(pa) == 100000 and bal(pb) == 100000
    # Bea annule (dans les délais): Ali rejoue seul et repaie le solo
    pb.post(f"/me/bookings/{rb['id']}/cancel")
    assert bal(pa) == 100000 and bal(pb) == 100000
    # qui n'a coché que « seul » reste seul: personne ne peut le rejoindre, il paie le solo
    start2 = _future_slot(ps, 54)
    r2 = ps.post("/me/book", json={"kind": "individuel", "start": start2, "kinds": ["individuel"]}).json()
    client.post(f"/booking/requests/{r2['id']}/accept", json={})
    sid2 = next(x["id"] for x in client.get("/sessions").json() if x["player_ids"] == [s["id"]])
    assert pb.post("/me/book", json={"session_id": sid2, "kinds": ["individuel", "duo", "groupe"]}).status_code == 409
    assert bal(ps) == 100000


def test_recurring_manual_courts(client):
    club = mkclub(client)
    from app.services.common import TUNIS
    tomorrow = (datetime.now(TUNIS) + timedelta(days=1)).date()
    start = datetime.combine(tomorrow, datetime.min.time().replace(hour=9), TUNIS).isoformat()
    # tous les jours de 9 h à 10 h pendant une semaine
    r = client.post("/court-bookings/manual", json={"club_id": club["id"], "start": start, "duration_min": 60, "repeat": "daily",
                                                     "until": (tomorrow + timedelta(days=6)).isoformat()}).json()
    assert r["created"] == 7 and r["series_id"]
    free = [c for c in client.get("/court-bookings").json() if c["free"]]
    assert len(free) == 7 and all(datetime.fromisoformat(c["start"]).replace(tzinfo=timezone.utc).astimezone(TUNIS).hour == 9 for c in free)
    # chaque lundi de 17 h à 18 h pendant 4 semaines; les créneaux déjà saisis sont sautés
    monday = tomorrow + timedelta(days=(7 - tomorrow.weekday()) % 7)
    st2 = datetime.combine(monday, datetime.min.time().replace(hour=17), TUNIS).isoformat()
    r2 = client.post("/court-bookings/manual", json={"club_id": club["id"], "start": st2, "repeat": "weekly", "weekdays": [0],
                                                      "until": (monday + timedelta(weeks=3)).isoformat()}).json()
    assert r2["created"] == 4
    again = client.post("/court-bookings/manual", json={"club_id": club["id"], "start": st2, "repeat": "weekly", "weekdays": [0],
                                                         "until": (monday + timedelta(weeks=3)).isoformat()})
    assert again.status_code == 409  # déjà saisis
    assert client.post("/court-bookings/manual", json={"club_id": club["id"], "start": st2, "repeat": "daily",
                                                        "until": (monday + timedelta(days=400)).isoformat()}).status_code == 422
    # supprimer la série à partir du 3e jour: les 2 premiers restent
    third = sorted((c for c in client.get("/court-bookings").json() if c["series_id"] == r["series_id"]), key=lambda c: c["start"])[2]
    assert client.delete(f"/court-bookings/{third['id']}?series=true").json()["deleted"] == 5
    assert len([c for c in client.get("/court-bookings").json() if c["series_id"] == r["series_id"]]) == 2



def test_slots_only_on_reserved_courts_by_default(client):
    from app.services.common import TUNIS
    open_week(client)
    st = client.get("/booking/settings").json()
    client.put("/booking/settings", json={**st, "booking_mode": "terrains"})
    p, pc = player_client(client)
    assert pc.get("/me/slots").json() == []  # aucun terrain réservé: rien à proposer
    club = mkclub(client)
    day = (datetime.now(TUNIS) + timedelta(days=3)).date()
    start = datetime.combine(day, datetime.min.time().replace(hour=8), TUNIS)
    client.post("/court-bookings/manual", json={"club_id": club["id"], "start": start.isoformat(), "duration_min": 240})  # mardi 8 h-12 h
    slots = pc.get("/me/slots").json()
    local = [datetime.fromisoformat(x.replace("Z", "+00:00")).replace(tzinfo=timezone.utc).astimezone(TUNIS) for x in slots]
    # tout début qui ne laisse pas de bout de terrain de moins d'1 h (jamais 8 h 30 ni 10 h 30)
    assert {t.date() for t in local} == {day} and [t.strftime("%H:%M") for t in local] == ["08:00", "09:00", "09:30", "10:00", "11:00"]
    off = pc.get(f"/me/offers?day={day.isoformat()}&kinds=individuel").json()
    assert len(off["slots_with_court"]) == 5 and off["slots_other"] == []
    # réservation de 8 h (validée: terrain libre): la séance prend 8 h-9 h, le reste du bloc reste libre
    assert pc.post("/me/book", json={"kind": "individuel", "start": slots[0]}).json()["status"] == "confirmee"
    left = [datetime.fromisoformat(x.replace("Z", "+00:00")).astimezone(TUNIS).strftime("%H:%M") for x in pc.get("/me/slots").json()]
    assert left == ["09:00", "10:00", "11:00"]  # 9 h 30 laisserait une demi-heure perdue après la séance de 8 h
    free = sorted((c for c in client.get("/court-bookings").json() if c["free"]), key=lambda c: c["start"])
    assert [(datetime.fromisoformat(c["start"].replace("Z", "+00:00")).astimezone(TUNIS).strftime("%H:%M"), c["duration_min"]) for c in free] == [("09:00", 180)]
    # le coach monte lui-même une séance à 10 h dans ce club: elle utilise le terrain libre (pas de doublon)
    s10 = datetime.combine(day, datetime.min.time().replace(hour=10), TUNIS).isoformat()
    client.post("/sessions", json={"start": s10, "club_id": club["id"], "court_booked": True})
    assert sum(1 for c in client.get("/court-bookings").json() if c["free"]) == 2  # 9 h-10 h et 11 h-12 h


def test_court_calendar_states(client):
    open_week(client, auto_confirm=False)
    club = mkclub(client)
    p, pc = player_client(client)
    start = _future_slot(pc, 30)
    free_court(client, start, minutes=240)  # terrain réservé, aucun joueur
    states = lambda: sorted(c["state"] for c in client.get("/court-bookings").json() if c["state"] != "annule")  # noqa: E731
    assert states() == ["libre"]
    r = pc.post("/me/book", json={"kind": "duo", "start": start, "kinds": ["duo"]}).json()
    rq = next(x for x in client.get("/booking/requests").json() if x["id"] == r["id"])
    client.post(f"/booking/requests/{r['id']}/accept", json={"court_booking_id": rq["courts_available"][0]["id"]})
    assert states() == ["incomplet", "libre"]  # 1 joueur sur 2 voulus; le reste du bloc reste libre
    host = mkplayer(client, phone="22 777 777", name="Host")
    later = (datetime.now(timezone.utc) + timedelta(days=5)).replace(minute=0, second=0, microsecond=0)
    client.post("/sessions", json={"start": later.isoformat(), "player_ids": [host["id"]], "club_id": club["id"]})  # SMS au club: demande
    assert states() == ["demande", "incomplet", "libre"]
    cb = next(c for c in client.get("/court-bookings").json() if c["state"] == "demande")
    client.post(f"/court-bookings/{cb['id']}/reply", json={"text": "OUI c'est bon"})
    assert states() == ["complet", "incomplet", "libre"]


# --- Inscription par lien, validation par l'administrateur, portefeuille par coach ---

def test_signup_link_prefilled_and_no_admin_validation(client, monkeypatch):
    from app.notify import OUTBOX
    monkeypatch.setenv("ADMIN_EMAILS", "boss@padel.tn")
    OUTBOX.clear()
    # à l'ajout d'un élève, le lien d'inscription pré-rempli est déjà prêt
    p = mkplayer(client, name="Sami Ben Ali", category="P250-")
    assert p["invite_path"].startswith("/invite/")
    token = p["invite_path"].split("/")[-1]
    anon = TestClient(app)
    info = anon.get(f"/auth/invite/{token}").json()
    assert (info["player_name"], info["phone"], info["category"]) == ("Sami Ben Ali", "+21622123456", "P250-")
    # le joueur complète et corrige son niveau: compte validé tout de suite, aucun message à l'administrateur
    anon.post(f"/auth/invite/{token}", json={"accept_terms": True, "email": "sami@x.tn", "password": "secret1", "category": "P500-"})
    assert not any(to == "boss@padel.tn" for to, _, _ in OUTBOX)
    boss = register("boss@padel.tn")
    assert boss.get("/booking/summary").json()["signups"] == 0 and boss.get("/admin/signups").json() == []
    assert client.get("/admin/signups").status_code == 403  # un coach ordinaire n'a pas accès à l'administration


def test_refused_signup_closes_the_account(client, monkeypatch):
    monkeypatch.setenv("ADMIN_EMAILS", "boss@padel.tn")
    p, pc = player_client(client)
    boss = register("boss@padel.tn")
    assert boss.post(f"/admin/signups/{p['id']}/refuse").json()["ok"]
    assert pc.get("/me").status_code == 401
    assert TestClient(app).post("/auth/login", json={"email": f"p{p['id']}@x.tn", "password": "secret1"}).status_code == 401
    assert client.get("/players").json()[0]["has_account"] is False  # le coach peut renvoyer un lien


def test_coach_sees_only_own_players(client):
    mkplayer(client, name="Mon élève")
    other = register("other@b.tn")
    q = mkplayer(other, name="Élève d'un autre", phone="98 765 432")
    assert [p["name"] for p in client.get("/players").json()] == ["Mon élève"]
    assert client.put(f"/players/{q['id']}", json={"name": "x", "phone": "22 000 000"}).status_code == 404
    assert client.post(f"/players/{q['id']}/credits", json={"amount_millimes": 1000}).status_code == 404


def test_wallet_per_coach_with_credits_and_dues(client):
    p, pc = player_client(client)
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 200000})
    s = client.post("/sessions", json={"start": (datetime.now(timezone.utc) - timedelta(days=1)).isoformat(), "kind": "individuel",
                                       "price_millimes": 60000, "player_ids": [p["id"]]}).json()[0]
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    # la séance effectuée est payée avec les crédits: un seul solde, jamais solde et impayé en même temps
    [w] = pc.get("/me").json()["wallets"]
    assert (w["coach_name"], w["credits_millimes"], w["due_millimes"]) == ("Coach Test", 140000, 0)
    assert client.get("/sessions").json()[0]["payments"][0]["credit_millimes"] == 60000
    # retour à « prévue »: crédits rendus; de nouveau effectuée: débités une seule fois
    client.patch(f"/sessions/{s['id']}", json={"status": "prevue"})
    assert pc.get("/me").json()["wallets"][0]["credits_millimes"] == 200000
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    assert pc.get("/me").json()["wallets"][0]["credits_millimes"] == 140000


def test_no_credits_means_debt_then_recharge_settles_it(client):
    p, pc = player_client(client)
    for d in (2, 1):
        s = client.post("/sessions", json={"start": (datetime.now(timezone.utc) - timedelta(days=d)).isoformat(), "kind": "individuel",
                                           "price_millimes": 60000, "player_ids": [p["id"]]}).json()[0]
        client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    w = pc.get("/me").json()["wallets"][0]
    assert (w["credits_millimes"], w["due_millimes"]) == (0, 120000)  # rien en crédits: dans le rouge
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 200000})  # la recharge règle les deux séances
    w = pc.get("/me").json()["wallets"][0]
    assert (w["credits_millimes"], w["due_millimes"]) == (80000, 0)
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 0})  # refusé, sans effet
    p2, pc2 = player_client(client, phone="98 111 222", name="Ali")
    client.post(f"/players/{p2['id']}/credits", json={"amount_millimes": 50000})
    s = client.post("/sessions", json={"start": (datetime.now(timezone.utc) - timedelta(days=1, hours=3)).isoformat(), "kind": "individuel",
                                       "price_millimes": 60000, "player_ids": [p2["id"]]}).json()[0]
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    w = pc2.get("/me").json()["wallets"][0]
    assert (w["credits_millimes"], w["due_millimes"]) == (0, 10000)  # crédits insuffisants: le reste en impayé


def test_late_cancel_replaced_by_another_player(client):
    """Après le délai (24 h seul, 48 h à deux ou en groupe), le joueur envoie un lien: un autre joueur prend sa place,
    paie avec ses crédits, et celui qui part récupère les siens."""
    open_week(client)
    p, pc = player_client(client, category="P250-")
    q, qc = player_client(client, name="Rim", phone="20111222", category="P250-")
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 100000})
    start = _future_slot(pc, 30)  # entre 24 et 48 h: un duo ne peut plus être annulé
    free_court(client, start)
    r = pc.post("/me/book", json={"kind": "duo", "start": start, "kinds": ["duo"]}).json()
    client.post(f"/booking/requests/{r['id']}/accept", json={})
    sid = next(x["id"] for x in client.get("/sessions").json() if x["player_ids"] == [p["id"]])
    client.post(f"/booking/requests/{qc.post('/me/book', json={'session_id': sid, 'kinds': ['duo']}).json()['id']}/accept", json={})
    assert pc.post(f"/me/bookings/{r['id']}/cancel").status_code == 409
    path = pc.post(f"/me/bookings/{r['id']}/replacement").json()["path"]
    token = path.split("/")[-1]
    anon = TestClient(app)
    info = anon.get(f"/replace/{token}").json()
    assert info["leaving"] == "Sami" and info["coach_name"] == "Coach Test"
    assert pc.post(f"/replace/{token}/take").status_code == 409  # pas sa propre place
    # un ami sans compte s'inscrit depuis le lien et prend la place (dans le rouge: pas encore de crédits)
    out = anon.post(f"/replace/{token}/signup", json={"name": "Ali Ben Salah", "phone": "98 123 000", "email": "ali@x.tn",
                                                      "password": "secret1", "category": "P250+"}).json()
    ali = login_as(TestClient(app), out["token"])
    [mine] = ali.get("/me/sessions").json()["upcoming"]
    assert mine["status"] in ("confirmee", "acceptee", "attente_joueurs")
    w = ali.get("/me").json()["wallets"][0]
    assert w["due_millimes"] == 0  # rien n'est dû avant la séance
    assert pc.get("/me").json()["wallets"][0]["credits_millimes"] == 100000  # Sami n'a rien payé
    assert pc.get("/me/sessions").json()["upcoming"] == []
    names = {x["name"] for x in client.get("/players").json()}
    assert "Ali Ben Salah" in names  # le remplaçant devient élève du coach
    assert anon.get(f"/replace/{token}").status_code == 404  # lien à usage unique


def test_replacement_requires_compatible_level(client):
    open_week(client)
    p, pc = player_client(client, category="P1000-")
    q, qc = player_client(client, name="Rim", phone="20111222", category="P1000-")
    start = _future_slot(pc, 30)
    free_court(client, start)
    r = pc.post("/me/book", json={"kind": "duo", "start": start, "kinds": ["duo"]}).json()
    client.post(f"/booking/requests/{r['id']}/accept", json={})
    sid = next(x["id"] for x in client.get("/sessions").json() if x["player_ids"] == [p["id"]])
    r2 = qc.post("/me/book", json={"session_id": sid, "kinds": ["duo"]}).json()
    client.post(f"/booking/requests/{r2['id']}/accept", json={})
    token = qc.post(f"/me/bookings/{r2['id']}/replacement").json()["path"].split("/")[-1]
    _, low = player_client(client, name="Novice", phone="20333444", category="P25-")
    assert low.post(f"/replace/{token}/take").status_code == 409  # trop d'écart avec Sami


def test_coach_made_session_can_be_cancelled_or_handed_over(client):
    """Séance montée par le coach (sans réservation en ligne): mêmes règles que les réservations du joueur."""
    p, pc = player_client(client, category="P250-")
    q, qc = player_client(client, name="Rim", phone="20111222", category="P250-")
    far = (datetime.now(timezone.utc) + timedelta(days=5)).replace(minute=0, second=0, microsecond=0)
    near = (datetime.now(timezone.utc) + timedelta(hours=30)).replace(minute=0, second=0, microsecond=0)
    s1 = client.post("/sessions", json={"start": far.isoformat(), "kind": "duo", "price_millimes": 80000, "price_mode": "groupe", "player_ids": [p["id"], q["id"]]}).json()[0]
    s2 = client.post("/sessions", json={"start": near.isoformat(), "kind": "duo", "price_millimes": 80000, "price_mode": "groupe", "player_ids": [p["id"], q["id"]]}).json()[0]
    up = {x["session_id"]: x for x in pc.get("/me/sessions").json()["upcoming"]}
    assert up[s1["id"]]["can_cancel"] is True and up[s2["id"]]["can_cancel"] is False  # duo: 48 h avant
    # annulation dans les délais: Sami quitte la séance, Rim reste
    b1 = pc.post(f"/me/sessions/{s1['id']}/booking").json()["booking_id"]
    assert pc.post(f"/me/bookings/{b1}/cancel").status_code == 200
    assert next(x for x in client.get("/sessions").json() if x["id"] == s1["id"])["player_ids"] == [q["id"]]
    # hors délai: pas d'annulation, mais un lien pour se faire remplacer
    b2 = pc.post(f"/me/sessions/{s2['id']}/booking").json()["booking_id"]
    assert pc.post(f"/me/bookings/{b2}/cancel").status_code == 409
    token = pc.post(f"/me/bookings/{b2}/replacement").json()["path"].split("/")[-1]
    _, ali = player_client(client, name="Ali", phone="20333444", category="P250+")
    assert ali.post(f"/replace/{token}/take").status_code == 200
    names = {pl["id"]: pl["name"] for pl in client.get("/players").json()}
    assert sorted(names[i] for i in next(x for x in client.get("/sessions").json() if x["id"] == s2["id"])["player_ids"]) == ["Ali", "Rim"]


def test_beta_everything_by_email(client):
    """Version bêta: tous les messages aux joueurs partent par e-mail, quel que soit leur choix; le coach reçoit
    aussi les siens (demande, annulation)."""
    from app.notify import OUTBOX, Notifier
    open_week(client, auto_confirm=False)
    p, pc = player_client(client, contact_channel="whatsapp")
    OUTBOX.clear()
    Notifier.sent.clear()
    r = pc.post("/me/book", json={"kind": "individuel", "start": _future_slot(pc, 60)}).json()
    assert ("a@b.tn", "Nouveau joueur : demande de Sami") in [(to, subj) for to, subj, _ in OUTBOX]  # e-mail au coach (premier contact)
    client.post(f"/booking/requests/{r['id']}/accept", json={})
    assert all(ch == "email" for ch, _, _ in Notifier.sent) and Notifier.sent
    assert any(subj == "Votre séance de padel est confirmée" for _, subj, _ in OUTBOX)
    pc.post(f"/me/bookings/{r['id']}/cancel")
    assert any(subj == "Sami a annulé" for _, subj, _ in OUTBOX)
    # refus et recharge: e-mails aussi
    r2 = pc.post("/me/book", json={"kind": "individuel", "start": _future_slot(pc, 80)}).json()
    client.post(f"/booking/requests/{r2['id']}/refuse")
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 50000})
    subjects = [subj for to, subj, _ in OUTBOX if to == f"p{p['id']}@x.tn"]
    assert "Votre demande de séance n'a pas pu être acceptée" in subjects and "Recharge de crédits" in subjects


def test_coach_announces_free_court_to_chosen_players(client):
    from app.notify import OUTBOX
    p, pc = player_client(client)
    q, qc = player_client(client, name="Rim", phone="20111222")
    start = (datetime.now(timezone.utc) + timedelta(days=3)).replace(minute=0, second=0, microsecond=0)
    cb = free_court(client, start.isoformat(), minutes=240)
    data = client.get(f"/court-bookings/{cb['id']}/announce").json()
    assert {x["name"] for x in data["players"]} == {"Sami", "Rim"} and "créneau est disponible" in data["message"] and " à " in data["message"]
    OUTBOX.clear()
    assert client.post(f"/court-bookings/{cb['id']}/announce", json={"player_ids": [q["id"]], "message": ""}).json()["sent"] == 1
    assert [to for to, _, _ in OUTBOX] == [f"p{q['id']}@x.tn"]  # seulement le joueur choisi
    other = register("other@b.tn")
    assert other.get(f"/court-bookings/{cb['id']}/announce").status_code == 404


def test_complete_session_from_planning_opens_it(client):
    """Séance à deux montée par le coach, fermée: l'inviter l'ouvre, le joueur invité peut accepter."""
    a = mkplayer(client, name="Ali")
    p, pc = player_client(client, name="Rim", phone="20111222")
    past = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()
    s0 = client.post("/sessions", json={"start": past, "kind": "individuel", "player_ids": [p["id"]]}).json()[0]
    client.patch(f"/sessions/{s0['id']}", json={"status": "effectuee"})  # Rim s'est déjà entraînée ici
    start = (datetime.now(timezone.utc) + timedelta(days=3)).replace(minute=0, second=0, microsecond=0).isoformat()
    s = client.post("/sessions", json={"start": start, "kind": "duo", "open": False, "player_ids": [a["id"]]}).json()[0]
    assert [x["id"] for x in client.get(f"/sessions/{s['id']}/invitable").json()["players"]] == [p["id"]]
    client.post(f"/sessions/{s['id']}/invite", json={"player_ids": [p["id"]]})
    prop = pc.get("/me/proposals").json()[0]
    assert pc.post(f"/me/proposals/{prop['id']}/accept").status_code == 200
    assert sorted(next(x for x in client.get("/sessions").json() if x["id"] == s["id"])["player_ids"]) == sorted([a["id"], p["id"]])


def test_admin_manages_players_coaches_and_clubs(client, monkeypatch):
    monkeypatch.setenv("ADMIN_EMAILS", "boss@padel.tn")
    boss = register("boss@padel.tn")
    assert client.get("/admin/players").status_code == 403  # réservé à l'administrateur
    # un coach ajouté par l'administrateur peut se connecter
    new = boss.post("/admin/coaches", json={"name": "Coach Neuf", "email": "neuf@padel.tn"}).json()
    assert TestClient(app).post("/auth/login", json={"email": "neuf@padel.tn", "password": new["password"]}).json()["role"] == "coach"
    # élève ajouté chez un coach: dans sa liste, avec son lien d'inscription
    coach_id = next(c["id"] for c in boss.get("/admin/coaches").json() if c["email"] == "a@b.tn")
    added = boss.post("/admin/players", json={"name": "Lina", "phone": "20 000 111", "coach_id": coach_id}).json()
    assert added["invite_path"].startswith("/invite/") and [p["name"] for p in client.get("/players").json()] == ["Lina"]
    # joueur avec compte chez deux coachs: supprimer la fiche compte garde l'accès chez l'autre coach
    p, pc = player_client(client, name="Sami", phone="22 123 456")
    other = register("other@b.tn")
    assert other.get("/booking/settings").status_code == 403  # en attente de l'administrateur
    confirm_coach(boss, "other@b.tn")
    other.put("/booking/settings", json={"auto_confirm": False, "slot_minutes": 60, "price_individuel": 60000, "price_duo": 40000,
                                         "price_groupe": 30000, "cancel_hours": 24, "booking_mode": "disponibilites",
                                         "availability": [{"weekday": d, "start_time": "09:00", "end_time": "21:00"} for d in range(7)]})
    other_id = next(c["id"] for c in boss.get("/admin/coaches").json() if c["email"] == "other@b.tn")
    when = (datetime.now(timezone.utc) + timedelta(days=3)).replace(hour=9, minute=0, second=0, microsecond=0)  # 10 h à Tunis
    assert pc.post("/me/book", json={"kind": "individuel", "start": when.isoformat(), "coach_id": other_id}).status_code == 201
    s = client.post("/sessions", json={"start": (datetime.now(timezone.utc) + timedelta(days=4)).isoformat(), "kind": "individuel", "player_ids": [p["id"]]}).json()[0]
    assert boss.delete(f"/admin/players/{p['id']}").json()["ok"]
    assert next(x for x in client.get("/sessions").json() if x["id"] == s["id"])["status"] == "annulee"  # restée vide
    again = TestClient(app).post("/auth/login", json={"email": f"p{p['id']}@x.tn", "password": "secret1"}).json()
    assert again["role"] == "player"  # la fiche chez l'autre coach est devenue le compte
    # supprimer un coach: ses élèves et ses séances disparaissent
    assert boss.delete(f"/admin/coaches/{coach_id}").json()["ok"]
    assert all(x["coach_id"] != coach_id for x in boss.get("/admin/players").json())
    assert client.get("/players").status_code == 401
    # clubs: ajout au catalogue, puis retrait
    boss.post("/admin/clubs", json={"name": "Padel Arena Sousse", "phone": "73 000 000"})
    assert "Padel Arena Sousse" in [c["name"] for c in other.get("/clubs/catalog").json()["known"]]
    assert boss.delete("/admin/clubs/padel arena sousse").json()["ok"]
    assert "Padel Arena Sousse" not in [c["name"] for c in other.get("/clubs/catalog").json()["known"]]
    assert boss.delete(f"/admin/coaches/{next(c['id'] for c in boss.get('/admin/coaches').json() if c['email'] == 'boss@padel.tn')}").status_code == 409


def test_player_contact_must_be_unique(client):
    p, pc = player_client(client, name="Sami")
    mine = pc.get("/me").json()["email"]
    # e-mail déjà pris (joueur, ou compte coach, quelle que soit la casse) ou téléphone déjà dans mes joueurs: refusé
    r = client.post("/players", json={"name": "Neuf", "phone": "20 999 000", "email": mine.upper()})
    assert r.status_code == 409 and "Sami" in r.json()["detail"]
    r = client.post("/players", json={"name": "Neuf", "phone": "20 999 000", "email": "A@B.tn"})
    assert r.status_code == 409 and "coach" in r.json()["detail"]
    r = client.post("/players", json={"name": "Neuf", "phone": "22 123 456"})
    assert r.status_code == 409 and "numéro" in r.json()["detail"]
    # vérification pendant la saisie
    chk = client.get("/players/check", params={"email": mine, "phone": "22123456"}).json()
    assert chk["email"] and chk["phone"]
    assert client.get("/players/check", params={"email": "libre@x.tn", "phone": "20 999 000"}).json() == {"email": None, "phone": None}
    assert client.get("/players/check", params={"email": mine, "phone": "22123456", "exclude": p["id"]}).json() == {"email": None, "phone": None}
    # un autre coach peut avoir le même numéro (même personne chez deux coachs)
    assert register("other@b.tn").post("/players", json={"name": "Sami", "phone": "22 123 456"}).status_code == 201


def test_signup_never_fails_when_email_sending_fails(client, monkeypatch):
    """SMTP mal réglé: l'inscription aboutit quand même (l'e-mail est seulement journalisé comme non envoyé)."""
    import smtplib
    monkeypatch.setenv("SMTP_HOST", "smtp.invalid")
    monkeypatch.setenv("REQUIRE_EMAIL_VERIFICATION", "0")
    monkeypatch.setattr(smtplib, "SMTP", lambda *a, **k: (_ for _ in ()).throw(OSError("serveur injoignable")))
    p = client.post("/players", json={"name": "Lina", "phone": "20 777 888", "email": "a@b.tn"})
    assert p.status_code == 409  # e-mail du coach: refusé dès la création
    p = client.post("/players", json={"name": "Lina", "phone": "20 777 888"}).json()
    anon = TestClient(app)
    r = anon.post(f"/auth/invite/{p['invite_path'].split('/')[-1]}", json={"accept_terms": True, "email": "a@b.tn", "password": "secret1"})
    assert r.status_code == 409 and "déjà utilisée" in r.json()["detail"]
    r = anon.post(f"/auth/invite/{p['invite_path'].split('/')[-1]}", json={"accept_terms": True, "email": "lina@x.tn", "password": "secret1"})
    assert r.status_code == 200 and r.json()["role"] == "player"


def test_admin_full_rights_act_as_and_edit_everything(client, monkeypatch):
    monkeypatch.setenv("ADMIN_EMAILS", "boss@padel.tn")
    boss = register("boss@padel.tn")
    coach_id = next(c["id"] for c in boss.get("/admin/coaches").json() if c["email"] == "a@b.tn")
    p, pc = player_client(client, name="Sami")
    # l'administrateur agit dans l'espace du coach: mêmes droits (ici: annuler une séance)
    tok = boss.post(f"/admin/coaches/{coach_id}/act").json()
    as_coach = login_as(TestClient(app), tok["token"])
    s = as_coach.post("/sessions", json={"start": (datetime.now(timezone.utc) + timedelta(days=3)).isoformat(), "player_ids": [p["id"]]}).json()[0]
    assert as_coach.patch(f"/sessions/{s['id']}", json={"status": "annulee"}).json()["status"] == "annulee"
    assert client.get("/sessions").json()[0]["status"] == "annulee"  # c'est bien le planning du coach
    # ... et dans l'espace du joueur
    as_player = login_as(TestClient(app), boss.post(f"/admin/players/{p['id']}/act").json()["token"])
    assert as_player.get("/me").json()["name"] == "Sami"
    assert client.post(f"/admin/coaches/{coach_id}/act").status_code == 403  # un coach ordinaire ne peut pas
    # modifier e-mail de connexion, mot de passe, téléphone: même ce qu'un coach ne peut pas toucher
    r = boss.put(f"/admin/players/{p['id']}", json={"name": "Sami B.", "phone": "20 111 333", "email": "Nouveau@x.tn",
                                                    "category": "P250+", "password": "neuf123"})
    assert r.status_code == 200
    assert TestClient(app).post("/auth/login", json={"email": "nouveau@x.tn", "password": "neuf123"}).json()["role"] == "player"
    # fiche partagée: chez un deuxième coach, la même identité
    other = register("other@b.tn")
    confirm_coach(boss, "other@b.tn")
    from app.db import get_db
    from app.services.accounts import row_for_coach
    db = next(app.dependency_overrides[get_db]())
    from app.models import Coach, Player
    acc = db.get(Player, p["id"])
    row_for_coach(db, acc, db.query(Coach).filter_by(email="other@b.tn").one())
    db.commit()
    db.close()
    client.put(f"/players/{p['id']}", json={"name": "Sami Ben Ali", "phone": "20 111 333", "category": "P500-"})
    assert [(x["name"], x["category"]) for x in other.get("/players").json()] == [("Sami Ben Ali", "P500-")]
    # coach et club modifiables
    assert boss.put(f"/admin/coaches/{coach_id}", json={"name": "Coach Renommé", "email": "a@b.tn"}).status_code == 200
    assert client.get("/booking/settings").status_code == 200
    boss.post("/admin/clubs", json={"name": "Club Test"})
    assert boss.put("/admin/clubs/club test", json={"name": "Club Test Sousse", "phone": "73 111 222"}).status_code == 200
    assert "Club Test Sousse" in [c["name"] for c in boss.get("/admin/clubs").json()]


def test_errors_are_explained_in_plain_french(client):
    """Jamais de liste technique ni de code: chaque refus dit ce qui ne va pas."""
    cases = [
        ({"name": "A", "phone": "123"}, "8 chiffres"),
        ({"name": "A", "phone": "22 123 456", "email": "sansarobase"}, "@"),
        ({"phone": "22 123 456"}, "Nom : ce champ est obligatoire."),
        ({"name": "A", "phone": "22 123 456", "category": "P2000"}, "Niveau invalide"),
    ]
    for body, expected in cases:
        r = client.post("/players", json=body)
        assert r.status_code == 422 and isinstance(r.json()["detail"], str) and expected in r.json()["detail"], r.json()
    r = TestClient(app).post("/auth/register", json={"accept_terms": True, "email": "nouveau@x.tn", "password": "123", "name": "Coach"})
    assert r.json()["detail"] == "Mot de passe trop court : 6 caractères minimum."
    r = TestClient(app).post("/auth/register", json={"accept_terms": True, "email": "pasunemail", "password": "secret1", "name": "Coach"})
    assert "nom@exemple.com" in r.json()["detail"]
    r = TestClient(app).post("/auth/register", json={"accept_terms": True, "email": "A@B.tn", "password": "secret1", "name": "Coach"})
    assert r.status_code == 409 and "déjà un compte" in r.json()["detail"]


def test_stay_logged_in_refresh(client, monkeypatch):
    """« Rester connecté »: le jeton est renouvelé à l'ouverture; pas pour un accès administrateur, ni un compte fermé."""
    r = client.post("/auth/refresh").json()
    assert r["role"] == "coach" and login_as(TestClient(app), r["token"]).get("/players").status_code == 200
    assert TestClient(app).post("/auth/refresh").status_code == 401  # sans jeton
    monkeypatch.setenv("ADMIN_EMAILS", "boss@padel.tn")
    boss = register("boss@padel.tn")
    coach_id = next(c["id"] for c in boss.get("/admin/coaches").json() if c["email"] == "a@b.tn")
    acting = login_as(TestClient(app), boss.post(f"/admin/coaches/{coach_id}/act").json()["token"])
    assert acting.post("/auth/refresh").status_code == 409
    p, pc = player_client(client)
    assert pc.post("/auth/refresh").json()["role"] == "player"
    boss.post(f"/admin/signups/{p['id']}/refuse")
    assert pc.post("/auth/refresh").status_code == 401


def test_email_layout_html_and_french():
    """Les e-mails partent en texte et en HTML (paragraphes, détails en gras), déclarés en français."""
    from app.notify import _html, letter
    body = letter("Sami Ben Ali", "Bonne nouvelle : votre séance est confirmée.", [("Quand", "mercredi 4 novembre, de 12h à 13h"), ("Où", "")],
                  "Lien : https://padel.tn", sign="Coach Démo")
    assert body == ("Bonjour Sami,\n\nBonne nouvelle : votre séance est confirmée.\n\nQuand : mercredi 4 novembre, de 12h à 13h"
                    "\n\nLien : https://padel.tn\n\nÀ bientôt,\nCoach Démo")
    page = _html("Sujet", body)
    assert 'lang="fr"' in page and "<b>Quand</b>" in page and '<a href="https://padel.tn"' in page and page.count("<p ") == 5


def test_public_signup_without_coach_then_books_a_coach(client, monkeypatch):
    """Lien public: compte sans coach, invisible des coachs; il en choisit un en réservant et devient son élève."""
    monkeypatch.setenv("ADMIN_EMAILS", "boss@padel.tn")
    open_week(client)
    anon = TestClient(app)
    assert anon.post("/auth/signup", json={"accept_terms": True, "name": "Nadia", "phone": "123", "email": "nadia@x.tn", "password": "secret1"}).status_code == 422
    assert anon.post("/auth/signup", json={"accept_terms": True, "name": "Nadia", "phone": "20 444 555", "email": "a@b.tn", "password": "secret1"}).status_code == 409
    r = anon.post("/auth/signup", json={"accept_terms": True, "name": "Nadia Ben Salem", "phone": "20 444 555", "email": "Nadia@x.tn", "password": "secret1", "category": "P250-"})
    assert r.json()["role"] == "player"
    pc = login_as(TestClient(app), r.json()["token"])
    # plus d'attente ni de confirmation de l'administrateur: il utilise l'appli tout de suite
    assert pc.get("/me").status_code == 200 and pc.get("/auth/account").json()["pending"] is False
    assert register("boss@padel.tn").get("/admin/signups").json() == []
    me = pc.get("/me").json()
    assert (me["coach_name"], me["wallets"], pc.get("/me/slots").json(), pc.get("/me/suggestions").json()) == ("", [], [], [])
    assert pc.get("/me/progress").status_code == 200 and pc.get("/me/sessions").status_code == 200
    assert client.get("/players").json() == []  # aucun coach ne la voit tant qu'elle n'a pas réservé
    # elle choisit le coach en réservant: une fiche est créée chez lui
    coach_id = client.get("/booking/settings").json().get("coach_id") or next(c["id"] for c in pc.get("/me/coaches").json())
    when = (datetime.now(timezone.utc) + timedelta(days=3)).replace(hour=9, minute=0, second=0, microsecond=0)
    assert pc.post("/me/book", json={"kind": "individuel", "start": when.isoformat()}).status_code == 422  # pas encore de coach
    assert pc.post("/me/book", json={"kind": "individuel", "start": when.isoformat(), "coach_id": coach_id}).status_code == 201
    assert [p["name"] for p in client.get("/players").json()] == ["Nadia Ben Salem"]
    me = pc.get("/me").json()
    assert me["coach_name"] == "Coach Test" and len(me["wallets"]) == 1


def test_slots_never_overlap_and_leave_no_unusable_gap(client):
    """Terrain 8 h-12 h: tous les débuts possibles toutes les 30 min, sans laisser de trou de moins d'1 h (ex. pas
    de début à 8 h 30); ceux collés au bord sont « idéaux ». Une séance d'1 h 30 ouverte à 8 h bloque jusqu'à 9 h 30."""
    st = client.get("/booking/settings").json()
    client.put("/booking/settings", json={**st, "auto_confirm": False, "price_individuel": 60000, "price_duo": 40000, "price_groupe": 30000, "booking_mode": "terrains"})
    day = (datetime.now(timezone.utc) + timedelta(days=4)).date()
    eight = datetime(day.year, day.month, day.day, 7, 0, tzinfo=timezone.utc)  # 8 h à Tunis
    free_court(client, eight.isoformat(), minutes=240)
    p, pc = player_client(client)
    hhmm = lambda xs: sorted({(datetime.fromisoformat(x["start"].replace("Z", "+00:00")) + timedelta(hours=1)).strftime("%H:%M") for x in xs})  # noqa: E731
    first = pc.get(f"/me/offers?day={day}&kinds=individuel").json()["slots_with_court"]
    # n'importe quel début toutes les 30 min, sans laisser de bout de terrain de moins d'1 h (jamais 8 h 30 ni 10 h 30)
    assert hhmm(first) == ["08:00", "09:00", "09:30", "10:00", "11:00"]
    assert [x["ideal"] for x in sorted(first, key=lambda x: x["start"])] == [True, False, False, False, True]  # collés au bord
    r = pc.post("/me/book", json={"kind": "groupe", "start": eight.isoformat(), "kinds": ["groupe"], "minutes": 90})
    assert r.status_code == 201
    other, oc = player_client(client, name="Autre", phone="20999999")
    assert "08:00" in hhmm(oc.get(f"/me/offers?day={day}&kinds=individuel").json()["slots_with_court"])  # demande pas encore traitée: le créneau reste proposé (aux autres)
    assert "08:00" not in hhmm(pc.get(f"/me/offers?day={day}&kinds=individuel").json()["slots_with_court"])  # pas à lui: il a déjà sa demande
    client.post(f"/booking/requests/{r.json()['id']}/accept", json={})
    after = pc.get(f"/me/offers?day={day}&kinds=individuel,duo,groupe").json()["slots_with_court"]
    assert hhmm(after)[0] == "09:30" and "09:00" not in hhmm(after)  # à la suite du groupe (8 h-9 h 30)


def test_coach_session_price_comes_from_settings_with_optional_promo(client):
    open_week(client)  # prix: 60 / 40 / 30 TND par joueur
    a, b = mkplayer(client, name="A"), mkplayer(client, name="B")
    start = (datetime.now(timezone.utc) + timedelta(days=3)).isoformat()
    s = client.post("/sessions", json={"start": start, "kind": "duo", "player_ids": [a["id"], b["id"]], "discount_millimes": 0, "price_millimes": 999000}).json()[0]
    assert (s["price_millimes"], s["price_mode"]) == (40000, "par_joueur")  # le prix saisi est ignoré
    later = (datetime.now(timezone.utc) + timedelta(days=3, hours=3)).isoformat()  # pas deux séances en même temps
    s = client.post("/sessions", json={"start": later, "kind": "individuel", "player_ids": [a["id"]], "discount_millimes": 15000}).json()[0]
    assert s["price_millimes"] == 45000  # 60 TND - 15 TND
    assert client.post("/sessions", json={"start": start, "kind": "individuel", "discount_millimes": -1}).status_code == 422


def test_new_session_tells_if_a_court_is_already_booked(client):
    marsa = mkclub(client)
    other = client.post("/clubs", json={"name": "Gammarth Padel", "phone": ""}).json()
    start = (datetime.now(timezone.utc) + timedelta(days=3)).replace(hour=8, minute=0, second=0, microsecond=0)
    free_court(client, start.isoformat(), minutes=240, club=marsa)
    nine = (start + timedelta(hours=1)).isoformat()
    r = client.get("/court-bookings/cover", params={"start": nine, "duration_min": 90, "club_id": marsa["id"]}).json()
    assert r["here"]["club_name"] == "Padel Club La Marsa" and r["elsewhere"] == []
    r = client.get("/court-bookings/cover", params={"start": nine, "duration_min": 90, "club_id": other["id"]}).json()
    assert r["here"] is None and [c["club_name"] for c in r["elsewhere"]] == ["Padel Club La Marsa"]  # « choisir ce club »
    late = (start + timedelta(hours=3, minutes=30)).isoformat()  # dépasse midi: le terrain ne couvre pas
    assert client.get("/court-bookings/cover", params={"start": late, "duration_min": 60, "club_id": marsa["id"]}).json()["busy"].startswith("Vous avez déjà un terrain")


def test_new_coach_waits_for_email_and_admin_then_more_admins(client, monkeypatch):
    """Nouveau coach: e-mail vérifié puis confirmation d'un administrateur avant tout; un administrateur en nomme d'autres."""
    from app.notify import OUTBOX
    monkeypatch.setenv("ADMIN_EMAILS", "boss@padel.tn")
    monkeypatch.setenv("REQUIRE_EMAIL_VERIFICATION", "1")
    boss = register("boss@padel.tn")
    assert boss.get("/auth/account").json()["pending"] is False  # administrateur du serveur: jamais en attente
    OUTBOX.clear()
    anon = TestClient(app)
    r = anon.post("/auth/register", json={"accept_terms": True, "email": "neuf@b.tn", "password": "secret1", "name": "Coach Neuf", "phone": "22 333 444"}).json()
    new = login_as(TestClient(app), r["token"])
    acc = new.get("/auth/account").json()
    assert (acc["pending"], acc["email_verified"], acc["email_required"], acc["signup_status"]) == (True, False, True, "a_valider")
    monkeypatch.setenv("REQUIRE_EMAIL_VERIFICATION", "0")
    monkeypatch.setenv("SMTP_HOST", "smtp.exemple.tn")  # e-mails possibles: le coach vérifie son e-mail quand même
    assert new.get("/auth/account").json()["email_required"] is True
    monkeypatch.setenv("REQUIRE_EMAIL_VERIFICATION", "1")
    monkeypatch.delenv("SMTP_HOST")
    assert new.get("/booking/settings").status_code == 403
    assert any(to == "boss@padel.tn" and "Coach Neuf" in body for to, _, body in OUTBOX)  # l'administrateur est prévenu
    token = next(body for to, _, body in OUTBOX if to == "neuf@b.tn").split("/verify/")[1].split()[0]
    v = anon.post(f"/auth/verify/{token}").json()
    assert v["coach"] and v["waiting_admin"]  # e-mail vérifié, reste la confirmation
    assert boss.get("/booking/summary").json()["signups"] == 1
    [c] = boss.get("/admin/coach-signups").json()
    assert (c["phone"], c["email_verified"]) == ("+21622333444", True)
    OUTBOX.clear()
    boss.post(f"/admin/coach-signups/{c['id']}/validate", json={"base": "http://padel.tn:8090"})
    assert any(to == "neuf@b.tn" and "http://padel.tn:8090" in body and "Bien démarrer" in body for to, _, body in OUTBOX)  # lien du vrai site
    assert new.get("/auth/account").json()["pending"] is False and new.get("/booking/settings").status_code == 200
    # plusieurs administrateurs
    assert new.get("/admin/coaches").status_code == 403
    assert boss.put(f"/admin/coaches/{c['id']}/admin", json={"admin": True}).json()["admin"] is True
    assert new.get("/admin/coaches").status_code == 200 and new.get("/booking/summary").json()["admin"]
    boss_id = next(x["id"] for x in new.get("/admin/coaches").json() if x["email"] == "boss@padel.tn")
    assert new.put(f"/admin/coaches/{boss_id}/admin", json={"admin": False}).status_code == 409  # fixé par ADMIN_EMAILS
    assert boss.put(f"/admin/coaches/{c['id']}/admin", json={"admin": False}).json()["admin"] is False
    # un coach refusé ne peut rien faire
    r = anon.post("/auth/register", json={"accept_terms": True, "email": "faux@b.tn", "password": "secret1", "name": "Faux", "phone": "22 444 555"}).json()
    fake = next(x for x in boss.get("/admin/coach-signups").json() if x["email"] == "faux@b.tn")
    boss.post(f"/admin/coach-signups/{fake['id']}/refuse")
    assert login_as(TestClient(app), r["token"]).get("/auth/account").json()["signup_status"] == "refusee"


def test_time_off_hides_slots_and_free_court_happy_hour_and_low_session_message(client):
    """Absence du coach: aucun créneau ces jours-là. Terrain libre annoncé avec une remise = promotion.
    Séance incomplète: message aux inscrits avec remise, le prix baisse."""
    from app.notify import OUTBOX
    open_week(client)
    p, pc = player_client(client)
    day = (datetime.now(timezone.utc) + timedelta(days=3)).date()
    before = [x for x in pc.get("/me/slots").json() if x.startswith(day.isoformat())]
    assert before
    off = client.post("/time-off", json={"start_date": day.isoformat(), "reason": "Vacances"}).json()
    assert (off["end_date"], off["reason"]) == (day.isoformat(), "Vacances")
    assert not [x for x in pc.get("/me/slots").json() if x.startswith(day.isoformat())]
    assert client.post("/time-off", json={"start_date": day.isoformat(), "end_date": "2000-01-01"}).status_code == 422
    assert client.delete(f"/time-off/{off['id']}").json()["ok"] and client.get("/time-off").json() == []
    # terrain libre annoncé en happy hour
    start = (datetime.now(timezone.utc) + timedelta(days=4)).replace(minute=0, second=0, microsecond=0)
    cb = free_court(client, start.isoformat(), minutes=120)
    msg = client.get(f"/court-bookings/{cb['id']}/announce?discount_millimes=20000").json()["message"]
    assert "heures creuses : -20 TND" in msg
    OUTBOX.clear()
    assert client.post(f"/court-bookings/{cb['id']}/announce", json={"player_ids": [p["id"]], "discount_millimes": 20000}).json()["sent"] == 1
    [promo] = [x for x in client.get("/promotions").json()["items"] if x["active"]]
    assert (promo["court_booking_id"], promo["discount_millimes"]) == (cb["id"], 20000)
    # séance en groupe à deux: le coach demande s'ils sont partants à deux, avec -10 %
    q = mkplayer(client, name="Rim", phone="20 111 222")
    s = client.post("/sessions", json={"start": (start + timedelta(days=1)).isoformat(), "kind": "groupe", "player_ids": [p["id"], q["id"]], "discount_millimes": 0}).json()[0]
    pre = client.get(f"/sessions/{s['id']}/message?discount_millimes=3000").json()
    assert {x["name"] for x in pre["players"]} == {"Sami", "Rim"} and "à deux" in pre["message"] and "-3 TND" in pre["message"]
    OUTBOX.clear()
    assert client.post(f"/sessions/{s['id']}/message", json={"player_ids": [p["id"], q["id"]], "discount_millimes": 3000}).json()["sent"] == 2
    assert next(x for x in client.get("/sessions").json() if x["id"] == s["id"])["price_millimes"] == 27000  # 30 TND - 3 TND


def test_one_court_at_a_time_and_sessions_go_on_the_free_court(client):
    """Un coach n'a qu'un terrain à la fois: pas de second terrain à la même heure; une séance (du coach ou
    d'un joueur) a lieu sur son terrain libre qui couvre l'horaire, quel que soit le club choisi."""
    open_week(client, auto_confirm=False)
    marsa = mkclub(client)
    other = client.post("/clubs", json={"name": "Gammarth Padel", "phone": "71 000 111"}).json()
    start = (datetime.now(timezone.utc) + timedelta(days=3)).replace(hour=8, minute=0, second=0, microsecond=0)
    free_court(client, start.isoformat(), minutes=240, club=marsa)
    # second terrain qui chevauche (même dans un autre club): refusé
    r = client.post("/court-bookings/manual", json={"club_id": other["id"], "start": (start + timedelta(hours=2)).isoformat(), "duration_min": 120})
    assert r.status_code == 409 and "qu'un terrain à la fois" in r.json()["detail"]
    # juste après le premier: accepté
    assert client.post("/court-bookings/manual", json={"club_id": other["id"], "start": (start + timedelta(hours=4)).isoformat(), "duration_min": 60}).status_code == 201
    # séance du coach demandée à Gammarth pendant le terrain libre de La Marsa: elle a lieu à La Marsa, sur ce terrain
    s = client.post("/sessions", json={"start": (start + timedelta(hours=1)).isoformat(), "club_id": other["id"], "player_ids": []}).json()[0]
    assert s["club"] == "Padel Club La Marsa" and s["court_status"] == "confirmee"
    # séance qui dépasse le terrain (pas couverte) dans un autre club: refusée, pas de second terrain
    r = client.post("/sessions", json={"start": (start + timedelta(hours=3, minutes=30)).isoformat(), "club_id": other["id"]})
    assert r.status_code == 409
    # demande d'un joueur acceptée « avec demande au club »: elle va quand même sur le terrain libre
    p, pc = player_client(client)
    when = start + timedelta(hours=2)
    b = pc.post("/me/book", json={"kind": "individuel", "start": when.isoformat()})
    assert b.status_code == 201, b.text
    r = client.post(f"/booking/requests/{b.json()['id']}/accept", json={"club_id": other["id"]}).json()
    assert r["status"] == "confirmee"


# --- Comptes test isolés (DP-004) -----------------------------------------

TEST_EMAILS = " Coach.Test@padel.tn , joueur.test@x.tn,ancien.test@x.tn"


def invited(c, email, **extra):
    """Joueur ajouté par le coach c, qui crée son compte avec cet e-mail."""
    p = mkplayer(c, **extra)
    token = c.post(f"/players/{p['id']}/invite").json()["token"]
    r = TestClient(app).post(f"/auth/invite/{token}", json={"accept_terms": True, "email": email, "password": "secret1"}).json()
    from app.models import Player
    with TestSession() as db:  # compte « public » (voit tous les coachs de son monde), comme avant l'affiliation
        db.get(Player, p["id"]).access = None
        db.commit()
    return p, login_as(TestClient(app), r["token"])


@pytest.fixture
def two_worlds(client, monkeypatch):
    """Un vrai coach (client) et un coach test, chacun avec son club; les comptes test sont listés côté serveur."""
    monkeypatch.setenv("TEST_ACCOUNT_EMAILS", TEST_EMAILS)
    open_week(client, auto_confirm=False)
    mkclub(client)
    tc = register("coach.test@padel.tn")
    open_week(tc, auto_confirm=False)
    tc.post("/clubs", json={"name": "Club Agents", "phone": "71 000 001"})
    confirm_clubs()
    return client, tc


def _coaches(pc):
    return {c["id"]: c["name"] for c in pc.get("/me/coaches").json()}


def _in(days, hour_utc=9):
    return (datetime.now(timezone.utc) + timedelta(days=days)).replace(hour=hour_utc, minute=0, second=0, microsecond=0).isoformat()


def test_real_player_never_sees_test_coach(two_worlds):
    real, tc = two_worlds
    _, pc = player_client(real)
    _, tpc = invited(tc, "joueur.test@x.tn")
    [real_id] = _coaches(pc)  # seul le vrai coach est listé
    [test_id] = _coaches(tpc)
    assert test_id != real_id
    assert pc.get(f"/me/coaches/{test_id}").status_code == 404
    clubs = pc.get("/me/clubs").json()
    assert "Club Agents" not in clubs and "Padel Club La Marsa" in clubs
    day = _day_of(pc.get("/me/slots").json()[0])
    off = pc.get(f"/me/offers?day={day}&kinds=individuel,duo,groupe").json()
    assert off["slots_other"] and all(x["coach"]["id"] == real_id for x in off["slots_other"] + off["slots_with_court"] + off["groups"])
    assert pc.get(f"/me/offers?day={day}&kinds=individuel&coach_id={test_id}").json()["slots_other"] == []
    assert pc.post("/me/book", json={"kind": "individuel", "start": _in(3), "coach_id": test_id}).status_code == 404
    # une séance ouverte du coach test n'est jamais proposée, ni rejointe
    s = tc.post("/sessions", json={"start": _in(4), "kind": "groupe", "open": True}).json()[0]
    assert all(g["session_id"] != s["id"] for g in pc.get(f"/me/offers?day={_day_of(_in(4))}&kinds=groupe").json()["groups"])
    assert pc.post("/me/book", json={"session_id": s["id"], "kinds": ["groupe"]}).status_code == 404
    assert tc.get("/booking/requests").json() == []


def test_test_player_sees_only_test_coach_and_never_reaches_real_coach(two_worlds):
    real, tc = two_worlds
    sami, pc = player_client(real)
    [real_id] = _coaches(pc)
    _, tpc = invited(tc, "Joueur.Test@x.tn")  # majuscules sans importance
    assert list(_coaches(tpc).values()) == ["Coach Test"]
    assert tpc.get("/me/clubs").json() == ["Club Agents"]
    assert tpc.get(f"/me/coaches/{real_id}").status_code == 404
    day = _day_of(tpc.get("/me/slots").json()[0])
    off = tpc.get(f"/me/offers?day={day}&kinds=individuel").json()
    assert off["slots_other"] and all(x["coach"]["id"] != real_id for x in off["slots_other"] + off["slots_with_court"])
    assert tpc.post("/me/book", json={"kind": "individuel", "start": _in(3), "coach_id": real_id}).status_code == 404
    # ni par le lien « remplacez-moi » d'un vrai joueur
    near = next(x for x in pc.get("/me/slots").json() if datetime.fromisoformat(x) < datetime.now(timezone.utc) + timedelta(hours=23))
    b = pc.post("/me/book", json={"kind": "individuel", "start": near}).json()
    real.post(f"/booking/requests/{b['id']}/accept", json={})
    token = pc.post(f"/me/bookings/{b['id']}/replacement").json()["path"].split("/")[-1]
    assert tpc.post(f"/replace/{token}/take").status_code == 404
    signup = {"name": "Agent Deux", "phone": "98 123 001", "email": "ancien.test@x.tn", "password": "secret1"}
    assert TestClient(app).post(f"/replace/{token}/signup", json=signup).status_code == 404
    # le vrai coach n'a aucune demande ni fiche du joueur test
    assert real.get("/booking/requests").json() == []  # (celle de Sami est déjà acceptée)
    assert [p["name"] for p in real.get("/players").json()] == ["Sami"]


def test_test_player_full_booking_cycle_with_test_coach(two_worlds):
    real, tc = two_worlds
    p, tpc = invited(tc, "joueur.test@x.tn")
    tc.post(f"/players/{p['id']}/credits", json={"amount_millimes": 100000})
    far = next(s for s in tpc.get("/me/slots").json() if datetime.fromisoformat(s) > datetime.now(timezone.utc) + timedelta(hours=30))
    r = tpc.post("/me/book", json={"kind": "individuel", "start": far}).json()
    assert r["status"] == "en_attente" and r["credits_millimes"] == 100000  # rien n'est débité à la demande
    [req] = tc.get("/booking/requests").json()
    assert tc.post(f"/booking/requests/{req['id']}/accept", json={}).status_code == 200
    assert tpc.get("/me").json()["wallets"][0]["credits_millimes"] == 100000  # rien de débité avant la séance
    assert tpc.post(f"/me/bookings/{r['id']}/cancel").json()["refunded"] is True
    assert tpc.get("/me").json()["wallets"][0]["credits_millimes"] == 100000
    assert real.get("/booking/requests").json() == []


def test_messages_stay_in_their_world(two_worlds):
    """Promotions, annonces et invitations: un coach test n'écrit qu'aux joueurs test, un vrai coach jamais à eux."""
    real, tc = two_worlds
    _, tpc = invited(tc, "joueur.test@x.tn")
    player_client(tc, name="Vrai Chez Test", phone="20555666")  # vrai joueur inscrit chez le coach test
    player_client(real)
    _, old = invited(real, "ancien.test@x.tn", name="Ancien", phone="20999000")  # compte test resté chez le vrai coach
    start = _in(4, 8)
    cb = free_court(tc, start, club=tc.get("/clubs").json()[0])
    assert [x["name"] for x in tc.get(f"/court-bookings/{cb['id']}/announce").json()["players"]] == ["Sami"]
    assert tc.get(f"/promotions/preview?court_booking_id={cb['id']}").json()["recipients"] == 1
    assert tc.post("/promotions", json={"court_booking_id": cb["id"], "discount_millimes": 20000}).json()["notified_count"] == 1
    assert len(tpc.get("/me/promotions").json()) == 1
    s = tc.post("/sessions", json={"start": _in(5), "kind": "groupe", "open": True}).json()[0]
    assert [x["name"] for x in tc.get(f"/sessions/{s['id']}/invitable").json()["players"]] == ["Sami"]
    # le vrai coach n'écrit jamais au compte test, qui ne voit ni ses promotions ni ses propositions
    rcb = free_court(real, start, club=real.get("/clubs").json()[0])
    assert [x["name"] for x in real.get(f"/court-bookings/{rcb['id']}/announce").json()["players"]] == ["Sami"]
    real.post("/promotions", json={"court_booking_id": rcb["id"], "discount_millimes": 20000})
    assert old.get("/me/promotions").json() == [] and old.get("/me/coaches").json()[0]["name"] == "Coach Test"
    rs = real.post("/sessions", json={"start": _in(5, 15), "kind": "groupe", "open": True}).json()[0]
    ancien = next(p["id"] for p in real.get("/players").json() if p["name"] == "Ancien")
    assert real.post(f"/sessions/{rs['id']}/invite", json={"player_ids": [ancien]}).json()["sent"] == 0
    assert old.get("/me/proposals").json() == []


def test_admin_sees_test_flag(two_worlds, monkeypatch):
    """Les comptes test restent visibles de l'administrateur, marqués is_test (à exclure des statistiques)."""
    real, tc = two_worlds
    monkeypatch.setenv("ADMIN_EMAILS", "a@b.tn")
    invited(tc, "joueur.test@x.tn")
    player_client(real)
    assert {c["email"]: c["is_test"] for c in real.get("/admin/coaches").json()} == {"a@b.tn": False, "coach.test@padel.tn": True}
    assert sorted((p["coach_name"], p["is_test"]) for p in real.get("/admin/players").json()) == [("Coach Test", False), ("Coach Test", True)]


def test_coach_cannot_have_two_sessions_at_once_and_reminders_list_all_sessions(client):
    """Ticket n°11: deux séances qui se chevauchent sont refusées. Ticket n°14: un seul rappel par joueur pour
    toutes ses séances de demain (clé unique)."""
    from app.services.common import TUNIS
    p = mkplayer(client, name="Sami Ben Ali")
    day = (datetime.now(TUNIS) + timedelta(days=1)).date()
    at = lambda h: datetime.combine(day, datetime.min.time().replace(hour=h), TUNIS).isoformat()  # noqa: E731
    assert client.post("/sessions", json={"start": at(12), "player_ids": [p["id"]]}).status_code == 201
    r = client.post("/sessions", json={"start": at(12), "player_ids": [p["id"]]})
    assert r.status_code == 409 and "déjà une séance" in r.json()["detail"] and "Sami Ben Ali" in r.json()["detail"]
    assert client.post("/sessions", json={"start": at(12) .replace("T12", "T12"), "duration_min": 90, "kind": "groupe"}).status_code == 409
    assert client.post("/sessions", json={"start": at(13), "player_ids": [p["id"]]}).status_code == 201  # juste après: accepté
    assert client.post("/sessions", json={"start": at(21), "player_ids": [p["id"]]}).status_code == 201
    rem = [x for x in client.get("/reminders").json() if x["kind"] == "seance"]
    assert len(rem) == 1 and rem[0]["sessions"] == 3 and "3 séances" in rem[0]["message"] and "21h00" in rem[0]["message"]
    keys = [x["key"] for x in client.get("/reminders").json()]
    assert len(keys) == len(set(keys))


def test_payment_after_recharge_debt_keeps_finances_consistent(client):
    """Ticket n°12: une recharge de 60 paie une séance de 70 en crédits (solde -10); les paiements suivants
    règlent d'abord les séances, puis comblent ce solde: après avoir tout versé, le joueur est à jour."""
    p = mkplayer(client, name="Wassim")
    starts = [(datetime.now(timezone.utc) - timedelta(days=d)).isoformat() for d in (3, 2)]
    for st, price in zip(starts, (70000, 40000)):
        s = client.post("/sessions", json={"start": st, "kind": "individuel", "price_millimes": price, "player_ids": [p["id"]]}).json()[0]
        client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    fin = lambda: client.get(f"/players/{p['id']}/profile").json()["finance"]  # noqa: E731
    assert fin()["due_millimes"] == 110000
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 60000, "method": "especes"})
    f = fin()
    assert f["due_millimes"] == 50000  # 40 de séance + 10 de crédits manquants
    client.post("/payments", json={"player_id": p["id"], "amount_millimes": 20000, "method": "especes"})
    client.post("/payments", json={"player_id": p["id"], "amount_millimes": 30000, "method": "virement"})
    f = fin()
    assert f["due_millimes"] == 0 and f["paid_millimes"] <= f["billed_millimes"] and f["credits_balance_millimes"] == 0
    assert all(u["player_id"] != p["id"] for u in client.get("/dashboard").json()["unpaid"])


def test_spider_criteria_editable_and_precise_ratings(client):
    """Araignée: jauge de 0 à 10 au dixième (value 0-100), critères standards modifiables par le coach."""
    p = mkplayer(client)
    c = client.get("/criteria").json()
    assert c["names"] == c["standard"] and not c["custom"]
    assert client.post(f"/players/{p['id']}/skills", json={"stroke": "Bandeja", "value": 73}).status_code == 201
    assert client.post(f"/players/{p['id']}/skills", json={"stroke": "Bandeja", "value": 101}).status_code == 422
    names = ["Service", "Bandeja", "Mental", "Déplacements"]
    c = client.put("/criteria", json={"names": names + ["  mental "]}).json()  # doublon ignoré
    assert c["names"] == names and c["custom"]
    assert client.put("/criteria", json={"names": ["A", "B"]}).status_code == 422  # au moins 3
    assert client.post(f"/players/{p['id']}/skills", json={"stroke": "Mental", "value": 85}).status_code == 201
    prof = client.get(f"/players/{p['id']}/profile").json()
    assert [s["stroke"] for s in prof["skills"]] == names
    sk = {s["stroke"]: s["score"] for s in prof["skills"]}
    assert (sk["Bandeja"], sk["Mental"], sk["Service"]) == (7.3, 8.5, None) and prof["strengths"] == ["Mental"]
    assert client.put("/criteria", json={"names": []}).json()["custom"] is False  # retour aux critères standards


def test_finance_tab_notes_and_coach_absence_for_players(client):
    """Onglet Finance: gagné (séances effectuées), encaissé (argent reçu), impayés, crédits d'avance, journal.
    Notes générales du coach sur un joueur. Absence du coach visible à l'accueil de ses joueurs."""
    from app.services.common import TUNIS
    p, pc = player_client(client, name="Sami")
    q = mkplayer(client, name="Rim", phone="20 111 222")
    today = datetime.now(TUNIS).date()
    at = lambda d, h: datetime.combine(today - timedelta(days=d), datetime.min.time().replace(hour=h), TUNIS).isoformat()  # noqa: E731
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 100000, "method": "especes"})  # versement de Sami
    for d, pid in ((2, p["id"]), (1, q["id"])):
        client.post("/sessions", json={"start": at(d, 9), "kind": "individuel", "player_ids": [pid], "price_millimes": 60000})
    f = client.get(f"/finance?start={today - timedelta(days=6)}&end={today}").json()
    assert (f["earned_millimes"], f["cashed_millimes"], f["sessions"]) == (120000, 100000, 2)
    assert [u["name"] for u in f["unpaid"]] == ["Rim"] and f["unpaid_total_millimes"] == 60000
    assert [c["name"] for c in f["credits"]] == ["Sami"] and f["credits_total_millimes"] == 40000
    assert f["journal"][0]["name"] == "Sami" and len(f["series"]) == 7 and f["group"] == "day"
    fin = client.get(f"/players/{p['id']}/profile").json()["finance"]
    assert (fin["given_millimes"], fin["consumed_millimes"], fin["balance_millimes"]) == (100000, 60000, 40000)
    assert client.put(f"/players/{p['id']}/notes", json={"notes": "Travailler le mental"}).json()["notes"] == "Travailler le mental"
    assert client.get(f"/players/{p['id']}/profile").json()["player"]["notes"] == "Travailler le mental"
    client.post("/time-off", json={"start_date": (today + timedelta(days=7)).isoformat(), "end_date": (today + timedelta(days=37)).isoformat(), "reason": "Vacances"})
    [a] = pc.get("/me").json()["absences"]
    assert a["coach_name"] == "Coach Test" and a["reason"] == "Vacances" and a["now"] is False


def test_admin_corrects_credits_coach_cannot(client, monkeypatch):
    """Administrateur: retirer ou ajouter des crédits sans argent reçu; un coach ordinaire ne peut pas."""
    p = mkplayer(client)
    assert client.post(f"/players/{p['id']}/credits/correction", json={"amount_millimes": -10000}).status_code == 403
    monkeypatch.setenv("ADMIN_EMAILS", "boss@padel.tn")
    boss = register("boss@padel.tn")
    coach_id = next(c["id"] for c in boss.get("/admin/coaches").json() if c["email"] == "a@b.tn")
    acting = login_as(TestClient(app), boss.post(f"/admin/coaches/{coach_id}/act").json()["token"])
    acting.post(f"/players/{p['id']}/credits", json={"amount_millimes": 50000, "method": "especes"})
    assert acting.post(f"/players/{p['id']}/credits/correction", json={"amount_millimes": -20000}).json()["balance_millimes"] == 30000
    assert acting.post(f"/players/{p['id']}/credits/correction", json={"amount_millimes": 0}).status_code == 422


def test_player_specific_spider_criteria(client):
    """Critères de l'araignée propres à un joueur (sinon ceux du coach)."""
    p, q = mkplayer(client, name="Ali"), mkplayer(client, name="Bea", phone="22 000 111")
    assert client.get(f"/players/{p['id']}/criteria").json()["custom"] is False
    names = ["Service", "Mental", "Cardio"]
    r = client.put(f"/players/{p['id']}/criteria", json={"names": names}).json()
    assert r["names"] == names and r["custom"]
    assert client.post(f"/players/{p['id']}/skills", json={"stroke": "Cardio", "value": 65}).status_code == 201
    assert [s["stroke"] for s in client.get(f"/players/{p['id']}/profile").json()["skills"]] == names
    assert len(client.get(f"/players/{q['id']}/profile").json()["skills"]) == 7  # les autres gardent ceux du coach
    assert client.put(f"/players/{p['id']}/criteria", json={"names": []}).json()["custom"] is False


def test_player_planning_matches_coach_feedback_and_progress(client):
    """Le joueur ajoute ses matchs et tournois, note son résultat et son jeu, dit qui l'a coaché;
    ce coach y ajoute son retour. Ma progression: une araignée par coach, ses notes, les heures de jeu."""
    p, pc = player_client(client)
    coach_id = next(c["id"] for c in pc.get("/me/coaches").json())
    past = (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()
    e = pc.post("/me/events", json={"kind": "tournoi", "title": "Open de la Marsa", "start": past, "duration_min": 120,
                                    "result": "victoire", "score": "6-4 6-3", "rating": 7.5, "comment": "Bon filet", "coach_id": coach_id}).json()
    assert e["rating"] == 7.5 and e["coach_name"]
    assert pc.post("/me/events", json={"kind": "match", "start": past, "coach_id": 99999}).status_code == 422  # pas son coach
    m = client.get(f"/players/{p['id']}/matches").json()
    assert [x["id"] for x in m] == [e["id"]]
    client.put(f"/matches/{e['id']}/feedback", json={"feedback": "Très bon placement"})
    assert pc.get("/me/events").json()[0]["coach_feedback"] == "Très bon placement"
    client.post(f"/players/{p['id']}/skills", json={"stroke": "Volée coup droit", "value": 80})
    client.put(f"/players/{p['id']}/notes", json={"notes": "Travaille ton revers"})
    pr = pc.get("/me/progress").json()
    assert pr["by_coach"][0]["notes"] == "Travaille ton revers"
    assert next(s for s in pr["by_coach"][0]["skills"] if s["stroke"] == "Volée coup droit")["score"] == 8
    assert pr["play"]["tournoi"]["total"] == 2 and pr["play"]["tournoi"]["count"] == 1
    assert pc.delete(f"/me/events/{e['id']}").status_code == 200 and pc.get("/me/events").json() == []
    # « autre » (kiné, physique…): une description, pas de coach, pas compté dans le temps de jeu
    assert pc.post("/me/events", json={"kind": "autre", "start": past}).status_code == 422
    o = pc.post("/me/events", json={"kind": "autre", "title": "Kiné", "start": past, "duration_min": 60, "coach_id": coach_id}).json()
    assert o["title"] == "Kiné" and o["coach_id"] is None
    m = pc.post("/me/events", json={"kind": "match", "start": past, "court_reserved": True}).json()
    assert m["court_reserved"] is True and pc.get("/me/progress").json()["play"]["match"]["count"] == 1


def test_favorite_coaches_and_clubs_and_several_clubs_filter(client):
    """Coachs et clubs favoris du joueur (choisis d'office dans Réserver); recherche sur plusieurs clubs."""
    open_week(client)
    mkclub(client)
    p, pc = player_client(client)
    coach_id = pc.get("/me/coaches").json()[0]["id"]
    assert pc.get("/me").json()["favorites"]["coach_ids"] == [coach_id]  # lien de son coach: favori d'office
    pc.put("/me/favorites", json={"coach_ids": [coach_id], "clubs": ["Padel Club La Marsa"]})
    assert pc.get("/me").json()["favorites"] == {"coach_ids": [coach_id], "clubs": ["Padel Club La Marsa"]}
    day = _day_of(pc.get("/me/slots").json()[-1])
    both = pc.get(f"/me/offers?day={day}&kinds=individuel&clubs=Padel Club La Marsa|Autre Club").json()
    none = pc.get(f"/me/offers?day={day}&kinds=individuel&clubs=Autre Club").json()
    assert both["slots_other"] and not none["slots_other"]


def test_open_duration_shortened_by_the_strictest_and_same_slot_requests(client):
    """Le joueur accepte 1 h ou 1 h 30 sans choisir: la séance prend 1 h 30, puis 1 h quand un joueur qui ne veut
    que 1 h la rejoint (prix recalculés). Plusieurs demandes du même créneau: le coach les voit ensemble; accepter
    une demande compatible la fait rejoindre la séance, une demande incompatible est refusée avec une explication."""
    open_week(client, auto_confirm=False)  # 40 TND l'heure à deux, 30 en groupe
    a, pa = player_client(client, name="Ali", phone="20111111")
    b, pb = player_client(client, name="Bea", phone="20222222")
    for p in (a, b):
        client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 200000})
    start = _future_slot(pa, 50, hour_utc=9)  # 10 h à Tunis: 1 h 30 possible
    r = pa.post("/me/book", json={"kind": "duo", "start": start, "kinds": ["duo"], "durations": {"duo": [60, 90]}}).json()
    req = next(x for x in client.get("/booking/requests").json() if x["id"] == r["id"])
    assert req["duration_min"] == 90 and req["wish"] == [{"kind": "duo", "minutes": [60, 90]}]
    client.post(f"/booking/requests/{r['id']}/accept", json={})
    sid = next(x["id"] for x in client.get("/sessions").json() if x["player_ids"] == [a["id"]])
    rb = pb.post("/me/book", json={"session_id": sid, "kinds": ["duo"], "durations": {"duo": [60]}}).json()
    assert rb["price_millimes"] == 40000  # 1 h à deux
    client.post(f"/booking/requests/{rb['id']}/accept", json={})
    s = next(x for x in client.get("/sessions").json() if x["id"] == sid)
    assert s["duration_min"] == 60 and pa.get("/me").json()["credits_millimes"] == 200000  # payé après la séance

    # trois demandes du même créneau: deux en groupe 1 h 30, une seule 1 h
    later = (datetime.fromisoformat(start) + timedelta(days=2)).isoformat()
    x, px = player_client(client, name="Xavier", phone="20333333")
    y, py = player_client(client, name="Yasmine", phone="20444444")
    z, pz = player_client(client, name="Zied", phone="20555555")
    rx = px.post("/me/book", json={"kind": "groupe", "start": later, "kinds": ["groupe"], "durations": {"groupe": [90]}}).json()
    ry = py.post("/me/book", json={"kind": "groupe", "start": later, "kinds": ["groupe"], "durations": {"groupe": [90]}}).json()
    rz = pz.post("/me/book", json={"kind": "individuel", "start": later, "kinds": ["individuel"]}).json()
    reqs = {q["id"]: q for q in client.get("/booking/requests").json()}
    assert set(reqs[rx["id"]]["same_slot"]) == {ry["id"], rz["id"]} and reqs[rx["id"]]["fits_with"] == [ry["id"]]
    assert reqs[rz["id"]]["fits_with"] == []
    client.post(f"/booking/requests/{rx['id']}/accept", json={})
    reqs = {q["id"]: q for q in client.get("/booking/requests").json()}
    assert reqs[ry["id"]]["session_here"]["join"] is True and reqs[rz["id"]]["session_here"]["join"] is False
    assert client.post(f"/booking/requests/{ry['id']}/accept", json={}).status_code == 200  # Yasmine rejoint le groupe de Xavier
    assert client.post(f"/booking/requests/{rz['id']}/accept", json={}).status_code == 409
    grp_session = next(x2 for x2 in client.get("/sessions").json() if set(x2["player_ids"]) == {x["id"], y["id"]})
    assert grp_session["duration_min"] == 90


def test_coach_signup_link_profile_and_goals(client):
    """Lien d'inscription du coach (le même pour tous ses joueurs): le joueur devient son élève, coach favori, et
    utilise l'appli tout de suite (l'administrateur est prévenu et vérifie après coup); main forte, côté et objectifs
    demandés à l'inscription."""
    from fastapi.testclient import TestClient
    link = client.get("/auth/coach-link").json()["path"]
    assert link == client.get("/auth/coach-link").json()["path"] and link.startswith("/inscription/")
    token = link.rsplit("/", 1)[1]
    assert TestClient(app).get(f"/auth/join/{token}").json()["coach_name"] == "Coach Test"
    body = {"name": "Nadia Club", "phone": "29 111 222", "email": "nadia@x.tn", "password": "secret1", "gender": "F", "category": "P100-",
            "dominant_hand": "gaucher", "side": "deux", "goals": "Progresser techniquement · Gagner un tableau P250", "coach_token": token, "accept_terms": True}
    pc = login_as(TestClient(app), TestClient(app).post("/auth/signup", json=body).json()["token"])
    acc = pc.get("/auth/account").json()
    assert acc["signup_status"] == "validee" and acc["pending"] is False  # validé tout de suite (anti-robots + e-mail)
    assert pc.get("/me").status_code == 200
    mine = next(x for x in client.get("/players").json() if x["name"] == "Nadia Club")
    assert (mine["dominant_hand"], mine["side"], mine["goals"]) == ("gaucher", "deux", "Progresser techniquement · Gagner un tableau P250")
    assert TestClient(app).post("/auth/signup", json={"accept_terms": True, **body, "email": "x1@x.tn", "coach_token": "faux"}).status_code == 404
    assert TestClient(app).post("/auth/signup", json={"accept_terms": True, **body, "email": "x2@x.tn", "phone": "29 333 444", "side": "milieu"}).status_code == 422
    # lien personnel d'un élève: son coach devient son coach favori
    p, pc2 = player_client(client)
    coach_id = next(c["id"] for c in pc2.get("/me/coaches").json() if c["mine"])
    assert pc2.get("/me").json()["favorites"]["coach_ids"] == [coach_id]


def test_coach_proposes_another_time_and_player_notifications(client):
    """Comme une invitation de réunion: le coach propose un autre horaire, le joueur est notifié dans l'appli et
    accepte (séance acceptée d'office) ou refuse. Les messages des coachs arrivent aussi dans l'appli."""
    open_week(client, auto_confirm=False)
    p, pc = player_client(client)
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 100000})
    slots = [s for s in pc.get("/me/slots").json() if s[14:16] == "00"]
    r = pc.post("/me/book", json={"kind": "individuel", "start": slots[0]}).json()
    later = datetime.fromisoformat(slots[-1]) + timedelta(days=1)
    out = client.post(f"/booking/requests/{r['id']}/propose", json={"start": later.isoformat(), "duration_min": 60})
    assert out.status_code == 200 and out.json()["status"] == "contre_proposition"
    n = pc.get("/me/notifications").json()
    assert n["unread"] == 2 and n["items"][1]["kind"] == "message"  # la recharge de crédits est aussi notifiée
    assert n["items"][0]["kind"] == "contre_proposition" and n["items"][0]["proposal"]["open"] is True
    up = pc.get("/me/sessions").json()["upcoming"]
    assert up[0]["status"] == "contre_proposition" and up[0]["proposed_start"]
    assert pc.post(f"/me/bookings/{r['id']}/proposal", json={"accept": True}).json()["status"] in ("acceptee", "confirmee")
    s = next(x for x in client.get("/sessions").json() if x["player_ids"] == [p["id"]] and x["start"][:13] == later.isoformat()[:13])
    assert s["duration_min"] == 60 and pc.get("/me").json()["credits_millimes"] == 100000  # payé après la séance
    assert pc.post(f"/me/bookings/{r['id']}/proposal", json={"accept": True}).status_code == 409  # déjà répondu
    pc.post("/me/notifications/read")
    assert pc.get("/me/notifications").json()["unread"] == 0
    # refus: la demande est abandonnée
    r2 = pc.post("/me/book", json={"kind": "individuel", "start": slots[1]}).json()
    client.post(f"/booking/requests/{r2['id']}/propose", json={"start": (later + timedelta(hours=3)).isoformat()})
    pc.post(f"/me/bookings/{r2['id']}/proposal", json={"accept": False})
    assert all(x["id"] != r2["id"] for x in client.get("/booking/requests").json())
    # un horaire où le coach a déjà une séance est refusé
    r3 = pc.post("/me/book", json={"kind": "individuel", "start": slots[2]}).json()
    assert client.post(f"/booking/requests/{r3['id']}/propose", json={"start": later.isoformat()}).status_code == 409


def test_solo_accepted_keeps_session_open_and_plays_one_hour(client):
    """Le joueur coche seul, à deux et en groupe sur un terrain d'1 h 30: la séance est validée tout de suite (il accepte
    de jouer seul), reste ouverte aux autres joueurs, et il paie 1 h seul; à moins de 24 h, s'il est toujours seul, la
    séance passe à 1 h et la fin du terrain redevient libre."""
    st = client.get("/booking/settings").json()
    client.put("/booking/settings", json={**st, "auto_confirm": False, "price_individuel": 60000, "price_duo": 40000,
                                          "price_groupe": 30000, "booking_mode": "terrains"})
    p, pc = player_client(client)
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 200000})
    day = (datetime.now(timezone.utc) + timedelta(days=3)).date()
    start = datetime(day.year, day.month, day.day, 9, 0, tzinfo=timezone.utc).isoformat()
    club = mkclub(client)
    free_court(client, start, 90, club=club)
    all3 = {"kinds": ["individuel", "duo", "groupe"], "durations": {"duo": [60], "groupe": [90]}}
    off = pc.get(f"/me/offers?day={day}&kinds=individuel,duo,groupe&duo_min=60&groupe_min=90").json()
    slot = next(x for x in off["slots_with_court"] if x["start"].startswith(start[:16]))
    assert {(o["kind"], o["duration_min"]) for o in slot["options"]} == {("individuel", 60), ("duo", 60), ("groupe", 90)}
    r = pc.post("/me/book", json={"kind": "individuel", "start": start, **all3}).json()
    assert client.post(f"/booking/requests/{r['id']}/accept", json={}).status_code == 200
    s = next(x for x in client.get("/sessions").json() if x["player_ids"] == [p["id"]])
    assert s["kind"] == "individuel" and s["duration_min"] == 90 and s["open"]  # terrain gardé 1 h 30 pour un groupe
    mine = pc.get("/me/sessions").json()["upcoming"][0]
    assert mine["status"] == "confirmee" and mine["min_needed"] == 1
    assert pc.get("/me").json()["credits_millimes"] == 200000  # payé après la séance
    assert next(cb for cb in client.get("/court-bookings").json() if cb["session_id"] == s["id"])["state"] == "completable"  # confirmée, encore des places

    # à moins de 24 h et toujours seul: 1 h, la dernière demi-heure du terrain redevient libre
    soon = (datetime.now(timezone.utc) + timedelta(hours=5)).replace(minute=0, second=0, microsecond=0)
    free_court(client, soon.isoformat(), 90, club=club)
    r2 = pc.post("/me/book", json={"kind": "individuel", "start": soon.isoformat(), **all3}).json()
    client.post(f"/booking/requests/{r2['id']}/accept", json={})
    s2 = next(x for x in client.get("/sessions").json() if x["id"] != s["id"])
    assert s2["duration_min"] == 60 and s2["kind"] == "individuel"
    free = [cb for cb in client.get("/court-bookings").json() if cb["free"]]
    assert any(cb["start"].startswith((soon + timedelta(hours=1)).isoformat()[:16]) and cb["duration_min"] == 30 for cb in free)


def test_confirmed_session_still_completable_until_full(client):
    """Séance confirmée (minimum atteint) où les joueurs acceptent d'être plus nombreux: état « completable » dans
    le calendrier, le coach invite un joueur jusqu'au dernier moment; quand plus personne ne peut la rejoindre: « complet »."""
    st = client.get("/booking/settings").json()
    client.put("/booking/settings", json={**st, "auto_confirm": False, "price_individuel": 60000, "price_duo": 40000,
                                          "price_groupe": 30000, "booking_mode": "terrains"})
    a, pa = player_client(client, name="Ali", phone="20111111")
    b, pb = player_client(client, name="Bea", phone="20222222")
    c, pcl = player_client(client, name="Cyr", phone="20333333")
    day = (datetime.now(timezone.utc) + timedelta(days=3)).date()
    start = datetime(day.year, day.month, day.day, 9, 0, tzinfo=timezone.utc).isoformat()
    free_court(client, start, 90)
    state = lambda: next(cb for cb in client.get("/court-bookings").json() if cb["session_id"])
    r = pa.post("/me/book", json={"kind": "individuel", "start": start, "kinds": ["individuel", "duo", "groupe"],
                                  "durations": {"duo": [60, 90], "groupe": [90]}}).json()
    client.post(f"/booking/requests/{r['id']}/accept", json={})
    cb = state()
    assert cb["state"] == "completable" and cb["players_count"] == 1 and cb["max_players"] == 4
    sid = cb["session_id"]
    s = next(x for x in client.get("/sessions").json() if x["id"] == sid)
    assert s["max_players"] == 4 and s["min_players"] == 1
    # le coach invite Bea, qui accepte: à deux, toujours complétable (Ali accepte le groupe)
    assert b["id"] in {p["id"] for p in client.get(f"/sessions/{sid}/invitable").json()["players"]}
    client.post(f"/sessions/{sid}/invite", json={"player_ids": [b["id"]]})
    prop = next(x for x in pb.get("/me/proposals").json())
    assert pb.post(f"/me/proposals/{prop['id']}/accept").status_code == 200
    cb = state()
    assert cb["players_count"] == 2 and cb["state"] == "completable"
    # Cyr ne veut qu'un duo: impossible de le rejoindre à trois; s'il ouvrait seul un duo avec Ali, la séance serait close
    s = next(x for x in client.get("/sessions").json() if x["id"] == sid)
    assert s["kind"] == "duo" and s["max_players"] == 4


def test_free_court_pieces_count_as_one_range(client):
    """Terrain 8 h-12 h découpé par une séance ensuite annulée (8-9, 9-10, 10-12): les morceaux qui se suivent forment
    une seule plage libre, 1 h 30 y est proposé et une séance à cheval sur deux morceaux est acceptée."""
    st = client.get("/booking/settings").json()
    client.put("/booking/settings", json={**st, "auto_confirm": False, "price_duo": 40000, "price_groupe": 30000, "booking_mode": "terrains"})
    p, pc = player_client(client)
    day = (datetime.now(timezone.utc) + timedelta(days=4)).date()
    at = lambda h, m=0: datetime(day.year, day.month, day.day, h, m, tzinfo=timezone.utc).isoformat()  # noqa: E731
    free_court(client, at(8), 240)
    r = pc.post("/me/book", json={"kind": "duo", "start": at(9), "kinds": ["duo"], "durations": {"duo": [60]}}).json()
    client.post(f"/booking/requests/{r['id']}/accept", json={})
    sid = next(s["id"] for s in client.get("/sessions").json() if s["player_ids"] == [p["id"]])
    assert client.patch(f"/sessions/{sid}", json={"status": "annulee"}).status_code == 200
    assert len([cb for cb in client.get("/court-bookings").json() if cb["free"]]) == 1  # morceaux réunis: un seul bloc 8 h-12 h
    off = pc.get(f"/me/offers?day={day}&kinds=duo,groupe&duo_min=90&groupe_min=90").json()
    starts = {x["start"][11:16] for x in off["slots_with_court"]}
    assert {"08:00", "09:00", "09:30", "10:30"} <= starts
    r2 = pc.post("/me/book", json={"kind": "groupe", "start": at(9, 30), "kinds": ["groupe"], "durations": {"groupe": [90]}}).json()
    assert client.post(f"/booking/requests/{r2['id']}/accept", json={}).status_code == 200
    cb = next(x for x in client.get("/court-bookings").json() if x["session_id"] and x["session_status"] == "prevue")
    assert cb["start"][11:16] == "09:30" and cb["duration_min"] == 90  # terrain réuni puis découpé à la bonne taille


def test_price_grid_per_duration_and_booking_horizon(client):
    """Le coach choisit les durées de chaque formule et leur prix (pas forcément au prorata), et jusqu'où ses joueurs
    peuvent réserver (1 semaine à 3 mois)."""
    st = client.get("/booking/settings").json()
    grid = {"individuel": {"60": 60000, "90": 70000}, "duo": {"90": 50000}, "groupe": {}}
    r = client.put("/booking/settings", json={**st, "auto_confirm": False, "booking_mode": "terrains", "price_grid": grid, "booking_horizon_days": 7})
    assert r.status_code == 200, r.text
    out = client.get("/booking/settings").json()
    assert out["price_grid"]["individuel"] == {"60": 60000, "90": 70000} and out["booking_horizon_days"] == 7
    assert client.put("/booking/settings", json={**out, "booking_horizon_days": 120}).status_code == 422  # jamais plus de 3 mois
    p, pc = player_client(client)
    soon = (datetime.now(timezone.utc) + timedelta(days=3)).date()
    far = (datetime.now(timezone.utc) + timedelta(days=10)).date()
    for d in (soon, far):
        free_court(client, datetime(d.year, d.month, d.day, 9, 0, tzinfo=timezone.utc).isoformat(), 180)
    off = pc.get(f"/me/offers?day={soon}&kinds=individuel,duo,groupe&individuel_min=60,90&duo_min=60,90&groupe_min=60,90").json()
    opts = {(o["kind"], o["duration_min"], o["price_millimes"]) for x in off["slots_with_court"] for o in x["options"]}
    assert ("individuel", 90, 70000) in opts and ("individuel", 60, 60000) in opts and ("duo", 90, 50000) in opts
    assert not any(k == "groupe" or (k == "duo" and m == 60) for k, m, _ in opts)  # ni groupe ni duo d'1 h chez ce coach
    # au-delà de la limite (7 jours): rien de proposé, réservation refusée avec une explication
    assert pc.get(f"/me/offers?day={far}&kinds=individuel").json()["slots_with_court"] == []
    r = pc.post("/me/book", json={"kind": "individuel", "start": datetime(far.year, far.month, far.day, 9, 0, tzinfo=timezone.utc).isoformat(), "kinds": ["individuel"]})
    assert r.status_code in (409, 422) and "1 semaine" in r.json()["detail"]
    assert next(c for c in pc.get("/me/coaches").json())["horizon_days"] == 7


def test_player_group_booking_invites_then_reaches_coach(client):
    """Réservation en groupe montée par un joueur: il choisit le créneau et « en groupe », invite des joueurs (liste ou
    lien); le coach ne voit la demande qu'une fois le minimum (3) atteint, et les accepte ensemble en une séance."""
    st = client.get("/booking/settings").json()
    client.put("/booking/settings", json={**st, "auto_confirm": False, "price_groupe": 30000, "booking_mode": "terrains"})
    a, pa = player_client(client, name="Ali", phone="20111111")
    b, pb = player_client(client, name="Bea", phone="20222222")
    c, pcl = player_client(client, name="Cyr", phone="20333333")
    d, pd = player_client(client, name="Dan", phone="20444444")
    day = (datetime.now(timezone.utc) + timedelta(days=3)).date()
    start = datetime(day.year, day.month, day.day, 9, 0, tzinfo=timezone.utc).isoformat()
    free_court(client, start, 180)
    coach_id = pa.get("/me/coaches").json()[0]["id"]
    assert pa.post("/me/group-bookings", json={"coach_id": coach_id, "start": start, "kinds": ["individuel"]}).status_code == 409  # jamais seul
    g = pa.post("/me/group-bookings", json={"coach_id": coach_id, "start": start, "kinds": ["groupe"], "durations": {"groupe": [90]}}).json()
    assert g["min"] == 3 and g["count"] == 1 and g["is_host"] and not g["formed"]
    tok = g["token"]
    names = {p["name"] for p in pa.get(f"/me/groups/{tok}/invitable").json()}
    assert {"Bea", "Cyr", "Dan"} <= names and "Ali" not in names
    assert pb.get(f"/me/groups/{tok}/invitable").status_code == 403  # seul l'organisateur invite
    assert pa.post(f"/me/groups/{tok}/invite", json={"player_ids": [b["id"], c["id"]], "base": "https://padel.tn"}).json()["sent"] == 2
    notif = next(n for n in pb.get("/me/notifications").json()["items"] if n["kind"] == "invitation_groupe")
    assert notif["group_token"] == tok and "Ali" in notif["title"]
    assert any(x["status"] == "invitation" for x in pb.get("/me/sessions").json()["upcoming"])
    assert client.get("/booking/requests").json() == []  # le coach ne voit rien tant que le groupe n'est pas formé
    assert pb.post(f"/me/groups/{tok}/join").json()["count"] == 2
    assert client.get("/booking/requests").json() == []
    assert pcl.post(f"/me/groups/{tok}/join").json()["formed"] is True  # 3 joueurs: envoyé au coach
    reqs = client.get("/booking/requests").json()
    assert len(reqs) == 3 and all(r["group"]["host"] == "Ali" for r in reqs)
    for r in reqs:
        assert client.post(f"/booking/requests/{r['id']}/accept", json={}).status_code == 200
    s = next(x for x in client.get("/sessions").json() if x["status"] == "prevue" and len(x["player_ids"]) == 3)
    assert s["kind"] == "groupe" and s["duration_min"] == 90 and {a["id"], b["id"], c["id"]} == set(s["player_ids"])
    # Dan reçoit le lien plus tard: il rejoint directement la séance
    assert pd.post(f"/me/groups/{tok}/join").status_code == 200
    s = next(x for x in client.get("/sessions").json() if x["id"] == s["id"])
    assert len(s["player_ids"]) == 4


def test_pending_requests_never_block_only_accepted_ones(client):
    """Terrain 8 h-12 h. Une demande pas encore acceptée ne bloque jamais le créneau: d'autres joueurs le voient et font
    leur demande (le coach les voit en conflit et choisit). Une fois une demande acceptée (même incomplète), le créneau
    est pris: plus proposé, plus de nouvelle demande dessus."""
    st = client.get("/booking/settings").json()
    client.put("/booking/settings", json={**st, "auto_confirm": False, "price_individuel": 60000, "price_groupe": 30000, "booking_mode": "terrains"})
    x, px = player_client(client, name="Xavier", phone="20111111")
    y, py = player_client(client, name="Yasmine", phone="20222222")
    z, pz = player_client(client, name="Zied", phone="20333333")
    day = (datetime.now(timezone.utc) + timedelta(days=3)).date()
    at = lambda h, m=0: datetime(day.year, day.month, day.day, h, m, tzinfo=timezone.utc).isoformat()  # noqa: E731
    free_court(client, at(8), 240)
    starts = lambda pc, q: {s["start"][11:16] for s in (lambda o: o["slots_with_court"] + o["slots_other"])(pc.get(f"/me/offers?day={day}&{q}").json())}  # noqa: E731
    # exemple 1: X demande seul 9 h-10 h, pas encore accepté: Y voit toujours 9 h et demande un groupe 9 h-10 h 30
    rx = px.post("/me/book", json={"kind": "individuel", "start": at(9), "kinds": ["individuel"], "durations": {"individuel": [60]}}).json()
    assert "09:00" in starts(py, "kinds=groupe&groupe_min=90")
    ry = py.post("/me/book", json={"kind": "groupe", "start": at(9), "kinds": ["groupe"], "durations": {"groupe": [90]}})
    assert ry.status_code == 201
    reqs = {q["id"]: q for q in client.get("/booking/requests").json()}
    assert reqs[rx["id"]]["same_slot"] == [ry.json()["id"]]  # le coach les voit en conflit
    # exemple 2: le coach accepte le groupe de Y (encore seule): 9 h-10 h 30 est pris
    assert client.post(f"/booking/requests/{ry.json()['id']}/accept", json={}).status_code == 200
    assert not {"09:00", "09:30", "10:00"} & starts(pz, "kinds=individuel,groupe&groupe_min=90")
    assert pz.post("/me/book", json={"kind": "individuel", "start": at(9), "kinds": ["individuel"]}).status_code == 409


def test_free_courts_entered_separately_with_other_names_form_one_range(client):
    """Terrains libres saisis séparément au même club, 8-10 h « Terrain 1 » et 10-12 h « Terrain 2 »: une seule plage
    (1 h 30 proposé à 8 h, 9 h, 9 h 30, 10 h 30); un jour où les terrains sont trop courts, l'offre explique pourquoi."""
    st = client.get("/booking/settings").json()
    client.put("/booking/settings", json={**st, "auto_confirm": False, "price_groupe": 30000, "booking_mode": "terrains"})
    p, pc = player_client(client)
    club = mkclub(client)
    day = (datetime.now(timezone.utc) + timedelta(days=4)).date()
    at = lambda d, h: datetime(d.year, d.month, d.day, h, 0, tzinfo=timezone.utc).isoformat()  # noqa: E731
    client.post("/court-bookings/manual", json={"club_id": club["id"], "start": at(day, 8), "duration_min": 120, "court_label": "Terrain 1"})
    client.post("/court-bookings/manual", json={"club_id": club["id"], "start": at(day, 10), "duration_min": 120, "court_label": "Terrain 2"})
    off = pc.get(f"/me/offers?day={day}&kinds=duo,groupe&duo_min=90&groupe_min=90").json()
    assert {"08:00", "09:00", "09:30", "10:30"} <= {x["start"][11:16] for x in off["slots_with_court"]}
    other = day + timedelta(days=1)
    client.post("/court-bookings/manual", json={"club_id": club["id"], "start": at(other, 18), "duration_min": 120})
    off = pc.get(f"/me/offers?day={other}&kinds=groupe&groupe_min=90").json()
    assert off["slots_with_court"] == [] and "trop courts pour 1 h 30" in off["hints"][0]


def test_player_joins_another_players_pending_request(client):
    """Sami (P250-) a demandé un entraînement à deux ou en groupe, pas encore traité: Mehdi (P250-) le voit dans ses
    offres et s'y joint; le coach reçoit une demande groupée (même créneau) et les accepte ensemble. Une réservation en
    groupe privée (invitations) n'est jamais proposée aux autres; un niveau incompatible ne voit pas la demande."""
    st = client.get("/booking/settings").json()
    client.put("/booking/settings", json={**st, "auto_confirm": False, "price_duo": 40000, "price_groupe": 30000, "booking_mode": "terrains"})
    s, ps = player_client(client, name="Sami", phone="20111111", category="P250-")
    m, pm = player_client(client, name="Mehdi", phone="20222222", category="P250-")
    w, pw = player_client(client, name="Wassim", phone="20333333", category="P1000+")
    day = (datetime.now(timezone.utc) + timedelta(days=3)).date()
    start = datetime(day.year, day.month, day.day, 9, 0, tzinfo=timezone.utc).isoformat()
    free_court(client, start, 240)
    both = {"kinds": ["duo", "groupe"], "durations": {"duo": [60, 90], "groupe": [90]}}
    rs = ps.post("/me/book", json={"kind": "duo", "start": start, **both}).json()
    q = f"/me/offers?day={day}&kinds=duo,groupe&duo_min=60,90&groupe_min=90"
    req = next(x for x in pm.get(q).json()["requests"])
    assert req["booking_id"] == rs["id"] and req["players"][0]["name"] == "Sami"
    assert pw.get(q).json()["requests"] == []  # niveau incompatible
    assert pm.post(f"/me/requests/{rs['id']}/join", json=both).status_code == 201
    assert any("Mehdi rejoint" in n["title"] for n in ps.get("/me/notifications").json()["items"])
    reqs = client.get("/booking/requests").json()
    assert {r["name"] for r in reqs} == {"Sami", "Mehdi"} and all(r["group"] for r in reqs)
    for r in sorted(reqs, key=lambda r: r["id"]):
        assert client.post(f"/booking/requests/{r['id']}/accept", json={}).status_code == 200
    sess = next(x for x in client.get("/sessions").json() if len(x["player_ids"]) == 2)
    assert sess["kind"] == "duo"
    # réservation en groupe privée: jamais proposée aux autres joueurs
    later = (datetime.fromisoformat(start) + timedelta(days=1)).isoformat()
    free_court(client, later, 240)
    coach_id = ps.get("/me/coaches").json()[0]["id"]
    ps.post("/me/group-bookings", json={"coach_id": coach_id, "start": later, "kinds": ["duo"], "durations": {"duo": [60]}})
    day2 = (day + timedelta(days=1)).isoformat()
    assert pm.get(f"/me/offers?day={day2}&kinds=duo,groupe&duo_min=60,90&groupe_min=90").json()["requests"] == []


def test_coach_sees_player_cancellations(client):
    """Un joueur annule (dans les délais): le coach est prévenu par e-mail et le voit dans Demandes (7 jours)."""
    open_week(client, auto_confirm=True)
    p, pc = player_client(client)
    start = _future_slot(pc, 60)
    r = pc.post("/me/book", json={"kind": "individuel", "start": start, "kinds": ["individuel"]}).json()
    assert pc.post(f"/me/bookings/{r['id']}/cancel").status_code == 200
    c = client.get("/booking/cancellations").json()
    assert len(c) == 1 and c[0]["name"] == p["name"]


def test_coach_can_allow_gaps_and_choose_duration(client):
    """Réglage « éviter les trous »: activé (par défaut), un terrain de 2 h ne propose pas 1 h 30; désactivé, il le
    propose et la demande indique le temps de terrain perdu. Quand le joueur accepte 1 h et 1 h 30, le coach choisit."""
    st = client.get("/booking/settings").json()
    assert st["avoid_gaps"] is True
    client.put("/booking/settings", json={**st, "auto_confirm": False, "price_groupe": 30000, "price_duo": 40000, "booking_mode": "terrains"})
    p, pc = player_client(client)
    day = (datetime.now(timezone.utc) + timedelta(days=4)).date()
    start = datetime(day.year, day.month, day.day, 10, 0, tzinfo=timezone.utc).isoformat()
    free_court(client, start, 120)
    q = f"/me/offers?day={day}&kinds=groupe&groupe_min=90"
    assert pc.get(q).json()["slots_with_court"] == []
    st = client.get("/booking/settings").json()
    client.put("/booking/settings", json={**st, "avoid_gaps": False})
    assert client.get("/booking/settings").json()["avoid_gaps"] is False
    assert any(x["start"][11:16] == "10:00" for x in pc.get(q).json()["slots_with_court"])
    r = pc.post("/me/book", json={"kind": "duo", "start": start, "kinds": ["duo", "groupe"], "durations": {"duo": [60, 90], "groupe": [60, 90]}}).json()
    req = next(x for x in client.get("/booking/requests").json() if x["id"] == r["id"])
    assert req["durations"] == [60, 90] and req["duration_min"] == 90 and req["gap_min"] == 30
    assert client.post(f"/booking/requests/{r['id']}/accept", json={"minutes": 60}).status_code == 200  # le coach choisit 1 h
    s = next(x for x in client.get("/sessions").json() if x["player_ids"] == [p["id"]])
    assert s["duration_min"] == 60


# --- Demandes de Mehdi (2026-11-11): joueur sans téléphone, séances confirmées ou joueurs prévenus,
# autre chose sur le planning, prix des terrains déduits, prix des réglages sans prorata, durées 1 h / 1 h 30 ---

def test_coach_adds_player_without_phone(client):
    a = client.post("/players", json={"name": "Sans Tel"})
    assert a.status_code == 201 and a.json()["phone"] == ""
    b = client.post("/players", json={"name": "Sans Tel 2", "phone": ""})  # deux joueurs sans numéro: pas un doublon
    assert b.status_code == 201
    assert client.post("/players", json={"name": "Mauvais", "phone": "123"}).status_code == 422


def test_session_duration_one_hour_or_ninety_minutes(client):
    p = mkplayer(client)
    for minutes in (45, 120):
        r = client.post("/sessions", json={"start": "2026-12-01T10:00:00Z", "duration_min": minutes, "player_ids": [p["id"]]})
        assert r.status_code == 422
    assert client.post("/sessions", json={"start": "2026-12-01T10:00:00Z", "duration_min": 90, "player_ids": [p["id"]]}).status_code == 201


def test_session_price_comes_from_settings_without_prorata(client):
    open_week(client)
    st = client.get("/booking/settings").json()
    grid = {"individuel": {"60": 60000}, "duo": {"60": 40000, "90": 50000}, "groupe": {"90": 35000}}
    client.put("/booking/settings", json={**st, "price_grid": grid})
    a, b = mkplayer(client, name="A"), mkplayer(client, name="B")
    s = client.post("/sessions", json={"start": "2026-12-01T10:00:00Z", "kind": "duo", "duration_min": 90, "player_ids": [a["id"], b["id"]],
                                       "discount_millimes": 0}).json()[0]
    assert s["price_millimes"] == 50000  # le prix fixé pour 1 h 30, pas 40 × 1,5
    s = client.post("/sessions", json={"start": "2026-12-02T10:00:00Z", "kind": "duo", "duration_min": 60, "player_ids": [a["id"]],
                                       "discount_millimes": 5000}).json()[0]
    assert s["price_millimes"] == 35000
    r = client.post("/sessions", json={"start": "2026-12-03T10:00:00Z", "kind": "individuel", "duration_min": 90, "player_ids": [a["id"]],
                                       "discount_millimes": 0})
    assert r.status_code == 422 and "Réglages" in r.json()["detail"]  # aucun prix réglé pour seul 1 h 30


def test_session_confirmed_by_coach_or_players_warned(client):
    future = (datetime.now(timezone.utc) + timedelta(days=3)).replace(minute=0, second=0, microsecond=0)
    club = mkclub(client)
    a = mkplayer(client, name="Ali")
    # le coach inscrit ses joueurs et confirme lui-même le terrain: séance prête, aucun SMS
    n = len(FakeSmsProvider.sent)
    s = client.post("/sessions", json={"start": future.isoformat(), "kind": "duo", "club_id": club["id"], "court_booked": True,
                                       "player_ids": [a["id"]]}).json()[0]
    assert s["court_status"] == "confirmee" and s["player_ids"] == [a["id"]] and s["invited"] == [] and len(FakeSmsProvider.sent) == n
    # ou il prévient des joueurs: e-mail + appli, la séance montre qui n'a pas encore répondu
    b, bc = player_client(client, name="Bilel", phone="20111111")
    c, cc = player_client(client, name="Chedi", phone="20222222", category="P1000")  # niveau différent: le coach choisit
    later = future + timedelta(days=1)
    r = client.post("/sessions", json={"start": later.isoformat(), "kind": "duo", "player_ids": [a["id"]], "invite_ids": [b["id"], c["id"]],
                                       "invite_message": "Séance spéciale volée, partants ?"})
    assert r.status_code == 201
    s = r.json()[0]
    assert s["open"] is True and [(x["name"], x["status"]) for x in s["invited"]] == [("Bilel", "proposee"), ("Chedi", "proposee")]
    note = bc.get("/me/notifications").json()
    assert any("volée" in (x.get("body") or "") for x in (note["items"] if isinstance(note, dict) else note))
    # Chedi refuse, Bilel accepte: il rejoint la séance, il n'est plus « en attente »
    pid = cc.get("/me/proposals").json()[0]["id"]
    cc.post(f"/me/proposals/{pid}/decline")
    client.post(f"/players/{b['id']}/credits", json={"amount_millimes": 100000})
    pid = bc.get("/me/proposals").json()[0]["id"]
    assert bc.post(f"/me/proposals/{pid}/accept").status_code == 200
    s = next(x for x in client.get("/sessions").json() if x["id"] == s["id"])
    assert sorted(s["player_ids"]) == sorted([a["id"], b["id"]]) and [(x["name"], x["status"]) for x in s["invited"]] == [("Chedi", "refusee")]
    # pas de répétition avec des joueurs prévenus
    r = client.post("/sessions", json={"start": (later + timedelta(days=1)).isoformat(), "invite_ids": [b["id"]], "repeat_weeks": 2})
    assert r.status_code == 422


def test_coach_event_blocks_the_planning(client):
    open_week(client)
    start = (datetime.now(timezone.utc) + timedelta(days=2)).astimezone(timezone(timedelta(hours=1))).replace(hour=14, minute=0, second=0, microsecond=0)
    e = client.post("/coach-events", json={"title": "Rendez-vous banque", "start": start.isoformat(), "duration_min": 90})
    assert e.status_code == 201 and client.get("/coach-events").json()[0]["title"] == "Rendez-vous banque"
    assert client.post("/coach-events", json={"title": " ", "start": start.isoformat()}).status_code == 422
    assert client.post("/coach-events", json={"title": "Autre", "start": start.isoformat()}).status_code == 409
    p = mkplayer(client)
    r = client.post("/sessions", json={"start": (start + timedelta(minutes=30)).isoformat(), "player_ids": [p["id"]]})
    assert r.status_code == 409 and "Rendez-vous banque" in r.json()["detail"]
    # les joueurs ne se voient proposer aucun créneau qui chevauche l'événement
    from app.models import Coach
    from app.services import booking as svc
    db = next(_db())
    coach = db.query(Coach).first()
    slots = svc.free_slots(db, coach, minutes=60)
    assert slots and not any(start - timedelta(minutes=60) < x < start + timedelta(minutes=90) for x in slots)
    assert client.delete(f"/coach-events/{e.json()['id']}").status_code == 200
    assert client.get("/coach-events").json() == []


def test_court_cost_is_deducted_from_earnings(client):
    club = mkclub(client)
    start = (datetime.now(timezone.utc) + timedelta(hours=2)).replace(minute=0, second=0, microsecond=0)
    c = client.post("/court-bookings/manual", json={"club_id": club["id"], "start": start.isoformat(), "duration_min": 90, "court_label": "Terrain 1",
                                                    "cost_millimes": 60000}).json()
    assert c["cost_millimes"] == 60000
    d = start.astimezone(timezone(timedelta(hours=1))).date()
    f = client.get(f"/finance?start={d.replace(day=1)}&end={d}").json()
    assert f["court_costs_millimes"] == 60000 and f["net_millimes"] == f["earned_millimes"] - 60000
    assert client.post("/court-bookings/manual", json={"club_id": club["id"], "start": (start + timedelta(days=1)).isoformat(),
                                                       "cost_millimes": -1}).status_code == 422
    client.delete(f"/court-bookings/{c['id']}")  # terrain annulé: plus de dépense
    assert client.get(f"/finance?start={d.replace(day=1)}&end={d}").json()["court_costs_millimes"] == 0


def test_session_with_booked_court_records_its_price(client):
    club = mkclub(client)
    p = mkplayer(client)
    start = (datetime.now(timezone.utc) + timedelta(hours=3)).replace(minute=0, second=0, microsecond=0)
    s = client.post("/sessions", json={"start": start.isoformat(), "club_id": club["id"], "court_booked": True, "court_cost_millimes": 45000,
                                       "player_ids": [p["id"]]}).json()[0]
    assert s["court_status"] == "confirmee"
    cb = next(x for x in client.get("/court-bookings").json() if x["session_id"] == s["id"])
    assert cb["cost_millimes"] == 45000
    d = start.astimezone(timezone(timedelta(hours=1))).date()
    assert client.get(f"/finance?start={d.replace(day=1)}&end={d}").json()["court_costs_millimes"] == 45000
    assert client.post("/sessions", json={"start": (start + timedelta(days=1)).isoformat(), "club_id": club["id"], "court_booked": True,
                                          "court_cost_millimes": -5}).status_code == 422


def test_sender_address_always_has_a_name_and_an_address(monkeypatch):
    from app.notify import sender_address
    monkeypatch.setenv("SMTP_USER", "login@smtp-brevo.com")
    for raw, expected in [
        ("noreply@padel-boost.net", "Padel Boost <noreply@padel-boost.net>"),  # adresse seule: nom ajouté
        ("Padel Boost <noreply@padel-boost.net>", "Padel Boost <noreply@padel-boost.net>"),
        ('"Padel Boost <noreply@padel-boost.net>"', "Padel Boost <noreply@padel-boost.net>"),  # guillemets laissés dans le fichier
        ("Padel Boost", "Padel Boost <login@smtp-brevo.com>"),  # nom sans adresse: celle du compte SMTP
    ]:
        monkeypatch.setenv("SMTP_FROM", raw)
        assert sender_address() == expected


def test_signup_accepts_only_tunisian_phones(client):
    anon = TestClient(app)
    r = anon.post("/auth/register", json={"accept_terms": True, "email": "sanstel@b.tn", "password": "secret1", "name": "Coach"})
    assert r.status_code == 422 and "tunisien" in r.json()["detail"]
    r = anon.post("/auth/register", json={"accept_terms": True, "email": "fr@b.tn", "password": "secret1", "name": "Coach", "phone": "+33 6 12 34 56 78"})
    assert r.status_code == 422 and "tunisien" in r.json()["detail"]
    assert anon.post("/auth/register", json={"accept_terms": True, "email": "tn@b.tn", "password": "secret1", "name": "Coach", "phone": "+216 22 333 444"}).status_code in (200, 201)
    r = TestClient(app).post("/auth/signup", json={"accept_terms": True, "name": "Joueur FR", "phone": "06 12 34 56 78", "email": "jfr@b.tn", "password": "secret1"})
    assert r.status_code == 422 and "tunisien" in r.json()["detail"]


def test_player_sees_full_and_absent_days(client):
    """Réserver: un jour où le coach choisi est absent, ou n'a plus aucun créneau d'1 h, n'est pas proposé."""
    open_week(client)  # disponible 9 h - 21 h tous les jours (mode disponibilités)
    p, pc = player_client(client)
    tunis = timezone(timedelta(hours=1))
    d1 = (datetime.now(tunis) + timedelta(days=3)).date()
    d2 = d1 + timedelta(days=1)
    client.post("/time-off", json={"start_date": d1.isoformat(), "reason": "Tournoi"})
    # d2: la journée entière prise par « autre chose »
    client.post("/coach-events", json={"title": "Stage", "start": datetime(d2.year, d2.month, d2.day, 9, tzinfo=tunis).isoformat(), "duration_min": 12 * 60})
    coach_id = pc.get("/me/coaches").json()[0]["id"]
    days = pc.get(f"/me/days?coach_ids={coach_id}").json()["days"]
    assert days[d1.isoformat()] == "absent" and days[d2.isoformat()] == "complet"
    assert (d2 + timedelta(days=1)).isoformat() not in days  # jour suivant: libre
    # complet = seulement d'après ses horaires de travail: 9 h - 21 h occupés sauf 30 min ne laissent pas d'heure libre
    d3 = d2 + timedelta(days=2)
    client.post("/coach-events", json={"title": "Matin", "start": datetime(d3.year, d3.month, d3.day, 9, tzinfo=tunis).isoformat(), "duration_min": 6 * 60})
    client.post("/coach-events", json={"title": "Soir", "start": datetime(d3.year, d3.month, d3.day, 15, 30, tzinfo=tunis).isoformat(), "duration_min": 330})
    assert pc.get(f"/me/days?coach_ids={coach_id}").json()["days"][d3.isoformat()] == "complet"
    # son planning montre l'absence de son coach
    absences = pc.get("/me/coach-absences").json()
    assert [(a["start_date"], a["coach_name"]) for a in absences] == [(d1.isoformat(), "Coach Test")]


def test_vip_players_get_vip_prices(client):
    """Liste VIP du coach: prix VIP par formule et durée (sinon prix standard), pour réserver et dans ses séances."""
    open_week(client)
    st = client.get("/booking/settings").json()
    grid = {"individuel": {"60": 60000, "90": 80000}, "duo": {"60": 40000}, "groupe": {"90": 35000}}
    vip = {"individuel": {"60": 45000}, "duo": {"60": 30000}, "groupe": {"90": 0}}  # groupe: pas de prix VIP = standard
    r = client.put("/booking/settings", json={**st, "price_grid": grid, "vip_price_grid": vip})
    assert r.status_code == 200
    out = client.get("/booking/settings").json()
    assert out["vip_price_grid"] == {"individuel": {"60": 45000}, "duo": {"60": 30000}, "groupe": {}}
    a, ac = player_client(client, name="Amine VIP", phone="20111111")
    b, bc = player_client(client, name="Bilel", phone="20222222")
    assert client.put(f"/players/{a['id']}/vip", json={"vip": True}).json()["vip"] is True
    assert [p["name"] for p in client.get("/players").json() if p["vip"]] == ["Amine VIP"]
    assert client.get("/booking/settings").json()["vip_count"] == 1
    # prix vus en réservant: VIP pour Amine, standard pour Bilel
    day = (datetime.now(timezone(timedelta(hours=1))) + timedelta(days=3)).date().isoformat()
    q = f"/me/offers?day={day}&kinds=individuel&individuel_min=60"
    price = lambda c: {o["start"]: o for o in c.get(q).json()["slots_other"] + c.get(q).json()["slots_with_court"]}
    pa, pb = price(ac), price(bc)
    assert [c["vip"] for c in ac.get("/me/coaches").json()] == [True] and [c["vip"] for c in bc.get("/me/coaches").json()] == [False]
    some = next(iter(pa))
    assert pa[some]["price_millimes"] == 45000 and pb[some]["price_millimes"] == 60000
    assert pa[some]["vip"] is True and pb[some]["vip"] is False  # mention « tarif privilégié » sous le prix
    # séance créée par le coach: le VIP paie son prix VIP, l'autre le prix standard
    s = client.post("/sessions", json={"start": f"{day}T18:00:00+01:00", "kind": "duo", "player_ids": [a["id"], b["id"]], "discount_millimes": 0}).json()[0]
    assert s["price_millimes"] == 40000
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    dues = {p["player_id"]: p["due_millimes"] for p in next(x for x in client.get("/sessions").json() if x["id"] == s["id"])["payments"]}
    assert dues == {a["id"]: 30000, b["id"]: 40000}
    # retiré de la liste: prix standard
    client.put(f"/players/{a['id']}/vip", json={"vip": False})
    assert price(ac)[some]["price_millimes"] == 60000



def test_one_balance_per_coach_goes_up_and_down(client):
    """Un seul solde par coach: rouge = impayé, vert = crédits. Une séance le fait baisser, un versement ou un
    remboursement le fait monter; jamais des crédits et un impayé en même temps."""
    p = mkplayer(client)
    bal = lambda: next(x for x in client.get("/players").json() if x["id"] == p["id"])  # noqa: E731
    def net():
        f = client.get("/finance").json()
        unpaid = next((u["balance_millimes"] for u in f["unpaid"] if u["player_id"] == p["id"]), 0)
        credit = next((c["balance_millimes"] for c in f["credits"] if c["player_id"] == p["id"]), 0)
        assert not (unpaid and credit)  # jamais les deux
        return unpaid or credit
    def session(day):
        s = client.post("/sessions", json={"start": f"2026-11-0{day}T08:00:00Z", "player_ids": [p["id"]], "price_millimes": 60000}).json()[0]
        client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
        return s
    session(2)
    assert net() == -60000                       # séance faite, rien payé: impayé
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 100000})
    assert net() == 40000                        # +100: la séance est réglée, il reste 40 de crédits
    session(3)
    assert net() == -20000                       # -60
    client.post("/payments", json={"player_id": p["id"], "amount_millimes": 50000})
    assert net() == 30000                        # +50
    c = session(4)
    assert net() == -30000                       # -60
    client.post("/payments", json={"player_id": p["id"], "amount_millimes": 20000, "session_id": c["id"]})
    assert net() == -10000                       # +20, même rattaché à une séance déjà réglée en crédits
    client.post(f"/sessions/{c['id']}/refund/{p['id']}")
    assert net() == 50000                        # absent remboursé: +60


def test_player_cannot_be_in_two_places(client):
    """Un joueur ne réserve pas sur un créneau où il est déjà pris: autre séance (chez n'importe quel coach), demande
    en cours, ou « autre chose » de son planning (kiné…). Le coach bloque aussi ses propres « autre chose »."""
    open_week(client)
    p, pc = player_client(client)
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 500000})
    tunis = timezone(timedelta(hours=1))
    d = (datetime.now(tunis) + timedelta(days=4)).date()
    at = lambda h, m=0: datetime(d.year, d.month, d.day, h, m, tzinfo=tunis).isoformat()  # noqa: E731
    pc.post("/me/events", json={"kind": "autre", "title": "Kiné", "start": at(12), "duration_min": 60})
    r = pc.post("/me/book", json={"kind": "individuel", "start": at(11, 30), "kinds": ["individuel"], "durations": {"individuel": [60]}})
    assert r.status_code == 409 and "Kiné" in r.json()["detail"]
    offers = pc.get(f"/me/offers?day={d}&kinds=individuel&individuel_min=60").json()
    hours = {datetime.fromisoformat(o["start"]).astimezone(tunis).strftime("%H:%M") for o in offers["slots_other"] + offers["slots_with_court"]}
    assert "12:00" not in hours and "11:30" not in hours and "13:00" in hours
    assert [x["label"] for x in offers["my_day"]] == ["« Kiné »"]  # rappel affiché dans Réserver
    # une séance à 9 h: plus rien à 9 h, même chez un autre coach
    assert pc.post("/me/book", json={"kind": "individuel", "start": at(9), "kinds": ["individuel"], "durations": {"individuel": [60]}}).status_code == 201
    r = pc.post("/me/book", json={"kind": "individuel", "start": at(9, 30), "kinds": ["individuel"], "durations": {"individuel": [60]}})
    assert r.status_code == 409 and "déjà" in r.json()["detail"]
    # « autre chose » du coach: aucun créneau proposé ni réservable à ce moment-là
    client.post("/coach-events", json={"title": "Réunion", "start": at(16), "duration_min": 120})
    r = pc.post("/me/book", json={"kind": "individuel", "start": at(16), "kinds": ["individuel"], "durations": {"individuel": [60]}})
    assert r.status_code == 409


def test_prices_never_under_20_and_vip_never_above_standard(client):
    st = client.get("/booking/settings").json()
    put = lambda **x: client.put("/booking/settings", json={**st, **x})  # noqa: E731
    r = put(price_grid={"individuel": {"60": 0}, "duo": {"60": 40000}, "groupe": {}})
    assert r.status_code == 422 and "20 TND" in r.json()["detail"]
    assert put(price_grid={"individuel": {"60": 60000}, "duo": {"60": 40000}, "groupe": {}}).status_code == 200
    st = client.get("/booking/settings").json()
    r = put(vip_price_grid={"individuel": {"60": 5000}})
    assert r.status_code == 422 and "20 TND" in r.json()["detail"]
    r = put(vip_price_grid={"individuel": {"60": 70000}})
    assert r.status_code == 422 and "plus cher" in r.json()["detail"]
    assert put(vip_price_grid={"individuel": {"60": 50000}}).status_code == 200
    p = mkplayer(client)
    r = client.post("/sessions", json={"start": "2026-12-01T10:00:00Z", "kind": "duo", "player_ids": [p["id"]], "discount_millimes": 30000})
    assert r.status_code == 422 and "20 TND" in r.json()["detail"]  # 40 - 30 = 10: trop bas



def test_signup_needs_terms_and_stops_bots(client, monkeypatch):
    """Inscription: conditions d'utilisation obligatoires; champ piège rempli = robot; au plus 5 inscriptions par heure
    et par appareil."""
    from app.services import antibot
    body = {"name": "Robot", "phone": "20 555 666", "email": "r@x.tn", "password": "secret1"}
    anon = TestClient(app)
    r = anon.post("/auth/signup", json=body)
    assert r.status_code == 422 and "conditions" in r.json()["detail"]
    assert anon.post("/auth/signup", json={**body, "accept_terms": True, "website": "http://spam"}).status_code == 400
    monkeypatch.setenv("ANTIBOT", "1")
    antibot._hits.clear()
    codes = [anon.post("/auth/signup", json={**body, "accept_terms": True, "email": f"r{i}@x.tn", "phone": f"20 555 6{i:02d}"}).status_code for i in range(6)]
    assert codes[:5] == [200] * 5 and codes[5] == 429
    antibot._hits.clear()



def test_forgot_password_then_reset(client):
    from app.notify import OUTBOX
    p, pc = player_client(client)
    email = f"p{p['id']}@x.tn"
    assert TestClient(app).post("/auth/password/forgot", json={"email": "inconnu@x.tn"}).json() == {"ok": True}  # rien de révélé
    TestClient(app).post("/auth/password/forgot", json={"email": email.upper(), "base": "https://pirate.example"})
    link = next(body for to, subj, body in reversed(OUTBOX) if to == email and "mot de passe" in subj.lower())
    assert "pirate.example" not in link  # jamais l'adresse envoyée par le navigateur
    token = link.split("/reinitialiser/")[1].split()[0]
    assert TestClient(app).post("/auth/password/reset", json={"token": "faux", "password": "nouveau1"}).status_code == 400
    assert TestClient(app).post("/auth/password/reset", json={"token": token, "password": "nouveau1"}).json() == {"ok": True}
    assert TestClient(app).post("/auth/login", json={"email": email, "password": "nouveau1"}).status_code == 200
    assert TestClient(app).post("/auth/password/reset", json={"token": token, "password": "autre12"}).status_code == 400  # lien utilisé


def test_player_deletes_own_account(client):
    open_week(client)
    p, pc = player_client(client)
    client.post(f"/players/{p['id']}/credits", json={"amount_millimes": 100000})
    slot = pc.get("/me/slots").json()[0]
    b = pc.post("/me/book", json={"kind": "individuel", "start": slot}).json()
    assert pc.post("/me/account/delete", json={"password": "mauvais"}).status_code == 403
    assert pc.post("/me/account/delete", json={"password": "secret1"}).status_code == 409  # séance à venir
    pc.post(f"/me/bookings/{b['id']}/cancel")
    assert pc.post("/me/account/delete", json={"password": "secret1"}).status_code == 200
    assert TestClient(app).post("/auth/login", json={"email": f"p{p['id']}@x.tn", "password": "secret1"}).status_code == 401
    mine = next(x for x in client.get("/players").json() if x["id"] == p["id"])
    assert (mine["name"], mine["phone"], mine["email"]) == ("Joueur supprimé", "", None)


def test_coach_deletes_own_account(client):
    """Suppression de son compte par un coach (exigée par les boutiques d'applications)."""
    other = register("partant@b.tn")
    mkplayer(other, name="Élève Partant")
    assert other.post("/me/coach/delete", json={"password": "mauvais"}).status_code == 403
    other.post("/sessions", json={"start": "2999-11-02T08:00:00Z", "player_ids": [], "price_millimes": 60000})
    if other.get("/sessions").json():  # séance à venir: refusé
        assert other.post("/me/coach/delete", json={"password": "secret1"}).status_code == 409
        for s in other.get("/sessions").json():
            other.patch(f"/sessions/{s['id']}", json={"status": "annulee"})
    assert other.post("/me/coach/delete", json={"password": "secret1"}).json() == {"ok": True}
    assert TestClient(app).post("/auth/login", json={"email": "partant@b.tn", "password": "secret1"}).status_code == 401


def test_native_app_push_tokens(client, monkeypatch):
    """Notifications des applications Android/iOS: jeton enregistré, notification envoyée par Firebase, jeton mort supprimé."""
    from app.services import fcm, push
    from app.models import DeviceToken
    from sqlalchemy import select
    p, pc = player_client(client)
    tok = "T" * 40
    assert pc.post("/push/device", json={"token": "court"}).status_code == 422
    assert pc.post("/push/device", json={"token": tok, "platform": "ios"}).json() == {"ok": True}
    sent = []
    monkeypatch.setenv("PUSH_DISABLED", "0")
    monkeypatch.setattr(fcm, "enabled", lambda: True)
    monkeypatch.setattr(fcm, "send_one", lambda t, title, body, url="/": sent.append((t, title, url)) or t != "D" * 40)
    with TestSession() as db:
        n = push.send(db, "Bonjour", "Corps", "/x", player_ids=[p["id"]])
    assert n == 1
    import time
    for _ in range(50):
        if sent:
            break
        time.sleep(0.05)
    assert sent == [(tok, "Bonjour", "/x")]
    pc.post("/push/device/remove", json={"token": tok})
    with TestSession() as db:
        assert db.scalar(select(DeviceToken)) is None


def test_report_and_delete_review(client, monkeypatch):
    """Contenu des utilisateurs (boutiques d'applications): un avis se signale (e-mail aux administrateurs), l'administrateur le supprime."""
    from app.notify import OUTBOX
    monkeypatch.setenv("ADMIN_EMAILS", "a@b.tn")
    open_week(client)
    p, pc = player_client(client, name="Sami Ben Ali")
    coach_id = pc.get("/me/coaches").json()[0]["id"]
    s = client.post("/sessions", json={"start": "2026-11-02T08:00:00Z", "player_ids": [p["id"]], "price_millimes": 60000}).json()[0]
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    pc.put(f"/me/coaches/{coach_id}/review", json={"rating": 1, "comment": "Avis abusif"})
    rid = TestClient(app).get(f"/public/coaches/{coach_id}").json()["reviews"][0]["id"]
    assert TestClient(app).post("/public/reviews/9999/report", json={}).status_code == 404
    before = len(OUTBOX)
    assert TestClient(app).post(f"/public/reviews/{rid}/report", json={"reason": "insultes"}).json() == {"ok": True}
    sent = OUTBOX[before:]
    assert sent and sent[0][0] == "a@b.tn" and "Avis abusif" in sent[0][2] and "insultes" in sent[0][2]
    assert pc.get("/admin/reviews").status_code in (401, 403)  # réservé à l'administrateur
    assert [r["comment"] for r in client.get("/admin/reviews").json()] == ["Avis abusif"]
    assert client.delete(f"/admin/reviews/{rid}").json() == {"ok": True}
    assert client.get("/admin/reviews").json() == [] and TestClient(app).get(f"/public/coaches/{coach_id}").json()["reviews"] == []


def test_reviews_and_public_coach_directory(client):
    assert TestClient(app).get("/public/coaches").json() == []  # pas encore de tarif: pas dans l'annuaire
    open_week(client)  # tarifs réglés
    p, pc = player_client(client, name="Sami Ben Ali")
    coach_id = pc.get("/me/coaches").json()[0]["id"]
    assert pc.put(f"/me/coaches/{coach_id}/review", json={"rating": 5, "comment": "Top"}).status_code == 403  # pas encore de séance
    s = client.post("/sessions", json={"start": "2026-11-02T08:00:00Z", "player_ids": [p["id"]], "price_millimes": 60000}).json()[0]
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    assert pc.put(f"/me/coaches/{coach_id}/review", json={"rating": 6}).status_code == 422
    r = pc.put(f"/me/coaches/{coach_id}/review", json={"rating": 4, "comment": "Très pédagogue"}).json()
    assert (r["rating"], r["reviews_count"]) == (4.0, 1)
    page = pc.get(f"/me/coaches/{coach_id}").json()
    assert page["reviews"][0]["author"] == "Sami A." and page["my_review"]["rating"] == 4 and page["rating"] == 4.0
    assert client.get("/coach/reviews").json()["reviews_count"] == 1
    pub = TestClient(app).get("/public/coaches").json()
    assert [(c["name"], c["rating"]) for c in pub] == [("Coach Test", 4.0)] and pub[0]["join_path"].startswith("/inscription/")
    one = TestClient(app).get(f"/public/coaches/{coach_id}").json()
    assert one["reviews"][0]["comment"] == "Très pédagogue" and one["photo_url"] is None
    # photo et petite vidéo de présentation (lien), réglées par le coach
    st = client.get("/booking/settings").json()
    png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    assert client.put("/booking/settings", json={**st, "video_url": "https://evil.example/v"}).status_code == 422
    assert client.put("/booking/settings", json={**st, "photo": png, "video_url": "https://youtu.be/dQw4w9WgXcQ"}).status_code == 200
    one = TestClient(app).get(f"/public/coaches/{coach_id}").json()
    assert one["youtube_id"] == "dQw4w9WgXcQ" and one["photo_url"].startswith(f"/api/public/coaches/{coach_id}/photo")
    img = TestClient(app).get(f"/public/coaches/{coach_id}/photo")
    assert img.status_code == 200 and img.headers["content-type"] == "image/png"


def test_waitlist_is_told_when_a_spot_frees(client):
    open_week(client)
    a, ac = player_client(client, name="Amine", phone="20111111")
    b, bc = player_client(client, name="Bilel", phone="20222222")
    c, cc = player_client(client, name="Chedi", phone="20333333")
    for x in (a, b, c):
        client.post(f"/players/{x['id']}/credits", json={"amount_millimes": 200000})
    slot = next(x for x in ac.get("/me/slots").json() if datetime.fromisoformat(x) - datetime.now(timezone.utc) > timedelta(days=4))
    bk = ac.post("/me/book", json={"kind": "duo", "start": slot, "kinds": ["duo"], "durations": {"duo": [60]}}).json()
    client.post(f"/booking/requests/{bk['id']}/accept", json={})
    sid = client.get("/sessions").json()[-1]["id"]
    assert cc.post("/me/book", json={"kind": "duo", "start": slot, "session_id": sid, "kinds": ["duo"], "durations": {"duo": [60]}}).status_code == 201  # séance à deux complète
    day = datetime.fromisoformat(slot).astimezone(timezone(timedelta(hours=1))).date()
    full = bc.get(f"/me/offers?day={day}&kinds=duo&duo_min=60").json()["full"]
    assert len(full) == 1 and full[0]["waitlisted"] is False
    assert bc.post(f"/me/sessions/{full[0]['session_id']}/waitlist").json() == {"waitlisted": True}
    assert bc.get(f"/me/offers?day={day}&kinds=duo&duo_min=60").json()["full"][0]["waitlisted"] is True
    ac.post(f"/me/bookings/{bk['id']}/cancel")
    notes = bc.get("/me/notifications").json()
    items = notes["items"] if isinstance(notes, dict) else notes
    assert any("place" in (n.get("title") or "").lower() for n in items)


def test_push_subscription(client):
    p, pc = player_client(client)
    key = TestClient(app).get("/push/key").json()["key"]
    assert len(key) > 80
    sub = {"endpoint": "https://fcm.googleapis.com/fcm/send/abc", "keys": {"p256dh": "x", "auth": "y"}}
    assert pc.post("/push/subscribe", json=sub).json() == {"ok": True}
    assert client.post("/push/subscribe", json={**sub, "endpoint": "https://web.push.apple.com/coach"}).json() == {"ok": True}
    for bad in ("http://fcm.googleapis.com/x", "https://169.254.169.254/latest", "https://fcm.googleapis.com.evil.tn/x", "https://evilpush.apple.com/x"):
        assert pc.post("/push/subscribe", json={**sub, "endpoint": bad}).status_code == 422  # jamais un autre serveur
    assert TestClient(app).post("/push/unsubscribe", json={"endpoint": sub["endpoint"]}).json() == {"ok": True}



def test_americano_registrations(client):
    sami, sc = player_client(client, name="Sami Ben Ali", category="P250+")
    low, lc = player_client(client, name="Low Level", category="P50-")
    others = [mkplayer(client, name=f"Joueur {i}", category="P250-") for i in range(6)]
    # niveau: 4 niveaux au plus
    bad = client.post("/americanos", json={"name": "X", "level_min": "P100-", "level_max": "P500+"})
    assert bad.status_code == 422
    a = client.post("/americanos", json={"name": "Americano du samedi", "start": "2030-06-01T16:00:00Z", "club": "Gammarth Padel", "courts": 2,
                                         "level_min": "P250-", "level_max": "P500+", "player_ids": [o["id"] for o in others], "guests": ["Karim"]}).json()
    assert (a["count"], a["min_players"], a["max_players"], a["confirmed"], a["level"]) == (7, 8, 8, False, "P250- à P500+")
    # annonce: Sami (bon niveau, compte) est prévenu; le joueur trop faible ne voit rien
    assert any(n["title"].startswith("Nouvel americano") for n in sc.get("/me/notifications").json()["items"])
    assert lc.get("/me/americanos").json() == []
    [mine] = sc.get("/me/americanos").json()
    assert mine["my_status"] is None and mine["join_path"] is None
    # demande depuis « Quoi de neuf », le coach la voit et la valide: confirmé à 8
    assert sc.post(f"/me/americanos/{a['id']}/request").json()["status"] == "demande"
    [req] = client.get("/americano-requests").json()
    assert req["name"] == "Sami Ben Ali"
    assert lc.post(f"/me/americanos/{a['id']}/request").status_code == 409  # niveau
    done = client.post(f"/americanos/{a['id']}/entries/{req['id']}/accept").json()
    assert done["count"] == 8 and done["confirmed"] is True
    titles = [n["title"] for n in sc.get("/me/notifications").json()["items"]]
    assert any(t.startswith("Votre place est validée") for t in titles) and any(t.startswith("Americano confirmé") for t in titles)
    # complet: plus personne par le lien
    token = a["join_path"].split("/")[-1]
    anon = TestClient(app)
    pub = anon.get(f"/public/americano/{token}").json()
    assert pub["count"] == 8 and pub["signup_path"].startswith("/inscription/") and "Sami" in pub["players"]
    r = anon.post("/auth/signup", json={"accept_terms": True, "name": "Nouveau Joueur", "phone": "20 444 556", "email": "new@x.tn", "password": "secret1", "category": "P500-"})
    nc = login_as(TestClient(app), r.json()["token"])
    assert nc.post(f"/me/americano/{token}/join").status_code == 409
    client.put(f"/americanos/{a['id']}", json={"name": "Americano du samedi", "start": "2030-06-01T16:00:00Z", "courts": 3,
                                               "level_min": "P250-", "level_max": "P500+"})
    # lien: un nouveau joueur rejoint directement et devient l'un des joueurs du coach
    assert nc.get(f"/me/americano/{token}").json()["my_status"] is None
    assert nc.post(f"/me/americano/{token}/join").json()["status"] == "confirme"
    assert nc.get(f"/me/americano/{token}").json()["my_status"] == "confirme"
    assert "Nouveau Joueur" in [p["name"] for p in client.get("/players").json()]
    assert len(nc.get("/me/americanos").json()) == 1
    # le joueur se retire; un autre coach ne voit ni ne modifie rien
    assert sc.delete(f"/me/americanos/{a['id']}/entry").json() == {"ok": True}
    assert client.get(f"/americanos/{a['id']}").json()["count"] == 8
    other = register("autre@b.tn")
    assert other.get("/americanos").json() == [] and other.get(f"/americanos/{a['id']}").status_code == 404
    # tournoi lancé: enregistré tel quel, plus d'inscription
    t = {"id": a["id"], "name": "Americano du samedi", "date": "2030-06-01", "pointsPerMatch": 24, "courts": 1, "createdAt": 1,
         "players": [{"id": f"p{i}", "name": f"Joueur {i}"} for i in range(4)],
         "rounds": [{"matches": [{"court": 1, "a": ["p0", "p1"], "b": ["p2", "p3"], "sa": 14, "sb": 10}], "rest": []}]}
    assert client.put(f"/americanos/{a['id']}/play", json={**t, "players": t["players"][:3]}).status_code == 422
    assert client.put(f"/americanos/{a['id']}/play", json=t).json() == {"ok": True}
    assert client.get(f"/americanos/{a['id']}").json()["data"] == t
    assert sc.post(f"/me/americanos/{a['id']}/request").status_code == 409
    # annulation puis suppression
    assert client.post(f"/americanos/{a['id']}/cancel").json()["cancelled"] is True
    assert client.delete(f"/americanos/{a['id']}").json() == {"ok": True} and client.get("/americanos").json() == []


FIXTURES = os.path.join(os.path.dirname(__file__), "fixtures")


def _fixture(name):
    with open(os.path.join(FIXTURES, name), encoding="utf-8") as f:
        return f.read()


def _fixture_bytes(name):
    with open(os.path.join(FIXTURES, name), "rb") as f:
        return f.read()


def test_ftt_parsers():
    from app.services import ftt
    items = ftt.parse_tournaments(_fixture("ftt_tournois.html"))
    assert [(t["start"], t["end"]) for t in items] == [("2026-11-21", "2026-11-29"), ("2026-11-20", "2026-11-22"), ("2026-11-20", "2026-11-22")]
    assert items[0]["name"] == "37ème Etape FTT - Stars Padel Club" and items[0]["club"] == "Stars Padel Club"
    assert items[0]["url"] == "https://fttlp.com/tournoi/37eme-etape-ftt-stars-padel-club"
    assert items[1]["name"] == "P25H & P25F & P25Mixte - Treffel Padel Club"
    rows = ftt.parse_ranking(_fixture("ftt_licences_hommes.html"))
    me = next(r for r in rows if r["licence"] == "ELM1132Q")
    assert me == {"name": "ELLOUMI Mehdi", "licence": "ELM1132Q", "rank": 1, "points": 12000}


def _fake_ftt(monkeypatch, pages):
    from app.services import ftt
    calls = []

    def fetch(path, params=None):
        calls.append((path, params))
        return pages.get(path)
    monkeypatch.setattr(ftt, "fetch", fetch)
    monkeypatch.setattr(ftt, "today", lambda: "2026-11-19")  # dates des pages enregistrées
    return calls


def test_me_ftt(client, monkeypatch):
    calls = _fake_ftt(monkeypatch, {"/tournois": _fixture("ftt_tournois.html"), "/licences/hommes": _fixture("ftt_licences_hommes.html")})
    _, pc = player_client(client)
    r = pc.get("/me/ftt").json()
    assert r["licence"] is None and r["ranking"] is None
    assert len(r["next_tournaments"]) == 3 and r["next_tournaments"][0]["start"] == "2026-11-20"
    assert pc.put("/me/ftt", json={"licence": "x y!"}).status_code == 422
    r = pc.put("/me/ftt", json={"licence": " elm1132q "}).json()
    assert r["licence"] == "ELM1132Q"
    assert r["ranking"] == {"name": "ELLOUMI Mehdi", "licence": "ELM1132Q", "rank": 1, "points": 12000}
    assert ("/licences/hommes", {"search": "ELM1132Q", "show": 20, "page": 1}) in calls
    n = len(calls)
    pc.get("/me/ftt")  # tout vient du cache
    assert len(calls) == n
    # site indisponible: rien ne casse
    monkeypatch.setattr("app.services.ftt.fetch", lambda path, params=None: None)
    assert pc.put("/me/ftt", json={"licence": "ABC123"}).json()["ranking"] is None
    assert len(pc.get("/me/ftt").json()["next_tournaments"]) == 3


def test_ftt_ranking_found_by_name(client, monkeypatch):
    _fake_ftt(monkeypatch, {"/tournois": _fixture("ftt_tournois.html"), "/licences/hommes": _fixture("ftt_licences_hommes.html")})
    _, pc = player_client(client, name="Mehdi Elloumi")  # ordre et majuscules différents du site (« ELLOUMI Mehdi »)
    r = pc.get("/me/ftt").json()
    assert r["auto"] is True and r["licence"] is None and r["ranking"]["licence"] == "ELM1132Q" and r["ranking"]["rank"] == 1
    _, other = player_client(client, name="Inconnu Total")
    r = other.get("/me/ftt").json()
    assert r["auto"] is False and r["ranking"] is None  # pas trouvé: il entre son n° de licence


def test_ftt_new_tournament_notification(client, monkeypatch):
    from app.services import ftt
    page = _fixture("ftt_tournois.html")
    pages = {"/tournois": page.replace("37eme-etape-ftt-stars-padel-club", "autre-tournoi").replace("37ème Etape FTT - Stars Padel Club ", "Autre")}
    _fake_ftt(monkeypatch, pages)
    _, pc = player_client(client)
    with TestSession() as db:
        assert ftt.check_new(db) == 0  # premier passage: tournois retenus, aucune notification
        pages["/tournois"] = page
        assert ftt.check_new(db) == 1
        assert ftt.check_new(db) == 0
    items = [n for n in pc.get("/me/notifications").json()["items"] if n["kind"] == "ftt"]
    assert len(items) == 1
    assert items[0]["body"] == "Nouveau tournoi FTT : 37ème Etape FTT - Stars Padel Club, du 21/11/2026 au 29/11/2026 à Stars Padel Club."


# --- Lien d'invitation d'une séance (/seance/<jeton>) et « Nouveau joueur » ---------------

def test_session_share_link_lets_an_outside_player_book(client, monkeypatch):
    import app.notify as notify_mod
    mails = []
    monkeypatch.setattr(notify_mod, "send_email", lambda to, subject, body: mails.append((to, subject, body)) or True)
    open_week(client, auto_confirm=False)
    host = mkplayer(client, name="Host Karim", category="P100")
    start = (datetime.now(timezone.utc) + timedelta(hours=48)).replace(minute=0, second=0, microsecond=0)
    s = client.post("/sessions", json={"start": start.isoformat(), "kind": "duo", "player_ids": [host["id"]], "price_millimes": 40000}).json()[0]
    r = client.post(f"/sessions/{s['id']}/share-link")
    assert r.status_code == 200 and r.json()["path"].startswith("/seance/")
    token = r.json()["path"].split("/")[2]
    assert client.post(f"/sessions/{s['id']}/share-link").json()["path"] == f"/seance/{token}"  # même lien
    # un autre coach ne peut pas créer de lien pour cette séance
    other = register("c@d.tn")
    assert other.post(f"/sessions/{s['id']}/share-link").status_code == 404
    # joueur d'un autre coach (compte, pas de fiche chez ce coach)
    _, pc = player_client(other, name="Nadia Ben Ali", phone="20333333", category="P100")
    anon = TestClient(app)
    pub = anon.get(f"/public/session-link/{token}").json()
    assert pub["coach_name"] == "Coach Test" and pub["kind"] == "duo" and pub["spots_left"] == 1 and pub["state"] == "ouverte"
    assert pub["players"] == [{"first_name": "Host", "category": "P100-"}] and "session_id" not in pub
    assert anon.get("/public/session-link/nope").status_code == 404
    mine = pc.get(f"/me/session-link/{token}").json()
    assert mine["session_id"] == s["id"] and mine["price_millimes"] == 40000 and mine["already_in"] is False
    b = pc.post("/me/book", json={"session_id": mine["session_id"]})
    assert b.status_code == 201 and b.json()["status"] == "en_attente"
    req = client.get("/booking/requests").json()
    assert [(x["name"], x["join"], x["new_player"]) for x in req] == [("Nadia Ben Ali", True, True)]
    assert any(sub == "Nouveau joueur : demande de Nadia Ben Ali" and "nouveau joueur" in body for _, sub, body in mails)
    assert pc.post("/me/book", json={"session_id": s["id"]}).status_code == 409  # déjà demandé
    assert anon.get(f"/public/session-link/{token}").json()["spots_left"] == 0


def test_new_player_flag_only_on_first_contact(client):
    open_week(client, auto_confirm=False)
    host = mkplayer(client, name="Host")
    s1 = open_duo(client, host)
    s2 = open_duo(client, host, hours=72)
    _, pc = player_client(client, name="Joiner", phone="20111111")
    assert pc.post("/me/book", json={"session_id": s1["id"]}).status_code == 201
    assert pc.post("/me/book", json={"session_id": s2["id"]}).status_code == 201
    flags = sorted((x["start"], x["new_player"]) for x in client.get("/booking/requests").json())
    assert [f for _, f in flags] == [True, False]  # la première demande seulement


def test_coach_adds_any_level_directly_and_player_is_told(client):
    """Le coach inscrit lui-même n'importe lequel de ses joueurs, quel que soit son niveau; le joueur est prévenu."""
    from app.notify import OUTBOX
    strong, sc = player_client(client, name="Fort", category="P1000+")
    weak, wc = player_client(client, name="Débutant", category="P25-")
    s = client.post("/sessions", json={"start": "2030-06-01T16:00:00Z", "kind": "groupe", "player_ids": [strong["id"]], "price_millimes": 30000}).json()[0]
    OUTBOX.clear()
    before = len(wc.get("/me/notifications").json()["items"])
    out = client.post(f"/sessions/{s['id']}/players", json={"player_id": weak["id"]}).json()
    assert out["player_ids"] == [strong["id"], weak["id"]]  # aucune règle de niveau
    mail = [(to, subj, body) for to, subj, body in OUTBOX if to == f"p{weak['id']}@x.tn"]
    assert len(mail) == 1 and mail[0][1] == "Coach Test vous a ajouté à une séance" and "vient de vous ajouter" in mail[0][2]
    items = wc.get("/me/notifications").json()["items"]
    assert len(items) == before + 1 and items[0]["title"] == "Coach Test vous a ajouté à une séance"
    assert len(wc.get("/me/sessions").json()["upcoming"]) == 1  # la séance apparaît dans son appli


def test_coach_dismisses_a_player_cancellation(client):
    open_week(client)
    p, pc = player_client(client)
    slot = _future_slot(pc, 54)
    free_court(client, slot)
    r = pc.post("/me/book", json={"kind": "individuel", "start": slot}).json()
    assert pc.post(f"/me/bookings/{r['id']}/cancel").status_code == 200
    [c] = client.get("/booking/cancellations").json()
    assert register("autre@b.tn").post(f"/booking/cancellations/{c['id']}/dismiss").status_code == 404
    assert client.post(f"/booking/cancellations/{c['id']}/dismiss").json() == {"ok": True}
    assert client.get("/booking/cancellations").json() == []  # retirée: plus affichée


def _public_player(name, phone, email):
    r = TestClient(app).post("/auth/signup", json={"accept_terms": True, "name": name, "phone": phone, "email": email, "password": "secret1", "category": "P250-"})
    return login_as(TestClient(app), r.json()["token"])


def test_admin_deletes_players_with_notifications_and_linked_fiches(client, monkeypatch):
    """Suppression par l'administrateur: plus d'erreur quand le joueur a des notifications liées à ses réservations,
    ni quand sa fiche compte a des fiches reliées chez d'autres coachs (le compte passe à une autre fiche)."""
    open_week(client)
    other = register("autre@b.tn")  # avant l'arrivée d'un administrateur: pas de confirmation à attendre
    open_week(other)
    monkeypatch.setenv("ADMIN_EMAILS", "boss@padel.tn")
    pc = _public_player("Nadia Ben Salem", "20 444 555", "nadia@x.tn")
    ids = [c["id"] for c in pc.get("/me/coaches").json()]
    assert len(ids) == 2
    for coach, phone, coach_id, hours in ((client, "20 000 001", min(ids), 54), (other, "20 000 002", max(ids), 80)):  # une fiche chez chacun
        _, helper = player_client(coach, name="Aide", phone=phone)
        start = _future_slot(helper, hours)
        r = pc.post("/me/book", json={"kind": "individuel", "start": start, "coach_id": coach_id})
        assert r.status_code == 201, r.json()
    boss = register("boss@padel.tn")
    rows = [p for p in boss.get("/admin/players").json() if p["name"] == "Nadia Ben Salem"]
    assert len(rows) >= 2 and len({p["account_id"] for p in rows}) == 1  # une seule personne
    account = next(p for p in rows if p["id"] == p["account_id"])
    # supprimer la fiche compte: une fiche reliée devient le compte, la connexion marche encore
    assert boss.delete(f"/admin/players/{account['id']}").json() == {"ok": True}
    assert TestClient(app).post("/auth/login", json={"email": "nadia@x.tn", "password": "secret1"}).status_code == 200
    # supprimer le joueur entier: plus rien
    left = [p for p in boss.get("/admin/players").json() if p["name"] == "Nadia Ben Salem"]
    assert boss.delete(f"/admin/players/{left[0]['id']}", params={"all": True}).json() == {"ok": True}
    assert [p for p in boss.get("/admin/players").json() if p["name"] == "Nadia Ben Salem"] == []
    assert TestClient(app).post("/auth/login", json={"email": "nadia@x.tn", "password": "secret1"}).status_code == 401


def test_same_phone_never_takes_over_the_coachs_record(client):
    """Le coach a ajouté Karim (sans compte). Quelqu'un s'inscrit seul avec le même numéro (jamais vérifié) puis réserve
    chez ce coach: il n'hérite pas de la fiche de Karim (historique, notes, crédits); une nouvelle fiche est créée,
    l'administrateur fusionne s'il s'agit bien de la même personne."""
    open_week(client)
    karim = mkplayer(client, name="Karim", phone="98 765 432")
    client.put(f"/players/{karim['id']}/notes", json={"notes": "privé"})
    pc = _public_player("Karim Jlassi", "98765432", "karim@x.tn")
    _, helper = player_client(client, name="Aide", phone="20 000 003")
    coach_id = pc.get("/me/coaches").json()[0]["id"]
    assert pc.post("/me/book", json={"kind": "individuel", "start": _future_slot(helper, 54), "coach_id": coach_id}).status_code == 201
    mine = {p["id"]: p for p in client.get("/players").json() if p["name"].startswith("Karim")}
    assert len(mine) == 2 and mine[karim["id"]]["has_account"] is False  # la fiche de Karim reste à lui

def test_admin_merges_a_duplicate_into_the_players_account(client, monkeypatch):
    monkeypatch.setenv("ADMIN_EMAILS", "boss@padel.tn")
    open_week(client)
    # doublon déjà là: fiche créée par le coach (avec une séance) et fiche du compte chez le même coach
    dup = mkplayer(client, name="Ali", phone="")
    client.post("/sessions", json={"start": "2026-01-05T10:00:00Z", "player_ids": [dup["id"]], "price_millimes": 60000})
    pc = _public_player("Ali Ben Salah", "21 222 333", "ali@x.tn")
    _, helper = player_client(client, name="Aide", phone="20 000 004")
    assert pc.post("/me/book", json={"kind": "individuel", "start": _future_slot(helper, 54), "coach_id": pc.get("/me/coaches").json()[0]["id"]}).status_code == 201
    boss = register("boss@padel.tn")
    rows = {p["name"]: p for p in boss.get("/admin/players").json() if p["name"].startswith("Ali")}
    acc = rows["Ali Ben Salah"]
    assert boss.post(f"/admin/players/{acc['id']}/merge", json={"into": dup["id"]}).status_code == 409  # sens interdit
    r = boss.post(f"/admin/players/{dup['id']}/merge", json={"into": acc["account_id"]}).json()
    assert r["ok"] is True
    alis = [p for p in client.get("/players").json() if p["name"].startswith("Ali")]
    assert len(alis) == 1 and alis[0]["has_account"] is True  # une seule fiche chez le coach
    assert any(alis[0]["id"] in s["player_ids"] for s in client.get("/sessions").json() if s["start"].startswith("2026-01-05"))  # historique gardé


def _google(monkeypatch, email, name="Nadia Google", verified=True):
    from app.routers import google
    monkeypatch.setattr(google, "verify", lambda cred: {"email": email, "name": name, "email_verified": verified, "sub": "123"}
                        if verified else (_ for _ in ()).throw(google.HTTPException(401, "Votre adresse Google n'est pas vérifiée.")))


def test_google_sign_in_existing_accounts_and_new_player(client, monkeypatch):
    anon = TestClient(app)
    assert anon.get("/auth/google/config").json()["client_id"].endswith(".apps.googleusercontent.com")
    p, pc = player_client(client)
    # coach existant (même adresse): connecté comme coach
    _google(monkeypatch, "A@B.tn")
    assert anon.post("/auth/google/login", json={"credential": "x"}).json()["role"] == "coach"
    # joueur existant: connecté, adresse considérée vérifiée
    _google(monkeypatch, f"p{p['id']}@x.tn")
    r = anon.post("/auth/google/login", json={"credential": "x"}).json()
    assert r["role"] == "player"
    # nouvelle adresse: profil à compléter, puis compte créé (sans confirmation d'e-mail à faire)
    _google(monkeypatch, "nouveau@gmail.com", "Nouveau Joueur")
    r = anon.post("/auth/google/login", json={"credential": "x"}).json()
    assert r["need_profile"] is True and r["name"] == "Nouveau Joueur" and r["email"] == "nouveau@gmail.com"
    body = {"signup": r["signup"], "name": "Nouveau Joueur", "phone": "22 333 444", "gender": "M", "category": "P250-", "accept_terms": True}
    assert anon.post("/auth/google/signup", json={**body, "accept_terms": False}).status_code == 422
    assert anon.post("/auth/google/signup", json={**body, "signup": "faux"}).status_code == 401
    s = anon.post("/auth/google/signup", json=body).json()
    assert s["role"] == "player"
    me = login_as(TestClient(app), s["token"])
    acc = me.get("/auth/account").json()
    assert acc["pending"] is False and acc["email_verified"] is True
    # ensuite, Google le connecte directement; une seconde inscription avec la même adresse est refusée
    assert anon.post("/auth/google/login", json={"credential": "x"}).json()["role"] == "player"
    assert anon.post("/auth/google/signup", json=body).status_code == 409
    # pas de mot de passe connu: la connexion par mot de passe ne marche pas
    assert anon.post("/auth/login", json={"email": "nouveau@gmail.com", "password": "secret1"}).status_code == 401


def test_google_takes_over_a_coach_record_with_the_same_verified_email(client, monkeypatch):
    """Le coach avait mis l'adresse du joueur sur sa fiche (sans compte): Google prouve que c'est bien la sienne."""
    karim = mkplayer(client, name="Karim", phone="98 765 432", email="karim@gmail.com")
    anon = TestClient(app)
    _google(monkeypatch, "karim@gmail.com", "Karim J")
    r = anon.post("/auth/google/login", json={"credential": "x"}).json()
    assert r["need_profile"] is True and r["name"] == "Karim" and r["phone"] == "+21698765432"
    s = anon.post("/auth/google/signup", json={"signup": r["signup"], "name": "Karim Jlassi", "phone": "98 765 432", "accept_terms": True}).json()
    assert s["role"] == "player"
    mine = [x for x in client.get("/players").json() if x["name"].startswith("Karim")]
    assert len(mine) == 1 and mine[0]["id"] == karim["id"] and mine[0]["has_account"] is True


def test_google_redirect_mode_checks_csrf(client):
    anon = TestClient(app)
    r = anon.post("/auth/google", content="credential=abc&g_csrf_token=t1", headers={"Content-Type": "application/x-www-form-urlencoded"}, follow_redirects=False)
    assert r.status_code == 400  # cookie absent
    anon.cookies.set("g_csrf_token", "t1")
    r = anon.post("/auth/google", content="credential=abc&g_csrf_token=t1", headers={"Content-Type": "application/x-www-form-urlencoded"}, follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/google-retour#c=abc"


def test_google_takes_back_an_unverified_account(client, monkeypatch):
    """Quelqu'un a créé un compte avec l'adresse Gmail d'un autre (jamais vérifiée): quand le vrai propriétaire se
    connecte avec Google, l'ancien mot de passe et les sessions ouvertes ne marchent plus."""
    anon = TestClient(app)
    r = anon.post("/auth/signup", json={"accept_terms": True, "name": "Usurpateur", "phone": "20 111 999", "email": "victime@gmail.com", "password": "secret1"})
    squatter = login_as(TestClient(app), r.json()["token"])
    assert squatter.get("/me").status_code == 200 and squatter.get("/auth/account").json()["email_verified"] is False
    _google(monkeypatch, "victime@gmail.com")
    s = anon.post("/auth/google/login", json={"credential": "x"}).json()
    assert s["role"] == "player" and s["taken_back"] is True  # l'écran l'explique à la personne
    assert squatter.get("/me").status_code == 401  # session d'avant fermée
    assert squatter.post("/auth/refresh").status_code == 401
    assert anon.post("/auth/login", json={"email": "victime@gmail.com", "password": "secret1"}).status_code == 401  # ancien mot de passe annulé
    owner = login_as(TestClient(app), s["token"])
    assert owner.get("/me").status_code == 200 and owner.get("/auth/account").json()["email_verified"] is True
    # compte déjà vérifié: rien n'est fermé
    from app.models import Player
    p, pc = player_client(client)
    db = TestSession()
    db.get(Player, p["id"]).email_verified_at = datetime.now(timezone.utc)
    db.commit()
    db.close()
    _google(monkeypatch, f"p{p['id']}@x.tn")
    anon.post("/auth/google/login", json={"credential": "x"})
    assert pc.get("/me").status_code == 200


def test_rating_shows_on_both_sides_and_tells_the_player_once(client):
    p, pc = player_client(client, name="Sami Ben Ali")
    crit = client.get(f"/players/{p['id']}/profile").json()["skills"]
    before = len(pc.get("/me/notifications").json()["items"])
    for i, s in enumerate(crit[:3]):
        assert client.post(f"/players/{p['id']}/skills", json={"stroke": s["stroke"], "value": 60 + i * 10}).status_code == 201
    # le coach la voit sur la fiche, le joueur dans sa progression
    mine = {s["stroke"]: s["score"] for s in client.get(f"/players/{p['id']}/profile").json()["skills"]}
    assert [mine[s["stroke"]] for s in crit[:3]] == [6.0, 7.0, 8.0]
    [bc] = pc.get("/me/progress").json()["by_coach"]
    assert [x["score"] for x in bc["skills"][:3]] == [6.0, 7.0, 8.0]
    # une seule notification pour la série de notes
    items = pc.get("/me/notifications").json()["items"]
    assert len(items) == before + 1 and items[0]["title"] == "Coach Test a mis à jour votre araignée" and items[0]["kind"] == "araignee"


def test_public_slots_preview_without_account(client):
    open_week(client)  # créneaux et tarifs réglés
    coach_id = client.get("/booking/settings").json().get("id") or TestClient(app).get("/public/coaches").json()[0]["id"]
    p, pc = player_client(client, name="Sami Ben Ali")
    s = client.post("/sessions", json={"start": _future_slot(pc, 30), "kind": "groupe", "player_ids": [p["id"]], "price_millimes": 30000}).json()[0]
    client.post(f"/sessions/{s['id']}/share-link")  # séance ouverte aux demandes
    r = TestClient(app).get(f"/public/coaches/{coach_id}/slots").json()  # sans compte
    assert r["days"] and all({"day", "windows", "price_from"} <= set(d) for d in r["days"])
    assert all(d["price_from"] >= 20000 and d["windows"] for d in r["days"])
    # le jour même aussi: même prix de départ que l'écran Réserver (formules à deux / en groupe comprises)
    from app.services.pricing import grid
    from app.models import Coach
    with TestSession() as db:
        lowest = min(pr for by in grid(db.get(Coach, coach_id)).values() for pr in by.values())
    assert r["days"][0]["price_from"] == lowest
    for d in r["days"]:  # plages fusionnées, dans l'ordre, sans chevauchement
        w = d["windows"]
        assert all(x["start"] < x["end"] for x in w) and all(w[i]["end"] < w[i + 1]["start"] for i in range(len(w) - 1))
    assert "Sami" not in str(r) and "kind" not in str(r)  # ni nom ni formule
    assert TestClient(app).get("/public/coaches/9999/slots").status_code == 404


def test_visitor_browses_booking_without_account(client):
    open_week(client)
    p, pc = player_client(client, name="Sami Ben Ali")
    start = _future_slot(pc, 30)
    s = client.post("/sessions", json={"start": start, "kind": "groupe", "player_ids": [p["id"]], "price_millimes": 30000}).json()[0]
    client.post(f"/sessions/{s['id']}/share-link")  # séance ouverte: on peut la rejoindre
    anon = TestClient(app)
    players_before = len(client.get("/players").json())
    [c] = anon.get("/public/book/coaches").json()
    assert c["name"] == "Coach Test"
    assert anon.get("/public/book/clubs").status_code == 200 and "days" in anon.get("/public/book/days").json()
    day = start[:10]
    r = anon.get("/public/book/offers", params={"day": day, "kinds": "individuel,duo,groupe"}).json()
    assert r["slots_with_court"] or r["slots_other"]
    assert any(g["session_id"] == s["id"] for g in r["groups"])  # séance à rejoindre visible…
    assert "Sami" not in str(r) and r["requests"] == []  # …sans aucun nom
    assert len(client.get("/players").json()) == players_before  # rien d'enregistré
    # réserver demande toujours un compte
    assert anon.post("/me/book", json={"session_id": s["id"]}).status_code == 401


def test_visitor_never_sees_unlisted_coaches(client):
    """Visiteur: seulement les coachs publics (confirmés, avec des tarifs), comme la page « Nos coachs »."""
    anon = TestClient(app)
    assert anon.get("/public/book/coaches").json() == []  # pas encore de tarif: pas visible
    open_week(client)
    assert [c["name"] for c in anon.get("/public/book/coaches").json()] == ["Coach Test"]


def test_quick_signup_then_complete_profile(client):
    """Inscription rapide (nom, téléphone, genre, niveau, e-mail, mot de passe), puis profil complété dans l'appli."""
    link = client.get("/auth/coach-link").json()["path"].rsplit("/", 1)[1]
    r = TestClient(app).post("/auth/signup", json={"accept_terms": True, "name": "Rapide Joueur", "phone": "29 333 444", "email": "rapide@x.tn",
                                                  "password": "secret1", "gender": "F", "category": "P250-", "coach_token": link})
    pc = login_as(TestClient(app), r.json()["token"])
    me = pc.get("/me").json()
    assert me["profile_done"] is False and me["gender"] == "F" and me["category"] == "P250-"
    assert pc.put("/me/profile", json={"dominant_hand": "gaucher", "side": "deux", "goals": "Monter de classement"}).json() == {"ok": True}
    assert pc.get("/me").json()["profile_done"] is True
    mine = next(x for x in client.get("/players").json() if x["name"] == "Rapide Joueur")
    assert (mine["dominant_hand"], mine["side"], mine["goals"]) == ("gaucher", "deux", "Monter de classement")  # vu par son coach
    assert pc.put("/me/profile", json={"dominant_hand": "ambidextre"}).status_code == 422


def test_coach_edits_full_confirmed_session(client):
    """« Modifier »: heure, club, terrain et joueurs d'une séance complète et confirmée; terrain et joueurs suivent."""
    from app.notify import OUTBOX
    marsa = mkclub(client)
    gammarth = client.post("/clubs", json={"name": "Gammarth Padel", "phone": "71 999 888"}).json()
    a, ac = player_client(client, name="Amine")
    b, bc = player_client(client, name="Bilel")
    c, cc = player_client(client, name="Chedly")
    start = (datetime.now(timezone.utc) + timedelta(days=3)).replace(hour=17, minute=0, second=0, microsecond=0)
    s = client.post("/sessions", json={"start": start.isoformat(), "kind": "duo", "club_id": marsa["id"], "court_booked": True,
                                       "court": "Terrain 1", "player_ids": [a["id"], b["id"]], "price_millimes": 40000}).json()[0]
    assert s["court_status"] == "confirmee" and s["max_players"] == 2
    OUTBOX.clear()
    n_sms = len(FakeSmsProvider.sent)
    later = start + timedelta(hours=2)
    out = client.post(f"/sessions/{s['id']}/edit", json={"start": later.isoformat(), "club_id": gammarth["id"], "court": "Central",
                                                         "court_booked": False, "player_ids": [a["id"], c["id"]]})
    assert out.status_code == 200, out.text
    out = out.json()
    assert out["player_ids"] == [a["id"], c["id"]] and out["club"] == "Club De Gammarth" and out["court"] == "Central"
    assert datetime.fromisoformat(out["start"].replace("Z", "+00:00")) == later
    assert out["court_status"] == "en_attente"  # demande envoyée au nouveau club
    assert FakeSmsProvider.sent[n_sms][0] == "+21671999888" and len(FakeSmsProvider.sent) == n_sms + 1
    cbs = client.get("/court-bookings").json()
    assert any(x["free"] and x["club_id"] == marsa["id"] for x in cbs)  # l'ancien terrain réservé à la main redevient libre
    subjects = {to: subj for to, subj, _ in OUTBOX}
    assert subjects[f"p{a['id']}@x.tn"] == "Votre séance de padel a changé"
    assert subjects[f"p{b['id']}@x.tn"] == "Coach Test vous a retiré d'une séance"
    assert subjects[f"p{c['id']}@x.tn"] == "Coach Test vous a ajouté à une séance"
    assert len(bc.get("/me/sessions").json()["upcoming"]) == 0 and len(cc.get("/me/sessions").json()["upcoming"]) == 1
    # seulement le terrain: personne n'est retiré, les joueurs sont prévenus du changement
    OUTBOX.clear()
    out = client.post(f"/sessions/{s['id']}/edit", json={"start": later.isoformat(), "club_id": gammarth["id"], "court": "Terrain 4",
                                                         "player_ids": [a["id"], c["id"]]}).json()
    assert out["court"] == "Terrain 4" and len(OUTBOX) == 2
    # trop de joueurs pour une séance à deux, heure passée, autre coach
    assert client.post(f"/sessions/{s['id']}/edit", json={"start": later.isoformat(), "player_ids": [a["id"], b["id"], c["id"]]}).status_code == 422
    assert client.post(f"/sessions/{s['id']}/edit", json={"start": "2020-01-01T10:00:00Z", "player_ids": [a["id"]]}).status_code == 422
    assert register("autre@b.tn").post(f"/sessions/{s['id']}/edit", json={"start": later.isoformat()}).status_code == 404


def test_coach_edit_refuses_clashes(client):
    a = mkplayer(client, name="Amine")
    start = (datetime.now(timezone.utc) + timedelta(days=3)).replace(hour=10, minute=0, second=0, microsecond=0)
    s1 = client.post("/sessions", json={"start": start.isoformat(), "player_ids": [a["id"]]}).json()[0]
    s2 = client.post("/sessions", json={"start": (start + timedelta(hours=3)).isoformat()}).json()[0]
    r = client.post(f"/sessions/{s2['id']}/edit", json={"start": start.isoformat(), "player_ids": []})
    assert r.status_code == 409 and "déjà une séance" in r.json()["detail"]
    # le joueur gardé ne bloque pas le déplacement de sa propre séance
    r = client.post(f"/sessions/{s1['id']}/edit", json={"start": (start + timedelta(minutes=30)).isoformat(), "player_ids": [a["id"]]})
    assert r.status_code == 200
    # mais il ne peut pas être ajouté à une séance qui chevauche celle où il est déjà
    s3 = client.post("/sessions", json={"start": (start + timedelta(days=1)).isoformat()}).json()[0]
    client.post(f"/sessions/{s3['id']}/edit", json={"start": (start + timedelta(days=1)).isoformat(), "player_ids": []})
    r = client.post(f"/sessions/{s2['id']}/edit", json={"start": (start + timedelta(minutes=45)).isoformat(), "player_ids": []})
    assert r.status_code == 409


def test_coach_changes_session_kind(client):
    """« Modifier »: seul → à deux (prix de la formule, réduction gardée), puis trop de joueurs pour revenir à seul."""
    open_week(client)  # 60 / 40 / 30 TND par joueur
    from app.notify import OUTBOX
    a, ac = player_client(client, name="Amine")
    b, bc = player_client(client, name="Bilel")
    start = (datetime.now(timezone.utc) + timedelta(days=3)).replace(hour=10, minute=0, second=0, microsecond=0)
    s = client.post("/sessions", json={"start": start.isoformat(), "kind": "individuel", "player_ids": [a["id"]], "discount_millimes": 5000}).json()[0]
    assert s["price_millimes"] == 55000 and s["max_players"] == 1
    OUTBOX.clear()
    out = client.post(f"/sessions/{s['id']}/edit", json={"start": start.isoformat(), "kind": "duo", "player_ids": [a["id"], b["id"]]})
    assert out.status_code == 200, out.text
    out = out.json()
    assert out["kind"] == "duo" and out["max_players"] == 2 and out["price_millimes"] == 35000 and out["player_ids"] == [a["id"], b["id"]]
    mail = {to: body for to, subj, body in OUTBOX}
    assert "35 TND par joueur" in mail[f"p{a['id']}@x.tn"] and "seul" in mail[f"p{a['id']}@x.tn"]
    r = client.post(f"/sessions/{s['id']}/edit", json={"start": start.isoformat(), "kind": "individuel", "player_ids": [a["id"], b["id"]]})
    assert r.status_code == 422 and "retirez des joueurs" in r.json()["detail"]
    out = client.post(f"/sessions/{s['id']}/edit", json={"start": start.isoformat(), "kind": "groupe", "player_ids": [a["id"], b["id"]]}).json()
    assert out["kind"] == "groupe" and out["max_players"] == 4 and out["price_millimes"] == 25000


def test_coach_adding_a_player_completes_a_waiting_duo(client):
    """Bug: une joueuse réserve un duo (en attente d'un partenaire), le coach ajoute lui-même un joueur depuis la
    séance: la séance est complète, la réservation doit passer « confirmée » (plus « à compléter »)."""
    open_week(client, auto_confirm=False)
    a, pa = player_client(client, name="Imene", gender="F", category="P100-")
    b = mkplayer(client, name="Sarra", gender="F", category="P100-")
    start = _future_slot(pa, 30)
    free_court(client, start)
    r = pa.post("/me/book", json={"kind": "duo", "start": start, "kinds": ["duo"]}).json()
    client.post(f"/booking/requests/{r['id']}/accept", json={})
    req = next(x for x in client.get("/booking/requests").json() if x["id"] == r["id"])
    assert req["status"] == "attente_joueurs"
    sid = req["session_id"]
    assert client.post(f"/sessions/{sid}/players", json={"player_id": b["id"]}).status_code == 200
    assert all(x["id"] != r["id"] for x in client.get("/booking/requests").json())  # plus dans « à compléter »
    assert client.get("/booking/summary").json()["waiting_players"] == 0
    assert pa.get("/me/sessions").json()["upcoming"][0]["status"] == "confirmee"
    # données d'avant la correction: réservation restée « en attente » dans une séance complète, réparée toute seule
    from app.models import Booking
    from app.services.booking import repair_waiting
    with TestSession() as db:
        db.get(Booking, r["id"]).status = "attente_joueurs"
        db.commit()
        assert repair_waiting(db) == 1 and db.get(Booking, r["id"]).status == "confirmee"
        assert repair_waiting(db) == 0


def _signup(token, name, phone, email, **extra):
    r = TestClient(app).post("/auth/signup", json={"accept_terms": True, "name": name, "phone": phone, "email": email, "password": "secret1",
                                                   "gender": "M", "category": "P250-", "coach_token": token, **extra})
    return r


def test_coach_link_is_readable_and_old_links_still_work(client):
    from app.models import Coach
    from sqlalchemy import select
    with TestSession() as db:
        old = "ancienJeton123"
        db.scalars(select(Coach)).first().join_token = old
        db.commit()
    link = client.get("/auth/coach-link").json()["path"]
    assert link == "/inscription/coach-test"
    assert TestClient(app).get("/auth/join/coach-test").json()["coach_name"] == "Coach Test"
    assert TestClient(app).get("/auth/join/Coach-Test").json()["coach_name"] == "Coach Test"
    assert TestClient(app).get(f"/auth/join/{old}").json()["coach_name"] == "Coach Test"  # lien déjà envoyé
    other = register("autre@b.tn")  # même nom: lien différent
    assert other.get("/auth/coach-link").json()["path"] == "/inscription/coach-test-2"
    r = _signup("coach-test", "Lina Lien", "29 444 555", "lina@x.tn")
    assert r.status_code == 200
    assert any(x["name"] == "Lina Lien" for x in client.get("/players").json())
    assert not any(x["name"] == "Lina Lien" for x in other.get("/players").json())


def test_signup_by_link_when_the_coach_already_had_a_fiche(client):
    """Le coach avait créé une fiche (téléphone, e-mail): l'élève peut quand même s'inscrire par son lien. Même e-mail:
    la fiche rejoint le compte quand l'adresse est vérifiée. Même téléphone seulement: le coach confirme (« Fusionner »)."""
    from app.notify import OUTBOX
    client.get("/auth/coach-link")
    a = mkplayer(client, name="Amine Fiche", phone="29 100 100", email="amine@x.tn")
    b = mkplayer(client, name="Bilel Fiche", phone="29 200 200")
    s = client.post("/sessions", json={"start": "2030-06-01T16:00:00Z", "player_ids": [a["id"], b["id"]], "kind": "duo", "price_millimes": 30000}).json()[0]
    # même e-mail (et même téléphone): inscription acceptée, fusion à la vérification de l'adresse
    OUTBOX.clear()
    r = _signup("coach-test", "Amine Compte", "29 100 100", "amine@x.tn")
    assert r.status_code == 200, r.text
    assert any("s'est inscrit avec votre lien" in subj for _, subj, _ in OUTBOX)  # le coach est prévenu
    link = next(body for to, subj, body in OUTBOX if to == "amine@x.tn").split("/verify/")[1].split()[0]
    assert TestClient(app).post(f"/auth/verify/{link}").json()["ok"] is True
    names = [x["name"] for x in client.get("/players").json()]
    assert "Amine Fiche" not in names and "Amine Compte" in names  # une seule fiche, celle du compte
    pa = login_as(TestClient(app), r.json()["token"])
    assert len(pa.get("/me/sessions").json()["upcoming"]) == 1  # l'historique de la fiche a suivi
    # même téléphone seulement: pas de fusion automatique (téléphone non vérifié), le coach confirme
    r = _signup("coach-test", "Bilel Compte", "29 200 200", "bilel@x.tn")
    assert r.status_code == 200
    [d] = client.get("/players/duplicates").json()
    assert d["fiche"]["name"] == "Bilel Fiche" and d["account"]["name"] == "Bilel Compte" and d["why"] == "même téléphone"
    assert register("autre@b.tn").post(f"/players/{d['fiche']['id']}/merge", json={"into": d["account"]["id"]}).status_code == 404
    assert client.post(f"/players/{d['fiche']['id']}/merge", json={"into": d["account"]["id"]}).json()["ok"] is True
    assert client.get("/players/duplicates").json() == []
    pb = login_as(TestClient(app), r.json()["token"])
    assert len(pb.get("/me/sessions").json()["upcoming"]) == 1
    # un numéro qui a déjà un compte chez ce coach: se connecter
    r = _signup("coach-test", "Bilel Bis", "29 200 200", "bilel2@x.tn")
    assert r.status_code == 409 and "connectez-vous" in r.json()["detail"]


def test_player_with_an_account_joins_a_coach_by_link(client):
    """Un joueur déjà inscrit (sans coach, ou chez un autre coach) ouvre le lien: il devient aussi l'élève du coach."""
    client.get("/auth/coach-link")
    r = _signup(None, "Sans Coach", "29 555 666", "sans@x.tn")
    pc = login_as(TestClient(app), r.json()["token"])
    assert not any(x["name"] == "Sans Coach" for x in client.get("/players").json())
    assert pc.post("/auth/join/coach-test").json()["coach_name"] == "Coach Test"
    assert any(x["name"] == "Sans Coach" for x in client.get("/players").json())
    me = pc.get("/me").json()
    assert me["coach_name"] == "Coach Test" and me["favorites"]["coach_ids"] == [me["coach_id"]]
    # chez un autre coach aussi: une fiche de plus, toujours un seul compte
    other = register("autre@b.tn")
    path = other.get("/auth/coach-link").json()["path"].rsplit("/", 1)[1]
    assert pc.post(f"/auth/join/{path}").json()["ok"] is True
    assert pc.post(f"/auth/join/{path}").json()["ok"] is True  # deux fois: rien de plus
    assert [x["name"] for x in other.get("/players").json()] == ["Sans Coach"]
    assert len(pc.get("/me").json()["favorites"]["coach_ids"]) == 2
    assert pc.post("/auth/join/inconnu").status_code == 404


def test_player_follows_a_launched_americano_read_only(client):
    """Tournoi lancé: un joueur inscrit voit les tours, terrains, partenaires et scores (lecture seule) et ses
    identifiants dans le tournoi; un joueur non inscrit ne voit rien; il ne peut rien modifier."""
    sami, sc = player_client(client, name="Sami Ben Ali", category="P250+")
    out, oc = player_client(client, name="Pas Inscrit", category="P250+")
    others = [mkplayer(client, name=f"Joueur {i}", category="P250-") for i in range(3)]
    a = client.post("/americanos", json={"name": "Americano live", "start": (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat(),
                                         "courts": 1, "player_ids": [sami["id"]] + [o["id"] for o in others]}).json()
    [before] = sc.get("/me/americanos").json()
    assert before["launched"] is False and before["my_status"] == "confirme"
    assert sc.get(f"/me/americanos/{a['id']}/live").json()["data"] is None  # pas encore lancé
    t = {"id": a["id"], "name": "Americano live", "date": "2030-06-01", "pointsPerMatch": 24, "courts": 1, "createdAt": 1,
         "players": [{"id": "s", "name": "Sami Ben Ali", "player_id": sami["id"]}] + [{"id": f"p{i}", "name": f"Joueur {i}", "player_id": o["id"]} for i, o in enumerate(others)],
         "rounds": [{"matches": [{"court": 1, "a": ["s", "p0"], "b": ["p1", "p2"], "sa": 14, "sb": 10}], "rest": []}]}
    assert client.put(f"/americanos/{a['id']}/play", json=t).json() == {"ok": True}
    [live] = sc.get("/me/americanos").json()
    assert live["launched"] is True  # reste dans « Quoi de neuf » pendant le tournoi
    v = sc.get(f"/me/americanos/{a['id']}/live").json()
    assert v["data"] == t and v["me"] == ["s"]
    assert oc.get(f"/me/americanos/{a['id']}/live").status_code == 404
    assert sc.put(f"/americanos/{a['id']}/play", json=t).status_code in (401, 403)  # lecture seule


def test_absent_player_is_not_asked_for_feedback(client):
    """Joueur absent (remboursé): plus de retour ni d'araignée demandés pour lui."""
    a, b = mkplayer(client, name="Amine"), mkplayer(client, name="Bilel")
    s = client.post("/sessions", json={"start": "2026-01-05T10:00:00Z", "kind": "duo", "player_ids": [a["id"], b["id"]], "price_millimes": 30000}).json()[0]
    client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    client.put(f"/sessions/{s['id']}/feedback/{a['id']}", json={"worked_on": ["Volée"], "note": "Bien"})
    out = client.post(f"/sessions/{s['id']}/refund/{b['id']}").json()
    assert out["feedback_missing"] is False  # Bilel absent: rien à noter
    fb = {x["player_id"]: x for x in client.get(f"/sessions/{s['id']}/feedback").json()}
    assert fb[b["id"]]["absent"] is True and fb[a["id"]]["absent"] is False


def _recent_past(hours):
    """Il y a `hours` heures, mais dans le mois en cours à Tunis (sinon le 1er du mois, au tout début)."""
    from zoneinfo import ZoneInfo
    now = datetime.now(timezone.utc)
    first = now.astimezone(ZoneInfo("Africa/Tunis")).replace(day=1, hour=0, minute=1, second=0, microsecond=0).astimezone(timezone.utc)
    return max(now - timedelta(hours=hours), first)


def test_coach_forgives_a_debt_as_a_commercial_gesture(client):
    """Effacement de dette: le joueur ne doit plus rien, mais ce n'est pas un paiement (rien d'encaissé) et le montant
    ne compte pas dans ce que le coach a gagné."""
    p = mkplayer(client)
    start = _recent_past(26)
    for i in range(2):
        s = client.post("/sessions", json={"start": (start + timedelta(hours=2 * i)).isoformat(), "player_ids": [p["id"]], "price_millimes": 60000}).json()[0]
        client.patch(f"/sessions/{s['id']}", json={"status": "effectuee"})
    client.post("/payments", json={"player_id": p["id"], "amount_millimes": 20000})
    f0 = client.get("/finance").json()
    assert f0["unpaid_total_millimes"] == 100000 and f0["earned_millimes"] == 120000 and f0["cashed_millimes"] == 20000
    assert client.post(f"/players/{p['id']}/forgive", json={"amount_millimes": 30000}).json() == {"forgiven_millimes": 30000, "balance_millimes": -70000}
    r = client.post(f"/players/{p['id']}/forgive", json={}).json()  # le reste
    assert r == {"forgiven_millimes": 70000, "balance_millimes": 0}
    f = client.get("/finance").json()
    assert f["unpaid_total_millimes"] == 0 and f["cashed_millimes"] == 20000  # rien d'encaissé de plus
    assert f["earned_millimes"] == 20000 and f["gifts_millimes"] == 100000  # gagné: seulement ce qui a été payé
    assert client.get("/dashboard").json()["unpaid"] == []
    prof = client.get(f"/players/{p['id']}/profile").json()["finance"]
    assert prof["given_millimes"] == 20000 and prof["gifts_millimes"] == 100000 and prof["balance_millimes"] == 0
    assert all(x["kind"] != "geste" for x in prof["payments"]) and sum(g["amount_millimes"] for g in prof["gifts"]) == 100000
    assert client.post(f"/players/{p['id']}/forgive", json={}).status_code == 409  # plus rien à effacer
    assert register("autre@b.tn").post(f"/players/{p['id']}/forgive", json={}).status_code == 404


def test_forgiving_a_negative_credit_balance(client):
    """Dette venue d'un solde de crédits négatif (réservation au-delà des crédits): effacée aussi."""
    p = mkplayer(client)
    from app.models import CreditTx
    with TestSession() as db:
        db.add(CreditTx(coach_id=1, player_id=p["id"], amount_millimes=-45000, reason="seance"))
        db.commit()
    assert client.get("/finance").json()["unpaid_total_millimes"] == 45000
    assert client.post(f"/players/{p['id']}/forgive", json={}).json()["balance_millimes"] == 0
    f = client.get("/finance").json()
    assert f["unpaid_total_millimes"] == 0 and f["gifts_millimes"] == 45000 and f["cashed_millimes"] == 0


def test_coach_changes_session_duration(client):
    """« Modifier »: la durée (1 h ↔ 1 h 30): prix de la formule pour cette durée (réduction gardée), terrain réservé
    à la main qui ne couvre plus la séance libéré, joueurs prévenus, chevauchement refusé."""
    open_week(client)  # prix 1 h: 60 / 40 / 30 TND
    st = client.get("/booking/settings").json()
    client.put("/booking/settings", json={**st, "price_grid": {"individuel": {"60": 60000, "90": 80000}, "duo": {"60": 40000, "90": 55000}, "groupe": {"60": 30000, "90": 40000}}})
    from app.notify import OUTBOX
    a, ac = player_client(client, name="Amine")
    club = mkclub(client)
    start = (datetime.now(timezone.utc) + timedelta(days=3)).replace(hour=10, minute=0, second=0, microsecond=0)
    s = client.post("/sessions", json={"start": start.isoformat(), "kind": "individuel", "player_ids": [a["id"]], "discount_millimes": 5000,
                                       "club_id": club["id"], "court_booked": True}).json()[0]
    assert s["price_millimes"] == 55000 and s["duration_min"] == 60
    OUTBOX.clear()
    out = client.post(f"/sessions/{s['id']}/edit", json={"start": start.isoformat(), "duration_min": 90, "club_id": club["id"], "player_ids": [a["id"]]})
    assert out.status_code == 200, out.text
    out = out.json()
    assert out["duration_min"] == 90 and out["court_status"] == "confirmee" and out["price_millimes"] == 75000  # 80 - 5
    [cb] = client.get("/court-bookings").json()  # son terrain réservé a suivi: un seul, 1 h 30, pas de doublon libre
    assert cb["free"] is False and cb["duration_min"] == 90
    mail = next(body for to, subj, body in OUTBOX if to == f"p{a['id']}@x.tn")
    assert "Votre séance de padel a changé" in [subj for _, subj, _ in OUTBOX] and "Avant" in mail
    assert ac.get("/me/sessions").json()["upcoming"][0]["duration_min"] == 90
    assert client.post(f"/sessions/{s['id']}/edit", json={"start": start.isoformat(), "duration_min": 45, "player_ids": [a["id"]]}).status_code == 422
    # avancer la séance suivante à 11 h en 1 h 30: elle chevaucherait la première (10 h - 11 h 30)
    s2 = client.post("/sessions", json={"start": (start + timedelta(hours=2)).isoformat()}).json()[0]
    r = client.post(f"/sessions/{s2['id']}/edit", json={"start": (start + timedelta(hours=1)).isoformat(), "duration_min": 90, "player_ids": []})
    assert r.status_code == 409


def test_americano_blocks_the_coach_planning(client):
    """L'americano occupe le coach: pas de séance ni de créneau proposé aux joueurs pendant ce temps."""
    open_week(client)
    p, pc = player_client(client)
    start = (datetime.now(timezone.utc) + timedelta(days=2)).replace(hour=14, minute=0, second=0, microsecond=0)
    before = set(pc.get("/me/slots").json())
    client.post("/americanos", json={"name": "Americano du jeudi", "start": start.isoformat(), "minutes": 120, "courts": 2})
    r = client.post("/sessions", json={"start": (start + timedelta(minutes=30)).isoformat()})
    assert r.status_code == 409 and "americano « Americano du jeudi »" in r.json()["detail"]
    after = {datetime.fromisoformat(x.replace("Z", "+00:00")) for x in pc.get("/me/slots").json()}
    assert not any(start <= (x if x.tzinfo else x.replace(tzinfo=timezone.utc)) < start + timedelta(hours=2) for x in after)
    assert len(after) < len(before)
    assert client.post("/sessions", json={"start": (start + timedelta(hours=2)).isoformat()}).status_code == 201  # juste après: libre


def test_parent_manages_kids_profiles_with_one_account(client):
    """Un parent, un seul compte: il ajoute ses enfants (moins de 16 ans), passe d'un profil à l'autre (en-tête
    X-Profile), le coach voit chaque enfant avec son parent, les messages vont au parent, et les crédits de la
    famille forment une cagnotte (consommation gardée par enfant)."""
    from app.notify import OUTBOX
    client.get("/auth/coach-link")
    r = TestClient(app).post("/auth/signup", json={"accept_terms": True, "name": "Parent Ben", "phone": "29 777 888", "email": "parent@x.tn",
                                                   "password": "secret1", "coach_token": "coach-test"})
    pc = login_as(TestClient(app), r.json()["token"])
    year = datetime.now().year
    assert pc.post("/me/kids", json={"name": "Trop Grand", "birth_year": year - 17}).status_code == 422
    yanis = pc.post("/me/kids", json={"name": "Yanis Ben", "birth_year": year - 10, "category": "P50-"}).json()
    lina = pc.post("/me/kids", json={"name": "Lina Ben", "birth_year": year - 8, "gender": "F", "category": "P25-"}).json()
    me = pc.get("/me").json()
    assert [m["name"] for m in me["family"]] == ["Parent Ben", "Yanis Ben", "Lina Ben"] and me["kid"] is False
    # profil d'un enfant: même connexion, en-tête X-Profile
    kid_me = pc.get("/me", headers={"X-Profile": str(yanis["id"])}).json()
    assert kid_me["name"] == "Yanis Ben" and kid_me["kid"] is True and kid_me["coach_name"] == "Coach Test"
    other = login_as(TestClient(app), TestClient(app).post("/auth/signup", json={"accept_terms": True, "name": "Autre", "phone": "29 111 333",
                                                                              "email": "autre@x.tn", "password": "secret1"}).json()["token"])
    assert other.get("/me", headers={"X-Profile": str(yanis["id"])}).status_code == 403
    assert pc.post("/me/kids", json={"name": "X Y", "birth_year": year - 5}, headers={"X-Profile": str(yanis["id"])}).status_code == 201  # toujours le parent
    # le coach voit les enfants, avec leur parent
    kids = {x["name"]: x for x in client.get("/players").json() if x.get("parent")}
    assert set(kids) >= {"Yanis Ben", "Lina Ben"} and kids["Yanis Ben"]["parent"]["phone"] == "+21629777888"
    assert kids["Yanis Ben"]["has_account"] is True and kids["Yanis Ben"]["birth_year"] == year - 10
    # séance de Yanis: le message part chez le parent, avec le prénom de l'enfant; elle est dans le planning de son profil
    OUTBOX.clear()
    s = client.post("/sessions", json={"start": "2030-06-01T16:00:00Z", "kind": "duo", "player_ids": [], "price_millimes": 30000}).json()[0]
    client.post(f"/sessions/{s['id']}/players", json={"player_id": yanis["id"]})
    assert any(to == "parent@x.tn" and subj.startswith("Yanis · ") for to, subj, _ in OUTBOX)
    assert len(pc.get("/me/sessions", headers={"X-Profile": str(yanis["id"])}).json()["upcoming"]) == 1
    assert len(pc.get("/me/sessions").json()["upcoming"]) == 0  # pas dans celui du parent
    # cagnotte: le parent verse 100 TND sur sa fiche; les séances faites de Lina (60) et Yanis (30) sont payées avec
    parent_row = next(x for x in client.get("/players").json() if x["name"] == "Parent Ben")
    for kid, price in ((lina, 60000), (yanis, 30000)):
        x = client.post("/sessions", json={"start": "2026-01-05T10:00:00Z" if kid is lina else "2026-01-06T10:00:00Z", "player_ids": [kid["id"]], "price_millimes": price}).json()[0]
        client.patch(f"/sessions/{x['id']}", json={"status": "effectuee"})
    client.post(f"/players/{parent_row['id']}/credits", json={"amount_millimes": 100000})
    [w] = pc.get("/me/family/wallets").json()
    bal = {m["name"]: m["balance_millimes"] for m in w["members"]}
    assert bal["Parent Ben"] == 10000 and bal["Lina Ben"] == 0 and bal["Yanis Ben"] == 0 and w["total_millimes"] == 10000
    lina_tx = pc.get("/me/credits", headers={"X-Profile": str(lina["id"])}).json()
    assert [t["reason"] for t in lina_tx][:2] == ["seance", "famille"] or {t["reason"] for t in lina_tx} >= {"seance", "famille"}  # sa consommation, à elle
    assert client.get("/finance").json()["unpaid_total_millimes"] == 0


def test_parent_who_does_not_play_and_deletions(client):
    """Parent inscrit seulement pour ses enfants: pas dans les joueurs du coach (ses enfants, oui). Suppression du
    profil d'un enfant, puis du compte entier (lui et ses enfants)."""
    client.get("/auth/coach-link")
    r = TestClient(app).post("/auth/signup", json={"accept_terms": True, "name": "Maman Kids", "phone": "29 555 444", "email": "maman@x.tn",
                                                   "password": "secret1", "coach_token": "coach-test", "plays": False})
    pc = login_as(TestClient(app), r.json()["token"])
    year = datetime.now().year
    a = pc.post("/me/kids", json={"name": "Adam Kids", "birth_year": year - 9}).json()
    b = pc.post("/me/kids", json={"name": "Sara Kids", "birth_year": year - 7, "gender": "F"}).json()
    names = [x["name"] for x in client.get("/players").json()]
    assert "Maman Kids" not in names and {"Adam Kids", "Sara Kids"} <= set(names)
    assert pc.get("/me").json()["family"][0]["plays"] is False
    assert pc.put("/me/plays", json={"plays": True}).json() == {"plays": True}
    assert "Maman Kids" in [x["name"] for x in client.get("/players").json()]
    pc.put("/me/plays", json={"plays": False})
    # supprimer le profil d'Adam (mot de passe du parent)
    assert pc.post(f"/me/kids/{a['id']}/delete", json={"password": "faux"}).status_code == 403
    assert pc.post(f"/me/kids/{a['id']}/delete", json={"password": "secret1"}).json() == {"ok": True}
    assert [m["name"] for m in pc.get("/me").json()["family"]] == ["Maman Kids", "Sara Kids"]
    assert "Adam Kids" not in [x["name"] for x in client.get("/players").json()]
    # tout le compte: elle et Sara
    assert pc.post("/me/account/delete", json={"password": "secret1"}).json() == {"ok": True}
    assert "Sara Kids" not in [x["name"] for x in client.get("/players").json()]
    assert TestClient(app).post("/auth/login", json={"email": "maman@x.tn", "password": "secret1"}).status_code == 401


def test_club_names_are_standard_and_duplicates_merged(client):
    """Noms de clubs standard (majuscule à chaque mot), même club écrit autrement réuni: « gammarth padel » tapé par un
    coach devient « Club De Gammarth », comme chez les autres; l'administrateur réunit deux noms en renommant."""
    from app.services import clubs
    assert clubs.standard("gammarth padel") == "Club De Gammarth" and clubs.standard("club de Gamart") == "Club De Gammarth"
    assert clubs.title("padel club la marsa") == "Padel Club La Marsa" and clubs.core("Padel Club La Marsa") == "marsa"
    a = client.post("/clubs", json={"name": "gammarth padel"}).json()
    other = register("autre@b.tn")
    b = other.post("/clubs", json={"name": "Club de Gammarth"}).json()
    assert a["name"] == b["name"] == "Club De Gammarth"
    # séances, favoris: suivent un renommage; un doublon chez un même coach est réuni
    x = other.post("/clubs", json={"name": "Lob Legends"}).json()
    s = other.post("/sessions", json={"start": "2030-06-01T16:00:00Z", "club_id": x["id"], "court_booked": True}).json()[0]
    assert s["club"] == "Lob Legends"
    from app.models import Club
    from sqlalchemy import select
    with TestSession() as db:
        rows = list(db.scalars(select(Club).where(Club.name == "Lob Legends")))
        clubs.rename(db, rows, "Lob Legends Padel")
        db.commit()
    assert other.get("/sessions").json()[0]["club"] == "Lob Legends Padel"


# --- FTT: prochain match d'un tournoi, évolution du classement, carte du coach --------------

_FTT_TEAMS = """<table id="liste-joueurs"><thead><tr><th>Joueur 1</th></tr></thead><tbody class="t-body">
<tr><td class="t-col tb-player"><a href="https://fttlp.com/player/BOM1111A">Mehdi  <strong>BOUHOUCH</strong></a></td>
<td class="t-col tb-player"><a href="https://fttlp.com/player/AYB2222B">Bouaben <strong>AYMEN</strong></a></td></tr>
<tr><td><a href="https://fttlp.com/player/HOB3333C">Bechir <strong>HOSNI</strong></a></td><td><a href="https://fttlp.com/player/ZOS4444D">Souhail <strong>ZOUARI</strong></a></td></tr>
</tbody></table>"""
_FTT_PLAYERS = ("""<ul class="nav nav-tabs tournoi-tabs">
<li><a class="padding-none single__tab__link  player nav-link  active"  data-action="https://fttlp.com/tournoi/t38/players-tableau/1" href="#">P100</a></li>
<li><a class="padding-none single__tab__link  player nav-link  "  data-action="https://fttlp.com/tournoi/t38/players-tableau/2" href="#">P50</a></li>
</ul><div id="players" class="players_content ui">""" + _FTT_TEAMS + "</div>")
_FTT_OOP = """<a class="selected_date" data-date="2026-11-28" data-action="x">28</a><a class="selected_date" data-date="2026-11-29" data-action="y">29</a>"""


def _ftt_cell(a, label, b):
    team = lambda names: '<div class="col-12 text-center text-secondary">' + " <br/> ".join(n.replace(" ", "&nbsp;", 1) for n in names) + "</div>"
    return f'<td class="align-middle p-0"><div class="row bg bg-light m-0">{team(a)}<div class="col-12 text-center bg bg-warning bold text-dark"><b>{label}</b></div>{team(b)}</div></td>'


def _ftt_tableau(time, court2):
    return ('<table><thead><tr><th>#Horaire</th><th>Court 1</th><th>Court 2</th></tr></thead><tbody>'
            f'<tr><td><b>1</b><br/><br/><b>{time}</b></td>'
            + _ftt_cell(["KTARI Ahmed", "CHEBBI Abdelaziz"], "P500 / Tour 32", ["SAFI Mohamed selim", "DRID Ahmed"])
            + court2 + '</tr><tr><td><b>2</b><br/><br/><b>23:00</b></td><td class="align-middle p-0"></td></tr></tbody></table>')


def _fake_tournament(monkeypatch, schedule):
    """Tournoi « t38 » en cours (28/11 - 06/12), pages enregistrées: équipes, jours, ordre de jeu (POST)."""
    import json as _json
    from app.services import ftt
    from app.services.common import TUNIS
    calls = _fake_ftt(monkeypatch, {"/tournoi/t38/players": _FTT_PLAYERS, "/tournoi/t38/order-of-play": _FTT_OOP,
                                    "/licences/hommes": _fixture("ftt_licences_hommes.html")})
    monkeypatch.setattr(ftt, "today", lambda: "2026-11-28")
    monkeypatch.setattr(ftt, "now", lambda: datetime(2026, 11, 28, 10, 0, tzinfo=TUNIS))
    monkeypatch.setattr(ftt, "ajax", lambda path: calls.append((path, None)) or _json.dumps({"error": False, "players": "<p>La liste des joueurs est indisponible.</p>"}))

    def post(path, body):
        calls.append((path, body))
        day = path.rsplit("/", 1)[-1]
        return _json.dumps({"error": False, "tirage": schedule.get(day, "<div class='alert'>Order Of Play n'est pas disponible pour cette date.</div>")})
    monkeypatch.setattr(ftt, "post", post)
    t38 = {"name": "38ème Etape FTT", "club": "Eleven Padel Club", "start": "2026-11-28", "end": "2026-12-06", "url": "https://fttlp.com/tournoi/t38", "slug": "t38"}
    with TestSession() as db:
        ftt._save(db, "ftt_tournaments", {"at": datetime.now(timezone.utc).isoformat(), "items": [], "ongoing": [t38]})
    return calls


def test_ftt_schedule_parsers():
    from app.services import ftt
    ms = ftt.parse_schedule(_ftt_tableau("17:00", _ftt_cell(["AYMEN Bouaben", "BOUHOUCH Mehdi"], "P100 / Tour 16", ["HOSNI Bechir", "ZOUARI Souhail"])), "2026-11-28")
    assert len(ms) == 2 and ms[1] == {"date": "2026-11-28", "time": "17:00", "court": "Court 2", "label": "P100 / Tour 16",
                                      "a": ["AYMEN Bouaben", "BOUHOUCH Mehdi"], "b": ["HOSNI Bechir", "ZOUARI Souhail"]}
    assert ftt.parse_days(_FTT_OOP) == ["2026-11-28", "2026-11-29"]
    assert [c[0] for c in ftt.parse_categories(_FTT_PLAYERS)] == ["P100", "P50"]
    teams = ftt.parse_teams(_FTT_TEAMS, "P100")
    assert teams[0]["players"] == [{"name": "Mehdi Bouhouch", "licence": "BOM1111A"}, {"name": "Bouaben Aymen", "licence": "AYB2222B"}]
    assert ftt.pretty("BEN SALEM Montassar") == "Montassar Ben Salem"
    ongoing = ftt.parse_ongoing("""<h5>Tournois en cours</h5><div class="event2-boxarea"><ul><li><a href="#"> Du 28/11/2026 au 06/12/2026 <span> | </span></a></li>
        <li><a href="#"> Eleven Padel Club</a></li></ul><a href="https://fttlp.com/tournoi/t38" class="head">38ème Etape FTT</a></div><h2>Tournois Clôturés</h2>""")
    assert ongoing == [{"name": "38ème Etape FTT", "club": "Eleven Padel Club", "start": "2026-11-28", "end": "2026-12-06", "url": "https://fttlp.com/tournoi/t38", "slug": "t38"}]


def test_ftt_next_match_found_and_notified_once(client, monkeypatch):
    import app.notify as notify_mod
    from app.services import ftt
    mails = []
    monkeypatch.setattr(notify_mod, "send_email", lambda to, subject, body: mails.append((subject, body)) or True)
    mine = _ftt_cell(["AYMEN Bouaben", "BOUHOUCH Mehdi"], "P100 / Tour 16", ["HOSNI Bechir", "ZOUARI Souhail"])
    schedule = {"2026-11-28": _ftt_tableau("17:00", mine)}
    calls = _fake_tournament(monkeypatch, schedule)
    _, pc = player_client(client, name="Mehdi Bouhouch")  # « BOUHOUCH Mehdi » sur le site
    r = pc.get("/me/ftt").json()
    assert r["next_match"] == {"tournament": "38ème Etape FTT", "slug": "t38", "url": "https://fttlp.com/tournoi/t38", "club": "Eleven Padel Club",
                               "date": "2026-11-28", "time": "17:00", "court": "Court 2", "label": "P100 / Tour 16",
                               "partner": "Bouaben Aymen", "opponents": ["Bechir Hosni", "Souhail Zouari"]}
    body = "Votre prochain match : 38ème Etape FTT, samedi 28 novembre à 17h, court 2, avec Bouaben Aymen contre Bechir Hosni et Souhail Zouari (P100 / Tour 16)."
    notes = [n for n in pc.get("/me/notifications").json()["items"] if n["kind"] == "ftt"]
    assert len(notes) == 1 and body in notes[0]["body"]
    assert len(mails) == 1 and body in mails[0][1]
    # ordre de jeu relu au plus toutes les 30 min, une seule notification par match
    n = len(calls)
    pc.get("/me/ftt")
    with TestSession() as db:
        assert ftt.check_matches(db) == 0
    mine_mails = lambda: [m for m in mails if m[0].startswith("Prochain match")]  # noqa: E731
    coach_mails = lambda: [m for m in mails if m[0].startswith("Match FTT de")]  # noqa: E731
    assert len(calls) == n and len(mine_mails()) == 1
    # son coach est prévenu une fois (tâche de fond), e-mail à son adresse
    assert len(coach_mails()) == 1 and "Prochain match de Mehdi Bouhouch : 38ème Etape FTT, samedi 28 novembre à 17h" in coach_mails()[0][1]
    with TestSession() as db:
        assert ftt.notify_coaches(db, None, None) == 0  # pas de match: rien
    assert ("/tournoi/order-of-play-date/t38/2026-11-28", {"court": "", "categorie": "", "player_licence": "", "affichage": "tableau"}) in calls
    # nouvel horaire: prévenu à nouveau (tâche de fond)
    schedule["2026-11-28"] = _ftt_tableau("19:30", mine)
    with TestSession() as db:
        ftt._save(db, "ftt_t_t38", {**ftt._load(db, "ftt_t_t38"), "at": "2000-01-01T00:00:00+00:00"})
        assert ftt.check_matches(db) == 1
    assert len(mine_mails()) == 2 and "à 19h30" in mine_mails()[1][1] and len(coach_mails()) == 2
    # match commencé depuis plus d'1 h: plus le prochain; inscrit, sans autre match programmé
    from app.services.common import TUNIS
    monkeypatch.setattr(ftt, "now", lambda: datetime(2026, 11, 28, 21, 0, tzinfo=TUNIS))
    r = pc.get("/me/ftt").json()["next_match"]
    assert r["date"] is None and r["label"] == "P100" and r["partner"] == "Bouaben Aymen"


def test_ftt_next_match_by_licence_registered_not_scheduled(client, monkeypatch):
    _fake_tournament(monkeypatch, {})
    _, pc = player_client(client, name="Autre Nom")
    assert pc.get("/me/ftt").json()["next_match"] is None
    r = pc.put("/me/ftt", json={"licence": "bom1111a"}).json()  # trouvé par sa licence dans les équipes inscrites
    assert r["next_match"]["date"] is None and r["next_match"]["tournament"] == "38ème Etape FTT" and r["next_match"]["partner"] == "Bouaben Aymen"
    assert [n for n in pc.get("/me/notifications").json()["items"] if n["kind"] == "ftt"] == []  # pas encore de match: pas de message


def test_ftt_next_match_from_pdf_order_of_play(client, monkeypatch):
    """Tournoi reporté d'un jour: le site range encore le programme sous l'ancien jour (14/12, sans adversaire) et ne
    publie celui du 15/12 qu'en PDF (« Order of Play au format PDF »). Le PDF fait foi: mardi 15 à 22 h, court 3,
    contre le gagnant d'un match pas encore joué; le match du 14 n'est pas compté deux fois."""
    import json as _json
    from app.services import ftt
    from app.services.common import TUNIS
    pdf_url = "https://fttlp.com/uploads/files/ORDER_OF_PLAY_85_2026-12-15.pdf"
    teams = """<table id="liste-joueurs"><tbody><tr><td><a href="https://fttlp.com/player/HAM6654U">Mehdi <strong>HADDAD</strong></a></td>
<td><a href="https://fttlp.com/player/TRS1234X">Sami <strong>TRABELSI</strong></a></td></tr></tbody></table>"""
    players = ('<ul><li><a class="padding-none single__tab__link  player nav-link  active" data-action="https://fttlp.com/tournoi/ct/players-tableau/588" href="#">Seniors</a></li></ul>'
               '<div id="players">' + teams + "</div>")
    oop = '<a class="selected_date" data-date="2026-12-14">14</a><a class="selected_date" data-date="2026-12-15">15</a>'
    link = lambda day: f'<a class="btn btn-warning" href="https://fttlp.com/uploads/files/ORDER_OF_PLAY_85_{day}.pdf" target="_blank">PDF</a>'
    stale = (link("2026-12-14") + '<table><thead><tr><th>#Horaire</th><th>Court 1</th><th>Court 2</th><th>Court 3</th></tr></thead><tbody>'
             '<tr><td><b>6</b><br/><br/><b>22:00</b></td><td></td><td></td>'
             + _ftt_cell(["HADDAD Mehdi", "TRABELSI Sami"], "Seniors / Qualification", []) + "</tr></tbody></table>")
    schedule = {"2026-12-14": stale, "2026-12-15": link("2026-12-15") + "<div class='alert'>Order Of Play n'est pas disponible pour cette date.</div>"}
    calls = _fake_ftt(monkeypatch, {"/tournoi/ct/players": players, "/tournoi/ct/order-of-play": oop})
    monkeypatch.setattr(ftt, "today", lambda: "2026-12-14")
    monkeypatch.setattr(ftt, "now", lambda: datetime(2026, 12, 14, 12, 0, tzinfo=TUNIS))
    monkeypatch.setattr(ftt, "ajax", lambda path: None)
    monkeypatch.setattr(ftt, "post", lambda path, body: _json.dumps({"error": False, "tirage": schedule[path.rsplit("/", 1)[-1]]}))
    pdfs = []
    monkeypatch.setattr(ftt, "fetch_pdf", lambda url: pdfs.append(url) or (_fixture_bytes("ftt_order_of_play.pdf") if url == pdf_url else None))
    ct = {"name": "Championnat de Tunisie de Padel 2026", "club": "Padel Gammarth", "start": "2026-12-14", "end": "2026-12-19",
          "url": "https://fttlp.com/tournoi/ct", "slug": "ct"}
    with TestSession() as db:
        ftt._save(db, "ftt_tournaments", {"at": datetime.now(timezone.utc).isoformat(), "items": [], "ongoing": [ct]})
    _, pc = player_client(client, name="Autre Nom")
    r = pc.put("/me/ftt", json={"licence": "HAM6654U"}).json()["next_match"]
    assert (r["date"], r["time"], r["court"], r["label"], r["partner"]) == ("2026-12-15", "22:00", "Court 3", "Q Seniors", "Sami Trabelsi")
    assert r["opponents"] == [] and r["winner_of"] == [["Ben Ghriba", "Cherif"], ["Jouini", "Bouagina"]]
    assert pdfs == [pdf_url]  # seulement le jour sans ordre de jeu en ligne
    with TestSession() as db:
        kept = ftt._load(db, "ftt_t_ct")["matches"]
    assert not [m for m in kept if m["date"] == "2026-12-14" and "HADDAD Mehdi" in m["a"]]
    assert len(calls) > 0


def _ftt_sample(name):
    import json as _json
    return _json.loads(_fixture(os.path.join("ftt_samples", name)))["tirage"]


def _championnat(monkeypatch, day, hour, results, schedule=None):
    """Championnat de Tunisie (14-19/12): Mehdi Haddad (HAM6654U) inscrit en Seniors avec Hatem Zarrouk; résultats
    filtrés par licence (pages enregistrées sur fttlp.com le 18/12), ordre de jeu « tableau » donné."""
    import json as _json
    from app.services import ftt
    from app.services.common import TUNIS
    teams = """<table id="liste-joueurs"><tbody><tr><td><a href="https://fttlp.com/player/HAM6654U">Mehdi <strong>HADDAD</strong></a></td>
<td><a href="https://fttlp.com/player/ZAH5037F">Hatem <strong>ZARROUK</strong></a></td></tr></tbody></table>"""
    players = ('<ul><li><a class="padding-none single__tab__link  player nav-link  active" data-action="https://fttlp.com/tournoi/ct/players-tableau/588" href="#">Seniors</a></li></ul>'
               '<div id="players">' + teams + "</div>")
    oop = "".join(f'<a class="selected_date" data-date="2026-12-{d}">{d}</a>' for d in range(15, 20))
    calls = _fake_ftt(monkeypatch, {"/tournoi/ct/players": players, "/tournoi/ct/order-of-play": oop})
    monkeypatch.setattr(ftt, "today", lambda: day)
    monkeypatch.setattr(ftt, "now", lambda: datetime.fromisoformat(f"{day}T{hour}").replace(tzinfo=TUNIS))
    monkeypatch.setattr(ftt, "ajax", lambda path: None)

    def post(path, body):
        calls.append((path, body))
        d = path.rsplit("/", 1)[-1]
        if body["affichage"] == "resultat":
            return _json.dumps({"error": False, "tirage": results.get(d, "")}) if body["player_licence"] == "HAM6654U" else None
        return _json.dumps({"error": False, "tirage": (schedule or {}).get(d, "<div>Order Of Play n'est pas disponible pour cette date.</div>")})
    monkeypatch.setattr(ftt, "post", post)
    ct = {"name": "Championnat de Tunisie de Padel 2026", "club": "Padel Gammarth", "start": "2026-12-15", "end": "2026-12-19",
          "url": "https://fttlp.com/tournoi/ct", "slug": "ct"}
    with TestSession() as db:
        ftt._save(db, "ftt_tournaments", {"at": datetime.now(timezone.utc).isoformat(), "items": [], "ongoing": [ct]})
    return calls


def test_ftt_parse_results():
    from app.services import ftt
    won = ftt.parse_results(_ftt_sample("oop-2026-12-15-resultat-HAM6654U.json"), "2026-12-15")
    assert won == [{"date": "2026-12-15", "label": "Seniors", "round": "Tour 16", "a": ["HADDAD Mehdi", "ZARROUK Hatem"],
                    "b": ["BEN GHRIBA Mahmoud", "CHERIF Mehdi"], "winner": "a", "sets": [[6, 0], [6, 0]], "status": "termine",
                    "time": None, "court": "Court 3", "live_url": None}]
    wo = ftt.parse_results(_ftt_sample("oop-2026-12-16-resultat-HAM6654U.json"), "2026-12-16")[0]  # forfait: vainqueur sans score
    assert (wo["winner"], wo["sets"], wo["status"]) == ("a", [], "termine")
    lost = ftt.parse_results(_ftt_sample("oop-2026-12-17-resultat-HAM6654U.json"), "2026-12-17")[0]
    assert (lost["winner"], lost["sets"], lost["b"]) == ("a", [[6, 1], [7, 5]], ["HADDAD Mehdi", "ZARROUK Hatem"])
    # match resté « En cours » (LIVE) alors qu'une équipe a gagné deux sets: terminé
    stuck = ftt.parse_results(_ftt_sample("oop-2026-12-17-resultat-court4-U12.json"), "2026-12-17")
    assert [(m["status"], m["winner"], m["sets"]) for m in stuck] == [("termine", "a", [[6, 1], [6, 2]]), ("termine", "a", [[6, 1], [6, 1]])]


def test_ftt_eliminated_no_more_next_match(client, monkeypatch):
    """Perdu le 17/12 (1-6 5-7): plus de « prochain match » ni de « Horaire à venir », seulement le résultat; avant,
    un match gagné par forfait le 16 ne reste pas « à venir »."""
    results = {d: _ftt_sample(f"oop-2026-12-{d[-2:]}-resultat-HAM6654U.json") for d in ("2026-12-15", "2026-12-16", "2026-12-17")}
    late = _ftt_tableau("17:00", "")  # l'ordre de jeu montre encore son match du 17 (Court 2 à 17 h)
    late = late.replace(_ftt_cell(["KTARI Ahmed", "CHEBBI Abdelaziz"], "P500 / Tour 32", ["SAFI Mohamed selim", "DRID Ahmed"]),
                        _ftt_cell(["SASSI Youssef", "NAJJAR Ahmed khalil"], "Seniors / Tour 16", ["HADDAD Mehdi", "ZARROUK Hatem"]))
    _championnat(monkeypatch, "2026-12-17", "17:30", results, {"2026-12-17": late})
    _, pc = player_client(client, name="Mahdi Haddad")  # nom de l'appli différent du site: retrouvé par la licence
    r = pc.put("/me/ftt", json={"licence": "HAM6654U"}).json()
    assert r["next_match"] is None
    assert r["last_result"] == {"tournament": "Championnat de Tunisie de Padel 2026", "slug": "ct", "url": "https://fttlp.com/tournoi/ct",
                                "club": "Padel Gammarth", "date": "2026-12-17", "label": "Seniors", "round": "Tour 16",
                                "partner": "Hatem Zarrouk", "opponents": ["Youssef Sassi", "Ahmed Khalil Najjar"], "won": False,
                                "walkover": False, "sets": [[1, 6], [5, 7]]}
    # coach: la liste « Matchs de mes joueurs » montre ce résultat
    rows = client.get("/coach/ftt/players").json()
    assert [(x["name"], x["next_match"], x["last_result"]["won"]) for x in rows] == [("Mahdi Haddad", None, False)]


def test_ftt_won_then_waiting_and_live(client, monkeypatch):
    from app.services import ftt
    results = {d: _ftt_sample(f"oop-2026-12-{d[-2:]}-resultat-HAM6654U.json") for d in ("2026-12-15", "2026-12-16")}
    calls = _championnat(monkeypatch, "2026-12-16", "20:00", results)
    _, pc = player_client(client, name="Mahdi Haddad")
    r = pc.put("/me/ftt", json={"licence": "HAM6654U"}).json()
    # gagné par forfait le 16: qualifié, prochain match pas encore programmé
    assert r["next_match"]["date"] is None and r["next_match"]["label"] == "Seniors · Tour 32" and r["next_match"]["partner"] == "Hatem Zarrouk"
    assert r["last_result"]["won"] and r["last_result"]["walkover"] and r["last_result"]["opponents"] == ["Selim El Aroui", "Chiheb Ouali"]
    assert ("/tournoi/order-of-play-date/ct/2026-12-16", {"court": "", "categorie": "", "player_licence": "HAM6654U", "affichage": "resultat"}) in calls
    # le 17: match en cours (un set partout), score en direct, relu toutes les 3 min
    import re as _re
    live = " ".join(_ftt_sample("oop-2026-12-17-resultat-HAM6654U.json").split()).replace("ms-2 winner line-thin", "ms-2 line-thin")
    live = live.replace('<td class="set set-completed "> 7 </td>', '<td class="set set-completed "> 3 </td>').replace(">Terminé<", ">En cours<")
    live = _re.sub(r'<span class="mr-4">[^<]*</span>', '', live).replace('<th> </th>', '<th> <a href="https://fttlp.com/score/match/11800" class="badge bg-warning">LIVE</a> </th>', 1)
    sched = _ftt_tableau("20:00", "").replace(_ftt_cell(["KTARI Ahmed", "CHEBBI Abdelaziz"], "P500 / Tour 32", ["SAFI Mohamed selim", "DRID Ahmed"]),
                                              _ftt_cell(["SASSI Youssef", "NAJJAR Ahmed khalil"], "Seniors / Tour 16", ["HADDAD Mehdi", "ZARROUK Hatem"]))
    _championnat(monkeypatch, "2026-12-17", "20:40", {**results, "2026-12-17": live}, {"2026-12-17": sched})
    with TestSession() as db:
        ftt._save(db, "ftt_t_ct", {**ftt._load(db, "ftt_t_ct"), "at": "2000-01-01T00:00:00+00:00"})
    m = pc.get("/me/ftt").json()["next_match"]
    assert (m["date"], m["time"], m["court"]) == ("2026-12-17", "20:00", "Court 1")
    assert m["live"] == {"sets": [[1, 6], [5, 3]], "url": "https://fttlp.com/score/match/11800"} and m["opponents"] == ["Youssef Sassi", "Ahmed Khalil Najjar"]
    rows = client.get("/coach/ftt/players").json()
    assert rows[0]["next_match"]["live"]["sets"] == [[1, 6], [5, 3]]


def test_ftt_parse_schedule_pdf():
    from app.services import ftt
    ms = ftt.parse_schedule_pdf(_fixture_bytes("ftt_order_of_play.pdf"), "2026-12-14")
    assert len(ms) == 5 and {m["date"] for m in ms} == {"2026-12-15"}  # date écrite dans le PDF
    assert ms[0] == {"date": "2026-12-15", "time": "17:00", "court": "Court 1", "label": "Q Seniors",
                     "a": ["GHEDIRA AZIZ", "CHAARI MED ZIED"], "b": ["SASSI IDRISS", "SASSI YOUSSEF"]}
    assert ms[2]["court"] == "Court 4" and ms[2]["time"] == "19:00"


def test_ftt_ranking_trend(client, monkeypatch):
    from app.services import ftt
    _fake_ftt(monkeypatch, {"/tournois": _fixture("ftt_tournois.html"), "/licences/hommes": _fixture("ftt_licences_hommes.html")})
    _, pc = player_client(client)
    r = pc.put("/me/ftt", json={"licence": "ELM1132Q"}).json()
    assert r["trend"] == {"prev_rank": None, "change": 0}
    with TestSession() as db:
        assert ftt.trend(db, {"licence": "ELM1132Q", "rank": 13}) == {"prev_rank": 1, "change": -12}  # 12 places perdues
        assert ftt.trend(db, {"licence": "ELM1132Q", "rank": 13}) == {"prev_rank": 1, "change": -12}  # gardé jusqu'au prochain changement
        assert ftt.trend(db, {"licence": "ELM1132Q", "rank": 5}) == {"prev_rank": 13, "change": 8}
        assert ftt.trend(db, None) is None


def test_ftt_coach_card(client, monkeypatch):
    _fake_ftt(monkeypatch, {"/tournois": _fixture("ftt_tournois.html"), "/licences/hommes": _fixture("ftt_licences_hommes.html")})
    r = client.get("/coach/ftt").json()
    assert len(r["next_tournaments"]) == 3 and r["next_tournaments"][0]["slug"] and r["licence"] is None and r["ranking"] is None
    assert r["uid"].startswith("c")
    assert client.put("/coach/ftt", json={"licence": "x y!"}).status_code == 422
    r = client.put("/coach/ftt", json={"licence": "elm1132q"}).json()
    assert r["licence"] == "ELM1132Q" and r["ranking"]["rank"] == 1 and r["trend"]["change"] == 0
    assert client.get("/coach/ftt").json()["licence"] == "ELM1132Q"
    assert TestClient(app).get("/coach/ftt").status_code == 401


def test_progress_matches_won_lost(client):
    _, pc = player_client(client)
    past = _recent_past(3).isoformat()
    for kind, result in (("match", "victoire"), ("match", "victoire"), ("match", "defaite"), ("match", ""), ("tournoi", "defaite")):
        pc.post("/me/events", json={"kind": kind, "start": past, "duration_min": 90, "result": result})
    play = pc.get("/me/progress").json()["play"]
    assert (play["match"]["count"], play["match"]["won"], play["match"]["lost"]) == (4, 2, 1)
    assert (play["match"]["month_count"], play["match"]["month_won"], play["match"]["month_lost"]) == (4, 2, 1)
    assert (play["tournoi"]["count"], play["tournoi"]["won"], play["tournoi"]["lost"]) == (1, 0, 1)
    assert "won" not in play["entrainement"] and play["entrainement"]["count"] == 0


def test_americano_gender_formats(client):
    """Format hommes / femmes: ce genre seulement. Mixte: autant d'hommes que de femmes (moitié des places chacun)."""
    men = [mkplayer(client, name=f"Homme {i}", gender="M") for i in range(5)]
    women = [mkplayer(client, name=f"Femme {i}", gender="F") for i in range(3)]
    r = client.post("/americanos", json={"name": "Hommes", "courts": 1, "gender_format": "hommes", "player_ids": [women[0]["id"]]})
    assert r.status_code == 409 and "réservé aux hommes" in r.json()["detail"]
    a = client.post("/americanos", json={"name": "Hommes", "courts": 1, "gender_format": "hommes", "player_ids": [m["id"] for m in men[:4]],
                                         "guests": ["Invité"]}).json()
    assert a["gender_format"] == "hommes" and a["gender_counts"] == {"M": 5, "F": 0}  # l'invité compte comme un homme
    m = client.post("/americanos", json={"name": "Mixte", "courts": 2, "max_players": 8, "gender_format": "mixte", "team_mode": "fixe",
                                         "player_ids": [x["id"] for x in men[:3] + women[:3]]}).json()
    assert (m["gender_counts"], m["team_mode"]) == ({"M": 3, "F": 3}, "fixe")
    ok = client.post(f"/americanos/{m['id']}/entries", json={"guests": [{"name": "Karim", "gender": "M"}]}).json()
    assert ok["gender_counts"] == {"M": 4, "F": 3}
    r = client.post(f"/americanos/{m['id']}/entries", json={"player_ids": [men[4]["id"]]})  # 5e homme sur 8 places: non
    assert r.status_code == 409 and "Plus de place pour les hommes" in r.json()["detail"]
    assert client.post(f"/americanos/{m['id']}/entries", json={"guests": ["Sans genre"]}).status_code == 422
    assert client.post(f"/americanos/{m['id']}/entries", json={"guests": [{"name": "Lina", "gender": "F"}]}).json()["gender_counts"] == {"M": 4, "F": 4}
    assert client.post("/americanos", json={"name": "X", "gender_format": "enfants"}).status_code == 422


def test_new_standard_spider_criteria(client):
    """Critères standards: coup droit, revers, sortie de vitre, volées, balles hautes, smash; un critère faible propose
    le thème d'exercices le plus proche (volée revers -> Volée)."""
    from app.services.planner import recommend
    p = mkplayer(client)
    assert client.get("/criteria").json()["names"] == ["Coup droit", "Revers", "Sortie de vitre", "Volée coup droit", "Volée revers", "Balles hautes", "Smash"]
    assert client.post(f"/players/{p['id']}/skills", json={"stroke": "Volée revers", "value": 20}).status_code == 201
    assert client.post(f"/players/{p['id']}/skills", json={"stroke": "Bandeja", "value": 50}).status_code == 201  # ancien critère: accepté
    assert recommend([{"weak": [{"theme": "Volée revers", "score": 1}], "to_improve": []}]) == ["Volée"]


def test_coach_switches_to_player_mode(client):
    """Mode joueur: le coach devient joueur avec le même compte (profil créé la première fois), voit et rejoint ses
    propres americanos et ceux des autres, réserve chez un autre coach."""
    assert client.get("/auth/player-mode").json() == {"exists": False}
    r = client.post("/auth/player-mode", json={"gender": "M", "category": "P500-"})
    assert r.status_code == 409 and "Vérifiez d'abord l'e-mail" in r.json()["detail"]  # adresse du coach pas prouvée
    from app.models import Coach
    from sqlalchemy import select
    with TestSession() as db:
        db.scalars(select(Coach)).first().email_verified_at = datetime.now(timezone.utc)
        db.commit()
    assert client.post("/auth/player-mode", json={}).status_code == 422
    r = client.post("/auth/player-mode", json={"gender": "M", "category": "P500-"}).json()
    assert r["role"] == "player" and r["player_mode"] is True
    pc = login_as(TestClient(app), r["token"])
    me = pc.get("/me").json()
    assert me["name"] == "Coach Test" and me["category"] == "P500-" and me["coach_name"] == ""
    assert client.get("/auth/player-mode").json() == {"exists": True}
    again = client.post("/auth/player-mode", json={}).json()  # ensuite: directement
    assert login_as(TestClient(app), again["token"]).get("/me").json()["name"] == "Coach Test"
    # son propre americano: il le voit dans « Quoi de neuf » et demande sa place
    a = client.post("/americanos", json={"name": "Mon americano", "start": "2030-06-01T16:00:00Z", "courts": 1}).json()
    [mine] = pc.get("/me/americanos").json()
    assert mine["id"] == a["id"] and pc.post(f"/me/americanos/{a['id']}/request").json()["status"] == "confirme"  # organisateur: inscrit
    assert "Coach Test" not in [p["name"] for p in client.get("/players").json()]  # pas dans ses propres joueurs
    assert [e["name"] for e in client.get(f"/americanos/{a['id']}").json()["entries"]] == ["Coach Test"]
    # l'administrateur (ou le coach) modifie la fiche joueur du coach: son e-mail de coach n'est pas un doublon
    from app.services.accounts import contact_conflicts
    with TestSession() as db:
        assert contact_conflicts(db, None, "a@b.tn", None, r["token"] and pc.get("/me").json()["profile_id"])["email"] is None
        assert contact_conflicts(db, None, "a@b.tn", None, None)["email"]
    # l'americano d'un autre coach, par son lien
    other = register("autre@b.tn")
    b = other.post("/americanos", json={"name": "Chez l'autre", "start": "2030-06-02T16:00:00Z", "courts": 1}).json()
    assert pc.post(f"/me/americano/{b['join_path'].split('/')[-1]}/join").json()["status"] == "confirme"
    assert "Coach Test" in [p["name"] for p in other.get("/players").json()]
    # le coach se connecte toujours en coach avec son e-mail et son mot de passe
    assert TestClient(app).post("/auth/login", json={"email": "a@b.tn", "password": "secret1"}).json()["role"] == "coach"


def test_old_coach_self_record_is_removed(client):
    """Données des premières versions du mode joueur: la fiche du coach chez lui-même est retirée, ses inscriptions aux
    americanos passent sur son profil joueur."""
    from app.models import AmericanoEntry, Coach, Player
    from app.services.accounts import row_for_coach
    from app.services.admin_ops import remove_coach_self_rows
    from sqlalchemy import select
    with TestSession() as db:
        c = db.scalars(select(Coach)).first()
        c.email_verified_at = datetime.now(timezone.utc)
        db.commit()
    client.post("/auth/player-mode", json={"gender": "M", "category": "P250-"})
    a = client.post("/americanos", json={"name": "Vieux", "start": "2030-06-01T16:00:00Z", "courts": 1}).json()
    with TestSession() as db:
        c = db.scalars(select(Coach)).first()
        f = row_for_coach(db, db.get(Player, c.player_id), c)  # comme avant: une fiche chez lui-même
        db.add(AmericanoEntry(americano_id=a["id"], player_id=f.id, status="confirme", via="coach"))
        db.commit()
        assert remove_coach_self_rows(db) == 1
        db.commit()
        assert [e.player_id for e in db.scalars(select(AmericanoEntry))] == [c.player_id]
        assert remove_coach_self_rows(db) == 0


def test_coach_invites_another_coach_playing(client):
    """Un coach inscrit à son americano un autre coach qui joue (mode joueur): il apparaît dans la liste proposée,
    est inscrit et prévenu dans son profil joueur, et voit l'americano dans « Quoi de neuf »."""
    from app.models import Coach
    from sqlalchemy import select
    omar = register("omar@b.tn")
    with TestSession() as db:
        for c in db.scalars(select(Coach)):
            c.email_verified_at = datetime.now(timezone.utc)
        db.commit()
    op = login_as(TestClient(app), omar.post("/auth/player-mode", json={"gender": "M", "category": "P250-"}).json()["token"])
    [cp] = client.get("/americanos/coach-players").json()
    assert cp["coach"] is True and cp["category"] == "P250-"
    a = client.post("/americanos", json={"name": "Avec Omar", "start": "2030-06-01T16:00:00Z", "courts": 1}).json()
    out = client.post(f"/americanos/{a['id']}/entries", json={"player_ids": [cp["id"]]}).json()
    assert out["count"] == 1
    assert any(n["title"].startswith("Vous êtes inscrit à l'americano") for n in op.get("/me/notifications").json()["items"])
    [mine] = op.get("/me/americanos").json()
    assert mine["id"] == a["id"] and mine["my_status"] == "confirme"
    assert client.get("/americanos/coach-players").json()[0]["id"] == cp["id"]
    assert register("x@b.tn").post(f"/americanos/{a['id']}/entries", json={"player_ids": [cp["id"]]}).status_code == 404


def test_coach_video_hosted_on_the_site(client):
    """Vidéo de présentation hébergée sur le site (/videos/…mp4) acceptée, comme YouTube; autre chemin refusé."""
    st = client.get("/booking/settings").json()
    assert client.put("/booking/settings", json={**st, "video_url": "/videos/hatem-zarrouk.mp4"}).status_code == 200
    assert client.get("/booking/settings").json()["video_url"] == "/videos/hatem-zarrouk.mp4"
    assert client.put("/booking/settings", json={**st, "video_url": "/videos/../secret.mp4"}).status_code == 422
    assert client.put("/booking/settings", json={**st, "video_url": "http://exemple.com/v.mp4"}).status_code == 422


def test_coach_dictation_goes_to_the_shared_transcription_service(client, monkeypatch):
    """Dictée du coach: l'audio part au service de transcription de l'usine avec le vocabulaire du padel et les noms
    de ses joueurs; le texte revient. Service absent: message clair. Réservé aux coachs."""
    import httpx
    from app.routers import voice
    mkplayer(client, name="Sami Ben Ali")
    seen = {}

    class Fake:
        def __init__(self, *a, **k): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *a): return False
        async def post(self, url, files=None, data=None, headers=None):
            seen.update(url=url, data=data, size=len(files["file"][1]))
            return httpx.Response(200, json={"text": "Bonne bandeja de Sami, travailler la víbora."})
    monkeypatch.setattr(voice.httpx, "AsyncClient", Fake)
    r = client.post("/voice/transcribe", files={"file": ("note.webm", b"\x1aE\xdf\xa3audio", "audio/webm")}, data={"language": "fr"})
    assert r.json() == {"text": "Bonne bandeja de Sami, travailler la víbora."}
    assert seen["url"].endswith("/transcribe") and "Sami Ben Ali" in seen["data"]["vocabulary"] and "bandeja" in seen["data"]["vocabulary"]
    assert client.post("/voice/transcribe", files={"file": ("note.webm", b"", "audio/webm")}).status_code == 422

    class Down(Fake):
        async def post(self, *a, **k): raise httpx.ConnectError("non")
    monkeypatch.setattr(voice.httpx, "AsyncClient", Down)
    r = client.post("/voice/transcribe", files={"file": ("note.webm", b"abc", "audio/webm")})
    assert r.status_code == 503 and "pas disponible" in r.json()["detail"]
    _, pc = player_client(client, name="Joueur")
    assert pc.post("/voice/transcribe", files={"file": ("n.webm", b"abc", "audio/webm")}).status_code in (401, 403)


def test_coach_player_merged_planning_and_calendar_feed(client):
    """Coach joueur: un seul planning (ses séances de coach côté joueur, ses entraînements et matchs côté coach), les
    chevauchements comptent des deux côtés, et un flux iCal (Google Agenda) marque ce qui n'est pas confirmé."""
    from app.models import Booking, Coach
    from sqlalchemy import select
    with TestSession() as db:
        db.scalars(select(Coach)).first().email_verified_at = datetime.now(timezone.utc)
        db.commit()
    pc = login_as(TestClient(app), client.post("/auth/player-mode", json={"gender": "M", "category": "P500-"}).json()["token"])
    p = mkplayer(client)
    assert client.post("/sessions", json={"start": "2030-06-03T09:00:00Z", "kind": "individuel", "player_ids": [p["id"]], "club": "Gamart"}).status_code == 201
    assert pc.post("/me/events", json={"kind": "match", "title": "avec Karim", "start": "2030-06-04T17:00:00Z", "duration_min": 90}).status_code in (200, 201)
    other = register("autre@b.tn")
    with TestSession() as db:  # demande chez un autre coach, pas encore acceptée
        oc = db.scalar(select(Coach).where(Coach.email == "autre@b.tn"))
        me_id = db.scalar(select(Coach).where(Coach.email == "a@b.tn")).player_id
        db.add(Booking(coach_id=oc.id, player_id=me_id, start=datetime(2030, 6, 5, 8, tzinfo=timezone.utc), duration_min=60, status="en_attente"))
        db.commit()
    # côté joueur: ses séances de coach; côté coach: ce qu'il fait comme joueur
    [coaching] = pc.get("/me/coach-agenda").json()
    assert coaching["kind"] == "coaching" and "Sami" in coaching["title"]
    side = client.get("/player-agenda").json()
    assert [(x["kind"], x["confirmed"]) for x in side] == [("match", True), ("entrainement", False)]
    assert other.get("/player-agenda").json() == []  # pas de profil joueur
    # chevauchement: pas de réservation joueur pendant sa séance de coach, pas de créneau coach pendant son match
    from app.services.booking import _busy, player_busy
    with TestSession() as db:
        c = db.scalar(select(Coach).where(Coach.email == "a@b.tn"))
        from app.models import Player
        labels = [lab for _, _, lab in player_busy(db, db.get(Player, c.player_id))]
        assert "une séance de coaching" in labels
        assert any(a.hour == 17 and a.day == 4 for a, _ in _busy(db, c))
    # flux iCal: même adresse tant qu'on ne la change pas, lisible sans connexion
    path = pc.get("/me/calendar-link").json()["path"]
    assert path == pc.get("/me/calendar-link").json()["path"] and path.startswith("/api/ical/")
    ics = TestClient(app).get(path.removeprefix("/api"))
    assert ics.status_code == 200 and ics.headers["content-type"].startswith("text/calendar")
    body = ics.text
    assert "BEGIN:VCALENDAR" in body and "DTSTART:20300603T090000Z" in body and "LOCATION:Gamart" in body
    assert "SUMMARY:À confirmer · Entraînement · Coach Test" in body and "STATUS:TENTATIVE" in body
    assert "Match amical · avec Karim" in body
    new = pc.post("/me/calendar-link/reset").json()["path"]
    assert new != path and TestClient(app).get(path.removeprefix("/api")).status_code == 404
    coach_ics = TestClient(app).get(client.get("/calendar-link").json()["path"].removeprefix("/api")).text
    assert "Coaching · Sami" in coach_ics and "Match amical" in coach_ics


class _FakeGoogle:
    """Faux Google (jetons, agendas, événements) pour la connexion Google Agenda."""

    def __init__(self):
        self.calendars, self.revoked, self.granted = {}, False, "openid email https://www.googleapis.com/auth/calendar.app.created"

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def _r(self, code, data=None):
        import httpx
        return httpx.Response(code, json=data if data is not None else {}, request=httpx.Request("GET", "https://x"))

    def post(self, url, data=None):
        if url.endswith("/revoke"):
            return self._r(200)
        if self.revoked:
            import httpx
            return httpx.Response(400, text='{"error": "invalid_grant"}', request=httpx.Request("POST", url))
        import jwt as pyjwt
        idt = pyjwt.encode({"email": "mehdi@gmail.com"}, "x", algorithm="HS256")
        return self._r(200, {"access_token": "at", "expires_in": 3600, "refresh_token": "rt", "scope": self.granted, "id_token": idt})

    def request(self, method, url, headers=None, json=None, params=None):
        path = url.split("/calendar/v3")[1]
        parts = path.strip("/").split("/")
        if method == "POST" and path == "/calendars":
            cid = f"cal{len(self.calendars) + 1}"
            self.calendars[cid] = {}
            return self._r(200, {"id": cid, **json})
        cal = self.calendars.get(parts[1])
        if cal is None:
            return self._r(404)
        if len(parts) == 2 and method == "DELETE":
            del self.calendars[parts[1]]
            return self._r(204)
        if len(parts) == 3:
            if method == "GET":
                return self._r(200, {"items": list(cal.values())})
            if json["id"] in cal:
                return self._r(409)
            cal[json["id"]] = dict(json)
            return self._r(200, json)
        eid = parts[3]
        if method == "PUT":
            cal[eid] = {"id": eid, **json}
            return self._r(200, cal[eid])
        if method == "DELETE":
            cal.pop(eid, None)
            return self._r(204)
        return self._r(400)


def test_google_calendar_connected_from_the_app(client, monkeypatch):
    """Connecter Google Agenda depuis l'appli: écran Google, agenda « Padel Boost » créé et rempli (gris = à
    confirmer), mis à jour ensuite (annulation retirée), oublié si la personne retire l'accès chez Google."""
    from app.services import gcal
    from app.models import Booking, Player
    from sqlalchemy import select
    p, pc = player_client(client)
    assert pc.get("/me/google-calendar").json()["available"] is False
    assert pc.post("/me/google-calendar/start").status_code == 503
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "s3cret")
    fake = _FakeGoogle()
    monkeypatch.setattr(gcal, "_http", lambda: fake)
    gcal._tokens.clear()
    s = client.post("/sessions", json={"start": "2030-06-03T09:00:00Z", "kind": "individuel", "player_ids": [p["id"]], "club": "Gamart"}).json()[0]
    with TestSession() as db:
        acc = db.get(Player, p["id"])
        db.add(Booking(coach_id=acc.coach_id, player_id=acc.id, start=datetime(2030, 6, 5, 8, tzinfo=timezone.utc), duration_min=60, status="en_attente"))
        db.commit()
    url = pc.post("/me/google-calendar/start").json()["url"]
    assert "calendar.app.created" in url and "access_type=offline" in url
    from urllib.parse import parse_qs, urlparse
    state = parse_qs(urlparse(url).query)["state"][0]
    r = TestClient(app).get(f"/google-calendar/callback?state={state}&code=abc", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/?gcal=ok#/planning"
    st = pc.get("/me/google-calendar").json()
    assert st["connected"] and st["email"] == "mehdi@gmail.com" and st["synced_at"]
    [cal] = fake.calendars.values()
    by_title = {e["summary"]: e for e in cal.values()}
    assert by_title["Entraînement · Coach Test"]["location"] == "Gamart" and "colorId" not in by_title["Entraînement · Coach Test"]
    assert by_title["À confirmer · Entraînement · Coach Test"]["colorId"] == gcal.GREY
    # la séance est annulée: retirée de Google à la mise à jour suivante
    client.patch(f"/sessions/{s['id']}", json={"status": "annulee"})
    with TestSession() as db:
        assert gcal.sync_all(db) == 1
    assert [e["summary"] for e in cal.values()] == ["À confirmer · Entraînement · Coach Test"]
    # refus du droit d'agenda sur l'écran Google, état falsifié, annulation
    fake.granted = "openid email"
    assert TestClient(app).get(f"/google-calendar/callback?state={state}&code=abc", follow_redirects=False).headers["location"] == "/?gcal=droit#/planning"
    assert TestClient(app).get("/google-calendar/callback?state=faux&code=abc", follow_redirects=False).headers["location"] == "/?gcal=erreur#/planning"
    # accès retiré chez Google: la connexion est oubliée
    fake.granted = gcal.SCOPE
    assert TestClient(app).get(f"/google-calendar/callback?state={state}&code=abc", follow_redirects=False).headers["location"] == "/?gcal=ok#/planning"
    fake.revoked = True
    gcal._tokens.clear()
    with TestSession() as db:
        assert gcal.sync_all(db) == 0
    assert pc.get("/me/google-calendar").json()["connected"] is False
    # le coach aussi; déconnexion: agenda supprimé chez Google
    fake.revoked = False
    cstate = parse_qs(urlparse(client.post("/google-calendar/start").json()["url"]).query)["state"][0]
    TestClient(app).get(f"/google-calendar/callback?state={cstate}&code=abc", follow_redirects=False)
    n = len(fake.calendars)
    assert client.get("/google-calendar").json()["connected"] and client.delete("/google-calendar").json()["connected"] is False
    assert len(fake.calendars) == n - 1


def _link_signup(key, email, phone):
    r = TestClient(app).post("/auth/signup", json={"name": "Nour Lien", "phone": phone, "email": email, "password": "secret1",
                                                   "accept_terms": True, "coach_token": key, "category": "P250+"})
    assert r.status_code == 200, r.text
    return login_as(TestClient(app), r.json()["token"])


def test_affiliation_links_restrict_what_the_player_sees(client):
    """Lien d'un coach: le joueur ne voit que ce coach; lien d'un club: les coachs de ce club, et ce club seulement;
    sans lien: tous les coachs. Un autre lien ajoute un coach (après vérification « déjà associé »)."""
    client.post("/clubs", json={"name": "Club De Gammarth", "phone": "71 000 000"})
    client.post("/clubs", json={"name": "La Marsa", "phone": "71 000 001"})
    b = register("b@b.tn")
    b.post("/clubs", json={"name": "Gamart", "phone": "71 000 002"})  # même club, écrit autrement
    c = register("c@b.tn")
    c.post("/clubs", json={"name": "Carthage", "phone": "71 000 003"})
    confirm_clubs()
    names = lambda pc: sorted(x["name"] for x in pc.get("/me/coaches").json())  # noqa: E731
    from app.models import Coach
    from sqlalchemy import select
    with TestSession() as db:
        for x, n in zip(db.scalars(select(Coach).order_by(Coach.id)), ("Coach A", "Coach B", "Coach C")):
            x.name = n
        db.commit()
    a_key = client.get("/auth/coach-link").json()["path"].split("/")[-1]
    c_key = c.get("/auth/coach-link").json()["path"].split("/")[-1]
    # lien du coach A: A seulement
    pa = _link_signup(a_key, "na@x.tn", "20 111 001")
    assert names(pa) == ["Coach A"] and pa.get("/me").json()["access"]["restricted"] is True
    assert sorted(pa.get("/me/clubs").json()) == ["Club De Gammarth", "La Marsa"]
    with TestSession() as db:
        cid = db.scalar(select(Coach.id).where(Coach.email == "c@b.tn"))
    assert pa.get(f"/me/coaches/{cid}").status_code == 404
    # lien du club de Gammarth: A et B, et seulement Gammarth chez A
    info = TestClient(app).get("/auth/join/club:club-de-gammarth").json()
    assert info["kind"] == "club" and info["club_name"] == "Club De Gammarth" and info["coaches"] == ["Coach A", "Coach B"]
    pg = _link_signup("club:club-de-gammarth", "ng@x.tn", "20 111 002")
    assert names(pg) == ["Coach A", "Coach B"] and pg.get("/me/clubs").json() == ["Club De Gammarth"]
    # tous les coachs du club l'ont dans leur liste (ils peuvent l'inviter), sans séance avant
    assert "Nour Lien" in [x["name"] for x in client.get("/players").json()] and "Nour Lien" in [x["name"] for x in b.get("/players").json()]
    assert "Nour Lien" not in [x["name"] for x in c.get("/players").json()]
    # un coach qui entraîne ensuite à Gammarth le récupère aussi, et le joueur le voit (à Gammarth seulement)
    d = register("d@b.tn")
    d.post("/clubs", json={"name": "Club de Gammarth", "phone": "71 000 004"})
    assert d.get("/players").json() == []  # club pas encore confirmé par l'administrateur: rien
    d_club = d.get("/clubs").json()[0]
    assert d_club["status"] == "a_valider"
    import os
    os.environ["ADMIN_EMAILS"] = "a@b.tn"
    try:
        assert [r["coach_name"] for r in client.get("/admin/club-requests").json()] == ["Coach Test"]
        assert client.post(f"/admin/club-requests/{d_club['id']}/validate").json()["ok"]
    finally:
        os.environ.pop("ADMIN_EMAILS", None)
    assert [x["name"] for x in d.get("/players").json()] == ["Nour Lien"]
    assert len(pg.get("/me/coaches").json()) == 3 and pg.get("/me/clubs").json() == ["Club De Gammarth"]
    # un coach pas encore confirmé par l'administrateur ne récupère personne en se déclarant dans le club
    e = register("e@b.tn")
    with TestSession() as db:
        db.scalar(select(Coach).where(Coach.email == "e@b.tn")).signup_status = "a_valider"
        db.commit()
    e.post("/clubs", json={"name": "Gammarth", "phone": "71 000 005"})
    with TestSession() as db:
        from app.models import Player
        eid = db.scalar(select(Coach.id).where(Coach.email == "e@b.tn"))
        assert db.scalar(select(Player).where(Player.coach_id == eid)) is None
    assert len(pg.get("/me/coaches").json()) == 3  # E n'apparaît pas non plus pour le joueur
    assert [x["clubs"] for x in pg.get("/me/coaches").json()] == [["Club De Gammarth"]] * 3
    # sans lien: tous
    pub = TestClient(app).post("/auth/signup", json={"name": "Pub", "phone": "20 111 003", "email": "pub@x.tn", "password": "secret1", "accept_terms": True}).json()
    pub = login_as(TestClient(app), pub["token"])
    assert {"Coach A", "Coach B", "Coach C", "Coach Test"} <= set(names(pub)) and pub.get("/me").json()["access"] == {"restricted": False}
    # le joueur du coach A ouvre le lien du coach C: confirmation, puis A et C
    chk = pa.get(f"/auth/join/{c_key}/me").json()
    assert chk["already"] is False and chk["name"] == "Coach C"
    assert pa.post(f"/auth/join/{c_key}").json()["ok"] and names(pa) == ["Coach A", "Coach C"]
    assert "Nour Lien" in [x["name"] for x in c.get("/players").json()]  # dans la liste du coach C
    assert pa.get(f"/auth/join/{a_key}/me").json()["already"] is True
    # le joueur du club ouvre le lien du coach B (déjà dans le club): déjà associé, par le club
    b_key = b.get("/auth/coach-link").json()["path"].split("/")[-1]
    chk = pg.get(f"/auth/join/{b_key}/me").json()
    assert chk["already"] is True and "Club De Gammarth" in chk["message"]
    # un joueur public qui ouvre le lien de C reste public et devient son élève
    pub.post(f"/auth/join/{c_key}")
    assert {"Coach A", "Coach B", "Coach C", "Coach Test"} <= set(names(pub)) and "Pub" in [x["name"] for x in c.get("/players").json()]
    # réserver chez un coach qui n'est pas le sien: refusé
    open_week(c)
    r = pg.post("/me/book", json={"kind": "individuel", "start": _in(3, 9), "coach_id": cid})
    assert r.status_code == 403 and "ne fait pas partie de vos coachs" in r.json()["detail"]


def test_flyers_with_affiliation_qr_codes(client, monkeypatch):
    """Un flyer par coach (lien du coach) et par club (lien du club), et celui du lien public; liste pour l'admin."""
    monkeypatch.setenv("APP_URL", "https://padel-boost.net")
    monkeypatch.setenv("ADMIN_EMAILS", "a@b.tn")
    client.post("/clubs", json={"name": "Club De Gammarth", "phone": "71 000 000"})
    slug = client.get("/auth/coach-link").json()["path"].split("/")[-1]
    r = TestClient(app).get(f"/flyer/coach/{slug}")
    assert r.status_code == 200 and "Coach Test" in r.text and "<svg" in r.text and f"padel-boost.net/inscription/{slug}" in r.text
    r = TestClient(app).get("/flyer/club/club-de-gammarth")
    assert r.status_code == 200 and "Club De Gammarth" in r.text and "padel-boost.net/inscription/club/club-de-gammarth" in r.text
    assert TestClient(app).get("/flyer/club/inconnu").status_code == 404
    assert "padel-boost.net/inscription" in TestClient(app).get("/flyer/public").text
    lst = client.get("/flyer/list").json()
    assert lst["coaches"][0]["flyer"] == f"/api/flyer/coach/{slug}" and lst["clubs"][0]["name"] == "Club De Gammarth"
    assert TestClient(app).get("/flyer/list").status_code == 401


def test_coach_organises_a_match(client):
    """Match organisé: mêmes inscriptions qu'un americano (invités, lien), prix par joueur et terrain; payé sur place;
    la recette compte dans Finance, à part (« Match organisé »)."""
    p1, pc = player_client(client, name="Sami")
    p2 = mkplayer(client, name="Ali")
    start = _recent_past(3).isoformat()
    m = client.post("/americanos", json={"name": "", "kind": "match", "start": start, "courts": 1, "minutes": 90, "min_players": 4, "max_players": 4,
                                         "price_millimes": 25000, "court_cost_millimes": 60000, "player_ids": [p1["id"], p2["id"]],
                                         "guests": ["Karim", "Yassine"]}).json()
    assert m["kind"] == "match" and m["name"] == "Match" and m["money"]["players"] == 4 and m["money"]["net_millimes"] == 40000
    note = next(n for n in pc.get("/me/notifications").json()["items"] if "inscrit" in n["title"])
    assert note["title"] == "Vous êtes inscrit au match Match"
    e = m["entries"][0]["id"]
    m = client.post(f"/americanos/{m['id']}/entries/{e}/paid", json={"paid": True}).json()
    assert m["money"]["paid_players"] == 1 and m["money"]["paid_millimes"] == 25000 and m["entries"][0]["paid"] is True
    m2 = client.put(f"/americanos/{m['id']}", json={"name": "Match du soir", "start": start, "min_players": 4, "max_players": 4,
                                                   "price_millimes": 25000, "court_cost_millimes": 60000}).json()
    assert m2["kind"] == "match"  # modifié sans le type: reste un match
    # toujours 4 joueurs, 1 h 30; en parallèle de tout (séance au même moment, autre match)
    later = _in(5, 9)
    m3 = client.post("/americanos", json={"name": "Matchs du jeudi", "kind": "match", "start": later, "minutes": 180, "min_players": 8, "max_players": 12}).json()
    assert (m3["minutes"], m3["min_players"], m3["max_players"]) == (90, 4, 4)
    assert client.post("/americanos", json={"name": "Terrain 2", "kind": "match", "start": later}).status_code == 201
    assert client.post("/sessions", json={"start": later, "kind": "individuel", "player_ids": [p1["id"]]}).status_code == 201
    client.post(f"/americanos/{m3['id']}/cancel")
    f = client.get("/finance").json()
    assert f["matches"] == {"count": 1, "earned_millimes": 100000, "court_costs_millimes": 60000, "net_millimes": 40000, "unpaid_millimes": 75000}
    assert f["earned_millimes"] == 100000 and f["court_costs_millimes"] == 60000 and f["cashed_millimes"] == 25000


def test_ftt_tournaments_shown_to_players_only_at_their_level(client):
    """Joueur: seulement les tournois FTT qui ont un tableau à son niveau (ou juste au-dessus), de son genre ou mixte;
    tableaux pas encore lus ou tournoi sans tableaux P (championnat): montré. Coach: tous."""
    from app.services import ftt
    from datetime import date
    d = (date.today() + timedelta(days=10)).isoformat()
    items = [{"name": n, "club": "", "start": d, "end": d, "url": f"https://fttlp.com/tournoi/{s}", "slug": s}
             for n, s in (("P25 Kantaoui", "p25"), ("Spiga Cup", "spiga"), ("Dames seulement", "dames"), ("Championnat", "champ"), ("Inconnu", "x"))]
    with TestSession() as db:
        ftt._save(db, "ftt_tournaments", {"at": datetime.now(timezone.utc).isoformat(), "items": items, "ongoing": []})
        for slug, cats in (("p25", ["P25", "P25F", "P25 Mixte"]), ("spiga", ["P50", "P250", "P1000", "P100F", "P500 Mixte"]),
                           ("dames", ["P500F", "P1000F"]), ("champ", ["Seniors", "Dames", "U14 Garçons"])):
            ftt._save(db, ftt._key("ftt_c_", slug), {"at": datetime.now(timezone.utc).isoformat(), "items": cats})
        db.commit()
    _, pc = player_client(client, category="P500-", gender="M")
    got = {t["slug"]: t["tables"] for t in pc.get("/me/ftt").json()["next_tournaments"]}
    assert got == {"spiga": ["P1000", "P500 Mixte"], "champ": ["Seniors"], "x": []}
    _, pf = player_client(client, name="Lina", category="P500+", gender="F")
    assert {t["slug"] for t in pf.get("/me/ftt").json()["next_tournaments"]} == {"spiga", "dames", "champ", "x"}
    assert len(client.get("/coach/ftt").json()["next_tournaments"]) == 5
    assert ftt.tables_for(["P25", "P50"], "P1000+", "M") == [] and ftt.table("P100F") == (100, "F") and ftt.table("U12 Filles") is None


def test_dictation_hidden_without_transcription_service(client, monkeypatch):
    """Sans service de transcription joignable (la prod pour l'instant): la dictée est indisponible, pas de micro."""
    from app.routers import voice
    monkeypatch.setenv("WHISPER_URL", "http://127.0.0.1:9")
    voice._status.update(at=0.0, ok=True)
    assert client.get("/voice/status").json() == {"available": False}
    assert TestClient(app).get("/voice/status").status_code == 401


def test_presentation_videos_set_once_for_hatem_and_omar(client):
    """Vidéos sous-titrées posées au démarrage, une fois: sans remplacer une vidéo choisie par le coach lui-même."""
    from app.models import AppSetting, Coach
    from sqlalchemy import select
    with TestSession() as db:
        db.add(Coach(email="h@x.tn", password_hash="x", name="Hatem Zarrouk", video_url="/videos/hatem-zarrouk.mp4"))
        db.add(Coach(email="o@x.tn", password_hash="x", name="Omar Ben Mansour"))
        db.add(Coach(email="o2@x.tn", password_hash="x", name="Omar Mansour", video_url="https://youtu.be/abc"))
        for k in ("video_hatem_v2", "video_omar_v1"):
            if db.get(AppSetting, k):
                db.delete(db.get(AppSetting, k))
        db.commit()
    from app.main import seed_photos, seed_videos
    with TestSession() as db:
        for k in ("photo_hatem_v1", "photo_omar_v1"):
            if db.get(AppSetting, k):
                db.delete(db.get(AppSetting, k))
        db.scalar(select(Coach).where(Coach.email == "o2@x.tn")).photo = "data:image/png;base64,AAAA"
        db.commit()
        seed_videos(db)
        seed_videos(db)  # une seule fois
        seed_photos(db)
        v = {c.email: c.video_url for c in db.scalars(select(Coach))}
        photos = {c.email: (c.photo or "")[:23] for c in db.scalars(select(Coach))}
    assert photos["o@x.tn"] == "data:image/jpeg;base64," and photos["h@x.tn"] == "data:image/jpeg;base64,"
    assert photos["o2@x.tn"] == "data:image/png;base64,A"  # sa propre photo: gardée
    assert v["h@x.tn"] == "/videos/hatem-zarrouk-v2.mp4" and v["o@x.tn"] == "/videos/omar-ben-mansour.mp4"
    assert v["o2@x.tn"] == "https://youtu.be/abc"


def test_hatem_video_put_back_once_after_being_erased(client):
    """Vidéo effacée par les Réglages: remise une seule fois; retirée ensuite par le coach, elle reste retirée."""
    from app.main import seed_videos
    from app.models import AppSetting, Coach
    from sqlalchemy import select
    with TestSession() as db:
        for k in ("video_hatem_v2", "video_omar_v1"):
            if not db.get(AppSetting, k):
                db.add(AppSetting(key=k, value="1"))
        if db.get(AppSetting, "video_hatem_v3"):
            db.delete(db.get(AppSetting, "video_hatem_v3"))
        db.add(Coach(email="h3@x.tn", password_hash="x", name="Hatem Zarrouk", video_url=""))
        db.commit()
        seed_videos(db)
        c = db.scalar(select(Coach).where(Coach.email == "h3@x.tn"))
        assert c.video_url == "/videos/hatem-zarrouk-v2.mp4"
        c.video_url = ""
        db.commit()
        seed_videos(db)
        assert c.video_url == ""


def test_settings_without_video_keep_the_video(client):
    """Réglages enregistrés sans toucher à la vidéo (video_url absent ou null): elle reste en place."""
    st = client.get("/booking/settings").json()
    assert client.put("/booking/settings", json={**st, "video_url": "/videos/hatem-zarrouk-v2.mp4"}).status_code == 200
    out = client.put("/booking/settings", json={**st, "video_url": None, "bio": "Nouvelle bio"}).json()
    assert out["video_url"] == "/videos/hatem-zarrouk-v2.mp4" and out["bio"] == "Nouvelle bio"


def _dues(sid):
    from app.models import TrainingSession
    from app.services.finance import share
    with TestSession() as db:
        s = db.get(TrainingSession, sid)
        return [share(s, i) for i in range(len(s.attendances))]


def test_vip_change_reprices_booked_sessions_not_yet_played(client):
    """Séance réservée au prix standard (150), puis le joueur passe VIP (120): la séance pas encore jouée suit (Finance
    et réservation); retiré de la liste: retour au prix standard. Une séance déjà jouée ne change pas."""
    open_week(client)
    st = client.get("/booking/settings").json()
    client.put("/booking/settings", json={**st, "price_grid": {"individuel": {"60": 150000}, "duo": {"60": 90000}, "groupe": {"90": 60000}},
                                          "vip_price_grid": {"individuel": {"60": 120000}}})
    p, pc = player_client(client, name="Sami")
    slot = pc.get("/me/slots").json()[5]
    free_court(client, slot)
    assert pc.post("/me/book", json={"kind": "individuel", "start": slot}).json()["price_millimes"] == 150000
    sid = next(x["id"] for x in client.get("/sessions").json() if x["status"] == "prevue")
    assert _dues(sid) == [150000]
    client.put(f"/players/{p['id']}/vip", json={"vip": True})
    from app.models import Booking
    from sqlalchemy import select
    with TestSession() as db:
        assert db.scalar(select(Booking.price_millimes).where(Booking.session_id == sid)) == 120000
    assert _dues(sid) == [120000]
    client.put(f"/players/{p['id']}/vip", json={"vip": False})
    assert _dues(sid) == [150000]


def test_solo_session_becoming_duo_charges_the_duo_price(client):
    """Réservée seul (en acceptant aussi à deux), le coach ajoute un joueur: la séance passe à deux et chacun doit le
    prix « à deux » (90), plus le prix seul (150) — la Finance comme la réservation."""
    open_week(client)
    st = client.get("/booking/settings").json()
    client.put("/booking/settings", json={**st, "price_grid": {"individuel": {"60": 150000}, "duo": {"60": 90000}, "groupe": {"90": 60000}}})
    p, pc = player_client(client, name="Sami")
    q = mkplayer(client, name="Ali")
    slot = pc.get("/me/slots").json()[5]
    free_court(client, slot)
    assert pc.post("/me/book", json={"kind": "individuel", "kinds": ["individuel", "duo"], "start": slot}).status_code == 201
    sid = next(x["id"] for x in client.get("/sessions").json() if x["status"] == "prevue")
    assert _dues(sid) == [150000]
    assert client.post(f"/sessions/{sid}/players", json={"player_id": q["id"]}).status_code == 200
    s = next(x for x in client.get("/sessions").json() if x["id"] == sid)
    assert s["kind"] == "duo" and _dues(sid) == [90000, 90000]
    client.patch(f"/sessions/{sid}", json={"status": "effectuee"})
    dues = {x["player_id"]: x["due_millimes"] for x in next(x for x in client.get("/sessions").json() if x["id"] == sid)["payments"]}
    assert dues == {p["id"]: 90000, q["id"]: 90000}


def _price_grid(client):
    open_week(client)
    st = client.get("/booking/settings").json()
    client.put("/booking/settings", json={**st, "price_grid": {"individuel": {"60": 150000}, "duo": {"60": 90000, "90": 120000},
                                                                "groupe": {"60": 50000, "90": 60000}}})


def _kind_dues(client, sid):
    s = next(x for x in client.get("/sessions").json() if x["id"] == sid)
    return s["kind"], s["duration_min"], _dues(sid)


def test_every_format_change_changes_what_each_player_owes(client):
    """Tous les changements de formule (seul, à deux, en groupe, et durée) changent ce que doit chaque joueur:
    joueurs qui rejoignent depuis l'appli, et coach qui modifie la séance (réservation du joueur comprise)."""
    _price_grid(client)
    pcs = [player_client(client, name=n) for n in ("Sami", "Ali", "Bilel", "Chedi")]
    slot = pcs[0][1].get("/me/slots").json()[40]
    free_court(client, slot, minutes=120)
    pcs[0][1].post("/me/book", json={"kind": "duo", "kinds": ["duo", "groupe"], "start": slot})
    sid = next(x["id"] for x in client.get("/sessions").json() if x["status"] == "prevue")
    seen = [_kind_dues(client, sid)]
    for _, pc in pcs[1:]:
        assert pc.post("/me/book", json={"kind": "groupe", "kinds": ["duo", "groupe"], "start": slot, "session_id": sid}).status_code == 201
        seen.append(_kind_dues(client, sid))
    assert seen == [("duo", 60, [90000]), ("duo", 60, [90000] * 2), ("groupe", 60, [50000] * 3), ("groupe", 60, [50000] * 4)]
    # le coach change la formule et la durée: chacun doit le prix de la nouvelle formule, la réservation suit
    s = next(x for x in client.get("/sessions").json() if x["id"] == sid)
    ids = [p["id"] for p, _ in pcs]
    from app.models import Booking
    from sqlalchemy import select
    for kind, n, dur, each in (("individuel", 1, 60, 150000), ("groupe", 3, 90, 60000), ("duo", 2, 90, 120000), ("duo", 2, 60, 90000), ("groupe", 4, 60, 50000)):
        r = client.post(f"/sessions/{sid}/edit", json={"start": s["start"], "club_id": s.get("club_id"), "court": s.get("court") or "",
                                                       "player_ids": ids[:n], "kind": kind, "duration_min": dur})
        assert r.status_code == 200, r.text
        assert _kind_dues(client, sid) == (kind, dur, [each] * n)
        with TestSession() as db:
            assert db.scalar(select(Booking.price_millimes).where(Booking.session_id == sid, Booking.player_id == ids[0],
                                                                  Booking.status != "annulee")) == each


def test_ftt_draw_pdf_gives_first_opponent(client, monkeypatch):
    """Tableaux publiés seulement en PDF (liste des inscrits « indisponible »): le joueur est retrouvé par son nom,
    avec son tableau, son partenaire et son premier adversaire (exempt au 1er tour: celui du 2e tour)."""
    import json as _json
    from app.services import ftt
    from pathlib import Path
    pdf = (Path(__file__).parent / "fixtures" / "ftt_tableaux_p500.pdf").read_bytes()
    draws = ftt.parse_draw_pdf(pdf)
    assert [(d["category"], d["stage"], len(d["teams"])) for d in draws] == [("P500", "Qualifications", 32), ("P500", "Tableau final", 32)]
    q = draws[0]["teams"]
    assert q[0] == ["DAMAK Khalil", "ABDELMOULA Yosri"] and q[1] is None and q[20] == ["BEN SALAH Mhamed", "HADDAD Mehdi"]
    assert ftt.draw_opponent(q, 20) == {"round": 2, "team": ["BEN MANSOUR Omar", "ROSA VADILLO Marc"]}
    assert ftt.draw_opponent(q, 2) == {"round": 1, "team": ["KEBAILI Mounir", "KOTRANE Youssef"]}
    assert ftt.draw_opponent([["A a", "B b"], ["C c", "D d"], ["E e", "F f"], None], 2) == {"round": 2, "winner_of": [["A a", "B b"], ["C c", "D d"]]}
    calls = _fake_tournament(monkeypatch, {})
    pages = {"/tournoi/t38/tableaux": '<a data-action="https://fttlp.com/tournoi/t38/tableau/567">P500</a>'}
    real_fetch = ftt.fetch
    monkeypatch.setattr(ftt, "fetch", lambda path, params=None: pages.get(path) or real_fetch(path, params))
    monkeypatch.setattr(ftt, "ajax", lambda path: _json.dumps({"error": False, "tirage": '<a href="https://fttlp.com/uploads/files/T.pdf">PDF</a>'})
                        if "/tableau/" in path else _json.dumps({"error": False, "players": "<p>La liste des joueurs est indisponible.</p>"}))
    monkeypatch.setattr(ftt, "fetch_pdf", lambda url: pdf if url == "https://fttlp.com/uploads/files/T.pdf" else None)
    with TestSession() as db:
        m = ftt.next_match(db, None, ["Mehdi Haddad"])
    assert m["date"] is None and m["label"] == "P500 · Qualifications" and m["bye"] is True
    assert m["partner"] == "Mhamed Ben Salah" or "Ben Salah" in m["partner"]
    assert len(m["opponents"]) == 2 and any("Ben Mansour" in o or "BEN MANSOUR" in o.upper() for o in m["opponents"])


def test_freed_place_is_offered_to_players_of_that_level(client):
    """Un joueur quitte une séance à deux: les joueurs du coach de niveau compatible (avec compte, libres) reçoivent
    une proposition dans l'appli et un e-mail; un niveau trop éloigné, non. Le coach le sait; le premier accepte."""
    open_week(client)
    (a, ac), (b, bc) = player_client(client, name="Sami", category="P250+"), player_client(client, name="Ali", category="P250+")
    (c, cc), (d, dc) = player_client(client, name="Chedi", category="P250-"), player_client(client, name="Dali", category="P1000+")
    far = datetime.now(timezone.utc) + timedelta(days=4)
    slot = next(x for x in ac.get("/me/slots").json() if datetime.fromisoformat(x) > far)
    free_court(client, slot, minutes=120)
    assert ac.post("/me/book", json={"kind": "duo", "kinds": ["duo"], "start": slot}).status_code == 201
    sid = next(x["id"] for x in client.get("/sessions").json() if x["status"] == "prevue")
    assert bc.post("/me/book", json={"kind": "duo", "kinds": ["duo"], "start": slot, "session_id": sid}).status_code == 201
    bid = next(x["booking_id"] for x in bc.get("/me/sessions").json()["upcoming"])
    r = bc.post(f"/me/bookings/{bid}/cancel")
    assert r.status_code == 200, r.text
    props = cc.get("/me/proposals").json()
    assert [p["session_id"] for p in props] == [sid]
    assert any(n["title"] == "Une place s'est libérée pour vous" for n in cc.get("/me/notifications").json()["items"])
    assert dc.get("/me/proposals").json() == [] and bc.get("/me/proposals").json() == [] and ac.get("/me/proposals").json() == []
    assert cc.post(f"/me/proposals/{props[0]['id']}/accept").status_code == 200
    s = next(x for x in client.get("/sessions").json() if x["id"] == sid)
    assert sorted(s["player_ids"]) == sorted([a["id"], c["id"]])
