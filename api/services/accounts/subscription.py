"""
Agency subscriptions: one plan, paid outside the app, recorded by a System Admin.

An agency's subscription is a single end date (agency."subscriptionEndsAt",
supabase/migrations/13_agency_subscription.sql). Each payment the System Admin
records extends it by whole months, from the end date if the agency is still
paid up, or from today if it has lapsed (so lapsed time is never paid for).

What an agency can do follows from that date:

  ACTIVE     more than WARN_DAYS left                 everything
  EXPIRING   WARN_DAYS or fewer left                  everything; a warning is shown
  GRACE      ended, for up to GRACE_DAYS              sign in and work, but no new drone,
                                                      drone stream or staff account
  EXPIRED    ended more than GRACE_DAYS ago           no sign-in
  NO_END     no end date (migration 13 not run yet)   everything

A System Admin deactivating the agency (accountStatus INACTIVE) blocks sign-in
whatever the subscription says. Nothing is ever deleted either way.

The API checks this on sign-in and on every request (routers/deps.py), cached
for CACHE_S per agency, so ending or deactivating an agency signs its people
out within a minute rather than when their 12-hour token runs out.
"""
from __future__ import annotations

import calendar
import math
import logging
import os
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from services.system import supabase_db

logger = logging.getLogger(__name__)

WARN_DAYS = int(os.getenv("SUBSCRIPTION_WARN_DAYS", "7"))
GRACE_DAYS = int(os.getenv("SUBSCRIPTION_GRACE_DAYS", "7"))
# Days a newly approved agency can use RescueEye before its first payment.
TRIAL_DAYS = int(os.getenv("SUBSCRIPTION_TRIAL_DAYS", "30"))
CACHE_S = float(os.getenv("SUBSCRIPTION_CACHE_S", "60"))
# A database hiccup must not lock rescuers out mid-operation: remembered this
# long, then asked again.
FAIL_OPEN_CACHE_S = 15.0

PAYMENT_METHODS = ("BANK_TRANSFER", "GCASH", "CASH", "CHECK", "OTHER")


@dataclass(frozen=True)
class Access:
    phase: str                 # ACTIVE | EXPIRING | GRACE | EXPIRED | NO_END | DEACTIVATED
    ends_at: str | None        # ISO 8601, UTC
    days_left: int | None      # whole days until the end date; negative once it has passed
    grace_ends_at: str | None
    can_sign_in: bool
    can_operate: bool          # add drones, start drone streams, add staff
    message: str | None        # what to tell the agency, if anything

    def to_dict(self) -> dict:
        return {
            "phase": self.phase,
            "endsAt": self.ends_at,
            "daysLeft": self.days_left,
            "graceEndsAt": self.grace_ends_at,
            "canSignIn": self.can_sign_in,
            "canOperate": self.can_operate,
            "message": self.message,
            "warnDays": WARN_DAYS,
            "graceDays": GRACE_DAYS,
        }


def _parse(value) -> datetime | None:
    if not value:
        return None
    if isinstance(value, datetime):
        dt = value
    else:
        try:
            dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        except ValueError:
            logger.warning(f"[subscription] unreadable end date {value!r}; treating as none")
            return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _iso(dt: datetime | None) -> str | None:
    return dt.astimezone(timezone.utc).isoformat() if dt else None


