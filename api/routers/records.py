"""
Writes that used to go straight from the browser to the database, now checked
here: who may make them (role and agency, from the session, never the body)
and what they contain.

  POST  /records/agencies/{id}/review     approve | reject | request_changes | resubmit   (System Admin)
  PATCH /records/agencies/{id}/account     {"status": "ACTIVE"|"INACTIVE"}                 (System Admin)
  GET   /records/subscriptions             every agency's subscription state                (System Admin)
  GET   /records/agencies/{id}/payments    an agency's recorded subscription payments        (System Admin)
  POST  /records/agencies/{id}/payments    record a payment; moves the end date on by its months (System Admin)
  PATCH /records/staff/{id}/active         {"active": bool}       (Agency Admin, own agency, not self)
  POST  /records/drones                    register a drone       (Command Staff / Agency Admin, own agency)
  PATCH /records/drones/{id}               edit it                (same)
  DELETE /records/drones/{id}              remove it              (same)
  POST  /records/incidents                 record a verified incident (Command Staff, own agency)
  PATCH /records/incidents/{id}            change its priority or damage type, or close it (same)
"""
from __future__ import annotations

import logging
import re
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from routers.deps import require_operating, require_roles
from services.accounts import auth, subscription, validation
from services.system import supabase_db

logger = logging.getLogger("rescueeye.records")
router = APIRouter()

SYSTEM_ADMIN = Depends(require_roles("SYSTEM_ADMIN"))
AGENCY_ADMIN = Depends(require_roles("AGENCY_ADMIN"))
DRONE_MANAGER = Depends(require_roles("COMMAND_STAFF", "AGENCY_ADMIN"))
COMMAND = Depends(require_roles("COMMAND_STAFF"))


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


async def _run(coro):
    try:
        return await coro
    except supabase_db.DatabaseNotConfigured as exc:
        raise HTTPException(503, str(exc)) from exc
    except supabase_db.DatabaseError as exc:
        if "23505" in str(exc) or "duplicate key" in str(exc):
            raise HTTPException(409, "That value is already registered.") from exc
        raise HTTPException(502, "The database could not save this. Try again.") from exc


def _own_agency(user: auth.Principal) -> int:
    if not (user.agency_id or "").isdigit():
        raise HTTPException(403, "Demo accounts cannot change real records.")
    return int(user.agency_id)


# ── Agency registration review ───────────────────────────────────────────────

class ReviewRequest(BaseModel):
    action: str = Field(pattern=r"^(approve|reject|request_changes|resubmit)$")
    notes: str | None = Field(default=None, max_length=2000)


@router.post("/agencies/{agency_id}/review")
async def review_agency(agency_id: int, body: ReviewRequest, user: auth.Principal = SYSTEM_ADMIN) -> dict:
    rows = await _run(supabase_db.select("agency", id=agency_id))
    if not rows:
        raise HTTPException(404, "No such agency.")
    agency = rows[0]
    notes = (body.notes or "").strip() or None
    if body.action in ("reject", "request_changes") and not notes:
        raise HTTPException(422, "Say why, so the organization knows what to fix.")
    patch = {
        "approve": {"registrationStatus": "APPROVED", "accountStatus": "ACTIVE", "reviewNotes": None},
        "reject": {"registrationStatus": "REJECTED", "accountStatus": "INACTIVE", "reviewNotes": notes},
        "request_changes": {"registrationStatus": "PENDING", "accountStatus": "INACTIVE", "reviewNotes": notes},
        "resubmit": {"registrationStatus": "PENDING", "validatedBy": None, "validatedAt": None, "reviewNotes": None},
    }[body.action]
    if body.action != "resubmit":
        patch.update(validatedBy=user.db_id, validatedAt=_now())
    await _run(supabase_db.update("agency", agency_id, patch))
    subscription.forget(agency_id)
    if body.action == "approve" and not agency.get("subscriptionEndsAt"):
        await _start_trial(agency_id)
    # The registering admin can sign in only while the agency is approved.
    if body.action in ("approve", "reject") and agency.get("createdBy"):
        await _run(supabase_db.update("user", agency["createdBy"], {"active": body.action == "approve"}))
    return {"ok": True, "agencyId": agency_id, **{k: v for k, v in patch.items() if k != "validatedBy"}}


