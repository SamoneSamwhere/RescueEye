"""
Sign-in, password hashing and the session token.

The browser used to sign in by downloading the user's row - password hash
included - and comparing hashes itself, with row-level security off. Anyone
with the public anon key could read every account. Now:

  - Passwords are checked here, server side, and stored as bcrypt. Accounts
    still on the old unsalted SHA-256 hash are upgraded to bcrypt the first
    time they sign in, so nobody has to reset a password.
  - A successful sign-in returns one signed session token (HS256 JWT). The web
    app sends it to this API (Authorization: Bearer ...) and to Supabase, which
    verifies the same signature and applies row-level security from its claims
    (see supabase/migrations/07_security_rls.sql).

The token is signed with SUPABASE_JWT_SECRET (Supabase dashboard > Project
Settings > JWT Keys > Legacy JWT secret), which is what lets Supabase accept
it. Without that secret the API falls back to AUTH_SECRET: sign-in and API
protection still work, but the token cannot be sent to the database, so
database access stays on the anon key until the secret is configured.

DEMO_MODE=true additionally lets the built-in demo accounts (ids like
"usr-command-staff-1", no database row) get a token, for presentations. Leave
it off in production.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import os
import secrets
import time
from dataclasses import dataclass

import bcrypt
import jwt

logger = logging.getLogger("rescueeye.auth")

ROLES = ("SYSTEM_ADMIN", "AGENCY_ADMIN", "COMMAND_STAFF", "FIELD_RESPONDER")
TOKEN_TTL_S = int(os.getenv("AUTH_TOKEN_TTL_HOURS", "12")) * 3600
MIN_PASSWORD_LENGTH = 8

_supabase_secret = os.getenv("SUPABASE_JWT_SECRET", "").strip()
_fallback_secret = os.getenv("AUTH_SECRET", "").strip()
if not _supabase_secret and not _fallback_secret:
    # Tokens from a random per-process secret stop working when the API
    # restarts (everyone signs in again) - acceptable for development, and
    # loud so it is not mistaken for a production setup.
    _fallback_secret = secrets.token_urlsafe(48)
    logger.warning("[auth] neither SUPABASE_JWT_SECRET nor AUTH_SECRET is set - sessions end when the API restarts")
_secret = _supabase_secret or _fallback_secret

# The token is a valid Supabase session only when signed with its secret.
DATABASE_TOKENS = bool(_supabase_secret)


def demo_mode() -> bool:
    return os.getenv("DEMO_MODE", "false").strip().lower() == "true"


# ── Passwords ────────────────────────────────────────────────────────────────

def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=12)).decode("ascii")


def _is_legacy_hash(stored: str) -> bool:
    return len(stored) == 64 and all(c in "0123456789abcdef" for c in stored.lower())


def verify_password(password: str, stored: str | None) -> tuple[bool, bool]:
    """(matches, needs_rehash). needs_rehash is True for a correct password still on the legacy SHA-256 hash."""
    if not stored:
        return False, False
    if _is_legacy_hash(stored):
        legacy = hashlib.sha256(password.encode("utf-8")).hexdigest()
        ok = hmac.compare_digest(legacy, stored.lower())
        return ok, ok
    try:
        return bcrypt.checkpw(password.encode("utf-8"), stored.encode("ascii")), False
    except ValueError:
        return False, False


def password_problem(password: str, email: str | None = None) -> str | None:
    """
    Why a new password is not acceptable, or None. Mirrors src/lib/password.ts:
    at least MIN_PASSWORD_LENGTH characters, with a letter and a number, and
    not the account's own email address.
    """
    if len(password) < MIN_PASSWORD_LENGTH:
        return f"Password must be at least {MIN_PASSWORD_LENGTH} characters."
    if not any(c.isalpha() for c in password) or not any(c.isdigit() for c in password):
        return "Password must contain at least one letter and one number."
    if email and password.strip().lower() == email.strip().lower():
        return "Password cannot be the same as the email address."
    return None


# ── Session tokens ───────────────────────────────────────────────────────────

@dataclass(frozen=True)
class Principal:
    """Who is making a request, as the verified token states it."""
    user_id: str
    role: str
    agency_id: str | None
    demo: bool = False

    @property
    def db_id(self) -> int | None:
        """The numeric database id, or None for a demo account."""
        return int(self.user_id) if self.user_id.isdigit() else None


def issue_token(user_id: str, role: str, agency_id: str | None, *, demo: bool = False) -> str:
    now = int(time.time())
    claims = {
        "sub": str(user_id),
        # Supabase/PostgREST switches to this Postgres role for the request.
        "role": "authenticated",
        "aud": "authenticated",
        "iat": now,
        "exp": now + TOKEN_TTL_S,
        "app_role": role,
        "agency_id": int(agency_id) if agency_id and str(agency_id).isdigit() else None,
        "demo_agency_id": None if agency_id and str(agency_id).isdigit() else agency_id,
        "demo": demo,
    }
    return jwt.encode(claims, _secret, algorithm="HS256")


class InvalidToken(Exception):
    pass


# A new organization uploads its verification documents right after sign-up,
# before anyone can sign in (the admin account stays inactive until approval).
# This pass allows that and nothing else: its own audience, so read_token and
# the database both refuse it as a session, and a short life.
DOCUMENT_UPLOAD_AUDIENCE = "agency-documents"
DOCUMENT_UPLOAD_TTL_S = int(os.getenv("DOCUMENT_UPLOAD_TTL_S", "3600"))


def issue_document_upload_token(agency_id: int | str) -> str:
    now = int(time.time())
    return jwt.encode({"aud": DOCUMENT_UPLOAD_AUDIENCE, "agency": str(agency_id), "iat": now,
                       "exp": now + DOCUMENT_UPLOAD_TTL_S}, _secret, algorithm="HS256")


def read_document_upload_token(token: str) -> str:
    """The agency id a document-upload pass is for; InvalidToken otherwise."""
    try:
        claims = jwt.decode(token, _secret, algorithms=["HS256"], audience=DOCUMENT_UPLOAD_AUDIENCE)
    except jwt.ExpiredSignatureError as exc:
        raise InvalidToken("The document upload window has closed. Contact support to send your documents.") from exc
    except jwt.PyJWTError as exc:
        raise InvalidToken("Invalid upload pass.") from exc
    agency = str(claims.get("agency") or "")
    if not agency.isdigit():
        raise InvalidToken("Invalid upload pass.")
    return agency


def read_token(token: str) -> Principal:
    try:
        claims = jwt.decode(token, _secret, algorithms=["HS256"], audience="authenticated")
    except jwt.ExpiredSignatureError as exc:
        raise InvalidToken("Your session has expired. Sign in again.") from exc
    except jwt.PyJWTError as exc:
        raise InvalidToken("Invalid session. Sign in again.") from exc
    role = claims.get("app_role")
    if role not in ROLES or not claims.get("sub"):
        raise InvalidToken("Invalid session. Sign in again.")
    demo = bool(claims.get("demo"))
    if demo and not demo_mode():
        raise InvalidToken("Demo accounts are disabled on this server.")
    agency = claims.get("agency_id")
    agency_id = str(agency) if agency is not None else claims.get("demo_agency_id")
    return Principal(user_id=str(claims["sub"]), role=role, agency_id=agency_id, demo=demo)