def _day(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%B %d, %Y").replace(" 0", " ")


def _days_until(when: datetime, now: datetime) -> int:
    """Whole days until `when`, counting a part day as one; zero or negative once it has passed."""
    return math.ceil((when - now).total_seconds() / 86400)


def _days_word(n: int) -> str:
    return f"{n} day{'' if n == 1 else 's'}"


def access_for(agency: dict, now: datetime | None = None) -> Access:
    """What an agency row's account and subscription allow at `now`."""
    now = now or datetime.now(timezone.utc)
    ends = _parse(agency.get("subscriptionEndsAt"))
    grace_ends = ends + timedelta(days=GRACE_DAYS) if ends else None
    days_left = _days_until(ends, now) if ends else None

    if agency.get("accountStatus") == "INACTIVE":
        return Access("DEACTIVATED", _iso(ends), days_left, _iso(grace_ends), False, False,
                      "Your agency's account has been deactivated. Contact the RescueEye administrator.")
    if ends is None:
        return Access("NO_END", None, None, None, True, True, None)
    if now < ends - timedelta(days=WARN_DAYS):
        return Access("ACTIVE", _iso(ends), days_left, _iso(grace_ends), True, True, None)
    if now < ends:
        left = _days_until(ends, now)
        return Access("EXPIRING", _iso(ends), days_left, _iso(grace_ends), True, True,
                      f"Your agency's RescueEye subscription ends in {_days_word(left)} ({_day(ends)}). "
                      "Ask your Agency Admin to renew it with the RescueEye administrator.")
    if now < grace_ends:
        left = _days_until(grace_ends, now)
        return Access("GRACE", _iso(ends), days_left, _iso(grace_ends), True, False,
                      f"Your agency's RescueEye subscription ended on {_day(ends)}. You can still sign in "
                      f"and work on current records for {_days_word(left)}, but you cannot add drones, "
                      "connect drone streams or add staff until it is renewed.")
    return Access("EXPIRED", _iso(ends), days_left, _iso(grace_ends), False, False,
                  f"Your agency's RescueEye subscription ended on {_day(ends)}. "
                  "Contact the RescueEye administrator to renew it. Your records are kept.")


def add_months(start: datetime, months: int) -> datetime:
    """`start` plus whole calendar months, keeping the day where the month allows (Jan 31 + 1 = Feb 28/29)."""
    month_index = start.month - 1 + months
    year = start.year + month_index // 12
    month = month_index % 12 + 1
    day = min(start.day, calendar.monthrange(year, month)[1])
    return start.replace(year=year, month=month, day=day)


def renewal_period(current_end, months: int, now: datetime | None = None) -> tuple[datetime, datetime]:
    """
    The period a payment of `months` covers: on from the current end date while
    it is still in the future, otherwise from now.
    """
    now = now or datetime.now(timezone.utc)
    end = _parse(current_end)
    start = end if end and end > now else now
    return start, add_months(start, months)


# ── Per-agency cache for the per-request check ───────────────────────────────

_cache: dict[int, tuple[float, Access]] = {}


def forget(agency_id: int | str | None = None) -> None:
    """Drop the cached answer for one agency (after a payment or status change), or all of them."""
    if agency_id is None:
        _cache.clear()
    else:
        try:
            _cache.pop(int(agency_id), None)
        except (TypeError, ValueError):
            pass


_ALLOW_ALL = Access("NO_END", None, None, None, True, True, None)


async def agency_access(agency_id: int | str, *, fresh: bool = False) -> Access:
    """
    The agency's current Access, from the database at most every CACHE_S.
    If the database cannot be reached the agency is let through (and asked
    again shortly): an outage must not lock rescuers out.
    """
    key = int(agency_id)
    hit = _cache.get(key)
    if hit and not fresh and hit[0] > time.monotonic():
        return hit[1]
    try:
        rows = await supabase_db.select("agency", id=key)
    except (supabase_db.DatabaseError, supabase_db.DatabaseNotConfigured) as exc:
        logger.warning(f"[subscription] could not check agency {key}; letting it through: {exc}")
        _cache[key] = (time.monotonic() + FAIL_OPEN_CACHE_S, _ALLOW_ALL)
        return _ALLOW_ALL
    if not rows:
        access = Access("DEACTIVATED", None, None, None, False, False,
                        "Your agency no longer exists in RescueEye. Contact the RescueEye administrator.")
    else:
        access = access_for(rows[0])
    _cache[key] = (time.monotonic() + CACHE_S, access)
    return access


def applies_to(role: str | None, agency_id: str | None, demo: bool = False) -> bool:
    """Only real agency accounts have a subscription; System Admins and demo sessions do not."""
    return not demo and role != "SYSTEM_ADMIN" and bool(agency_id) and str(agency_id).isdigit()
