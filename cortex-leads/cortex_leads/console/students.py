"""Học sinh trong Nhân viên & quyền (WP60): the owner adds a student by name and Gmail and gives them classes, before the student is in any
Classroom course. The student then signs in to the student page with Google under that address (verified by Google); the account takes
their Google id then, and a class where the Classroom roster has the same id is merged into one row (`student.auth._claim`).

A student is a `student_login` (one per business) and one `student` row per class. A row given here is `origin = cortex`: only the owner
takes it away, never a Classroom sync; a row from the roster is Classroom's and cannot be removed here. Nothing about the child (name,
address) goes into the activity log. No password exists: the mail the student gets holds the page's address and which Gmail to use, nothing
secret, so the account works the same when the mail fails."""
import re
from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, or_, select

from cortex_leads.auth import links
from cortex_leads.auth.perms import Perm
from cortex_leads.console.auth import Session, need
from cortex_leads.console.trail import audit
from cortex_leads.core.ids import uuid7
from cortex_leads.core.timefmt import wire
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.notify.mailer import FileMailer, get_mailer
from cortex_leads.student import auth as student_auth

router = APIRouter()
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _state(x: m.StudentLogin) -> str:
    return "disabled" if x.status == "disabled" else "waiting" if x.google_sub is None else "active"


async def _rows(s: Any, x: m.StudentLogin) -> list[m.Student]:
    """The account's places in classes: rows tied to it, and roster rows of its Google id not tied yet."""
    where = [m.Student.login_id == x.id] + ([m.Student.user_ref == x.google_sub] if x.google_sub else [])
    return list((await s.execute(select(m.Student).where(or_(*where)))).scalars())


def _item(x: m.StudentLogin, rows: list[m.Student], classes: dict[UUID, m.Class]) -> dict[str, Any]:
    places = sorted(({"id": str(r.class_id), "name": classes[r.class_id].name if r.class_id in classes else "", "from_classroom": r.origin == "classroom",
                      "active": r.active} for r in rows), key=lambda p: p["name"])
    return {"id": str(x.id), "name": x.display_name or next((r.name for r in rows if r.name), None) or "", "email": x.email, "state": _state(x),
            "last_login_at": wire(x.last_login_at), "added_by": x.created_by, "classes": places}


async def _classes(s: Any) -> dict[UUID, m.Class]:
    return {c.id: c for c in (await s.execute(select(m.Class).where(m.Class.listed.is_(True)))).scalars()}


def _mail(name: str, email: str, centre: str, page: str) -> tuple[str, str]:
    body = (f"Chào {name},\n\n{centre} đã thêm em vào cổng học sinh. Ở đó em xem được bài tập, điểm và nhận xét của mình.\n\n"
            f"Mở trang này và bấm Đăng nhập bằng Google:\n\n{page}\n\n"
            f"Em hãy chọn đúng tài khoản {email}. Không có mật khẩu riêng, và không ai của trung tâm hỏi mật khẩu Google của em.\n\n"
            "Nếu em không học ở đây, hãy bỏ qua thư này.\n")
    return "Em được thêm vào cổng học sinh", body


async def _send(sess: Session, name: str, email: str) -> str:
    """`sent`; `file` (a development server: written to a file, nothing reaches the student); `failed`; `off` (the server cannot send mail)."""
    if not links.enabled():
        return "off"
    subject, body = _mail(name, email, " ".join(sess.tenant_name.split()), student_auth.site() + student_auth.PAGE)
    if not await links.deliver(email, subject, body):
        return "failed"
    return "file" if isinstance(get_mailer(), FileMailer) else "sent"