class AccountStatusRequest(BaseModel):
    status: str = Field(pattern=r"^(ACTIVE|INACTIVE)$")


@router.patch("/agencies/{agency_id}/account")
async def set_agency_account(agency_id: int, body: AccountStatusRequest, user: auth.Principal = SYSTEM_ADMIN) -> dict:
    rows = await _run(supabase_db.select("agency", id=agency_id))
    if not rows:
        raise HTTPException(404, "No such agency.")
    if body.status == "ACTIVE" and rows[0].get("registrationStatus") != "APPROVED":
        raise HTTPException(409, "Only an approved agency can be activated.")
    await _run(supabase_db.update("agency", agency_id, {"accountStatus": body.status}))
    # Its people are signed out (or let back in) on their next request, not in up to a minute.
    subscription.forget(agency_id)
    return {"ok": True, "agencyId": agency_id, "accountStatus": body.status}


# ── Subscriptions ────────────────────────────────────────────────────────────

async def _start_trial(agency_id: int) -> None:
    """A newly approved agency gets TRIAL_DAYS before its first payment is due."""
    now = datetime.now(timezone.utc)
    try:
        await supabase_db.update("agency", agency_id, {
            "subscriptionStartsAt": now.isoformat(),
            "subscriptionEndsAt": (now + timedelta(days=subscription.TRIAL_DAYS)).isoformat(),
        })
    except supabase_db.DatabaseError as exc:
        # Most likely migration 13 has not been run: approval itself still stands.
        logger.warning(f"[records] could not start agency {agency_id}'s trial (run migration 13?): {exc}")


@router.get("/subscriptions")
async def list_subscriptions(user: auth.Principal = SYSTEM_ADMIN) -> dict:
    """Every agency's subscription as the API enforces it, keyed by agency id."""
    rows = await _run(supabase_db.select("agency"))
    return {"items": {str(a["id"]): subscription.access_for(a).to_dict() for a in rows},
            "trialDays": subscription.TRIAL_DAYS}


@router.get("/agencies/{agency_id}/payments")
async def list_payments(agency_id: int, user: auth.Principal = SYSTEM_ADMIN) -> dict:
    try:
        rows = await supabase_db.select("subscription_payment", agencyId=agency_id, order="recordedAt.desc")
    except supabase_db.DatabaseNotConfigured as exc:
        raise HTTPException(503, str(exc)) from exc
    except supabase_db.DatabaseError as exc:
        raise HTTPException(503, "Payments cannot be shown until migration 13_agency_subscription.sql is run.") from exc
    return {"items": rows}


class PaymentCreate(BaseModel):
    amount: float = Field(ge=0, le=10_000_000)
    method: str = Field(pattern=r"^(" + "|".join(subscription.PAYMENT_METHODS) + r")$")
    reference: str | None = Field(default=None, max_length=120)
    months: int = Field(ge=1, le=36)
    notes: str | None = Field(default=None, max_length=1000)


