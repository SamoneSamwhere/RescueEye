"""
/teams - standing response teams (services/response/team_store.py).

Teams form on their own from where responders are (refresh_auto), every time
positions come in and every time the teams are read. A commander can still
form one by hand.

  GET    /teams                         the agency's active teams
  GET    /teams/mine                    a responder's team, or a commander's own
  POST   /teams                         form (or re-form) the caller's team
  POST   /teams/{id}/replace            swap one member for another
  POST   /teams/{id}/members            add backup members
  DELETE /teams/{id}                    disband the caller's team

Every change is pushed over the live socket, so other consoles and the
responders' phones see it at once.
"""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends, HTTPException

from routers.deps import current_user, require_roles
from services.accounts import agency_people, auth, validation
from services.response import mission_store, responder_registry, team_store
from services.system import live_hub, supabase_db

router = APIRouter()
COMMANDER = require_roles("COMMAND_STAFF")
ACTIVE_MISSION = {"PENDING", "ACCEPTED", "EN_ROUTE", "ON_SITE"}


def _agency(user: auth.Principal) -> str:
    if not user.agency_id:
        raise HTTPException(403, "Teams belong to an agency.")
    return str(user.agency_id)


async def _changed(team: dict) -> dict:
    await live_hub.broadcast({"type": "team", "team": team}, team["agencyId"])
    return team


async def refresh_auto(agency_id: str | None) -> None:
    """Re-groups the agency's responders by position and pushes any team that changed."""
    if not agency_id:
        return
    await mission_store.load_agency(agency_id)
    busy = {str(m.get("responderUserId")) for m in mission_store.all_missions(agency_id)
            if m.get("status") in ACTIVE_MISSION}
    positions = {p.responder_id: (p.lat, p.lng, p.name) for p in responder_registry.active(agency_id)}
    for team in team_store.auto_group(agency_id, positions, busy):
        await _changed(team)


@router.get("")
async def list_teams(user: auth.Principal = Depends(current_user)):
    await refresh_auto(_agency(user))
    return {"teams": team_store.active_teams(_agency(user))}


@router.get("/mine")
async def my_team(user: auth.Principal = Depends(current_user)):
    agency = _agency(user)
    await refresh_auto(agency)
    team = (team_store.team_of_commander(agency, user.user_id) if user.role == "COMMAND_STAFF"
            else team_store.team_of_member(agency, user.user_id))
    return {"team": team}


def _member_ids(members) -> list[str]:
    if members is None:
        return []
    if not isinstance(members, list) or len(members) > 50:
        raise HTTPException(422, "'members' must be a list of at most 50 responders.")
    return [str(m.get("id") if isinstance(m, dict) else m).strip() for m in members]


async def _check_people(user: auth.Principal, ids: list[str]) -> None:
    """Every member must be one of the caller's agency's Field Responders."""
    try:
        own = await agency_people.responder_ids(user.agency_id)
    except (supabase_db.DatabaseError, supabase_db.DatabaseNotConfigured) as exc:
        raise HTTPException(503, f"Could not check the agency's responders: {exc}") from exc
    if own is None:
        return
    foreign = [i for i in ids if i and i not in own]
    if foreign:
        raise HTTPException(422, "Only your own agency's Field Responders can join a team.")


def _check_centre(centre):
    if centre is None:
        return None
    if not isinstance(centre, dict):
        raise HTTPException(422, "'centre' must be {lat, lng, label}.")
    try:
        lat, lng = validation.lat_lng(centre.get("lat"), centre.get("lng"))
    except ValueError as exc:
        raise HTTPException(422, f"centre: {exc}") from exc
    return {"lat": lat, "lng": lng, "label": str(centre.get("label") or "")[:120]}


@router.post("", status_code=201)
async def form_team(payload: dict = Body(...), user: auth.Principal = Depends(COMMANDER)):
    """Body: {"members": [{id, name}], "size": 3, "centre": {lat, lng, label}, "commanderName"}."""
    members = payload.get("members")
    await _check_people(user, _member_ids(members))
    centre = _check_centre(payload.get("centre"))
    try:
        team = team_store.form(_agency(user), user.user_id, str(payload.get("commanderName") or "")[:120],
                               members, size=payload.get("size"), centre=centre)
    except team_store.TeamConflict as exc:
        raise HTTPException(409, {"message": str(exc), "taken": exc.taken})
    except (ValueError, TypeError) as exc:
        raise HTTPException(422, str(exc))
    return await _changed(team)


def _guarded(fn, *args):
    try:
        return fn(*args)
    except team_store.TeamNotFound:
        raise HTTPException(404, "No such active team.")
    except PermissionError as exc:
        raise HTTPException(403, str(exc))
    except team_store.TeamConflict as exc:
        raise HTTPException(409, {"message": str(exc), "taken": exc.taken})


@router.post("/{team_id}/replace")
async def replace_member(team_id: str, payload: dict = Body(...), user: auth.Principal = Depends(COMMANDER)):
    """Body: {"oldId": "...", "new": {id, name}} - "new" may be null to just remove."""
    new = payload.get("new")
    if new is not None:
        await _check_people(user, _member_ids([new]))
    team = _guarded(team_store.replace_member, _agency(user), team_id, user.user_id,
                    str(payload.get("oldId") or ""), payload.get("new"))
    return await _changed(team)


@router.post("/{team_id}/members")
async def add_members(team_id: str, payload: dict = Body(...), user: auth.Principal = Depends(COMMANDER)):
    await _check_people(user, _member_ids(payload.get("members")))
    team = _guarded(team_store.add_members, _agency(user), team_id, user.user_id, payload.get("members"))
    return await _changed(team)


@router.delete("/{team_id}")
async def disband_team(team_id: str, user: auth.Principal = Depends(COMMANDER)):
    team = _guarded(team_store.disband, _agency(user), team_id, user.user_id)
    return await _changed(team)
