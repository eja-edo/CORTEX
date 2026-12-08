"""Buổi học (WP56): a class's lesson days. A day holds the recordings of that lesson (one or several videos) and the work given for it, and
shows, per student, how far each got on that day's work and what the teacher said to them in it. A teacher makes a day; nothing is sorted
into one by guessing, and everything from before a day existed waits under "not sorted yet". A day is a topic in the class's Classroom course
when the class has one, so the day's work is filed there for the students too."""
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import or_, select

from cortex_leads.auth.perms import Perm
from cortex_leads.config import get_settings
from cortex_leads.connectors.classroom import ClassroomError, valid_id
from cortex_leads.console import grading
from cortex_leads.console.auth import Session
from cortex_leads.console.lesson_notes import day_note
from cortex_leads.console.lessons import STAGE
from cortex_leads.console.lessons import STATUS as LESSON_STATUS
from cortex_leads.console.progress import logins_of, portal_of
from cortex_leads.console.scope import need_class
from cortex_leads.console.trail import audit
from cortex_leads.core.timefmt import wire, wire_date
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.grader.assignments import ensure_topic
from cortex_leads.lessons.materials import material_row
from cortex_leads.progress import attendance as att
from cortex_leads.progress import board as b

router = APIRouter()
NO_NAME = "Học sinh (chưa có tên)"


async def _class(s: Any, class_id: UUID) -> m.Class:
    cls = await s.get(m.Class, class_id)
    if cls is None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có lớp này"})
    return cls


async def _day(s: Any, session_id: UUID) -> m.ClassSession:
    day = await s.get(m.ClassSession, session_id)
    if day is None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có buổi học này"})
    return day


def _has_course(cls: m.Class) -> bool:
    return cls.active and cls.grader_sandbox_id is not None and valid_id(cls.course_id or "")


def _day_row(d: m.ClassSession, lessons: int = 0, works: int = 0, roll: att.Tally | None = None, held: int = 0) -> dict[str, Any]:
    return {"id": str(d.id), "title": d.title, "held_on": wire_date(d.held_on), "in_classroom": d.topic_id is not None,
            "lessons": lessons, "held": held, "works": works, "attendance": (roll or att.Tally()).wire(), "created_at": wire(d.created_at)}


@router.get("/classes/{class_id}/sessions")
async def list_days(class_id: UUID, sess: Session = need_class(Perm.LESSONS_READ)) -> dict[str, Any]:
    """The class's lesson days, newest first, and what is not in any day yet."""
    async with tenant_session(sess.caller.tenant_id) as s:
        cls = await _class(s, class_id)
        days = list((await s.execute(select(m.ClassSession).where(m.ClassSession.class_id == class_id).order_by(
            m.ClassSession.held_on.desc().nulls_last(), m.ClassSession.created_at.desc()))).scalars())
        lessons = list((await s.execute(select(m.Lesson).where(m.Lesson.class_id == class_id).order_by(m.Lesson.created_at.desc()))).scalars())
        day_of = await b.day_of_works(s, class_id)
        works = list((await s.execute(select(m.ClassWork).where(m.ClassWork.class_id == class_id, m.ClassWork.gone.is_(False)))).scalars())
        drafts = list((await s.execute(select(m.Assignment).where(m.Assignment.class_id == class_id, m.Assignment.state.in_(("draft", "created")))
                                       .order_by(m.Assignment.created_at.desc()))).scalars())
        rolls = await att.of_days(s, class_id)
    per_day_lessons: dict[UUID | None, int] = {}
    per_day_held: dict[UUID | None, int] = {}
    for x in lessons:
        per_day_lessons[x.session_id] = per_day_lessons.get(x.session_id, 0) + 1
        if x.status == "done" and x.released_at is None:  # a recap the teacher has yet to approve
            per_day_held[x.session_id] = per_day_held.get(x.session_id, 0) + 1
    per_day_works: dict[UUID | None, int] = {}
    for w in works:
        per_day_works[day_of.get(w.id)] = per_day_works.get(day_of.get(w.id), 0) + 1
    in_classroom = {w.assignment_id: day_of.get(w.id) for w in works if w.assignment_id}
    loose_assignments = [a for a in drafts if a.session_id is None and in_classroom.get(a.id) is None]
    cortex_made = {w.assignment_id for w in works if w.assignment_id}
    for a in drafts:  # Cortex's drafts and posted work are the day's work too, before Classroom reports them back
        if a.id not in cortex_made:
            per_day_works[a.session_id] = per_day_works.get(a.session_id, 0) + 1
    return {"class": {"id": str(cls.id), "name": cls.name}, "in_classroom": _has_course(cls),
            "items": [_day_row(d, per_day_lessons.get(d.id, 0), per_day_works.get(d.id, 0), rolls.get(d.id), per_day_held.get(d.id, 0)) for d in days],
            "unsorted": {"lessons": [{"id": str(x.id), "name": x.name, "status": x.status, "created_at": wire(x.created_at)} for x in lessons if x.session_id is None],
                         "assignments": [{"id": str(a.id), "title": a.title, "state": a.state} for a in loose_assignments],
                         "classroom_works": [{"id": str(w.id), "title": w.title} for w in works if w.assignment_id is None and day_of.get(w.id) is None]}}


