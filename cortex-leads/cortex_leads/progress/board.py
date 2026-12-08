"""Bảng theo dõi học sinh, giai đoạn 1: one student's results across a class's work, counted by code from the rows (no model, no guess).
Every number on the board is a count of `student_work` rows or a grade a person gave: Classroom's `assignedGrade`, or a grade a teacher
approved in Cortex (`grade_item.final`). A grade the AI only suggested is never counted: nobody has agreed to it yet.

The state of one piece of work for one student:
- graded: it has a grade (Classroom's, or one approved in Cortex);
- turned_in: handed in (or handed back) without a grade yet;
- missing: not handed in and the due time has passed;
- open: not handed in, and no due time or not yet due.
`late` is Classroom's own flag, kept only on work that was handed in (overdue work not handed in is `missing`, and only that)."""
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import select

from cortex_leads.core.ids import uuid7
from cortex_leads.db import models as m

DONE = ("TURNED_IN", "RETURNED")


@dataclass
class Mark:
    work_id: UUID
    state: str
    late: bool
    score: float | None
    source: str | None  # classroom | cortex
    link: str | None
    item_id: UUID | None  # the Cortex grading item, when there is one


@dataclass
class Summary:
    given: int = 0
    done: int = 0
    late: int = 0
    missing: int = 0
    graded: int = 0
    average: float | None = None  # mean of grade / max points, in percent, over graded work with a maximum

    def wire(self) -> dict[str, Any]:
        return {"given": self.given, "done": self.done, "late": self.late, "missing": self.missing, "graded": self.graded, "average": self.average}


@dataclass
class Board:
    students: list[m.Student]
    works: list[m.ClassWork]
    marks: dict[UUID, dict[UUID, Mark]] = field(default_factory=dict)  # student id -> work id -> mark
    approved: list[m.GradeItem] = field(default_factory=list)
    criteria: dict[UUID, list[dict[str, Any]]] = field(default_factory=dict)  # assignment id -> its criteria


def state_of(sw: m.StudentWork, due: datetime | None, score: float | None, now: datetime) -> str:
    if score is not None:
        return "graded"
    if sw.state in DONE:
        return "turned_in"
    return "missing" if due is not None and due < now else "open"


async def day_of_works(s: Any, class_id: UUID) -> dict[UUID, UUID | None]:
    """Which lesson day each piece of the class's work belongs to: the day Cortex filed it under, else the day whose Classroom topic it is in."""
    by_topic = {t: d for d, t in (await s.execute(select(m.ClassSession.id, m.ClassSession.topic_id).where(
        m.ClassSession.class_id == class_id, m.ClassSession.topic_id.is_not(None)))).all()}
    rows = await s.execute(select(m.ClassWork.id, m.ClassWork.topic_id, m.Assignment.session_id).outerjoin(
        m.Assignment, m.Assignment.id == m.ClassWork.assignment_id).where(m.ClassWork.class_id == class_id, m.ClassWork.gone.is_(False)))
    return {w: day or by_topic.get(topic) for w, topic, day in rows.all()}


async def load(s: Any, class_id: UUID, now: datetime, only: UUID | None = None, works_in: set[UUID] | None = None) -> Board:
    """The board of a class; `only`: one student's row of it; `works_in`: only these pieces of work (a lesson day's)."""
    q = select(m.Student).where(m.Student.class_id == class_id).order_by(m.Student.active.desc(), m.Student.name)
    students = list((await s.execute(q.where(m.Student.id == only) if only else q)).scalars())
    wq = select(m.ClassWork).where(m.ClassWork.class_id == class_id, m.ClassWork.gone.is_(False))
    if works_in is not None:
        wq = wq.where(m.ClassWork.id.in_(list(works_in) or [uuid7()]))
    works = list((await s.execute(wq.order_by(m.ClassWork.due_at.asc().nulls_last(), m.ClassWork.title))).scalars())
    board = Board(students, works)
    if not students or not works:
        return board
    by_ref = {st.user_ref: st.id for st in students}
    assignment_ids = [w.assignment_id for w in works if w.assignment_id]
    approved: dict[tuple[UUID, UUID], m.GradeItem] = {}
    if assignment_ids:
        for gi in (await s.execute(select(m.GradeItem).where(m.GradeItem.assignment_id.in_(assignment_ids), m.GradeItem.status == "approved",
                                                             m.GradeItem.student_ref.in_(list(by_ref))))).scalars():
            approved[(gi.assignment_id, by_ref[gi.student_ref])] = gi
        board.criteria = {a: c or [] for a, c in (await s.execute(select(m.Assignment.id, m.Assignment.criteria).where(m.Assignment.id.in_(assignment_ids)))).all()}
    board.approved = list(approved.values())
    work_of = {w.id: w for w in works}
    rows = await s.execute(select(m.StudentWork).where(m.StudentWork.work_id.in_(list(work_of)), m.StudentWork.student_id.in_(list(by_ref.values()))))
    for sw in rows.scalars():
        w = work_of[sw.work_id]
        gi = approved.get((w.assignment_id, sw.student_id)) if w.assignment_id else None
        if sw.assigned_grade is not None:
            score, source = float(sw.assigned_grade), "classroom"
        elif gi is not None and (gi.final or {}).get("total") is not None:
            score, source = float(gi.final["total"]), "cortex"
        else:
            score, source = None, None
        late = sw.late and sw.state in DONE  # Classroom also flags work still not handed in after the due time: that is `missing`, not late too
        board.marks.setdefault(sw.student_id, {})[w.id] = Mark(w.id, state_of(sw, w.due_at, score, now), late, score, source, sw.link,
                                                                gi.id if gi else None)
    return board


def summary(board: Board, student_id: UUID) -> Summary:
    out, pct = Summary(), []
    maxes = {w.id: float(w.max_points) if w.max_points else None for w in board.works}
    for mk in board.marks.get(student_id, {}).values():
        out.given += 1
        out.done += mk.state in ("graded", "turned_in")
        out.late += mk.late
        out.missing += mk.state == "missing"
        if mk.score is not None:
            out.graded += 1
            if maxes.get(mk.work_id):
                pct.append(mk.score / maxes[mk.work_id] * 100)
    out.average = round(sum(pct) / len(pct), 1) if pct else None
    return out


def by_criterion(board: Board, student_ref: str) -> list[dict[str, Any]]:
    """Where a student loses marks: the criteria of the work graded in Cortex, summed by their label across the pieces. Weakest first."""
    acc: dict[str, list[float]] = {}
    for gi in board.approved:
        if gi.student_ref != student_ref:
            continue
        scores = (gi.final or {}).get("scores") or {}
        for c in board.criteria.get(gi.assignment_id, []):
            if c.get("id") in scores and c.get("points"):
                got = acc.setdefault(c.get("label") or c["id"], [0.0, 0.0, 0])
                got[0] += float(scores[c["id"]])
                got[1] += float(c["points"])
                got[2] += 1
    rows = [{"label": k, "score": round(v[0], 2), "points": round(v[1], 2), "percent": round(v[0] / v[1] * 100, 1), "works": int(v[2])}
            for k, v in acc.items() if v[1] > 0]
    return sorted(rows, key=lambda r: (r["percent"], r["label"]))
