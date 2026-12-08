"""Nhận xét riêng từng học sinh trong buổi học (WP55): what the model read out of a lesson's transcript about one student, and the
teacher's decision on each. Reading them needs `lessons.read`; approving, rejecting and asking again is the teacher's call on what goes
into a child's record, so it is `lessons.release`, like letting a recap go out. Nothing here is sent anywhere."""
from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, select

from cortex_leads.auth.perms import Perm
from cortex_leads.console.auth import Session
from cortex_leads.console.scope import need_class
from cortex_leads.console.trail import audit
from cortex_leads.core.ids import uuid7
from cortex_leads.core.timefmt import wire
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.lessons.notes import EVENT
from cortex_leads.skills.registry import live_skills_for

router = APIRouter()
NO_NAME = "Học sinh (chưa có tên)"
ERRORS = {"BAD_SHAPE": "AI trả lời sai khuôn", "LLM_ERROR": "Chưa gọi được AI", "ERROR": "Lỗi khi đọc nhận xét"}


def note_row(n: m.LessonNote, names: dict[UUID, str]) -> dict[str, Any]:
    return {"id": str(n.id), "student": {"id": str(n.student_id), "name": names.get(n.student_id, NO_NAME)} if n.student_id else None,
            "candidates": [{"id": c, "name": names.get(UUID(c), NO_NAME)} for c in n.candidates], "kind": n.kind, "note": n.note,
            "quote": n.quote, "status": n.status, "decided_by": n.decided_by, "decided_at": wire(n.decided_at)}


async def _names(s: Any, class_id: UUID) -> dict[UUID, str]:
    return {i: n or NO_NAME for i, n in (await s.execute(select(m.Student.id, m.Student.name).where(m.Student.class_id == class_id))).all()}


