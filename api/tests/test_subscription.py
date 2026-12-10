"""
Agency subscriptions (services/accounts/subscription.py).

What must hold: an agency warned in its last WARN_DAYS keeps working; in its
GRACE_DAYS after the end date it can sign in but not add drones, drone streams
or staff; after that, and whenever it is deactivated, nobody from it signs in
and existing sessions end on their next request. A recorded payment extends
from the end date while paid up, from today once lapsed, and lets the agency
straight back in. System Admins and demo sessions are never affected.
"""
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from routers import auth as auth_router, records
from routers.deps import SIGNED_IN
from services.accounts import auth, subscription
from services.system import supabase_db

pytestmark = pytest.mark.real_subscription

NOW = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)
PASSWORD = "password123"


def _agency(days_from_now: float | None, **extra) -> dict:
    ends = None if days_from_now is None else (datetime.now(timezone.utc) + timedelta(days=days_from_now)).isoformat()
    return {"id": 13, "name": "Mandaue SAR", "registrationStatus": "APPROVED", "accountStatus": "ACTIVE",
            "subscriptionStartsAt": None, "subscriptionEndsAt": ends, **extra}


# ── The rules themselves ─────────────────────────────────────────────────────

class TestPhases:
    def at(self, days: float, **extra) -> subscription.Access:
        return subscription.access_for(
            {"accountStatus": "ACTIVE", "subscriptionEndsAt": (NOW + timedelta(days=days)).isoformat(), **extra}, NOW)

    def test_paid_up(self):
        a = self.at(30)
        assert (a.phase, a.can_sign_in, a.can_operate, a.message) == ("ACTIVE", True, True, None)

    def test_warned_in_last_week(self):
        a = self.at(3)
        assert (a.phase, a.can_sign_in, a.can_operate) == ("EXPIRING", True, True)
        assert "3 days" in a.message and "December 13, 2026" in a.message

    def test_part_day_counts_as_one(self):
        assert "1 day " in self.at(0.25).message

    def test_grace_signs_in_but_cannot_operate(self):
        a = self.at(-2)
        assert (a.phase, a.can_sign_in, a.can_operate) == ("GRACE", True, False)
        assert "5 days" in a.message

    def test_blocked_after_grace(self):
        a = self.at(-subscription.GRACE_DAYS - 0.01)
        assert (a.phase, a.can_sign_in, a.can_operate) == ("EXPIRED", False, False)
        assert "records are kept" in a.message

    def test_deactivated_beats_paid_up(self):
        a = self.at(300, accountStatus="INACTIVE")
        assert (a.phase, a.can_sign_in) == ("DEACTIVATED", False)

    def test_no_end_date_is_let_through(self):
        # Migration 13 not run yet: nothing is enforced rather than everyone locked out.
        a = subscription.access_for({"accountStatus": "ACTIVE"}, NOW)
        assert (a.phase, a.can_sign_in, a.can_operate) == ("NO_END", True, True)


class TestRenewal:
    def test_month_end_clamps(self):
        assert subscription.add_months(datetime(2027, 1, 31, tzinfo=timezone.utc), 1).day == 28
        assert subscription.add_months(datetime(2026, 11, 15, tzinfo=timezone.utc), 14) == \
            datetime(2028, 1, 15, tzinfo=timezone.utc)

    def test_extends_from_end_while_paid_up(self):
        end = NOW + timedelta(days=10)
        start, new_end = subscription.renewal_period(end.isoformat(), 1, NOW)
        assert start == end and new_end == datetime(2027, 1, 20, 12, tzinfo=timezone.utc)

    def test_starts_today_once_lapsed(self):
        start, new_end = subscription.renewal_period((NOW - timedelta(days=40)).isoformat(), 12, NOW)
        assert start == NOW and new_end == datetime(2027, 12, 10, 12, tzinfo=timezone.utc)


# ── Enforced through the API ─────────────────────────────────────────────────

def _app() -> FastAPI:
    app = FastAPI()
    app.include_router(auth_router.router, prefix="/auth")
    app.include_router(records.router, prefix="/records", dependencies=[SIGNED_IN])
    return app