@router.post("/agencies/{agency_id}/payments", status_code=201)
async def record_payment(agency_id: int, body: PaymentCreate, user: auth.Principal = SYSTEM_ADMIN) -> dict:
    """
    A payment made outside the app (bank transfer, GCash, cash...). It extends
    the subscription by `months` from its current end, or from today if that
    has passed, and lets a lapsed agency sign in again at once.
    """
    rows = await _run(supabase_db.select("agency", id=agency_id))
    if not rows:
        raise HTTPException(404, "No such agency.")
    agency = rows[0]
    if agency.get("registrationStatus") != "APPROVED":
        raise HTTPException(409, "Only an approved agency can have a subscription.")
    if "subscriptionEndsAt" not in agency:
        raise HTTPException(503, "Run migration 13_agency_subscription.sql in Supabase first.")
    reference = (body.reference or "").strip() or None
    if body.method != "CASH" and not reference:
        raise HTTPException(422, "Enter the payment's reference number, so it can be traced.")
    start, end = subscription.renewal_period(agency.get("subscriptionEndsAt"), body.months)
    payment = (await _run(supabase_db.insert("subscription_payment", {
        "agencyId": agency_id, "amount": round(body.amount, 2), "method": body.method,
        "reference": reference, "months": body.months,
        "periodStart": start.isoformat(), "periodEnd": end.isoformat(),
        "notes": (body.notes or "").strip() or None,
        "recordedBy": user.db_id, "recordedAt": _now(),
    })))[0]
    patch = {"subscriptionEndsAt": end.isoformat(), "subscriptionStatus": "ACTIVE"}
    if not agency.get("subscriptionStartsAt"):
        patch["subscriptionStartsAt"] = start.isoformat()
    try:
        updated = await supabase_db.update("agency", agency_id, patch)
    except (supabase_db.DatabaseError, supabase_db.DatabaseNotConfigured) as exc:
        # The payment would otherwise sit on record without having extended anything.
        try:
            await supabase_db.delete("subscription_payment", payment["id"])
        except supabase_db.DatabaseError as cleanup:
            logger.error(f"[records] payment {payment['id']} saved but agency {agency_id} not extended: {cleanup}")
        raise HTTPException(502, "The payment could not be saved. Try again.") from exc
    subscription.forget(agency_id)
    return {"payment": payment, "subscription": subscription.access_for(updated or {**agency, **patch}).to_dict()}


# ── Staff accounts ───────────────────────────────────────────────────────────

class StaffActiveRequest(BaseModel):
    active: bool


@router.patch("/staff/{user_id}/active")
async def set_staff_active(user_id: int, body: StaffActiveRequest, user: auth.Principal = AGENCY_ADMIN) -> dict:
    agency = _own_agency(user)
    if user.db_id == user_id:
        raise HTTPException(409, "You cannot deactivate your own account.")
    rows = await _run(supabase_db.select("user", id=user_id))
    if not rows or rows[0].get("agencyId") != agency:
        raise HTTPException(404, "No such staff member in your agency.")
    if rows[0].get("role") not in ("COMMAND_STAFF", "FIELD_RESPONDER"):
        raise HTTPException(403, "Only Command Staff and Field Responder accounts are managed here.")
    await _run(supabase_db.update("user", user_id, {"active": body.active}))
    return {"ok": True, "userId": user_id, "active": body.active}


# ── Drones ───────────────────────────────────────────────────────────────────

DRONE_TYPES = r"^(QUADCOPTER|FIXED_WING|HYBRID|OTHER)$"
OPERATIONAL = r"^(ACTIVE|INACTIVE|MAINTENANCE)$"


def _date(value: str | None, field: str) -> str | None:
    if value in (None, ""):
        return None
    try:
        parsed = date.fromisoformat(str(value)[:10])
    except ValueError:
        raise HTTPException(422, f"'{field}' must be a date (YYYY-MM-DD).")
    if parsed > date.today():
        raise HTTPException(422, f"'{field}' cannot be in the future.")
    return parsed.isoformat()


class DroneCreate(BaseModel):
    callsign: str = Field(min_length=1, max_length=60)
    manufacturer: str = Field(default="", max_length=80)
    model: str = Field(default="", max_length=80)
    droneType: str = Field(pattern=DRONE_TYPES)
    serialNumber: str = Field(min_length=3, max_length=60)
    registrationNumber: str | None = Field(default=None, max_length=60)
    operationalStatus: str = Field(default="ACTIVE", pattern=OPERATIONAL)
    dateAcquired: str
    lastInspectionDate: str | None = None
    notes: str | None = Field(default=None, max_length=1000)
    assignedOperatorId: int | None = None


