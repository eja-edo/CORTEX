"""Lịch học (Q3, docs/PHIEU-quanly.md §5): the week of every class a person may see, and for one class its weekly slots, the lessons called
off or moved, and the makeups. A change is told to the class's students and teachers (WP72, `notify/inbox.py`), not to who made it."""
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import exists, or_, select

from cortex_leads.auth.perms import Perm
from cortex_leads.console.auth import Session, need
from cortex_leads.console.scope import my_classes, need_class
from cortex_leads.console.trail import audit
from cortex_leads.core.timefmt import WEEKDAYS_VI, local, tenant_tz, vi_date, wire_date
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.notify import inbox
from cortex_leads.timetable import days
from cortex_leads.timetable import occurrences as occ
from cortex_leads.timetable.view import lessons_between

router = APIRouter()
Day = date  # a body field here is itself called `date`
MAX_RANGE_DAYS = 62
WEEKDAYS = WEEKDAYS_VI


def _refuse(code: str, message: str, status: int = 422) -> HTTPException:
    return HTTPException(status, {"code": code, "message": message})


def _text(value: str | None) -> str | None:
    return " ".join((value or "").split()) or None


async def _class(s: Any, class_id: UUID) -> m.Class:
    cls = await s.get(m.Class, class_id)
    if cls is None:
        raise _refuse("NOT_FOUND", "Không có lớp này", 404)
    return cls


async def _slot(s: Any, class_id: UUID, slot_id: UUID) -> m.ClassSchedule:
    slot = await s.get(m.ClassSchedule, slot_id, with_for_update=True)
    if slot is None or slot.class_id != class_id:  # another class's slot answers like no slot at all
        raise _refuse("NOT_FOUND", "Không có khung giờ này", 404)
    return slot


async def _change(s: Any, class_id: UUID, change_id: UUID) -> m.ScheduleChange:
    change = await s.get(m.ScheduleChange, change_id, with_for_update=True)
    if change is None or change.class_id != class_id:
        raise _refuse("NOT_FOUND", "Không có thay đổi này", 404)
    return change


async def _today(s: Any, sess: Session, now: datetime) -> tuple[date, str]:
    tz = await tenant_tz(s, sess.caller.tenant_id)
    return local(now, tz).date(), tz


def _slot_row(x: m.ClassSchedule) -> dict[str, Any]:
    return {"id": str(x.id), "weekday": x.weekday, "start_min": x.start_min, "minutes": x.minutes, "place": x.place,
            "valid_from": wire_date(x.valid_from), "valid_to": wire_date(x.valid_to)}


def _audit(sess: Session, s: Any, action: str, summary: str, cls: m.Class) -> Any:
    return audit(sess, s, "config", action, summary, obj=("class", str(cls.id), cls.name))


async def _tell(s: Any, sess: Session, cls: m.Class, event: str, data: dict[str, Any], now: datetime, *days_touched: date | None) -> None:
    """Tells the class about a change, unless everything it touched is already past. `days_touched`: the dates of the lessons it is about."""
    today, _ = await _today(s, sess, now)
    dates = [d for d in days_touched if d is not None]
    if dates and max(dates) < today:
        return
    await inbox.tell(s, sess.caller.tenant_id, cls.id, "schedule", {"event": event, **data}, now=now, but=sess.user_id)


def _lesson_data(o: occ.Occurrence) -> dict[str, Any]:
    return {"date": wire_date(o.date), "start_min": o.start_min, "place": o.place}


def _slot_data(x: m.ClassSchedule) -> dict[str, Any]:
    return {"weekday": x.weekday, "start_min": x.start_min}


@router.get("/schedule")
async def week(first: date, last: date, class_id: UUID | None = None, sess: Session = need(Perm.LESSONS_READ)) -> dict[str, Any]:
    """The lessons between two dates, of the running classes this person may see."""
    if last < first or (last - first).days >= MAX_RANGE_DAYS:
        raise _refuse("BAD_RANGE", "Khoảng ngày không hợp lệ")
    async with tenant_session(sess.caller.tenant_id) as s:
        today, _ = await _today(s, sess, datetime.now(UTC))
        q = select(m.Class).where(m.Class.active.is_(True), m.Class.listed.is_(True)).order_by(m.Class.name)
        mine = await my_classes(s, sess)
        if mine is not None:
            q = q.where(m.Class.id.in_(mine))
        classes = list((await s.execute(q)).scalars())
        shown = [c for c in classes if class_id is None or c.id == class_id]
        items = await lessons_between(s, shown, first, last)
    return {"today": wire_date(today), "classes": [{"id": str(c.id), "name": c.name} for c in classes], "items": items}