@router.get("/lessons/{lesson_id}/student-notes")
async def lesson_notes(lesson_id: UUID, sess: Session = need_class(Perm.LESSONS_READ)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        lesson = await s.get(m.Lesson, lesson_id)
        if lesson is None:
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có buổi học này"})
        names = await _names(s, lesson.class_id)
        enabled = bool(await live_skills_for(s, lesson.sandbox_id, EVENT))
        notes = list((await s.execute(select(m.LessonNote).where(m.LessonNote.lesson_id == lesson_id).order_by(m.LessonNote.created_at))).scalars())
    if not enabled:
        state = "off"
    elif not names:
        state = "no_students"  # the class's roster was never read from Classroom: nobody to tie a remark to
    elif lesson.notes_done_at is None:
        state = "waiting" if lesson.status != "failed" else "off"
    else:
        state = "failed" if lesson.notes_error else "done"
    return {"state": state, "error": ERRORS.get(lesson.notes_error or "", lesson.notes_error) if lesson.notes_error else None,
            "items": [note_row(n, names) for n in notes],
            "students": sorted(({"id": str(i), "name": n} for i, n in names.items()), key=lambda x: x["name"])}


class Decision(BaseModel):
    action: Literal["approve", "reject"]
    student_id: UUID | None = None  # who it is about: needed when the name is two students' or the teacher corrects it
    note: str | None = Field(default=None, min_length=3, max_length=400)


@router.post("/lesson-notes/{note_id}/decision")
async def decide_note(note_id: UUID, body: Decision, sess: Session = need_class(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        n = await s.get(m.LessonNote, note_id, with_for_update=True)
        if n is None:
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có nhận xét này"})
        if n.status != "draft":
            raise HTTPException(409, {"code": "ALREADY_DECIDED", "message": "Nhận xét này đã được quyết định rồi"})
        if body.action == "approve":
            who = body.student_id or n.student_id
            st = await s.get(m.Student, who) if who else None
            if st is None or st.class_id != n.class_id:  # a student of another class answers like no student at all
                raise HTTPException(422, {"code": "NEED_STUDENT", "message": "Hãy chọn học sinh mà nhận xét này nói tới"})
            n.student_id, n.candidates = st.id, []
            if body.note:
                n.note = body.note.strip()
        n.status, n.decided_by, n.decided_at = ("approved" if body.action == "approve" else "rejected"), sess.actor, datetime.now(UTC)
        lesson = await s.get(m.Lesson, n.lesson_id)
        await audit(sess, s, "config", f"lesson_note.{n.status}", f"{'Duyệt' if n.status == 'approved' else 'Bỏ'} một nhận xét học sinh của buổi {lesson.name}",
                    obj=("lesson", str(lesson.id), lesson.name))  # never the remark or the child's name: the log is read by more people
        names = await _names(s, n.class_id)
        return note_row(n, names)


@router.post("/lessons/{lesson_id}/student-notes/redo")
async def redo_notes(lesson_id: UUID, sess: Session = need_class(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    """Reads the lesson again (after a nickname was added, or a failure): the drafts go, what a teacher decided stays."""
    async with tenant_session(sess.caller.tenant_id) as s:
        lesson = await s.get(m.Lesson, lesson_id, with_for_update=True)
        if lesson is None or lesson.status != "done":
            raise HTTPException(409, {"code": "NOT_DONE", "message": "Buổi học này chưa tổng kết xong"})
        gone = (await s.execute(delete(m.LessonNote).where(m.LessonNote.lesson_id == lesson_id, m.LessonNote.status == "draft"))).rowcount
        lesson.notes_done_at, lesson.notes_attempts, lesson.notes_error = None, 0, None
        await audit(sess, s, "config", "lesson_note.redo", f"Đọc lại nhận xét học sinh của buổi {lesson.name}", obj=("lesson", str(lesson.id), lesson.name))
    return {"dropped": gone}


# --- a teacher's own word on a note (DESIGN 2026-12-07) ----------------------------------------------------------------------------------
# An approved note is changed, taken back, or written fresh for a lesson day. Never the note's words in the log: it is read by more people.
Kind = Literal["praise", "needs_work", "reminder"]


def day_note(n: m.LessonNote) -> dict[str, Any]:
    """An approved note as the day page shows it. `own`: the teacher wrote it, rather than approving what the AI read out of a video."""
    return {"id": str(n.id), "kind": n.kind, "note": n.note, "lesson_id": str(n.lesson_id) if n.lesson_id else None, "own": n.lesson_id is None}


async def _where(s: Any, n: m.LessonNote) -> tuple[str, str, str]:
    """What the log names: the video a note came from, or the day a teacher wrote it for."""
    if n.lesson_id:
        lesson = await s.get(m.Lesson, n.lesson_id)
        return "lesson", str(lesson.id), lesson.name
    day = await s.get(m.ClassSession, n.session_id)
    return "class_session", str(day.id), day.title


async def _approved(s: Any, note_id: UUID) -> m.LessonNote:
    n = await s.get(m.LessonNote, note_id, with_for_update=True)
    if n is None or n.status == "rejected":
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có nhận xét này"})
    if n.status != "approved":  # an AI draft is decided first, on the video's own list
        raise HTTPException(409, {"code": "NOT_APPROVED", "message": "Nhận xét này chưa được duyệt. Hãy duyệt ở danh sách nhận xét của video"})
    return n


class NoteEdit(BaseModel):
    kind: Kind
    note: str = Field(min_length=3, max_length=400)


@router.patch("/lesson-notes/{note_id}")
async def edit_note(note_id: UUID, body: NoteEdit, sess: Session = need_class(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        n = await _approved(s, note_id)
        text = " ".join(body.note.split())
        if (n.kind, n.note) != (body.kind, text):
            n.kind, n.note, n.decided_by, n.decided_at = body.kind, text, sess.actor, datetime.now(UTC)
            await audit(sess, s, "config", "lesson_note.edited", "Sửa một nhận xét học sinh", obj=await _where(s, n))
        return day_note(n)


@router.delete("/lesson-notes/{note_id}")
async def remove_note(note_id: UUID, sess: Session = need_class(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    """A note the teacher wrote goes; one the AI read out of a video stays as rejected, so reading the video again does not offer it back."""
    async with tenant_session(sess.caller.tenant_id) as s:
        n = await _approved(s, note_id)
        where = await _where(s, n)
        if n.lesson_id is None:
            await s.delete(n)
        else:
            n.status, n.decided_by, n.decided_at = "rejected", sess.actor, datetime.now(UTC)
        await audit(sess, s, "config", "lesson_note.removed", "Bỏ một nhận xét học sinh đã duyệt", obj=where)
    return {"removed": str(note_id)}


class NewNote(NoteEdit):
    student_id: UUID


@router.post("/sessions/{session_id}/student-notes", status_code=201)
async def write_note(session_id: UUID, body: NewNote, sess: Session = need_class(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    """The teacher's own note to one student for the day: approved as written, since the teacher is the one who decides."""
    async with tenant_session(sess.caller.tenant_id) as s:
        day = await s.get(m.ClassSession, session_id)
        if day is None:
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có buổi học này"})
        st = await s.get(m.Student, body.student_id)
        if st is None or st.class_id != day.class_id:  # a student of another class answers like no student at all
            raise HTTPException(422, {"code": "NEED_STUDENT", "message": "Học sinh này không thuộc lớp của buổi"})
        now = datetime.now(UTC)
        n = m.LessonNote(id=uuid7(), tenant_id=sess.caller.tenant_id, session_id=day.id, class_id=day.class_id, student_id=st.id, kind=body.kind,
                         note=" ".join(body.note.split()), quote="", status="approved", decided_by=sess.actor, decided_at=now)
        s.add(n)
        await audit(sess, s, "config", "lesson_note.written", f"Viết nhận xét học sinh cho buổi {day.title}", obj=("class_session", str(day.id), day.title))
        return day_note(n)