class DroneUpdate(BaseModel):
    callsign: str | None = Field(default=None, min_length=1, max_length=60)
    manufacturer: str | None = Field(default=None, max_length=80)
    model: str | None = Field(default=None, max_length=80)
    droneType: str | None = Field(default=None, pattern=DRONE_TYPES)
    serialNumber: str | None = Field(default=None, min_length=3, max_length=60)
    registrationNumber: str | None = Field(default=None, max_length=60)
    operationalStatus: str | None = Field(default=None, pattern=OPERATIONAL)
    dateAcquired: str | None = None
    lastInspectionDate: str | None = None
    notes: str | None = Field(default=None, max_length=1000)
    assignedOperatorId: int | None = None
    status: str | None = Field(default=None, pattern=r"^(ACTIVE|IDLE|OFFLINE)$")
    lastFeedAt: str | None = Field(default=None, max_length=40)


async def _check_unique(serial: str | None, registration: str | None, except_id: int | None = None) -> None:
    if serial:
        hits = [r for r in await _run(supabase_db.select("drone", serialNumber=serial)) if r["id"] != except_id]
        if hits:
            raise HTTPException(409, "This serial number is already registered.")
    if registration:
        hits = [r for r in await _run(supabase_db.select("drone", registrationNumber=registration))
                if r["id"] != except_id]
        if hits:
            raise HTTPException(409, "This registration number is already in use.")


async def _check_operator(operator_id: int | None, agency: int) -> None:
    if operator_id is None:
        return
    rows = await _run(supabase_db.select("user", id=operator_id))
    if not rows or rows[0].get("agencyId") != agency:
        raise HTTPException(422, "The assigned operator must be someone in your agency.")


async def _own_drone(drone_id: int, agency: int) -> dict:
    rows = await _run(supabase_db.select("drone", id=drone_id))
    if not rows or rows[0].get("agencyId") != agency:
        raise HTTPException(404, "No such drone in your agency.")
    return rows[0]


@router.post("/drones", status_code=201)
async def create_drone(body: DroneCreate, user: auth.Principal = DRONE_MANAGER) -> dict:
    agency = _own_agency(user)
    await require_operating(user)
    serial = body.serialNumber.strip()
    registration = (body.registrationNumber or "").strip() or None
    if not re.fullmatch(r"[A-Za-z0-9-]+", serial):
        raise HTTPException(422, "Serial numbers use letters, digits and dashes only.")
    await _check_unique(serial, registration)
    await _check_operator(body.assignedOperatorId, agency)
    now = _now()
    rows = await _run(supabase_db.insert("drone", {
        "callsign": body.callsign.strip(), "manufacturer": body.manufacturer.strip(), "model": body.model.strip(),
        "droneType": body.droneType, "serialNumber": serial, "registrationNumber": registration,
        "operationalStatus": body.operationalStatus, "dateAcquired": _date(body.dateAcquired, "dateAcquired"),
        "lastInspectionDate": _date(body.lastInspectionDate, "lastInspectionDate"),
        "notes": (body.notes or "").strip() or None, "assignedOperatorId": body.assignedOperatorId,
        "status": "IDLE", "agencyId": agency, "addedBy": user.db_id, "createdAt": now, "updatedAt": now,
    }))
    return rows[0]


@router.patch("/drones/{drone_id}")
async def update_drone(drone_id: int, body: DroneUpdate, user: auth.Principal = DRONE_MANAGER) -> dict:
    agency = _own_agency(user)
    await _own_drone(drone_id, agency)
    patch = body.model_dump(exclude_unset=True)
    if "serialNumber" in patch or "registrationNumber" in patch:
        serial = (patch.get("serialNumber") or "").strip() or None
        registration = (patch.get("registrationNumber") or "").strip() or None
        if serial is not None and not re.fullmatch(r"[A-Za-z0-9-]+", serial):
            raise HTTPException(422, "Serial numbers use letters, digits and dashes only.")
        await _check_unique(serial, registration, except_id=drone_id)
        if "serialNumber" in patch:
            patch["serialNumber"] = serial
        if "registrationNumber" in patch:
            patch["registrationNumber"] = registration
    for f in ("dateAcquired", "lastInspectionDate"):
        if f in patch:
            patch[f] = _date(patch[f], f)
    if "assignedOperatorId" in patch:
        await _check_operator(patch["assignedOperatorId"], agency)
    patch["updatedAt"] = _now()
    return await _run(supabase_db.update("drone", drone_id, patch)) or {"id": drone_id, **patch}