@router.get("/schedule-slots")
async def weekly_slots(sess: Session = need(Perm.LESSONS_READ)) -> dict[str, Any]:
    """The weekly slots, still running or yet to start, of every running class this person may see: what a new slot is laid beside so that
    it does not fall on another. A teacher is shown their own classes only, as everywhere."""
    async with tenant_session(sess.caller.tenant_id) as s:
        today, _ = await _today(s, sess, datetime.now(UTC))
        q = (select(m.ClassSchedule, m.Class.name).join(m.Class, m.Class.id == m.ClassSchedule.class_id)
             .where(m.Class.active.is_(True), m.Class.listed.is_(True), or_(m.ClassSchedule.valid_to.is_(None), m.ClassSchedule.valid_to >= today))
             .order_by(m.Class.name, m.ClassSchedule.weekday, m.ClassSchedule.start_min))
        mine = await my_classes(s, sess)
        if mine is not None:
            q = q.where(m.Class.id.in_(mine))
        rows = (await s.execute(q)).all()
    return {"today": wire_date(today), "slots": [_slot_row(x) | {"class_id": str(x.class_id), "class_name": name} for x, name in rows]}


@router.get("/classes/{class_id}/schedule")
async def class_schedule(class_id: UUID, sess: Session = need_class(Perm.LESSONS_READ)) -> dict[str, Any]:
    """The class's weekly slots that still run or are yet to start."""
    async with tenant_session(sess.caller.tenant_id) as s:
        cls = await _class(s, class_id)
        today, _ = await _today(s, sess, datetime.now(UTC))
        slots = list((await s.execute(select(m.ClassSchedule).where(
            m.ClassSchedule.class_id == class_id, or_(m.ClassSchedule.valid_to.is_(None), m.ClassSchedule.valid_to >= today))
            .order_by(m.ClassSchedule.weekday, m.ClassSchedule.start_min))).scalars())
    return {"class": {"id": str(cls.id), "name": cls.name}, "today": wire_date(today), "slots": [_slot_row(x) for x in slots]}


class Time(BaseModel):
    start_min: int = Field(ge=0, le=1439)
    minutes: int = Field(ge=15, le=480)
    place: str | None = Field(default=None, max_length=300)


class NewSlots(Time):
    weekdays: list[int] = Field(min_length=1, max_length=7)  # 0 = Monday
    valid_from: date | None = None  # None: today
    valid_to: date | None = None

    @model_validator(mode="after")
    def _checks(self) -> "NewSlots":
        if any(d not in range(7) for d in self.weekdays):
            raise ValueError("weekday 0..6")
        return self


@router.post("/classes/{class_id}/schedule", status_code=201)
async def add_slots(class_id: UUID, body: NewSlots, sess: Session = need_class(Perm.CLASSES_EDIT)) -> dict[str, Any]:
    """One slot per weekday named. Lessons before today are never made from it: a class that started earlier keeps the days it has."""
    async with tenant_session(sess.caller.tenant_id) as s:
        cls = await _class(s, class_id)
        today, _ = await _today(s, sess, datetime.now(UTC))
        first = body.valid_from or today
        if body.valid_to is not None and body.valid_to < first:
            raise _refuse("BAD_RANGE", "Ngày kết thúc phải sau ngày bắt đầu")
        have = list((await s.execute(select(m.ClassSchedule).where(m.ClassSchedule.class_id == class_id))).scalars())
        made = []
        for weekday in sorted(set(body.weekdays)):
            same = [x for x in have if x.weekday == weekday and x.start_min == body.start_min and (x.valid_to is None or x.valid_to >= first)]
            starts_on = first
            if same and first == today and all(x.valid_to == today for x in same):  # stopped today, its lesson today kept: this one follows from tomorrow
                starts_on = today + timedelta(days=1)
            elif same:
                raise _refuse("DUPLICATE_SLOT", f"Lớp đã có khung giờ này vào {WEEKDAYS[weekday]}", 409)
            slot = m.ClassSchedule(tenant_id=sess.caller.tenant_id, class_id=class_id, weekday=weekday, start_min=body.start_min,
                                   minutes=body.minutes, place=_text(body.place), valid_from=starts_on, valid_to=body.valid_to,
                                   made_through=today - timedelta(days=1), created_by=sess.actor)
            s.add(slot)
            made.append(slot)
        await s.flush()
        await _tell(s, sess, cls, "slots_added", {"weekdays": [x.weekday for x in made], "start_min": body.start_min, "place": _text(body.place),
                                                  "from": wire_date(min(x.valid_from for x in made))}, datetime.now(UTC), body.valid_to)
        await _audit(sess, s, "schedule.added", f"Thêm lịch học cho lớp {cls.name}: {', '.join(WEEKDAYS[x.weekday] for x in made)}", cls)
        return {"slots": [_slot_row(x) for x in made]}