@pytest.fixture
def db(monkeypatch):
    """In-memory `user`, `agency`, `drone` and `subscription_payment` tables behind supabase_db."""
    rows = {
        "user": [{"id": 28, "email": "cs@agency.org", "passwordHash": auth.hash_password(PASSWORD),
                  "firstName": "Cy", "lastName": "Staff", "role": "AGENCY_ADMIN", "agencyId": 13, "active": True},
                 {"id": 1, "email": "root@rescueeye.ph", "passwordHash": auth.hash_password(PASSWORD),
                  "firstName": "Sys", "lastName": "Admin", "role": "SYSTEM_ADMIN", "agencyId": None, "active": True}],
        "agency": [_agency(30)],
        "drone": [],
        "subscription_payment": [],
    }

    async def select_raw(table, params):
        if "email" in params:
            wanted = params["email"].removeprefix("ilike.").replace("\\", "").lower()
            return [r for r in rows[table] if r["email"].lower() == wanted]
        return list(rows[table])

    async def select(table, **filters):
        filters = {k: v for k, v in filters.items() if k not in ("order", "limit")}
        return [dict(r) for r in rows[table] if all(r.get(k) == v for k, v in filters.items())]

    async def update(table, row_id, patch):
        for r in rows[table]:
            if r["id"] == row_id:
                r.update(patch)
                return dict(r)
        return None

    async def insert(table, row):
        row = {"id": len(rows[table]) + 100, **row}
        rows[table].append(row)
        return [dict(row)]

    for name, fn in (("select_raw", select_raw), ("select", select), ("update", update), ("insert", insert)):
        monkeypatch.setattr(supabase_db, name, fn)
    return rows


def _login(client, email="cs@agency.org"):
    return client.post("/auth/login", json={"email": email, "password": PASSWORD})


def _as(user_id: str, role: str, agency: str | None = "13") -> dict:
    return {"Authorization": f"Bearer {auth.issue_token(user_id, role, agency)}"}


ADMIN = _as("28", "AGENCY_ADMIN")
SYSADMIN = _as("1", "SYSTEM_ADMIN", None)
DRONE = {"callsign": "Eagle 1", "manufacturer": "DJI", "model": "Neo", "droneType": "QUADCOPTER",
         "serialNumber": "NEO-1", "dateAcquired": "2026-01-05"}


class TestSignIn:
    def test_paid_up_signs_in_with_state(self, db):
        res = _login(TestClient(_app()))
        assert res.status_code == 200
        assert res.json()["subscription"]["phase"] == "ACTIVE"

    def test_expired_cannot_sign_in(self, db):
        db["agency"][0] = _agency(-30)
        res = _login(TestClient(_app()))
        assert res.status_code == 403 and "ended on" in res.json()["detail"]

    def test_deactivated_cannot_sign_in(self, db):
        db["agency"][0]["accountStatus"] = "INACTIVE"
        res = _login(TestClient(_app()))
        assert res.status_code == 403 and "deactivated" in res.json()["detail"]

    def test_grace_signs_in(self, db):
        db["agency"][0] = _agency(-1)
        res = _login(TestClient(_app()))
        assert res.status_code == 200 and res.json()["subscription"]["phase"] == "GRACE"

    def test_system_admin_unaffected(self, db):
        db["agency"][0] = _agency(-300)
        assert _login(TestClient(_app()), "root@rescueeye.ph").status_code == 200


