"""Bảng theo dõi học sinh (giai đoạn 1): every student of a class against every piece of its work, and one student's results. The numbers are
counted by `progress.board` from a copy of Classroom that a person refreshes here (`POST .../students/sync`); nothing is guessed and no model
is asked. It is a teacher's own material, so it is `grading.use` and held to the teacher's classes (`need_class`)."""
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from cortex_leads.auth.perms import Perm
from cortex_leads.connectors.classroom import ClassroomError
from cortex_leads.console import grading
from cortex_leads.console.auth import Session
from cortex_leads.console.scope import need_class
from cortex_leads.console.trail import audit
from cortex_leads.core.timefmt import wire, wire_date
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.lessons import viewing
from cortex_leads.progress import attention, people
from cortex_leads.progress import board as b
from cortex_leads.progress.people import logins_of
from cortex_leads.progress.sync import sync_class

router = APIRouter()
NO_NAME = "Học sinh (chưa có tên)"
SYNC_ERRORS = {"UNAUTHENTICATED": (502, "Phiên kết nối Google của lớp này đã hết hạn hoặc bị thu hồi. Hãy kết nối lại tài khoản rồi nối lại lớp"),
               "PERMISSION_DENIED": (502, "Google không cho tài khoản đã nối đọc danh sách lớp hoặc bài nộp"),
               "NOT_FOUND": (404, "Không tìm thấy khoá học trên Classroom"), "RATE_LIMITED": (503, "Google đang giới hạn tốc độ, thử lại sau ít phút")}


async def _class(s: Any, class_id: UUID) -> m.Class:
    cls = await s.get(m.Class, class_id)
    if cls is None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có lớp này"})
    return cls


def _can_sync(cls: m.Class) -> bool:
    return cls.active and cls.grader_sandbox_id is not None and bool(cls.course_id)


def _mark(mk: b.Mark | None) -> dict[str, Any] | None:
    return None if mk is None else {"state": mk.state, "late": mk.late, "score": mk.score, "source": mk.source}


def _work(w: m.ClassWork) -> dict[str, Any]:
    return {"id": str(w.id), "title": w.title, "max_points": float(w.max_points) if w.max_points is not None else None, "due": wire(w.due_at),
            "assignment_id": str(w.assignment_id) if w.assignment_id else None}


def portal_of(x: m.StudentLogin | None) -> dict[str, Any]:
    return {"account": x is not None, "signed_in_at": wire(x.last_login_at) if x else None, "locked": bool(x and x.status == "disabled")}


@router.get("/classes/{class_id}/students")
async def class_students(class_id: UUID, sess: Session = need_class(Perm.GRADING_USE)) -> dict[str, Any]:
    """The whole board: one row per student, one column per piece of work, and each student's counts."""
    now = datetime.now(UTC)
    async with tenant_session(sess.caller.tenant_id) as s:
        cls = await _class(s, class_id)
        board = await b.load(s, class_id, now)
        synced = (await s.execute(select(func.max(m.Student.synced_at)).where(m.Student.class_id == class_id))).scalar()
        logins = await logins_of(s, board.students)
    works = []
    for w in board.works:
        marks = [board.marks.get(st.id, {}).get(w.id) for st in board.students]
        works.append(_work(w) | {"given": sum(x is not None for x in marks), "done": sum(x is not None and x.state in ("graded", "turned_in") for x in marks)})
    students = [{"id": str(st.id), "name": st.name or NO_NAME, "active": st.active, "summary": b.summary(board, st.id).wire(), "portal": portal_of(logins.get(st.id)),
                 "marks": {str(wid): _mark(mk) for wid, mk in board.marks.get(st.id, {}).items()}} for st in board.students]
    return {"class": {"id": str(cls.id), "name": cls.name}, "can_sync": _can_sync(cls), "synced_at": wire(synced), "works": works, "students": students}


