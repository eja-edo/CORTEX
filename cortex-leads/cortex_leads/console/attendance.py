"""Điểm danh tay (Q2, docs/PHIEU-quanly.md §4): a teacher marks, for one lesson day, who was there. The roll is the class's students as
Classroom's roster (or Cortex) has them; a student no longer on it still shows on a day that marked them. Nothing is guessed, nothing goes to
Classroom (it has no roll call) and no model reads it. Held to the teacher's classes by the day in the address (`need_class`)."""
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select

from cortex_leads.auth.perms import Perm
from cortex_leads.console.auth import Session
from cortex_leads.console.scope import need_class
from cortex_leads.console.trail import audit
from cortex_leads.core.timefmt import wire
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.progress import attendance as att

router = APIRouter()
NO_NAME = "Học sinh (chưa có tên)"
Status = Literal["present", "late", "absent", "excused"]


async def _day(s: Any, session_id: UUID) -> m.ClassSession:
    day = await s.get(m.ClassSession, session_id)
    if day is None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có buổi học này"})
    return day


async def _roll(s: Any, day: m.ClassSession) -> dict[str, Any]:
    marks = {a.student_id: a for a in (await s.execute(select(m.Attendance).where(m.Attendance.session_id == day.id)
                                                 .execution_options(populate_existing=True))).scalars()}  # fresh after a write: marked_at is the DB's clock
    students = list((await s.execute(select(m.Student).where(m.Student.class_id == day.class_id, or_(
        m.Student.active.is_(True), m.Student.id.in_(list(marks) or [day.id]))).order_by(m.Student.active.desc(), m.Student.name))).scalars())
    rows = []
    for st in students:
        a = marks.get(st.id)
        rows.append({"id": str(st.id), "name": st.name or NO_NAME, "active": st.active, "status": a.status if a else None,
                     "note": a.note if a else None, "marked_at": wire(a.marked_at) if a else None})
    return {"session": {"id": str(day.id), "title": day.title}, "students": rows,
            "summary": att.tally([a.status for a in marks.values()]).wire() | {"students": len(students)}}


@router.get("/sessions/{session_id}/attendance")
async def get_roll(session_id: UUID, sess: Session = need_class(Perm.LESSONS_READ)) -> dict[str, Any]:
    """The day's roll: every student of the class and their mark, None where nobody marked them yet."""
    async with tenant_session(sess.caller.tenant_id) as s:
        return await _roll(s, await _day(s, session_id))


class Mark(BaseModel):
    student_id: UUID
    status: Status | None = None  # None: take the mark back (not marked)
    note: str | None = Field(default=None, max_length=200)


class Roll(BaseModel):
    marks: list[Mark] = Field(min_length=1, max_length=300)


@router.put("/sessions/{session_id}/attendance")
async def set_roll(session_id: UUID, body: Roll, sess: Session = need_class(Perm.CLASSES_EDIT)) -> dict[str, Any]:
    """Marks the students named, and only them; a student not in the day's class is refused before anything is written."""
    async with tenant_session(sess.caller.tenant_id) as s:
        day = await _day(s, session_id)
        wanted = {x.student_id: x for x in body.marks}
        ours = set((await s.execute(select(m.Student.id).where(m.Student.class_id == day.class_id, m.Student.id.in_(list(wanted))))).scalars())
        if ours != set(wanted):  # another class's student answers like no student at all
            raise HTTPException(422, {"code": "BAD_STUDENT", "message": "Có học sinh không thuộc lớp của buổi này"})
        have = {a.student_id: a for a in (await s.execute(select(m.Attendance).where(
            m.Attendance.session_id == day.id, m.Attendance.student_id.in_(list(wanted))).with_for_update())).scalars()}
        changed = 0
        for student_id, x in wanted.items():
            note = " ".join((x.note or "").split()) or None
            row = have.get(student_id)
            if x.status is None:
                if row is not None:
                    await s.delete(row)
                    changed += 1
            elif row is None:
                s.add(m.Attendance(tenant_id=sess.caller.tenant_id, class_id=day.class_id, session_id=day.id, student_id=student_id,
                                   status=x.status, note=note, marked_by=sess.actor))
                changed += 1
            elif (row.status, row.note) != (x.status, note):
                row.status, row.note, row.marked_by = x.status, note, sess.actor
                row.marked_at = func.now()
                changed += 1
        if changed:  # the count only: a child's name or a note on why they were away never goes in the log
            await s.flush()
            await audit(sess, s, "config", "attendance.marked", f"Điểm danh buổi {day.title}: sửa {changed} học sinh", obj=("class", str(day.class_id), ""),
                        metadata={"session_id": str(day.id), "changed": changed})
        return await _roll(s, day)
