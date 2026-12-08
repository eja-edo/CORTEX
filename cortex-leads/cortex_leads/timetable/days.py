"""The lesson day (`class_session`) behind an occurrence: found, or made. Made when the lesson starts (the worker) or when a teacher opens it.
A day made here has no Classroom topic: the first work posted for it makes one (`grader/assignments.py`)."""
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import select

from cortex_leads.core.timefmt import local, vi_date
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.timetable import occurrences as occ

CATCH_UP_DAYS = 2  # a worker that was down makes the days it missed, this far back
MADE_BY = "system:timetable"


async def find(s: Any, o: occ.Occurrence) -> m.ClassSession | None:
    if o.slot_id is not None:
        q = select(m.ClassSession).where(m.ClassSession.slot_id == o.slot_id, m.ClassSession.slot_date == o.slot_date)
    else:
        q = select(m.ClassSession).where(m.ClassSession.change_id == o.change_id)
    return (await s.execute(q)).scalar_one_or_none()


async def ensure(s: Any, tenant_id: UUID, o: occ.Occurrence, *, by: str, tz: str, now: datetime) -> tuple[m.ClassSession, bool]:
    """(the day, whether it is new). A day a teacher already made by hand for that date, and not tied to another slot, is taken as this one."""
    day = await find(s, o)
    if day is not None:
        return day, False
    day = (await s.execute(select(m.ClassSession).where(
        m.ClassSession.class_id == o.class_id, m.ClassSession.held_on == o.date, m.ClassSession.slot_id.is_(None), m.ClassSession.change_id.is_(None))
        .order_by(m.ClassSession.created_at).limit(1))).scalar_one_or_none()
    new = day is None
    if day is None:
        title = ("Học bù " if o.status == "makeup" else "Buổi ") + vi_date(o.date, tz, now)
        day = m.ClassSession(tenant_id=tenant_id, class_id=o.class_id, title=title, held_on=o.date, created_by=by)
        s.add(day)
    if o.slot_id is not None:
        day.slot_id, day.slot_date = o.slot_id, o.slot_date
    else:
        day.change_id = o.change_id
    await s.flush()
    return day, new


async def make_due(tenant_id: UUID, tz: str, now: datetime) -> int:
    """Makes the day of every lesson that has started and has none yet. Each slot remembers how far it got, so a day deleted by a teacher
    stays deleted. Returns how many were made."""
    today = local(now, tz).date()
    first = today - timedelta(days=CATCH_UP_DAYS)
    made = 0
    async with tenant_session(tenant_id) as s:
        active = select(m.Class.id).where(m.Class.active.is_(True))
        slots = list((await s.execute(select(m.ClassSchedule).where(m.ClassSchedule.class_id.in_(active)).with_for_update(skip_locked=True))).scalars())
        changes = list((await s.execute(select(m.ScheduleChange).where(m.ScheduleChange.class_id.in_(active)))).scalars())
        by_slot = {x.id: x for x in slots}
        by_change = {c.id: c for c in changes}
        for o in occ.expand(slots, changes, first, today):
            if o.status == "cancelled" or occ.starts(o.date, o.start_min, tz) > now.astimezone(UTC):
                continue
            slot = by_slot.get(o.slot_id) if o.slot_id else None
            change = by_change.get(o.change_id) if o.change_id else None
            if o.slot_id is not None and slot is None:  # held by another worker's pass
                continue
            if change is not None:  # a moved lesson or a makeup: remembered on the change, its date being out of the slot's order
                if change.made:
                    continue
                change.made = True
            else:
                if slot.made_through is not None and o.date <= slot.made_through:
                    continue
                slot.made_through = o.date
            _, new = await ensure(s, tenant_id, o, by=MADE_BY, tz=tz, now=now)
            made += new
    return made