@router.get("/classes/{class_id}/students/{student_id}")
async def one_student(class_id: UUID, student_id: UUID, sess: Session = need_class(Perm.GRADING_USE)) -> dict[str, Any]:
    """One student in one class: each piece of work given to them, their counts, where they lose marks by criterion, every remark a teacher
    approved, their roll call, how much of each recording they watched and answered, and all of it lesson day by lesson day (Hồ sơ học sinh)."""
    now = datetime.now(UTC)
    async with tenant_session(sess.caller.tenant_id) as s:
        cls = await _class(s, class_id)
        st = (await s.execute(select(m.Student).where(m.Student.id == student_id, m.Student.class_id == class_id))).scalar_one_or_none()
        if st is None:  # another class's student answers like one that does not exist
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có học sinh này trong lớp"})
        cf = await people.class_facts(s, cls, now, only=student_id)
        board = cf.board
        login = (await logins_of(s, [st])).get(st.id)
        when = func.coalesce(m.Lesson.created_at, m.LessonNote.created_at)  # a note a teacher wrote for a day has no video (DESIGN 2026-12-07)
        notes = (await s.execute(select(m.LessonNote, func.coalesce(m.Lesson.name, m.ClassSession.title), when, func.coalesce(m.Lesson.session_id, m.LessonNote.session_id))
                                 .outerjoin(m.Lesson, m.Lesson.id == m.LessonNote.lesson_id).outerjoin(m.ClassSession, m.ClassSession.id == m.LessonNote.session_id)
                                 .where(m.LessonNote.student_id == student_id, m.LessonNote.status.in_(("approved", "draft"))).order_by(when.desc()))).all()
        days = sorted((await s.execute(select(m.ClassSession).where(m.ClassSession.class_id == class_id))).scalars(),
                      key=lambda d: (d.held_on or d.created_at.date(), d.created_at), reverse=True)
        day_of = await b.day_of_works(s, class_id)
        roll = {a.session_id: a for a in (await s.execute(select(m.Attendance).where(m.Attendance.student_id == student_id))).scalars()}
        asked, got = await people.quiz_of(s, class_id, [student_id])
    mine = board.marks.get(st.id, {})
    works = [_work(w) | {"mark": _mark(mine[w.id]), "link": mine[w.id].link, "item_id": str(mine[w.id].item_id) if mine[w.id].item_id else None,
                         "day_id": str(d) if (d := day_of.get(w.id)) else None} for w in board.works if w.id in mine]
    approved = [(n, name, at, day) for n, name, at, day in notes if n.status == "approved"]
    title = {d.id: d.title for d in days}
    waiting: dict[UUID | None, int] = {}
    for n, _, _, day in notes:
        if n.status == "draft":
            waiting[day] = waiting.get(day, 0) + 1
    facts = cf.facts[st.id]
    answered = got.get(st.id, {})

    def lesson(x: m.Lesson) -> dict[str, Any]:
        v = cf.views.get((st.id, x.id))
        n, right = answered.get(x.id, (0, 0))
        owed = x.id in cf.owed.get(st.id, set())
        return {"id": str(x.id), "name": x.name, "at": wire(x.created_at), "view": viewing.summary(v, cf.cuts.get(x.id, [])) | {"last_at": wire(v.last_at)} if v else None,
                "must_watch": owed, "met": bool(owed and v is not None and viewing.met(v, cf.cuts.get(x.id, []))),
                "quiz": {"asked": asked.get(x.id, 0), "answered": n, "right_first": right}}

    def day_row(d: m.ClassSession | None) -> dict[str, Any]:
        key = d.id if d else None
        a = roll.get(key) if key else None
        return {"id": str(key) if key else None, "title": d.title if d else None, "held_on": wire_date(d.held_on) if d else None,
                "attendance": {"status": a.status, "note": a.note} if a else None,
                "lessons": [lesson(x) for x in cf.media if x.session_id == key],
                "works": [w["id"] for w in works if w["day_id"] == (str(key) if key else None)],
                "notes": [str(n.id) for n, _, _, day in approved if day == key], "waiting": waiting.get(key, 0)}

    timeline = [day_row(d) for d in days]
    loose = day_row(None)  # what is not filed under any lesson day
    if loose["lessons"] or loose["works"] or loose["notes"] or loose["waiting"]:
        timeline.append(loose)
    for row in timeline:  # a day with nothing of this student's: the page folds it
        row["empty"] = not (row["attendance"] or row["lessons"] or row["works"] or row["notes"] or row["waiting"])
    return {"student": {"id": str(st.id), "name": st.name or NO_NAME, "active": st.active, "aliases": list(st.aliases or []), "portal": portal_of(login)},
            "class": {"id": str(cls.id), "name": cls.name, "active": cls.active}, "synced_at": wire(st.synced_at) if st.origin == "classroom" else None,
            "summary": b.summary(board, st.id).wire(), "works": works, "criteria": b.by_criterion(board, st.user_ref),
            "lesson_notes": [{"id": str(n.id), "lesson_id": str(n.lesson_id) if n.lesson_id else None, "lesson": name, "at": wire(at), "kind": n.kind, "note": n.note,
                              "quote": n.quote, "day_id": str(day) if day else None, "day": title.get(day) if day else None, "own": n.lesson_id is None}
                             for n, name, at, day in approved],  # only what a teacher approved
            "notes_waiting": [{"day_id": str(k) if k else None, "day": title.get(k) if k else None, "count": v} for k, v in waiting.items()],
            "attendance": facts.roll.wire(), "videos": {"total": facts.videos, "watched": facts.watched, "owed": facts.owed},
            "quiz": people.quiz_total(asked, answered), "flags": attention.flags(facts), "days": timeline}