class NewDay(BaseModel):
    title: str = Field(min_length=2, max_length=100)
    held_on: date | None = None


async def _topic_for(cls: m.Class, title: str) -> tuple[str | None, str | None]:
    """The day's topic in Classroom (found by name, else made), or why there is none. A day works without one."""
    if not _has_course(cls):
        return None, None
    try:
        return await ensure_topic(grading._client(cls), cls.course_id, title), None
    except ClassroomError as e:
        return None, e.code


@router.post("/classes/{class_id}/sessions", status_code=201)
async def add_day(class_id: UUID, body: NewDay, sess: Session = need_class(Perm.CLASSES_EDIT)) -> dict[str, Any]:
    title = " ".join(body.title.split())
    async with tenant_session(sess.caller.tenant_id) as s:
        cls = await _class(s, class_id)
    topic, problem = await _topic_for(cls, title)
    async with tenant_session(sess.caller.tenant_id) as s:
        day = m.ClassSession(tenant_id=sess.caller.tenant_id, class_id=class_id, title=title, held_on=body.held_on, topic_id=topic, created_by=sess.actor)
        s.add(day)
        await s.flush()
        await audit(sess, s, "config", "class_session.created", f"Thêm buổi học {title} cho lớp {cls.name}", obj=("class", str(class_id), cls.name))
        return _day_row(day) | {"topic_problem": problem}


class DayEdit(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=100)
    held_on: date | None = None


@router.patch("/sessions/{session_id}")
async def edit_day(session_id: UUID, body: DayEdit, sess: Session = need_class(Perm.CLASSES_EDIT)) -> dict[str, Any]:
    """Renames the day here; its Classroom topic keeps the name it had there (the link between them is the topic's id, not its name)."""
    async with tenant_session(sess.caller.tenant_id) as s:
        day = await _day(s, session_id)
        if body.title:
            day.title = " ".join(body.title.split())
        if "held_on" in body.model_fields_set:
            day.held_on = body.held_on
        await audit(sess, s, "config", "class_session.edited", f"Sửa buổi học {day.title}", obj=("class", str(day.class_id), ""))
        return _day_row(day)


@router.delete("/sessions/{session_id}")
async def delete_day(session_id: UUID, sess: Session = need_class(Perm.CLASSES_EDIT)) -> dict[str, Any]:
    """The day goes; its recordings and work stay, not sorted; its documents leave Cortex and stay in Drive. The Classroom topic is left as it is: it is the course's."""
    async with tenant_session(sess.caller.tenant_id) as s:
        day = await _day(s, session_id)
        title, class_id = day.title, day.class_id
        await s.delete(day)
        await audit(sess, s, "config", "class_session.deleted", f"Xoá buổi học {title}", obj=("class", str(class_id), ""))
    return {"deleted": str(session_id)}


