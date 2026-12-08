"""When a class meets. Pure: weekly slots and the changes to them in, the lessons between two dates out. Dates and `start_min` are the
business's own calendar and clock."""
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from cortex_leads.db import models as m


@dataclass(frozen=True)
class Occurrence:
    class_id: UUID
    date: date
    start_min: int
    minutes: int
    place: str | None
    status: str  # regular | moved | cancelled | makeup
    slot_id: UUID | None = None
    slot_date: date | None = None  # the date the slot fell on before any move
    change_id: UUID | None = None
    note: str | None = None


def starts(day: date, start_min: int, tz: str) -> datetime:
    return datetime.combine(day, time(start_min // 60, start_min % 60), tzinfo=ZoneInfo(tz))


def falls_on(slot: m.ClassSchedule, day: date) -> bool:
    return day.weekday() == slot.weekday and day >= slot.valid_from and (slot.valid_to is None or day <= slot.valid_to)


def of_slot(slot: m.ClassSchedule, day: date, change: m.ScheduleChange | None) -> Occurrence:
    """The lesson `slot` has on `day` (a date it falls on), with what was changed about it."""
    base = {"class_id": slot.class_id, "slot_id": slot.id, "slot_date": day}
    if change is None:
        return Occurrence(date=day, start_min=slot.start_min, minutes=slot.minutes, place=slot.place, status="regular", **base)
    if change.cancelled:
        return Occurrence(date=day, start_min=slot.start_min, minutes=slot.minutes, place=slot.place, status="cancelled",
                          change_id=change.id, note=change.note, **base)
    return Occurrence(date=change.new_date, start_min=change.new_start_min, minutes=change.new_minutes, place=change.new_place,
                      status="moved", change_id=change.id, note=change.note, **base)


def of_makeup(change: m.ScheduleChange) -> Occurrence:
    return Occurrence(class_id=change.class_id, date=change.new_date, start_min=change.new_start_min, minutes=change.new_minutes,
                      place=change.new_place, status="cancelled" if change.cancelled else "makeup", change_id=change.id, note=change.note)


def expand(slots: Iterable[m.ClassSchedule], changes: Iterable[m.ScheduleChange], first: date, last: date) -> list[Occurrence]:
    """Every lesson that takes place (or was called off) between `first` and `last`, both included, earliest first. A lesson moved out of
    the range leaves it; one moved into the range from outside is in it."""
    by_id = {x.id: x for x in slots}
    changed = {(c.slot_id, c.on_date): c for c in changes if c.slot_id is not None}
    out = [of_makeup(c) for c in changes if c.slot_id is None]
    for slot in by_id.values():
        day = first + timedelta(days=(slot.weekday - first.weekday()) % 7)
        while day <= last:
            if falls_on(slot, day):
                out.append(of_slot(slot, day, changed.get((slot.id, day))))
            day += timedelta(days=7)
    for (slot_id, on_date), c in changed.items():  # moved in from a date outside the range
        slot = by_id.get(slot_id)
        if slot and not c.cancelled and not first <= on_date <= last and falls_on(slot, on_date):
            out.append(of_slot(slot, on_date, c))
    return sorted((o for o in out if first <= o.date <= last), key=lambda o: (o.date, o.start_min, str(o.class_id)))
