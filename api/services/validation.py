"""
Server-side checks for what people type into forms.

The web app checks these too, but a request can come from anywhere, so the
API repeats them. The phone rules mirror src/lib/phone.ts exactly, and store
the same standard format the web app shows:

  mobile         0917 123 4567     11 digits, 09XX + 7
  Metro Manila   (02) 8123 4567    02 + 8-digit subscriber
  provincial     (032) 234 5678    0 + 2-digit area code + 7 digits

Personal numbers must be mobile - a responder is paged by SMS. An
organization's office line may be a landline.
"""
from __future__ import annotations

import re

_ALLOWED_PHONE = re.compile(r"^\+?[\d\s().-]+$")
# Deliberately simple, like the web form's: one @, something on each side, a
# dot in the domain, no spaces. Whether the address works is for the mail
# server to say; this only catches typing mistakes.
_EMAIL = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def ph_phone(raw: str, *, mobile_only: bool) -> str:
    """The number in standard format, or ValueError with a message for the person typing it."""
    hint = ("Use a PH mobile number, e.g. 0917 123 4567." if mobile_only
            else "Use a PH mobile (0917 123 4567) or landline ((032) 234 5678) number.")
    text = (raw or "").strip()
    if not text:
        raise ValueError("Enter a contact number.")
    if not _ALLOWED_PHONE.match(text):
        raise ValueError(f"Contact number can only contain digits. {hint}")
    digits = re.sub(r"\D", "", text)
    if text.startswith("+") or digits.startswith("63"):
        if not digits.startswith("63"):
            raise ValueError(f"Only Philippine (+63) numbers are accepted. {hint}")
        digits = "0" + digits[2:]
    if re.fullmatch(r"09\d{9}", digits):
        return f"{digits[:4]} {digits[4:7]} {digits[7:]}"
    if not mobile_only:
        if re.fullmatch(r"02\d{8}", digits):
            return f"(02) {digits[2:6]} {digits[6:]}"
        if re.fullmatch(r"0[3-8]\d{8}", digits):
            return f"({digits[:3]}) {digits[3:6]} {digits[6:]}"
    if mobile_only and re.match(r"0[2-8]", digits):
        raise ValueError(f"A mobile number is required here, not a landline. {hint}")
    raise ValueError(f"That is not a valid Philippine number. {hint}")


def email(raw: str) -> str:
    """The address trimmed, or ValueError if it cannot be an email address."""
    text = (raw or "").strip()
    if not _EMAIL.match(text) or len(text) > 254:
        raise ValueError("Enter a valid email address.")
    return text


def lat_lng(lat, lng) -> tuple[float, float]:
    """Finite coordinates within range, or ValueError."""
    import math

    try:
        la, ln = float(lat), float(lng)
    except (TypeError, ValueError):
        raise ValueError("'lat' and 'lng' must be numbers.")
    if not (math.isfinite(la) and math.isfinite(ln) and -90 <= la <= 90 and -180 <= ln <= 180):
        raise ValueError("'lat'/'lng' out of range.")
    return la, ln
