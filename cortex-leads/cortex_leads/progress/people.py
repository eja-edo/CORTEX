"""Hồ sơ học sinh: one person across the classes they are in. `student` keeps one row per class; the rows of one person are found by the keys
already there, never guessed from a name:

1. their student account (`student_login`), by the row's `login_id` or by the account's Google id = the row's `user_ref`;
2. else the Google id Classroom gave (`user_ref`): the same account in two courses is the same person.

Two Google accounts of one child stay two people: nothing here joins them. Every count is code over rows (`progress.board`,
`progress.attendance`, `lessons.viewing`); a grade the AI only suggested is never counted. Which classes a person may see is decided by the
caller (`console.scope.my_classes`) and passed in: this module never widens it."""
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select, true

from cortex_leads.core.ids import uuid7
from cortex_leads.db import models as m
from cortex_leads.lessons import files, viewing
from cortex_leads.progress import board as b
from cortex_leads.progress.attention import Facts, late_in_recent, recent

AWAY = ("absent", "excused")


@dataclass
class Person:
    key: str
    rows: list[tuple[m.Student, m.Class]] = field(default_factory=list)  # in the classes the caller may see, by class name
    login: m.StudentLogin | None = None

    @property
    def current(self) -> list[tuple[m.Student, m.Class]]:
        """The classes they are in now: still on the roster, and the class still running."""
        return [(st, c) for st, c in self.rows if st.active and c.active]

    @property
    def anchor(self) -> m.Student:
        """The row a link to them names: one of a class they are in now, else any."""
        return (self.current or self.rows)[0][0]

    @property
    def name(self) -> str | None:
        return (self.login.display_name if self.login and self.login.display_name else None) or next((st.name for st, _ in self.current + self.rows if st.name), None)

    @property
    def aliases(self) -> list[str]:
        out: list[str] = []
        for st, _ in self.rows:
            out += [a for a in st.aliases or [] if a.casefold() not in {x.casefold() for x in out}]
        return out


async def logins_of(s: Any, students: list[m.Student]) -> dict[UUID, m.StudentLogin]:
    """Each student's account, by student id: the one the row is tied to (WP60: perhaps not signed in yet, with no Google id), else the one of
    the row's Google id. Never looked up by an empty id: every waiting account has one."""
    ids = [st.login_id for st in students if st.login_id]
    refs = [st.user_ref for st in students if st.user_ref]
    found = list((await s.execute(select(m.StudentLogin).where(or_(m.StudentLogin.id.in_(ids), m.StudentLogin.google_sub.in_(refs))))).scalars())
    by_id, by_sub = {x.id: x for x in found}, {x.google_sub: x for x in found if x.google_sub}
    return {st.id: x for st in students if (x := by_id.get(st.login_id) or (by_sub.get(st.user_ref) if st.user_ref else None))}


def key_of(st: m.Student, login: m.StudentLogin | None) -> str:
    if login is not None:
        return f"a:{login.id}"
    return f"g:{st.user_ref}" if st.user_ref else f"s:{st.id}"


def in_classes(mine: set[UUID] | None) -> Any:
    return true() if mine is None else m.Class.id.in_(list(mine) or [uuid7()])


async def rows_in(s: Any, mine: set[UUID] | None) -> list[tuple[m.Student, m.Class]]:
    """Every roster row of the classes the caller may see (`None`: every class), by class name then student name."""
    q = select(m.Student, m.Class).join(m.Class, m.Class.id == m.Student.class_id).where(m.Class.listed.is_(True), in_classes(mine))
    return [(st, c) for st, c in (await s.execute(q.order_by(m.Class.name, m.Class.id, m.Student.name))).all()]


async def group(s: Any, rows: list[tuple[m.Student, m.Class]]) -> list[Person]:
    """The rows gathered into people, in the order their first row came."""
    logins = await logins_of(s, [st for st, _ in rows])
    out: dict[str, Person] = {}
    for st, c in rows:
        login = logins.get(st.id)
        p = out.setdefault(key_of(st, login), Person(key_of(st, login), login=login))
        p.rows.append((st, c))
    return list(out.values())


async def person_of(s: Any, st: m.Student, mine: set[UUID] | None) -> Person:
    """The person a row belongs to, with their rows in the classes the caller may see. The caller has checked `st` itself is one of them."""
    login = (await logins_of(s, [st])).get(st.id)
    if login is not None:
        same = or_(m.Student.login_id == login.id, m.Student.user_ref == login.google_sub) if login.google_sub else m.Student.login_id == login.id
    elif st.user_ref:
        same = m.Student.user_ref == st.user_ref
    else:
        same = m.Student.id == st.id
    q = select(m.Student, m.Class).join(m.Class, m.Class.id == m.Student.class_id).where(same, m.Class.listed.is_(True), in_classes(mine))
    rows = [(x, c) for x, c in (await s.execute(q.order_by(m.Class.name, m.Class.id))).all()]
    # a row of another account that only shares the Google id is not this person (an account is the stronger key)
    others = await logins_of(s, [x for x, _ in rows])
    rows = [(x, c) for x, c in rows if key_of(x, others.get(x.id)) == key_of(st, login)]
    return Person(key_of(st, login), rows, login)


