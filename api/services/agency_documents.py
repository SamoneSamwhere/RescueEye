"""
Verification documents an organization submits with its registration
(business registration, admin ID, LGU endorsement...), which a System Admin
reviews before approving the agency.

Stored on the API's disk, one folder per agency, with an index.json listing
them: api/data/agency_documents/<agency id>/ (git-ignored - these are
personal and official papers). Each file is checked by its contents, not its
name: only real PDF, PNG and JPEG files are kept, at most MAX_DOCUMENT_BYTES.
"""
from __future__ import annotations

import json
import re
import threading
import uuid
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import BinaryIO

ROOT = Path(__file__).resolve().parent.parent / "data" / "agency_documents"
MAX_DOCUMENT_BYTES = 10 * 1024 * 1024        # matches the registration form
MAX_DOCUMENTS = 10

# The registration form's documents (src/components/landing/registration/types.ts).
DOCUMENT_LABELS = {
    "adminId": "Government-issued ID of the Agency Admin",
    "officeOrder": "Office order or appointment of the Agency Admin",
    "registration": "Certificate of registration",
    "lguEndorsement": "LGU endorsement",
    "accreditation": "Accreditation",
    "proofOfAddress": "Proof of address",
    "otherSupporting": "Other supporting document",
}

_lock = threading.Lock()


class InvalidDocument(ValueError):
    pass


class DocumentNotFound(LookupError):
    pass


@dataclass
class StoredDocument:
    id: str                 # the form's document id, e.g. "registration"
    label: str
    fileName: str           # as the applicant named it
    fileType: str           # "pdf" | "image"
    contentType: str
    size: int
    uploadedAt: str
    stored: str             # file name on disk


def _kind(head: bytes) -> tuple[str, str, str]:
    """(fileType, contentType, extension) from a file's first bytes, or InvalidDocument."""
    if head.startswith(b"%PDF-"):
        return "pdf", "application/pdf", ".pdf"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image", "image/png", ".png"
    if head.startswith(b"\xff\xd8\xff"):
        return "image", "image/jpeg", ".jpg"
    raise InvalidDocument("Use a PDF, PNG, or JPG file.")


def _folder(agency_id: str) -> Path:
    if not str(agency_id).isdigit():
        raise InvalidDocument("Unknown agency.")
    return ROOT / str(agency_id)


def _read_index(folder: Path) -> list[dict]:
    try:
        return json.loads((folder / "index.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []


def save(agency_id: str, doc_id: str, original_name: str, fileobj: BinaryIO) -> StoredDocument:
    """Stores one document, replacing an earlier upload of the same document."""
    if doc_id not in DOCUMENT_LABELS:
        raise InvalidDocument("Unknown document type.")
    data = fileobj.read(MAX_DOCUMENT_BYTES + 1)
    if len(data) > MAX_DOCUMENT_BYTES:
        raise InvalidDocument(f"Too large - max {MAX_DOCUMENT_BYTES // (1024 * 1024)} MB.")
    if not data:
        raise InvalidDocument("The file is empty.")
    file_type, content_type, ext = _kind(data[:16])

    folder = _folder(agency_id)
    with _lock:
        folder.mkdir(parents=True, exist_ok=True)
        index = [d for d in _read_index(folder) if d.get("id") != doc_id]
        if len(index) >= MAX_DOCUMENTS:
            raise InvalidDocument("Too many documents for one registration.")
        for old in _read_index(folder):
            if old.get("id") == doc_id:
                (folder / old["stored"]).unlink(missing_ok=True)
        stored = f"{doc_id}-{uuid.uuid4().hex[:8]}{ext}"
        (folder / stored).write_bytes(data)
        safe_name = re.sub(r"[^\w.\- ()]", "_", Path(original_name or "document").name)[:120] or "document"
        doc = StoredDocument(id=doc_id, label=DOCUMENT_LABELS[doc_id], fileName=safe_name, fileType=file_type,
                             contentType=content_type, size=len(data),
                             uploadedAt=datetime.now(timezone.utc).isoformat(), stored=stored)
        index.append(asdict(doc))
        (folder / "index.json").write_text(json.dumps(index, indent=1), encoding="utf-8")
    return doc


def list_documents(agency_id: str) -> list[StoredDocument]:
    folder = _folder(agency_id)
    with _lock:
        return [StoredDocument(**d) for d in _read_index(folder)]


def file_for(agency_id: str, doc_id: str) -> tuple[Path, StoredDocument]:
    for doc in list_documents(agency_id):
        if doc.id == doc_id:
            path = _folder(agency_id) / doc.stored
            if path.is_file():
                return path, doc
    raise DocumentNotFound(doc_id)
