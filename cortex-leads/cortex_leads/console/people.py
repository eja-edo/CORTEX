"""Hồ sơ học sinh (DESIGN 2026-12-07): the list of students and one student across the classes they are in. A person here is the rows of
one child in several classes, joined by their account or their Google id (`progress.people`). What the caller sees is held to their classes:
a teacher sees a student only in the classes they were given, and a class of the student's that is not theirs is not shown, not even counted.
Both endpoints list, so they keep `need("grading.use")` and narrow themselves with `my_classes` (tests/console/test_teacher.py). The email
of the student's account is the owner's to see (`team.manage`). Every number is counted by code; no model is asked."""
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, HTTPException
from sqlalchemy import select

from cortex_leads.auth.perms import Perm
from cortex_leads.console.auth import Session, need
from cortex_leads.console.progress import NO_NAME, portal_of
from cortex_leads.console.scope import ensure_class, my_classes
from cortex_leads.core.timefmt import wire
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.progress import attention
from cortex_leads.progress import people as pp
from cortex_leads.progress.attendance import Tally

router = APIRouter()
GONE = {"code": "NOT_FOUND", "message": "Không tìm thấy mục này"}


def _class(c: m.Class) -> dict[str, Any]:
    return {"id": str(c.id), "name": c.name, "active": c.active}


def _who(p: pp.Person, sess: Session) -> dict[str, Any]:
    owner = sess.can(Perm.TEAM_MANAGE)
    return {"id": str(p.anchor.id), "name": p.name or NO_NAME, "aliases": p.aliases, "portal": portal_of(p.login),
            "email": p.login.email if owner and p.login else None, "account_id": str(p.login.id) if owner and p.login else None}


def _synced(rows: list[tuple[m.Student, m.Class]]) -> str | None:
    """The oldest of the classes' last reads from Classroom: the list is only as fresh as that."""
    last: dict[UUID, datetime] = {}
    for st, c in rows:
        if st.origin == "classroom" and st.synced_at and (c.id not in last or st.synced_at > last[c.id]):
            last[c.id] = st.synced_at
    return wire(min(last.values())) if last else None


@router.get("/students/overview")
async def overview(sess: Session = need(Perm.GRADING_USE)) -> dict[str, Any]:
    """Every student of the caller's classes, one row per person: their classes, their counts summed over the classes they are in now, and
    the rules they break (`progress.attention`), each with its class. An average grade is not summed across classes: it is in the profile."""
    now = datetime.now(UTC)
    async with tenant_session(sess.caller.tenant_id) as s:
        mine = await my_classes(s, sess)
        classes = list((await s.execute(select(m.Class).where(m.Class.listed.is_(True), pp.in_classes(mine))
                                        .order_by(m.Class.name))).scalars())
        rows = await pp.rows_in(s, mine)
        people = await pp.group(s, rows)
        facts: dict[UUID, attention.Facts] = {}
        for c in {c.id: c for _, c in rows}.values():
            facts |= (await pp.class_facts(s, c, now)).facts
    out = []
    for p in people:
        given = done = missing = late = videos = watched = owed = 0
        roll, notes, flags = Tally(), {"praise": 0, "needs_work": 0, "reminder": 0}, []
        for st, c in p.current:
            f = facts[st.id]
            given, done, missing, late = given + f.summary.given, done + f.summary.done, missing + f.summary.missing, late + f.summary.late
            videos, watched, owed = videos + f.videos, watched + f.watched, owed + f.owed
            for k in ("marked", "present", "late", "absent", "excused"):
                setattr(roll, k, getattr(roll, k) + getattr(f.roll, k))
            for k, n in f.notes.items():
                notes[k] = notes.get(k, 0) + n
            flags += [x | {"class_id": str(c.id), "class_name": c.name} for x in attention.flags(f)]
        out.append(_who(p, sess) | {
            "active": bool(p.current),
            "classes": [{"id": str(c.id), "name": c.name, "student_id": str(st.id), "current": st.active and c.active} for st, c in p.rows],
            "summary": {"given": given, "done": done, "missing": missing, "late": late}, "attendance": roll.wire(), "notes": notes,
            "videos": {"total": videos, "watched": watched, "owed": owed}, "flags": sorted(flags, key=lambda x: attention.CODES.index(x["code"]))})
    out.sort(key=lambda x: (not x["active"], x["name"].casefold()))
    return {"classes": [_class(c) for c in classes], "synced_at": _synced(rows), "people": out}


@router.get("/students/people/{student_id}")
async def profile(student_id: UUID, sess: Session = need(Perm.GRADING_USE)) -> dict[str, Any]:
    """One student: who they are, and each class of theirs the caller may see with their counts in it. `student_id` is any of their rows; a
    row of a class the caller does not hold answers like one that does not exist."""
    now = datetime.now(UTC)
    async with tenant_session(sess.caller.tenant_id) as s:
        st = await s.get(m.Student, student_id)
        cls = await s.get(m.Class, st.class_id) if st else None
        if st is None or cls is None or not cls.listed:
            raise HTTPException(404, GONE)
        await ensure_class(s, sess, st.class_id)
        p = await pp.person_of(s, st, await my_classes(s, sess))
        classes = []
        for row, c in p.rows:
            cf = await pp.class_facts(s, c, now, only=row.id)
            f = cf.facts[row.id]
            asked, got = await pp.quiz_of(s, c.id, [row.id])
            classes.append({"class": _class(c), "student_id": str(row.id), "active": row.active, "current": row.active and c.active,
                            "synced_at": wire(row.synced_at) if row.origin == "classroom" else None, **f.wire(),
                            "quiz": pp.quiz_total(asked, got.get(row.id, {})), "flags": attention.flags(f)})
    return {"student": _who(p, sess), "classes": classes}
