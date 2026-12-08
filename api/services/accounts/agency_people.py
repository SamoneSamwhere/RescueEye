"""
Who belongs to an agency, for checks that a request only touches its own people.

Real agencies (numeric ids) are read from the database. Demo agencies have no
database rows, so the check is skipped for them (None).
"""
from __future__ import annotations

from services.system import supabase_db


async def responder_ids(agency_id: str | None) -> set[str] | None:
    """The agency's Field Responder user ids, or None when it is a demo agency."""
    if not agency_id or not str(agency_id).isdigit():
        return None
    rows = await supabase_db.select("user", agencyId=int(agency_id))
    return {str(r["id"]) for r in rows if r.get("role") == "FIELD_RESPONDER"}