@router.delete("/drones/{drone_id}")
async def delete_drone(drone_id: int, user: auth.Principal = DRONE_MANAGER) -> dict:
    agency = _own_agency(user)
    await _own_drone(drone_id, agency)
    await _run(supabase_db.delete("drone", drone_id))
    return {"ok": True, "removed": drone_id}


# ── Incidents ────────────────────────────────────────────────────────────────

class IncidentCreate(BaseModel):
    incidentType: str = Field(pattern=r"^(VICTIM_DETECTED|FLOOD|FIRE|STRUCTURAL|UNKNOWN)$")
    severity: str = Field(pattern=r"^(LOW|MEDIUM|HIGH|CRITICAL)$")
    lat: float
    lng: float
    description: str | None = Field(default=None, max_length=2000)


@router.post("/incidents", status_code=201)
async def create_incident(body: IncidentCreate, user: auth.Principal = COMMAND) -> dict:
    """A verified incident: only Command Staff confirming a detection create one."""
    agency = _own_agency(user)
    try:
        lat, lng = validation.lat_lng(body.lat, body.lng)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    now = _now()
    rows = await _run(supabase_db.insert("incident", {
        "agencyId": agency, "reportedBy": user.db_id, "incidentType": body.incidentType,
        "severity": body.severity, "status": "OPEN", "lat": lat, "lng": lng,
        "description": (body.description or "").strip() or None, "createdAt": now, "updatedAt": now,
    }))
    return rows[0]


class IncidentUpdate(BaseModel):
    severity: str | None = Field(default=None, pattern=r"^(LOW|MEDIUM|HIGH|CRITICAL)$")
    # Command Staff correcting what the damage classifier called it.
    incidentType: str | None = Field(default=None, pattern=r"^(FLOOD|FIRE|STRUCTURAL|UNKNOWN)$")
    status: str | None = Field(default=None, pattern=r"^RESOLVED$")      # closing it; nothing reopens one


@router.patch("/incidents/{incident_id}")
async def update_incident(incident_id: int, body: IncidentUpdate, user: auth.Principal = COMMAND) -> dict:
    """Re-prioritise an incident (from the map or its detail page), correct its damage type, or close it."""
    agency = _own_agency(user)
    rows = await _run(supabase_db.select("incident", id=incident_id))
    if not rows or rows[0].get("agencyId") != agency:
        raise HTTPException(404, "No such incident in your agency.")
    row = rows[0]
    patch: dict = {}
    if body.severity is not None:
        patch["severity"] = body.severity
    if body.incidentType is not None:
        if row.get("incidentType") == "VICTIM_DETECTED":
            raise HTTPException(422, "A casualty incident has no damage type to correct.")
        patch["incidentType"] = body.incidentType
    if body.status is not None:
        patch["status"] = body.status
    if not patch:
        raise HTTPException(422, "Nothing to change: send severity, incidentType and/or status.")
    if row.get("status") in ("RESOLVED", "CLOSED"):
        raise HTTPException(409, "This incident is closed.")
    patch["updatedAt"] = _now()
    updated = await _run(supabase_db.update("incident", incident_id, patch))
    from services.system import live_hub
    await live_hub.broadcast({"type": "incident_updated", "incidentId": str(incident_id),
                              **{k: v for k, v in patch.items() if k != "updatedAt"}}, str(agency))
    return updated or {**row, **patch}
