"""Documents of a lesson day (WP62): a teacher uploads them in the day and the class's students read them in Cortex. The bytes go from the
browser straight into Cortex's store (as a recording does, WP64); this only opens the upload and lists what arrived."""
import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from cortex_leads.auth.perms import Perm
from cortex_leads.config import get_settings
from cortex_leads.connectors.drive_store import DriveError
from cortex_leads.connectors.object_store import StoreError, get_store
from cortex_leads.console.auth import Session
from cortex_leads.console.lessons import (
    DRIVE_REFUSALS,
    UPLOAD_REFUSALS,
    check_origin,
    open_upload,
    store_refusal,
    take_upload,
)
from cortex_leads.console.scope import need_class
from cortex_leads.console.trail import audit
from cortex_leads.core.ids import uuid7
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.lessons import materials as mat
from cortex_leads.lessons.uploads import UploadRefused, clean_name

router = APIRouter()
log = logging.getLogger(__name__)
NO_DAY = HTTPException(404, {"code": "NOT_FOUND", "message": "Không có buổi học này"})
NO_MATERIAL = HTTPException(404, {"code": "NOT_FOUND", "message": "Không có tài liệu này"})


def _drive_error(e: DriveError, table: dict[str, tuple[int, str]]) -> HTTPException:
    status, message = table.get(e.code, (502, "Google không trả lời, hãy thử lại"))
    return HTTPException(status, {"code": f"DRIVE_{e.code}", "message": message})


async def _day_of(s: Any, session_id: UUID) -> tuple[m.ClassSession, m.Class]:
    day = await s.get(m.ClassSession, session_id)
    if day is None:
        raise NO_DAY
    return day, await s.get(m.Class, day.class_id)


def _open_class(cls: m.Class) -> None:
    if not cls.active:
        raise HTTPException(409, {"code": "CLASS_OFF", "message": "Lớp đã tắt nên chưa tải tài liệu lên được"})


class NewMaterial(BaseModel):
    name: str = Field(min_length=1, max_length=400)
    size: int = Field(ge=0)


@router.post("/sessions/{session_id}/materials/upload", status_code=201)
async def start_material(session_id: UUID, body: NewMaterial, request: Request, sess: Session = need_class(Perm.LESSONS_UPLOAD)) -> dict[str, Any]:
    """Opens an upload of one document into Cortex's store: the browser sends it in parts, straight there, through the URLs given here."""
    check_origin(request)
    settings = get_settings()
    try:
        suffix = mat.suffix_of(clean_name(body.name))
    except UploadRefused:
        raise HTTPException(415, {"code": "BAD_TYPE", "message": "Chỉ nhận PDF, Word, PowerPoint, Excel, ảnh, âm thanh, mp4 hoặc txt"}) from None
    if body.size == 0:
        raise HTTPException(422, {"code": "EMPTY", "message": "Tệp rỗng"})
    if body.size > settings.MATERIAL_MAX_MB * 1024 * 1024:
        raise HTTPException(413, {"code": "TOO_LARGE", "message": f"Tệp vượt giới hạn {settings.MATERIAL_MAX_MB} MB"})
    label, tid = clean_name(body.name), sess.caller.tenant_id
    async with tenant_session(tid) as s:
        _, cls = await _day_of(s, session_id)
        _open_class(cls)
        if (await s.execute(select(func.count()).select_from(m.ClassMaterial).where(m.ClassMaterial.session_id == session_id))).scalar_one() >= mat.PER_DAY:
            raise HTTPException(409, {"code": "DAY_FULL", "message": f"Mỗi buổi học có tối đa {mat.PER_DAY} tài liệu"})
        if (await s.execute(select(func.count()).select_from(m.AuditEvent).where(
                m.AuditEvent.action == "material.upload_started", m.AuditEvent.actor == sess.actor,
                m.AuditEvent.at > datetime.now(UTC) - timedelta(days=1)))).scalar_one() >= settings.MATERIAL_PER_USER_DAY:
            raise HTTPException(429, {"code": "TOO_MANY", "message": "Hôm nay đã tải lên quá nhiều tài liệu, thử lại vào ngày mai"})
        s.expunge(cls)
    return await open_upload(sess, kind="material", cls=cls, session_id=session_id, name=label, size=body.size,
                             content_type=mat.TYPES[suffix][1].split(";")[0], language=None)