class SlotEdit(BaseModel):
    """Only the place and the last date: another day or time is a new slot, so that what already happened keeps its own."""
    place: str | None = Field(default=None, max_length=300)
    valid_to: date | None = None


@router.patch("/classes/{class_id}/schedule/{slot_id}")
async def edit_slot(class_id: UUID, slot_id: UUID, body: SlotEdit, sess: Session = need_class(Perm.CLASSES_EDIT)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        cls = await _class(s, class_id)
        slot = await _slot(s, class_id, slot_id)
        now = datetime.now(UTC)
        place_before, until_before = slot.place, slot.valid_to
        if "place" in body.model_fields_set:
            slot.place = _text(body.place)
        if "valid_to" in body.model_fields_set:
            if body.valid_to is not None and body.valid_to < slot.valid_from - timedelta(days=1):
                raise _refuse("BAD_RANGE", "Ngày kết thúc phải sau ngày bắt đầu")
            slot.valid_to = body.valid_to
            if body.valid_to is not None:  # changes to lessons that will not happen go with them
                for c in (await s.execute(select(m.ScheduleChange).where(m.ScheduleChange.slot_id == slot.id, m.ScheduleChange.on_date > body.valid_to))).scalars():
                    await s.delete(c)
        if slot.place != place_before:
            await _tell(s, sess, cls, "slot_place", _slot_data(slot) | {"place": slot.place}, now, slot.valid_to)
        if slot.valid_to != until_before:
            await _tell(s, sess, cls, "slot_until", _slot_data(slot) | {"last": wire_date(slot.valid_to)}, now, slot.valid_to, until_before)
        await _audit(sess, s, "schedule.edited", f"Sửa lịch học {WEEKDAYS[slot.weekday]} của lớp {cls.name}", cls)
        return _slot_row(slot)


@router.delete("/classes/{class_id}/schedule/{slot_id}")
async def end_slot(class_id: UUID, slot_id: UUID, sess: Session = need_class(Perm.CLASSES_EDIT)) -> dict[str, Any]:
    """Stops the slot from today on. One that never had a lesson is removed; one that did keeps its past, ending yesterday."""
    async with tenant_session(sess.caller.tenant_id) as s:
        cls = await _class(s, class_id)
        slot = await _slot(s, class_id, slot_id)
        today, _ = await _today(s, sess, datetime.now(UTC))
        used = (await s.execute(select(exists().where(m.ClassSession.slot_id == slot.id)))).scalar_one()
        label = WEEKDAYS[slot.weekday]
        if slot.valid_to is None or slot.valid_to >= today:
            await _tell(s, sess, cls, "slot_ended", _slot_data(slot), datetime.now(UTC))
        if slot.valid_from >= today and not used:
            await s.delete(slot)
        else:
            # a slot whose lesson today already has its day keeps today, so that day stays tied to it
            held_today = (await s.execute(select(exists().where(m.ClassSession.slot_id == slot.id, m.ClassSession.slot_date == today)))).scalar_one()
            slot.valid_to = today if held_today else today - timedelta(days=1)
            for c in (await s.execute(select(m.ScheduleChange).where(m.ScheduleChange.slot_id == slot.id, m.ScheduleChange.on_date > slot.valid_to))).scalars():
                await s.delete(c)
        await _audit(sess, s, "schedule.ended", f"Dừng lịch học {label} của lớp {cls.name}", cls)
    return {"ended": str(slot_id)}


async def _is_empty(s: Any, day: m.ClassSession) -> bool:
    """Nothing was put into this day by anyone: it may go with its lesson."""
    if day.topic_id is not None:
        return False
    for model in (m.Lesson, m.MediaUpload, m.ClassMaterial, m.Attendance, m.Assignment, m.LessonNote, m.SessionQuestionSet):
        if (await s.execute(select(exists().where(model.session_id == day.id)))).scalar_one():
            return False
    return True


class Change(BaseModel):
    slot_id: UUID
    date: Day  # the date the slot falls on
    cancelled: bool = False
    new_date: Day | None = None  # moved: any of these differs from the slot
    start_min: int | None = Field(default=None, ge=0, le=1439)
    minutes: int | None = Field(default=None, ge=15, le=480)
    place: str | None = Field(default=None, max_length=300)
    note: str | None = Field(default=None, max_length=200)


@router.put("/classes/{class_id}/schedule-changes")
async def change_lesson(class_id: UUID, body: Change, sess: Session = need_class(Perm.CLASSES_EDIT)) -> dict[str, Any]:
    """Calls off or moves one lesson of a weekly slot. A day already made for it moves with it; called off, it goes only if nothing is in it."""
    now = datetime.now(UTC)
    async with tenant_session(sess.caller.tenant_id) as s:
        cls = await _class(s, class_id)
        slot = await _slot(s, class_id, body.slot_id)
        _, tz = await _today(s, sess, now)
        if not occ.falls_on(slot, body.date):
            raise _refuse("NO_LESSON", "Lịch không có buổi nào vào ngày này")
        change = (await s.execute(select(m.ScheduleChange).where(m.ScheduleChange.slot_id == slot.id, m.ScheduleChange.on_date == body.date))).scalar_one_or_none()
        if change is None:
            change = m.ScheduleChange(tenant_id=sess.caller.tenant_id, class_id=class_id, slot_id=slot.id, on_date=body.date, created_by=sess.actor)
        before = occ.of_slot(slot, body.date, change if change.id is not None else None)  # no id: no change was there
        change.cancelled, change.note, change.made = body.cancelled, _text(body.note), False
        if body.cancelled:
            change.new_date = change.new_start_min = change.new_minutes = change.new_place = None
        else:
            change.new_date = body.new_date or body.date
            change.new_start_min = slot.start_min if body.start_min is None else body.start_min
            change.new_minutes = body.minutes or slot.minutes
            change.new_place = _text(body.place) if "place" in body.model_fields_set else slot.place
        day = (await s.execute(select(m.ClassSession).where(m.ClassSession.slot_id == slot.id, m.ClassSession.slot_date == body.date))).scalar_one_or_none()
        if day is not None:
            if body.cancelled:
                if not await _is_empty(s, day):
                    raise _refuse("DAY_HAS_WORK", "Buổi này đã có nội dung (bản ghi, tài liệu, bài tập hoặc điểm danh). Dời sang ngày khác, hoặc xoá buổi ở trang lớp trước.", 409)
                await s.delete(day)
            else:
                day.held_on = change.new_date
        s.add(change)
        await s.flush()
        after = occ.of_slot(slot, body.date, change)
        same = (before.status == "cancelled") == (after.status == "cancelled") and before.note == after.note \
            and (before.date, before.start_min, before.minutes, before.place) == (after.date, after.start_min, after.minutes, after.place)
        if not same:
            if body.cancelled:
                await _tell(s, sess, cls, "cancelled", _lesson_data(before) | {"place": None, "note": after.note}, now, before.date)
            else:
                moved = before.status == "cancelled" or (before.date, before.start_min) != (after.date, after.start_min)
                if moved:
                    await _tell(s, sess, cls, "moved", _lesson_data(after) | {"old_date": wire_date(before.date), "old_start_min": before.start_min,
                                                                              "note": after.note}, now, before.date, after.date)
                else:
                    await _tell(s, sess, cls, "place", _lesson_data(after) | {"note": after.note}, now, after.date)
        what = "Cho nghỉ" if body.cancelled else "Đổi lịch"
        await _audit(sess, s, "schedule.cancelled" if body.cancelled else "schedule.moved", f"{what} buổi {vi_date(body.date, tz, now)} của lớp {cls.name}", cls)
        return {"change_id": str(change.id)}


class PlaceOf(BaseModel):
    """Which lesson (a slot with its date, or a makeup) is held where."""
    slot_id: UUID | None = None
    date: Day | None = None  # with slot_id: the date the slot falls on
    change_id: UUID | None = None  # a makeup
    place: str | None = Field(default=None, max_length=300)

    @model_validator(mode="after")
    def _one(self) -> "PlaceOf":
        if (self.slot_id is None) == (self.change_id is None) or (self.slot_id is None) != (self.date is None):
            raise ValueError("slot_id with date, or change_id")
        return self


def _as_the_slot(change: m.ScheduleChange, slot: m.ClassSchedule) -> bool:
    """Nothing about this lesson differs from the weekly timetable any more."""
    return (change.note is None and change.new_date == change.on_date and change.new_start_min == slot.start_min
            and change.new_minutes == slot.minutes and change.new_place == slot.place)


@router.put("/classes/{class_id}/schedule-place")
async def set_place(class_id: UUID, body: PlaceOf, sess: Session = need_class(Perm.CLASSES_EDIT)) -> dict[str, Any]:
    """The room or link of one lesson, its date and time left as they are. That lesson only: the weekly slot keeps its own."""
    now = datetime.now(UTC)
    place = _text(body.place)
    async with tenant_session(sess.caller.tenant_id) as s:
        cls = await _class(s, class_id)
        _, tz = await _today(s, sess, now)
        slot = None
        if body.slot_id is None:
            change = await _change(s, class_id, body.change_id)
            if change.slot_id is not None:
                raise _refuse("NO_LESSON", "Đây không phải buổi học bù")
        else:
            slot = await _slot(s, class_id, body.slot_id)
            if not occ.falls_on(slot, body.date):
                raise _refuse("NO_LESSON", "Lịch không có buổi nào vào ngày này")
            change = (await s.execute(select(m.ScheduleChange).where(m.ScheduleChange.slot_id == slot.id, m.ScheduleChange.on_date == body.date))).scalar_one_or_none()
        if change is not None and change.cancelled:
            raise _refuse("CANCELLED", "Buổi này đã cho nghỉ", 409)
        place_before = change.new_place if change is not None else slot.place
        if change is None and place != slot.place:
            # `made` as it stood for the slot: a day the worker already made (and a teacher may have deleted) is not made again
            change = m.ScheduleChange(tenant_id=sess.caller.tenant_id, class_id=class_id, slot_id=slot.id, on_date=body.date,
                                      new_date=body.date, new_start_min=slot.start_min, new_minutes=slot.minutes,
                                      made=slot.made_through is not None and body.date <= slot.made_through, created_by=sess.actor)
            s.add(change)
        if change is not None:
            change.new_place = place
            held_on = change.new_date
            if place != place_before:
                await _tell(s, sess, cls, "place", {"date": wire_date(held_on), "start_min": change.new_start_min, "place": place}, now, held_on)
            if slot is not None and _as_the_slot(change, slot):  # back to the weekly place: no change is left behind
                if change.made and (slot.made_through is None or slot.made_through < change.on_date):
                    slot.made_through = change.on_date
                await s.delete(change)
            await _audit(sess, s, "schedule.place", f"Sửa phòng/link buổi {vi_date(held_on, tz, now)} của lớp {cls.name}", cls)
    return {"place": place}


class Makeup(Time):
    date: Day
    note: str | None = Field(default=None, max_length=200)


@router.post("/classes/{class_id}/schedule-makeups", status_code=201)
async def add_makeup(class_id: UUID, body: Makeup, sess: Session = need_class(Perm.CLASSES_EDIT)) -> dict[str, Any]:
    now = datetime.now(UTC)
    async with tenant_session(sess.caller.tenant_id) as s:
        cls = await _class(s, class_id)
        today, tz = await _today(s, sess, now)
        if body.date < today:
            raise _refuse("PAST_DATE", "Buổi học bù phải từ hôm nay trở đi")
        change = m.ScheduleChange(tenant_id=sess.caller.tenant_id, class_id=class_id, new_date=body.date, new_start_min=body.start_min,
                                  new_minutes=body.minutes, new_place=_text(body.place), note=_text(body.note), created_by=sess.actor)
        s.add(change)
        await s.flush()
        await _tell(s, sess, cls, "makeup", _lesson_data(occ.of_makeup(change)) | {"note": change.note}, now, body.date)
        await _audit(sess, s, "schedule.makeup", f"Thêm buổi học bù ngày {vi_date(body.date, tz, now)} cho lớp {cls.name}", cls)
        return {"change_id": str(change.id)}


@router.delete("/classes/{class_id}/schedule-changes/{change_id}")
async def undo_change(class_id: UUID, change_id: UUID, sess: Session = need_class(Perm.CLASSES_EDIT)) -> dict[str, Any]:
    """A moved or called-off lesson goes back to the weekly timetable; a makeup is removed, with its day if nothing is in it."""
    async with tenant_session(sess.caller.tenant_id) as s:
        cls = await _class(s, class_id)
        change = await _change(s, class_id, change_id)
        now = datetime.now(UTC)
        if change.slot_id is None:
            if not change.cancelled:
                await _tell(s, sess, cls, "makeup_removed", {"date": wire_date(change.new_date), "start_min": change.new_start_min}, now, change.new_date)
        else:
            slot = await _slot(s, class_id, change.slot_id)
            await _tell(s, sess, cls, "restored", _lesson_data(occ.of_slot(slot, change.on_date, None)), now, change.on_date, change.new_date)
        if change.slot_id is None:
            day = (await s.execute(select(m.ClassSession).where(m.ClassSession.change_id == change.id))).scalar_one_or_none()
            if day is not None and await _is_empty(s, day):
                await s.delete(day)  # one with something in it stays on the class page, untied
        else:
            day = (await s.execute(select(m.ClassSession).where(m.ClassSession.slot_id == change.slot_id, m.ClassSession.slot_date == change.on_date))).scalar_one_or_none()
            if day is not None:
                day.held_on = change.on_date
        await s.delete(change)
        await _audit(sess, s, "schedule.restored", f"Bỏ thay đổi lịch của lớp {cls.name}", cls)
    return {"deleted": str(change_id)}


class Open(BaseModel):
    slot_id: UUID | None = None
    date: Day | None = None  # with slot_id: the date the slot falls on
    change_id: UUID | None = None  # a makeup

    @model_validator(mode="after")
    def _one(self) -> "Open":
        if (self.slot_id is None) == (self.change_id is None) or (self.slot_id is None) != (self.date is None):
            raise ValueError("slot_id with date, or change_id")
        return self


@router.post("/classes/{class_id}/schedule-open")
async def open_day(class_id: UUID, body: Open, sess: Session = need_class(Perm.CLASSES_EDIT)) -> dict[str, Any]:
    """The lesson day behind one lesson of the timetable, made now if there is none yet."""
    now = datetime.now(UTC)
    async with tenant_session(sess.caller.tenant_id) as s:
        cls = await _class(s, class_id)
        _, tz = await _today(s, sess, now)
        if body.slot_id is not None:
            slot = await _slot(s, class_id, body.slot_id)
            if not occ.falls_on(slot, body.date):
                raise _refuse("NO_LESSON", "Lịch không có buổi nào vào ngày này")
            change = (await s.execute(select(m.ScheduleChange).where(m.ScheduleChange.slot_id == slot.id, m.ScheduleChange.on_date == body.date))).scalar_one_or_none()
            lesson = occ.of_slot(slot, body.date, change)
        else:
            change = await _change(s, class_id, body.change_id)
            if change.slot_id is not None:
                raise _refuse("NO_LESSON", "Đây không phải buổi học bù")
            lesson = occ.of_makeup(change)
        if lesson.status == "cancelled":
            raise _refuse("CANCELLED", "Buổi này đã cho nghỉ", 409)
        day, new = await days.ensure(s, sess.caller.tenant_id, lesson, by=sess.actor, tz=tz, now=now)
        if new:
            await _audit(sess, s, "class_session.created", f"Thêm buổi học {day.title} cho lớp {cls.name}", cls)
        return {"session_id": str(day.id)}
