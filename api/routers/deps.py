"""
Request authentication shared by the routers.

Every endpoint except sign-in, sign-up and /health requires a session token
(services/accounts/auth.py). It normally arrives as `Authorization: Bearer <token>`.
Media the browser loads by URL - an <img> of the MJPEG feed, a <video>
source, a snapshot - cannot carry a header, so `?token=` is accepted too.
"""
from __future__ import annotations

from typing import Iterable

from fastapi import Depends, HTTPException, Request, WebSocket

from services.accounts import auth, subscription


def _token_from(headers, query_params) -> str | None:
    header = headers.get("authorization", "")
    if header.lower().startswith("bearer "):
        return header[7:].strip() or None
    return query_params.get("token") or None


async def agency_block(user: auth.Principal) -> str | None:
    """Why this user's agency may no longer use RescueEye, or None if it may."""
    if not subscription.applies_to(user.role, user.agency_id, user.demo):
        return None
    access = await subscription.agency_access(user.agency_id)
    return None if access.can_sign_in else access.message


async def current_user(request: Request) -> auth.Principal:
    token = _token_from(request.headers, request.query_params)
    if not token:
        raise HTTPException(401, "Sign in to use RescueEye.")
    try:
        user = auth.read_token(token)
    except auth.InvalidToken as exc:
        raise HTTPException(401, str(exc)) from exc
    # 401, not 403: the session is over, and the web app signs out on 401.
    blocked = await agency_block(user)
    if blocked:
        raise HTTPException(401, blocked)
    return user


async def websocket_user(ws: WebSocket) -> auth.Principal | None:
    """The principal for a WebSocket handshake, or None if its token is missing or invalid, or its agency is blocked."""
    token = _token_from(ws.headers, ws.query_params)
    if not token:
        return None
    try:
        user = auth.read_token(token)
    except auth.InvalidToken:
        return None
    return None if await agency_block(user) else user


async def require_operating(user: auth.Principal) -> None:
    """
    For adding drones, starting drone streams and adding staff: refused while
    the agency's subscription is in its grace period (it can still sign in).
    """
    if not subscription.applies_to(user.role, user.agency_id, user.demo):
        return
    access = await subscription.agency_access(user.agency_id)
    if not access.can_operate:
        raise HTTPException(402, access.message or "Your agency's subscription does not allow this.")


def require_roles(*roles: str):
    """A dependency that also checks the caller's role."""
    allowed: Iterable[str] = roles

    def check(user: auth.Principal = Depends(current_user)) -> auth.Principal:
        if user.role not in allowed:
            raise HTTPException(403, "Your role is not allowed to do this.")
        return user

    return check


# Router-level guard: `app.include_router(..., dependencies=[SIGNED_IN])`.
SIGNED_IN = Depends(current_user)


async def signed_in_or_device(request: Request) -> auth.Principal | None:
    """
    For endpoints a drone bridge pushes to (POST /drone/telemetry): a script on
    the aircraft's ground station has no user session, so it sends
    `X-Device-Key: <DRONE_INGEST_KEY>` instead. A signed-in user also passes.
    """
    import hmac
    import os

    key = os.getenv("DRONE_INGEST_KEY", "").strip()
    sent = request.headers.get("x-device-key", "")
    if key and sent and hmac.compare_digest(key, sent):
        return None
    return await current_user(request)