class Arrived(BaseModel):
    upload_id: UUID  # the ticket `/materials/upload` gave


@router.post("/sessions/{session_id}/materials", status_code=201)
async def add_material(session_id: UUID, body: Arrived, sess: Session = need_class(Perm.LESSONS_UPLOAD)) -> dict[str, Any]:
    """The browser finished sending a document: its parts are checked and put together, and it is listed at once. A Word, PowerPoint or Excel
    file waits in the queue for the worker to make its PDF; until then (or if that fails) it is only downloaded."""
    row, _ = await take_upload(sess, body.upload_id, "material")
    if row.session_id != session_id:
        raise HTTPException(404, {"code": "NOT_IN_CLASS", "message": "Tệp không được tải lên cho buổi học này"})
    tid = sess.caller.tenant_id
    async with tenant_session(tid) as s:
        day, cls = await _day_of(s, session_id)
        up = await s.get(m.MediaUpload, row.id, with_for_update=True)
        new = (await s.execute(insert(m.ClassMaterial).values(
            id=uuid7(), tenant_id=tid, class_id=cls.id, session_id=session_id, file_id=row.object_key, object_key=row.object_key, name=row.name,
            size=row.size, created_by=sess.actor, created_at=datetime.now(UTC), status="queued" if mat.needs_pdf(row.name) else "done")
            .on_conflict_do_nothing().returning(m.ClassMaterial.id))).scalar()
        if up.done_at is None:
            up.done_at = datetime.now(UTC)
        if new is not None:
            await audit(sess, s, "config", "material.added", f"Thêm tài liệu {row.name} vào buổi {day.title}", obj=("class", str(cls.id), cls.name))
        x = (await s.execute(select(m.ClassMaterial).where(m.ClassMaterial.class_id == cls.id, m.ClassMaterial.file_id == row.object_key))).scalar_one()
        return mat.material_row(x)


async def _material(s: Any, session_id: UUID, material_id: UUID) -> tuple[m.ClassMaterial, m.Class]:
    """The day is in the address and it is what the person was let into, so a document of another day is not there."""
    x = await s.get(m.ClassMaterial, material_id)
    if x is None or x.session_id != session_id:
        raise NO_MATERIAL
    return x, await s.get(m.Class, x.class_id)


@router.get("/sessions/{session_id}/materials/{material_id}/file", response_model=None)
async def material_file(session_id: UUID, material_id: UUID, request: Request, download: bool = False,
                        sess: Session = need_class(Perm.LESSONS_READ)) -> StreamingResponse:
    async with tenant_session(sess.caller.tenant_id) as s:
        x, cls = await _material(s, session_id, material_id)
    try:
        return await mat.serve(x, cls, request.headers.get("range"), download)
    except StoreError as e:
        raise store_refusal(e) from None
    except DriveError as e:
        raise _drive_error(e, DRIVE_REFUSALS) from None


@router.delete("/sessions/{session_id}/materials/{material_id}")
async def delete_material(session_id: UUID, material_id: UUID, sess: Session = need_class(Perm.LESSONS_UPLOAD)) -> dict[str, Any]:
    """Out of Cortex's store; an older document in the teacher's Drive goes to its bin, where it can still be restored."""
    async with tenant_session(sess.caller.tenant_id) as s:
        x, cls = await _material(s, session_id, material_id)
        if x.status == "working":
            raise HTTPException(409, {"code": "BUSY", "message": "Tài liệu đang được chuyển sang PDF, thử lại sau ít phút"})
        try:
            if x.object_key:
                for key in filter(None, (x.preview_key, x.object_key)):
                    await get_store().delete(key)
            else:
                drive = mat.drive_of(cls)
                for fid in filter(None, (x.preview_file_id, x.file_id)):
                    await drive.trash_file(fid)
        except StoreError as e:
            raise store_refusal(e) from None
        except DriveError as e:
            raise _drive_error(e, UPLOAD_REFUSALS) from None
        await s.delete(x)
        await audit(sess, s, "config", "material.deleted", f"Xoá tài liệu {x.name} của lớp {cls.name}", obj=("class", str(cls.id), cls.name))
    return {"deleted": str(material_id)}