class Aliases(BaseModel):
    aliases: list[str] = Field(default_factory=list, max_length=8)


@router.put("/classes/{class_id}/students/{student_id}/aliases")
async def set_aliases(class_id: UUID, student_id: UUID, body: Aliases, sess: Session = need_class(Perm.GRADING_USE)) -> dict[str, Any]:
    """What the teacher calls the student in class (a nickname, a short name): masked like the name before a model reads a lesson,
    and how a remark is tied to the student. Two letters at least; the same word twice is kept once."""
    clean: list[str] = []
    for a in body.aliases:
        a = " ".join(a.split())[:60]
        if len(a) >= 2 and a.casefold() not in {x.casefold() for x in clean}:
            clean.append(a)
    async with tenant_session(sess.caller.tenant_id) as s:
        st = (await s.execute(select(m.Student).where(m.Student.id == student_id, m.Student.class_id == class_id))).scalar_one_or_none()
        if st is None:
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có học sinh này trong lớp"})
        st.aliases = clean
        await audit(sess, s, "config", "student.aliases", "Sửa tên gọi khác của một học sinh", obj=("class", str(class_id), ""))
    return {"aliases": clean}


@router.post("/classes/{class_id}/students/sync")
async def sync_students(class_id: UUID, sess: Session = need_class(Perm.GRADING_USE)) -> dict[str, Any]:
    """Reads the roster, the published work and every submission from Classroom again, and replaces the copy."""
    async with tenant_session(sess.caller.tenant_id) as s:
        cls = await _class(s, class_id)
        if not _can_sync(cls):
            raise HTTPException(409, {"code": "NO_COURSE", "message": "Lớp này chưa nối khoá học Classroom để chấm bài, hoặc đang tắt"})
        client = grading._client(cls)
    try:
        got = await sync_class(sess.caller.tenant_id, class_id, client, datetime.now(UTC))
    except ClassroomError as e:
        status, message = SYNC_ERRORS.get(e.code, (502, "Google không trả lời, hãy thử lại sau ít phút"))
        raise HTTPException(status, {"code": e.code, "message": message}) from None
    async with tenant_session(sess.caller.tenant_id) as s:
        await audit(sess, s, "config", "students.synced", f"Cập nhật bảng theo dõi học sinh lớp {cls.name} từ Classroom", obj=("class", str(class_id), cls.name),
                    metadata={"students": got.students, "works": got.works, "submissions": got.submissions})
    return {"students": got.students, "works": got.works, "submissions": got.submissions}


class PortalLock(BaseModel):
    locked: bool


@router.put("/classes/{class_id}/students/{student_id}/portal")
async def lock_portal(class_id: UUID, student_id: UUID, body: PortalLock, sess: Session = need_class(Perm.CLASSES_EDIT)) -> dict[str, Any]:
    """Locks a student out of the student page (WP58), or lets them back in. Locking ends every sign-in of the student at once; an
    account not used yet can be locked too. It is the student's account in this business, so it holds in all their classes here."""
    async with tenant_session(sess.caller.tenant_id) as s:
        st = (await s.execute(select(m.Student).where(m.Student.id == student_id, m.Student.class_id == class_id))).scalar_one_or_none()
        if st is None:
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có học sinh này trong lớp"})
        row = (await logins_of(s, [st])).get(st.id)
        if row is not None:
            await s.refresh(row, with_for_update=True)
        if row is None:  # no account, no way in: nothing to lock
            raise HTTPException(409, {"code": "NO_ACCOUNT", "message": "Em này chưa có tài khoản học sinh"})
        status = "disabled" if body.locked else "active"
        if row.status != status:
            row.status = status
            if body.locked:
                row.token_version = (row.token_version or 0) + 1
            await s.flush()
            await audit(sess, s, "access", "student.locked" if body.locked else "student.unlocked",
                        "Khoá truy cập cổng học sinh của một em" if body.locked else "Mở lại truy cập cổng học sinh của một em",
                        obj=("class", str(class_id), ""))
        return {"portal": portal_of(row)}
