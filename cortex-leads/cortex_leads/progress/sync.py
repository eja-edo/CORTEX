"""Bảng theo dõi học sinh, giai đoạn 1: copy a class's roster, its published course work and every submission's state from Classroom.
A person asks for it (there is no loop): Classroom is the truth and this is a snapshot of it, refreshed whole. The slow part (Google) runs
outside any database transaction; the write is one short transaction. Nothing here goes to a model: these are names and numbers of children."""
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert

from cortex_leads.connectors.classroom import (
    ClassroomClient,
    ClassroomError,
    CourseWork,
    Submission,
    valid_id,
)
from cortex_leads.core.ids import uuid7
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session


@dataclass(frozen=True)
class Synced:
    students: int
    works: int
    submissions: int


async def read_course(client: ClassroomClient, course_id: str) -> tuple[list[dict[str, str]], list[CourseWork], dict[str, list[Submission]]]:
    """What Classroom says now: the roster, the published work, and every submission of each (all states, not only handed in)."""
    roster = await client.students(course_id)
    works = [w for w in await client.coursework(course_id) if valid_id(w.id)]
    subs = {w.id: await client.submissions(course_id, w.id, states=None) for w in works}
    return roster, works, subs


async def sync_class(tenant_id: UUID, class_id: UUID, client: ClassroomClient, now: datetime) -> Synced:
    async with tenant_session(tenant_id) as s:
        course_id = (await s.get(m.Class, class_id)).course_id
    roster, works, subs = await read_course(client, course_id or "")
    try:
        topics = await client.topics(course_id or "")
    except ClassroomError:
        topics = []  # an older sign-in without the topics permission: the days keep what they have
    async with tenant_session(tenant_id) as s:
        await adopt_topics(s, class_id, topics)
        return await store(s, tenant_id, class_id, roster, works, subs, now)


async def adopt_topics(s: Any, class_id: UUID, topics: list[dict[str, str]]) -> None:
    """A lesson day with no topic yet takes the course's topic of the same name (a teacher made it in Classroom, or it was made when the
    day's first work was posted)."""
    by_name = {t["name"].strip().casefold(): t["id"] for t in topics if t.get("name")}
    for day in (await s.execute(select(m.ClassSession).where(m.ClassSession.class_id == class_id, m.ClassSession.topic_id.is_(None)))).scalars():
        day.topic_id = by_name.get(day.title.strip().casefold())


async def store(s: Any, tenant_id: UUID, class_id: UUID, roster: list[dict[str, str]], works: list[CourseWork],
                subs: dict[str, list[Submission]], now: datetime) -> Synced:
    on_roster = {r["id"]: r["name"] for r in roster if r.get("id")}
    seen_users = on_roster.keys() | {x.user_id for xs in subs.values() for x in xs if x.user_id}
    # A student who left the class keeps their row (and the name Cortex last knew): their work is still theirs.
    known_names = dict((await s.execute(select(m.GradeItem.student_ref, m.GradeItem.student_name).join(
        m.Assignment, m.Assignment.id == m.GradeItem.assignment_id).where(m.Assignment.class_id == class_id, m.GradeItem.student_name.is_not(None)))).all())
    for user in seen_users:
        here = user in on_roster
        values = {"name": on_roster.get(user) or known_names.get(user), "active": here, "synced_at": now}
        await s.execute(insert(m.Student).values(id=uuid7(), tenant_id=tenant_id, class_id=class_id, user_ref=user, **values)
                        .on_conflict_do_update(index_elements=["tenant_id", "class_id", "user_ref"],
                                               set_={"active": here, "synced_at": now, **({"name": values["name"]} if values["name"] else {})}))
    await s.execute(update(m.Student).where(m.Student.class_id == class_id, m.Student.origin == "classroom",
                                            m.Student.user_ref.not_in(list(on_roster) or [""])).values(active=False))
    # A student given this class in Cortex (WP60) is the owner's to remove, never the roster's: a sync leaves them on.
    await s.execute(update(m.Student).where(m.Student.class_id == class_id, m.Student.origin == "cortex").values(active=True))
    students = {u: i for u, i in (await s.execute(select(m.Student.user_ref, m.Student.id).where(m.Student.class_id == class_id))).all()}

    ours = dict((await s.execute(select(m.Assignment.coursework_id, m.Assignment.id).where(
        m.Assignment.class_id == class_id, m.Assignment.coursework_id.is_not(None), m.Assignment.state != "deleted"))).all())
    n_subs = 0
    for w in works:
        values = {"assignment_id": ours.get(w.id), "title": w.title or "(không tên)", "max_points": w.max_points, "due_at": w.due, "topic_id": w.topic_id,
                  "gone": False, "synced_at": now}
        work_id = (await s.execute(insert(m.ClassWork).values(id=uuid7(), tenant_id=tenant_id, class_id=class_id, coursework_id=w.id, **values)
                                   .on_conflict_do_update(index_elements=["tenant_id", "class_id", "coursework_id"], set_=values)
                                   .returning(m.ClassWork.id))).scalar_one()
        kept = []
        for x in subs.get(w.id, []):
            if x.user_id not in students:
                continue
            row = {"submission_id": x.id, "state": x.state or "NEW", "late": x.late, "assigned_grade": x.assigned_grade, "draft_grade": x.draft_grade,
                   "link": x.link, "updated_at": x.updated, "synced_at": now}
            await s.execute(insert(m.StudentWork).values(id=uuid7(), tenant_id=tenant_id, work_id=work_id, student_id=students[x.user_id], **row)
                            .on_conflict_do_update(index_elements=["tenant_id", "work_id", "student_id"], set_=row))
            kept.append(students[x.user_id])
            n_subs += 1
        # The work is no longer given to a student (the teacher changed who gets it): their row goes, not their grade in Classroom.
        await s.execute(delete(m.StudentWork).where(m.StudentWork.work_id == work_id, m.StudentWork.student_id.not_in(kept or [uuid7()])))
    await s.execute(update(m.ClassWork).where(m.ClassWork.class_id == class_id, m.ClassWork.coursework_id.not_in([w.id for w in works] or [""]))
                    .values(gone=True))
    return Synced(len(on_roster), len(works), n_subs)
