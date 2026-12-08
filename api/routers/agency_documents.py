"""
/agencies/{id}/documents - an organization's registration documents.

  POST /agencies/{id}/documents                 upload one (multipart: docId, file)
  GET  /agencies/{id}/documents                 list them
  GET  /agencies/{id}/documents/{docId}/file    open one

Uploading is allowed with the one-hour pass POST /auth/register returns (the
new admin cannot sign in until the agency is approved), or by that agency's
own signed-in Agency Admin, e.g. to send a corrected document. Reading is for
System Admins, who review registrations, and the agency's own admin.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse

from routers.deps import _token_from, current_user
from services.accounts import agency_documents as docs
from services.accounts import auth

router = APIRouter()


def _uploader_agency(request: Request) -> str:
    """The agency this request may upload documents for."""
    token = _token_from(request.headers, request.query_params)
    if not token:
        raise HTTPException(401, "Sign in, or use the upload pass from your registration.")
    try:
        return auth.read_document_upload_token(token)
    except auth.InvalidToken as pass_error:
        try:
            user = auth.read_token(token)
        except auth.InvalidToken:
            raise HTTPException(401, str(pass_error)) from pass_error
    if user.role != "AGENCY_ADMIN" or not (user.agency_id or "").isdigit():
        raise HTTPException(403, "Only the agency's own admin can send its documents.")
    return user.agency_id


def _check_reader(agency_id: str, user: auth.Principal) -> None:
    if user.role == "SYSTEM_ADMIN":
        return
    if user.role == "AGENCY_ADMIN" and user.agency_id == str(agency_id):
        return
    raise HTTPException(403, "Only System Admins and the agency's own admin can see these documents.")


def _public(doc: docs.StoredDocument) -> dict:
    return {"id": doc.id, "label": doc.label, "fileName": doc.fileName, "fileType": doc.fileType,
            "size": doc.size, "uploadedAt": doc.uploadedAt}


@router.post("/{agency_id}/documents", status_code=201)
async def upload_document(agency_id: str, request: Request, docId: str = Form(...), file: UploadFile = File(...)):
    if _uploader_agency(request) != agency_id:
        raise HTTPException(403, "This upload pass is for another organization.")
    try:
        doc = docs.save(agency_id, docId, file.filename or "", file.file)
    except docs.InvalidDocument as exc:
        raise HTTPException(422, str(exc)) from exc
    return _public(doc)


@router.get("/{agency_id}/documents")
async def list_documents(agency_id: str, user: auth.Principal = Depends(current_user)):
    _check_reader(agency_id, user)
    try:
        items = docs.list_documents(agency_id)
    except docs.InvalidDocument as exc:
        raise HTTPException(404, str(exc)) from exc
    return {"items": [_public(d) for d in items]}


@router.get("/{agency_id}/documents/{doc_id}/file")
async def open_document(agency_id: str, doc_id: str, user: auth.Principal = Depends(current_user)):
    _check_reader(agency_id, user)
    try:
        path, doc = docs.file_for(agency_id, doc_id)
    except (docs.DocumentNotFound, docs.InvalidDocument):
        raise HTTPException(404, "No such document.")
    return FileResponse(path, media_type=doc.contentType, headers={
        "Content-Disposition": f'inline; filename="{doc.fileName}"',
        # Served as exactly what it was checked to be, and never cached by a shared proxy.
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
    })