@router.get("/sessions/{session_id}")
async def get_day(session_id: UUID, sess: Session = need_class(Perm.LESSONS_READ)) -> dict[str, Any]:
    """One lesson day: its recordings, its work, and per student how far they got on that work and what the teacher said to them."""
    now = datetime.now(UTC)
    async with tenant_session(sess.caller.tenant_id) as s:
        day = await _day(s, session_id)
        cls = await _class(s, day.class_id)
        lessons = list((await s.execute(select(m.Lesson).where(m.Lesson.session_id == session_id).order_by(m.Lesson.created_at))).scalars())
        day_of = await b.day_of_works(s, day.class_id)
        board = await b.load(s, day.class_id, now, works_in={w for w, d in day_of.items() if d == session_id})
        made = {w.assignment_id for w in board.works if w.assignment_id}
        drafts = [a for a in (await s.execute(select(m.Assignment).where(m.Assignment.session_id == session_id, m.Assignment.state.in_(("draft", "created")))
                                              .order_by(m.Assignment.created_at))).scalars() if a.id not in made]
        notes = list((await s.execute(select(m.LessonNote).where(or_(m.LessonNote.lesson_id.in_([x.id for x in lessons] or [day.id]), m.LessonNote.session_id == session_id))
                                      .order_by(m.LessonNote.created_at))).scalars())
        materials = list((await s.execute(select(m.ClassMaterial).where(m.ClassMaterial.session_id == session_id).order_by(m.ClassMaterial.created_at))).scalars())
        logins = await logins_of(s, board.students)
        roll = {a.student_id: a.status for a in (await s.execute(select(m.Attendance).where(m.Attendance.session_id == session_id))).scalars()}
        overall = await att.of_class(s, day.class_id)
    pending: dict[UUID | None, int] = {}
    approved: dict[UUID, list[dict[str, Any]]] = {}
    for n in notes:
        if n.status == "approved" and n.student_id:
            approved.setdefault(n.student_id, []).append(day_note(n))
        elif n.status == "draft":
            pending[n.lesson_id] = pending.get(n.lesson_id, 0) + 1
    works = []
    for w in board.works:
        marks = [board.marks.get(st.id, {}).get(w.id) for st in board.students]
        works.append({"id": str(w.id), "title": w.title, "max_points": float(w.max_points) if w.max_points is not None else None, "due": wire(w.due_at),
                      "assignment_id": str(w.assignment_id) if w.assignment_id else None, "given": sum(x is not None for x in marks),
                      "done": sum(x is not None and x.state in ("graded", "turned_in") for x in marks)})
    students = [{"id": str(st.id), "name": st.name or NO_NAME, "active": st.active, "aliases": list(st.aliases or []), "summary": b.summary(board, st.id).wire(),
                 "marks": {str(wid): {"state": mk.state, "late": mk.late, "score": mk.score, "source": mk.source} for wid, mk in board.marks.get(st.id, {}).items()},
                 "notes": approved.get(st.id, []), "portal": portal_of(logins.get(st.id)),
                 "present": roll.get(st.id), "attendance": overall.get(st.id, att.Tally()).wire()} for st in board.students]
    return {"session": _day_row(day, len(lessons), len(board.works) + len(drafts), att.tally(list(roll.values())), sum(1 for x in lessons if x.status == "done" and x.released_at is None)),
            "class": {"id": str(cls.id), "name": cls.name},
            "materials": [material_row(x) for x in materials], "material_max_mb": get_settings().MATERIAL_MAX_MB,
            "lessons": [{"id": str(x.id), "name": x.name, "status": x.status, "has_recap": x.recap is not None,
                         "status_label": STAGE.get(x.stage or "", LESSON_STATUS[x.status]) if x.status == "working" else LESSON_STATUS[x.status],
                         "stage": x.stage if x.status == "working" else None,
                         "awaiting_release": x.status == "done" and x.released_at is None, "notes_to_review": pending.get(x.id, 0),
                         "created_at": wire(x.created_at)} for x in lessons],
            "works": works, "drafts": [{"id": str(a.id), "title": a.title, "state": a.state} for a in drafts], "students": students}


class Placement(BaseModel):
    session_id: UUID | None = None  # None: back to not sorted


async def _same_class(s: Any, session_id: UUID | None, class_id: UUID) -> m.ClassSession | None:
    if session_id is None:
        return None
    day = await s.get(m.ClassSession, session_id)
    if day is None or day.class_id != class_id:  # another class's day answers like no day at all
        raise HTTPException(422, {"code": "BAD_SESSION", "message": "Buổi học này không thuộc lớp"})
    return day


@router.put("/lessons/{lesson_id}/session")
async def place_lesson(lesson_id: UUID, body: Placement, sess: Session = need_class(Perm.LESSONS_UPLOAD)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        lesson = await s.get(m.Lesson, lesson_id)
        if lesson is None:
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có bản ghi này"})
        day = await _same_class(s, body.session_id, lesson.class_id)
        lesson.session_id = day.id if day else None
        await audit(sess, s, "config", "lesson.placed", f"Xếp bản ghi {lesson.name} vào " + (f"buổi {day.title}" if day else "mục chưa xếp buổi"),
                    obj=("lesson", str(lesson.id), lesson.name))
    return {"session_id": str(day.id) if day else None}


@router.put("/assignments/{assignment_id}/session")
async def place_assignment(assignment_id: UUID, body: Placement, sess: Session = need_class(Perm.GRADING_USE)) -> dict[str, Any]:
    """A draft also takes the day's Classroom topic, so it is filed there when posted. Work already in Classroom keeps its topic there."""
    async with tenant_session(sess.caller.tenant_id) as s:
        a = await s.get(m.Assignment, assignment_id)
        if a is None or a.state not in ("draft", "created"):
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có bài tập này"})
        day = await _same_class(s, body.session_id, a.class_id)
        a.session_id = day.id if day else None
        if a.state == "draft":
            a.topic_id, a.topic_name = (day.topic_id, day.title) if day else (None, None)
        await audit(sess, s, "config", "assignment.placed", f"Xếp bài tập {a.title} vào " + (f"buổi {day.title}" if day else "mục chưa xếp buổi"),
                    obj=("assignment", str(a.id), a.title))
    return {"session_id": str(day.id) if day else None}