@dataclass
class ClassFacts:
    board: b.Board
    facts: dict[UUID, Facts]
    media: list[m.Lesson]  # the class's recordings a student can play, oldest first
    views: dict[tuple[UUID, UUID], m.LessonView]  # (student, lesson) -> their watching
    cuts: dict[UUID, list[viewing.Range]]
    owed: dict[UUID, set[UUID]]  # student -> recordings of days they were away from
    away_days: dict[UUID, set[UUID]]  # student -> lesson days marked absent or on leave


async def class_facts(s: Any, cls: m.Class, now: datetime, only: UUID | None = None) -> ClassFacts:
    """Each student's facts in one class (`only`: one student's). One pass over the class's rows, no model."""
    board = await b.load(s, cls.id, now, only=only)
    ids = [st.id for st in board.students]
    facts = {sid: Facts(summary=b.summary(board, sid), late_recent=late_in_recent(board, sid, now)) for sid in ids}
    who = m.Attendance.student_id.in_(ids or [uuid7()])
    away_days: dict[UUID, set[UUID]] = {}
    for sid, day, status in (await s.execute(select(m.Attendance.student_id, m.Attendance.session_id, m.Attendance.status).where(m.Attendance.class_id == cls.id, who))).all():
        facts[sid].roll.add(status)
        if status in AWAY:
            away_days.setdefault(sid, set()).add(day)
    for sid, kind, at in (await s.execute(select(m.LessonNote.student_id, m.LessonNote.kind, m.LessonNote.created_at).where(
            m.LessonNote.class_id == cls.id, m.LessonNote.status == "approved", m.LessonNote.student_id.in_(ids or [uuid7()])))).all():
        facts[sid].notes[kind] = facts[sid].notes.get(kind, 0) + 1
        if kind == "needs_work" and recent(at, now):
            facts[sid].needs_work_recent += 1
    media = [x for x in (await s.execute(select(m.Lesson).where(m.Lesson.class_id == cls.id).order_by(m.Lesson.created_at))).scalars() if files.has_media(x, cls)]
    lesson_ids = [x.id for x in media]
    views = {(v.student_id, v.lesson_id): v for v in (await s.execute(select(m.LessonView).where(
        m.LessonView.lesson_id.in_(lesson_ids or [uuid7()]), m.LessonView.student_id.in_(ids or [uuid7()])))).scalars()}
    cuts = await viewing.cuts_of(s, lesson_ids) if lesson_ids else {}
    owed: dict[UUID, set[UUID]] = {}
    for sid in ids:
        f = facts[sid]
        f.videos = len(media)
        f.watched = sum(1 for x in media if (v := views.get((sid, x.id))) is not None and v.done_at is not None)
        owed[sid] = {x.id for x in media if x.session_id in away_days.get(sid, set())}
        f.owed = sum(1 for lid in owed[sid] if not ((v := views.get((sid, lid))) is not None and viewing.met(v, cuts.get(lid, []))))
    return ClassFacts(board, facts, media, views, cuts, owed, away_days)


async def quiz_of(s: Any, class_id: UUID, student_ids: Iterable[UUID]) -> tuple[dict[UUID, int], dict[UUID, dict[UUID, tuple[int, int]]]]:
    """The questions let out in each recording of the class (lesson -> how many), and per student per recording how many they answered and
    how many they got right the first time."""
    asked = dict((await s.execute(select(m.LessonQuestion.lesson_id, func.count()).join(m.LessonQuiz, m.LessonQuiz.lesson_id == m.LessonQuestion.lesson_id).where(
        m.LessonQuestion.class_id == class_id, m.LessonQuestion.status == "approved", m.LessonQuiz.published_at.is_not(None)).group_by(m.LessonQuestion.lesson_id))).all())
    got: dict[UUID, dict[UUID, tuple[int, int]]] = {}
    ids = list(student_ids)
    rows = await s.execute(select(m.LessonAnswer.student_id, m.LessonQuestion.lesson_id, m.LessonAnswer.first_correct).join(
        m.LessonQuestion, m.LessonQuestion.id == m.LessonAnswer.question_id).join(m.LessonQuiz, m.LessonQuiz.lesson_id == m.LessonQuestion.lesson_id).where(
        m.LessonQuestion.class_id == class_id, m.LessonQuestion.status == "approved", m.LessonQuiz.published_at.is_not(None),
        m.LessonAnswer.student_id.in_(ids or [uuid7()])))
    for sid, lid, right in rows.all():
        n, r = got.setdefault(sid, {}).get(lid, (0, 0))
        got[sid][lid] = (n + 1, r + bool(right))
    return asked, got


def quiz_total(asked: dict[UUID, int], mine: dict[UUID, tuple[int, int]]) -> dict[str, int]:
    return {"asked": sum(asked.values()), "answered": sum(n for n, _ in mine.values()), "right_first": sum(r for _, r in mine.values())}