@router.get("/students")
async def list_students(sess: Session = need(Perm.TEAM_MANAGE)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        classes = await _classes(s)
        logins = list((await s.execute(select(m.StudentLogin).order_by(m.StudentLogin.display_name, m.StudentLogin.email))).scalars())
        items = [_item(x, await _rows(s, x), classes) for x in logins]
    return {"items": items, "classes": sorted(({"id": str(c.id), "name": c.name} for c in classes.values() if c.active),
                                              key=lambda c: c["name"])}


class NewStudent(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: str = Field(max_length=254)
    class_ids: list[UUID] = Field(default_factory=list, max_length=50)

    @field_validator("email")
    @classmethod
    def _email(cls, v: str) -> str:
        v = v.strip().lower()
        if not EMAIL.match(v):
            raise ValueError("Email không hợp lệ")
        return v


async def _give(s: Any, tenant_id: UUID, x: m.StudentLogin, class_ids: list[UUID], name: str, now: datetime) -> None:
    """Puts the account in these classes. A class where the roster already has its Google id takes the account on that row."""
    classes = await _classes(s)
    have = {r.class_id for r in await _rows(s, x)}
    for cid in class_ids:
        if cid not in classes:
            raise HTTPException(422, {"code": "BAD_CLASS", "message": "Có lớp không tồn tại"})
        if cid in have:
            continue
        twin = (await s.execute(select(m.Student).where(m.Student.class_id == cid, m.Student.user_ref == x.google_sub))).scalar_one_or_none() if x.google_sub else None
        if twin is not None:
            twin.login_id = x.id
            continue
        s.add(m.Student(id=uuid7(), tenant_id=tenant_id, class_id=cid, user_ref=x.google_sub, name=name, origin="cortex", login_id=x.id, synced_at=now))


@router.post("/students", status_code=201)
async def add_student(body: NewStudent, sess: Session = need(Perm.TEAM_MANAGE)) -> dict[str, Any]:
    now = datetime.now(UTC)
    tid = sess.caller.tenant_id
    async with tenant_session(tid) as s:
        taken = (await s.execute(select(m.StudentLogin.id).where(func.lower(m.StudentLogin.email) == body.email))).first()
        if taken:
            raise HTTPException(409, {"code": "EXISTS", "message": "Đã có học sinh dùng email này"})
        x = m.StudentLogin(id=uuid7(), tenant_id=tid, google_sub=None, email=body.email, display_name=body.name.strip(), status="active", token_version=0,
                           first_login_at=now, created_by=sess.actor)
        s.add(x)
        await s.flush()
        await _give(s, tid, x, body.class_ids, body.name.strip(), now)
        await s.flush()
        await audit(sess, s, "config", "student.added", "Thêm một học sinh", obj=("student_login", str(x.id), ""), metadata={"classes": len(body.class_ids)})
        item = _item(x, await _rows(s, x), await _classes(s))
    return item | {"mail": await _send(sess, body.name.strip(), body.email)}  # after the commit: the account exists before the mail says so


@router.post("/students/{login_id}/send-mail")
async def send_student_mail(login_id: UUID, sess: Session = need(Perm.TEAM_MANAGE)) -> dict[str, Any]:
    """The same mail again: for a student who lost it, or when it failed the first time."""
    async with tenant_session(sess.caller.tenant_id) as s:
        x = await s.get(m.StudentLogin, login_id)
        if x is None:
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có học sinh này"})
        if x.status == "disabled" or not x.email:
            raise HTTPException(409, {"code": "CANNOT_MAIL", "message": "Học sinh đang bị khoá nên không gửi thư được" if x.email else "Học sinh này chưa có email"})
        name, email = x.display_name or "em", x.email
        await audit(sess, s, "config", "student.mailed", "Gửi lại thư cổng học sinh cho một em", obj=("student_login", str(x.id), ""))
    return {"mail": await _send(sess, name, email)}


class StudentClasses(BaseModel):
    class_ids: list[UUID] = Field(default_factory=list, max_length=50)


@router.put("/students/{login_id}/classes")
async def set_student_classes(login_id: UUID, body: StudentClasses, sess: Session = need(Perm.TEAM_MANAGE)) -> dict[str, Any]:
    """The whole list of classes given in Cortex. A class the student is in through Classroom stays: it is Classroom's to change."""
    now = datetime.now(UTC)
    async with tenant_session(sess.caller.tenant_id) as s:
        x = await s.get(m.StudentLogin, login_id)
        if x is None:
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có học sinh này"})
        wanted = set(body.class_ids)
        for r in await _rows(s, x):
            if r.class_id not in wanted and r.origin == "cortex":
                await s.delete(r)
        await s.flush()
        await _give(s, sess.caller.tenant_id, x, list(wanted), x.display_name or "", now)
        await s.flush()
        await audit(sess, s, "config", "student.classes", "Đổi lớp của một học sinh", obj=("student_login", str(x.id), ""), metadata={"classes": len(wanted)})
        return _item(x, await _rows(s, x), await _classes(s))


class StudentEdit(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    status: Literal["active", "disabled"] | None = None


@router.patch("/students/{login_id}")
async def edit_student(login_id: UUID, body: StudentEdit, sess: Session = need(Perm.TEAM_MANAGE)) -> dict[str, Any]:
    """Renames the student (on the rows given in Cortex too), or locks / unlocks them: locking ends every sign-in at once."""
    async with tenant_session(sess.caller.tenant_id) as s:
        x = await s.get(m.StudentLogin, login_id, with_for_update=True)
        if x is None:
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có học sinh này"})
        if body.name:
            x.display_name = body.name.strip()
            for r in await _rows(s, x):
                if r.origin == "cortex":
                    r.name = x.display_name
        if body.status and body.status != x.status:
            x.status = body.status
            x.token_version += 1
            await audit(sess, s, "config", f"student.{'locked' if body.status == 'disabled' else 'unlocked'}",
                        "Khoá một học sinh" if body.status == "disabled" else "Mở khoá một học sinh", obj=("student_login", str(x.id), ""))
        return _item(x, await _rows(s, x), await _classes(s))
