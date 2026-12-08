"""The lessons of some classes between two dates, as both the console and the student page are told them."""
from datetime import date
from typing import Any

from sqlalchemy import or_, select

from cortex_leads.core.timefmt import wire_date
from cortex_leads.db import models as m
from cortex_leads.timetable import occurrences as occ


async def lessons_between(s: Any, classes: list[m.Class], first: date, last: date) -> list[dict[str, Any]]:
    """The caller has already decided which classes may be seen."""
    names = {c.id: c.name for c in classes}
    if not names:
        return []
    slots = list((await s.execute(select(m.ClassSchedule).where(m.ClassSchedule.class_id.in_(names)))).scalars())
    changes = list((await s.execute(select(m.ScheduleChange).where(m.ScheduleChange.class_id.in_(names)))).scalars())
    found = occ.expand(slots, changes, first, last)
    made = list((await s.execute(select(m.ClassSession).where(m.ClassSession.class_id.in_(names), or_(
        m.ClassSession.slot_date.in_([o.slot_date for o in found if o.slot_date]),
        m.ClassSession.change_id.in_([o.change_id for o in found if o.change_id and not o.slot_id]))))).scalars())
    by_slot = {(d.slot_id, d.slot_date): d.id for d in made if d.slot_id}
    by_change = {d.change_id: d.id for d in made if d.change_id}

    def row(o: occ.Occurrence) -> dict[str, Any]:
        session_id = by_slot.get((o.slot_id, o.slot_date)) if o.slot_id else by_change.get(o.change_id)
        return {"class_id": str(o.class_id), "class_name": names[o.class_id], "date": wire_date(o.date), "start_min": o.start_min,
                "minutes": o.minutes, "place": o.place, "status": o.status, "note": o.note,
                "slot_id": str(o.slot_id) if o.slot_id else None, "slot_date": wire_date(o.slot_date),
                "change_id": str(o.change_id) if o.change_id else None, "session_id": str(session_id) if session_id else None}

    return [row(o) for o in sorted(found, key=lambda o: (o.date, o.start_min, names[o.class_id]))]