class TestEveryRequest:
    def test_open_session_ends_once_blocked(self, db):
        client = TestClient(_app())
        assert client.get("/auth/subscription", headers=ADMIN).status_code == 200
        db["agency"][0]["accountStatus"] = "INACTIVE"
        # The System Admin's change drops the cached answer at once.
        subscription.forget(13)
        res = client.get("/auth/me", headers=ADMIN)
        assert res.status_code == 401 and "deactivated" in res.json()["detail"]

    def test_deactivating_through_api_signs_out_at_once(self, db):
        client = TestClient(_app())
        assert client.get("/auth/me", headers=ADMIN).status_code == 200   # now cached as active
        assert client.patch("/records/agencies/13/account", json={"status": "INACTIVE"},
                            headers=SYSADMIN).status_code == 200
        assert client.get("/auth/me", headers=ADMIN).status_code == 401

    def test_demo_sessions_unaffected(self, db):
        db["agency"][0]["accountStatus"] = "INACTIVE"
        assert TestClient(_app()).get("/auth/me", headers=_as("usr-1", "COMMAND_STAFF", "agency-1")).status_code == 200

    def test_database_down_lets_agency_through(self, db, monkeypatch):
        async def down(table, **filters):
            raise supabase_db.DatabaseError("unreachable")
        monkeypatch.setattr(supabase_db, "select", down)
        assert TestClient(_app()).get("/auth/me", headers=ADMIN).status_code == 200


class TestGracePeriod:
    def test_cannot_add_drone_or_staff(self, db):
        db["agency"][0] = _agency(-2)
        client = TestClient(_app())
        res = client.post("/records/drones", json=DRONE, headers=ADMIN)
        assert res.status_code == 402 and "cannot add drones" in res.json()["detail"]
        staff = {"firstName": "A", "lastName": "B", "email": "new@agency.org", "phone": "09171234567",
                 "password": "LongEnough#1", "role": "COMMAND_STAFF"}
        assert client.post("/auth/users", json=staff, headers=ADMIN).status_code == 402

    def test_still_works_when_warned(self, db):
        db["agency"][0] = _agency(2)
        res = TestClient(_app()).post("/records/drones", json=DRONE, headers=ADMIN)
        assert res.status_code == 201


class TestPayments:
    PAY = {"amount": 1500, "method": "GCASH", "reference": "GC-123", "months": 1}

    def test_only_system_admin_records(self, db):
        res = TestClient(_app()).post("/records/agencies/13/payments", json=self.PAY, headers=ADMIN)
        assert res.status_code == 403

    def test_reference_required_except_cash(self, db):
        client = TestClient(_app())
        res = client.post("/records/agencies/13/payments", json={**self.PAY, "reference": " "}, headers=SYSADMIN)
        assert res.status_code == 422
        res = client.post("/records/agencies/13/payments",
                          json={**self.PAY, "method": "CASH", "reference": None}, headers=SYSADMIN)
        assert res.status_code == 201

    def test_payment_lets_lapsed_agency_back_in(self, db):
        db["agency"][0] = _agency(-30)
        client = TestClient(_app())
        assert _login(client).status_code == 403
        res = client.post("/records/agencies/13/payments", json={**self.PAY, "months": 3}, headers=SYSADMIN)
        assert res.status_code == 201
        body = res.json()
        assert body["subscription"]["phase"] == "ACTIVE"
        assert db["subscription_payment"][0]["recordedBy"] == 1
        # Lapsed: the three months start today, not from the old end date.
        ends = datetime.fromisoformat(db["agency"][0]["subscriptionEndsAt"])
        assert 88 <= (ends - datetime.now(timezone.utc)).days <= 92
        assert _login(client).status_code == 200

    def test_listed_for_system_admin(self, db):
        client = TestClient(_app())
        client.post("/records/agencies/13/payments", json=self.PAY, headers=SYSADMIN)
        assert len(client.get("/records/agencies/13/payments", headers=SYSADMIN).json()["items"]) == 1
        states = client.get("/records/subscriptions", headers=SYSADMIN).json()["items"]
        assert states["13"]["phase"] == "ACTIVE"

    def test_approval_starts_trial(self, db):
        db["agency"][0] = {**_agency(None), "registrationStatus": "PENDING", "accountStatus": "INACTIVE",
                           "createdBy": 28}
        res = TestClient(_app()).post("/records/agencies/13/review", json={"action": "approve"}, headers=SYSADMIN)
        assert res.status_code == 200
        ends = datetime.fromisoformat(db["agency"][0]["subscriptionEndsAt"])
        assert (ends - datetime.now(timezone.utc)).days == subscription.TRIAL_DAYS - 1
