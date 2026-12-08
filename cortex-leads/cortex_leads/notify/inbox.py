"""What people are told about their classes (WP72): the timetable changed, or a lesson starts in a few minutes. Told to the class's students
and to the teachers it was given to; never to the person who made the change. A row per person (`notice`) is the bell in the page; the worker
(`notify/notices.py`) pushes the same row to the browsers that asked."""
from collections.abc import Mapping
from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from cortex_leads.core.ids import uuid7
from cortex_leads.core.timefmt import WEEKDAYS_VI, vi_clock, vi_date, wire
from cortex_leads.db import models as m

SHOWN = 30
PUSH_FOR = timedelta(hours=24)  # a change not pushed within a day (no worker) is left to the bell


async def people(s: AsyncSession, class_id: UUID) -> list[tuple[str, UUID]]:
    """(column, id) of everyone who is told about this class."""
    logins = (await s.execute(
        select(m.StudentLogin.id).join(m.Student, (m.Student.login_id == m.StudentLogin.id) | (m.Student.user_ref == m.StudentLogin.google_sub))
        .where(m.Student.class_id == class_id, m.Student.active.is_(True), m.StudentLogin.status == "active").distinct())).scalars()
    teachers = (await s.execute(
        select(m.ClassTeacher.user_id).join(m.AppUser, m.AppUser.id == m.ClassTeacher.user_id)
        .where(m.ClassTeacher.class_id == class_id, m.AppUser.status == "active"))).scalars()
    return [("login_id", x) for x in logins] + [("user_id", x) for x in teachers]


async def tell(s: AsyncSession, tenant_id: UUID, class_id: UUID, kind: str, data: Mapping[str, Any], *, now: datetime,
               key: str | None = None, expires_at: datetime | None = None, but: UUID | None = None) -> int:
    """Writes one notice per person. `key`: what the notice is about, so that it is told once however often this is called (None: every call
    is news). `but`: the console person who did it. A class that is stopped or not listed tells nobody."""
    cls = await s.get(m.Class, class_id)
    if cls is None or not cls.active or not cls.listed:
        return 0
    key = key or str(uuid7())
    rows = [{"id": uuid7(), "tenant_id": tenant_id, "class_id": class_id, "kind": kind, "data": dict(data), who: ident,
             "dedupe_key": f"{key}:{ident}", "created_at": now, "expires_at": expires_at or now + PUSH_FOR}
            for who, ident in await people(s, class_id) if ident != but]
    made = 0
    for row in rows:
        done = await s.execute(insert(m.Notice).values(**row).on_conflict_do_nothing(constraint="uq_notice_tenant_id_dedupe_key"))
        made += done.rowcount
    return made


def _day(value: str, tz: str, now: datetime) -> str:
    d = date.fromisoformat(value)
    return f"{WEEKDAYS_VI[d.weekday()]} {vi_date(d, tz, now)}"


def _where(place: str | None, links: bool) -> str:
    if not place:
        return ""
    if place.startswith("https://"):
        return f"Link: {place}" if links else "Học qua link"  # the bell has a button for it
    return f"Địa điểm: {place}"


def words(kind: str, d: Mapping[str, Any], class_name: str, tz: str, now: datetime, *, links: bool = True) -> tuple[str, str]:
    """(title, body) of one notice. The only place its sentences are written. `links`: write a lesson's link out (a push has no button)."""
    at = vi_clock(d["start_min"])
    if kind == "reminder":
        return f"Sắp vào học: {class_name}", ". ".join(x for x in (f"Bắt đầu lúc {at}", _where(d.get("place"), links)) if x)
    event = d["event"]
    head, line = "Đổi lịch học", ""
    if event == "moved":
        old, new = f"{_day(d['old_date'], tz, now)} lúc {vi_clock(d['old_start_min'])}", f"{_day(d['date'], tz, now)} lúc {at}"
        line = f"Buổi {old} chuyển sang {new}"
    elif event == "cancelled":
        head, line = "Nghỉ học", f"Nghỉ buổi {_day(d['date'], tz, now)} lúc {at}"
    elif event == "place":
        head = "Đổi phòng/link"
        line = f"Buổi {_day(d['date'], tz, now)} lúc {at}" + ("" if d.get("place") else ": chưa có phòng/link")
    elif event == "makeup":
        head, line = "Học bù", f"Thêm buổi học bù {_day(d['date'], tz, now)} lúc {at}"
    elif event == "makeup_removed":
        head, line = "Bỏ buổi học bù", f"Không còn buổi học bù {_day(d['date'], tz, now)} lúc {at}"
    elif event == "restored":
        line = f"Buổi {_day(d['date'], tz, now)} học lại theo lịch tuần, lúc {at}"
    elif event == "slots_added":
        days = ", ".join(WEEKDAYS_VI[x] for x in d["weekdays"])
        head, line = "Lịch học mới", f"Học {days} lúc {at}, từ {vi_date(date.fromisoformat(d['from']), tz, now)}"
    elif event == "slot_place":
        head = "Đổi phòng/link"
        line = f"Các buổi {WEEKDAYS_VI[d['weekday']]} lúc {at}" + ("" if d.get("place") else ": chưa có phòng/link")
    elif event == "slot_until":
        last = f"đến hết ngày {vi_date(date.fromisoformat(d['last']), tz, now)}" if d.get("last") else "tiếp tục, không còn ngày kết thúc"
        line = f"Lịch {WEEKDAYS_VI[d['weekday']]} lúc {at} {last}"
    elif event == "slot_ended":
        line = f"Dừng lịch {WEEKDAYS_VI[d['weekday']]} lúc {at}"
    note = f"Lời nhắn: {d['note']}" if d.get("note") else ""
    return f"{head}: {class_name}", ". ".join(x for x in (line, _where(d.get("place"), links), note) if x)


def link_of(who: str, class_id: UUID) -> str:
    """The page of the app a notice opens (a path of the single-page app, under /app)."""
    return f"/student/classes/{class_id}" if who == "login_id" else "/schedule"


async def listing(s: AsyncSession, who: str, ident: UUID, tz: str, now: datetime) -> dict[str, Any]:
    mine = getattr(m.Notice, who) == ident
    rows = (await s.execute(select(m.Notice, m.Class.name).join(m.Class, m.Class.id == m.Notice.class_id).where(mine)
                            .order_by(m.Notice.created_at.desc(), m.Notice.id.desc()).limit(SHOWN))).all()
    unread = (await s.execute(select(func.count()).select_from(m.Notice).where(mine, m.Notice.read_at.is_(None)))).scalar_one()
    items = []
    for n, class_name in rows:
        title, body = words(n.kind, n.data, class_name, tz, now, links=False)
        place = n.data.get("place") or ""
        items.append({"id": str(n.id), "kind": n.kind, "title": title, "body": body, "at": wire(n.created_at), "read": n.read_at is not None,
                      "link": link_of(who, n.class_id), "join": place if place.startswith("https://") else None})
    return {"items": items, "unread": unread}


async def mark_read(s: AsyncSession, who: str, ident: UUID, ids: list[UUID] | None, now: datetime) -> None:
    q = update(m.Notice).where(getattr(m.Notice, who) == ident, m.Notice.read_at.is_(None))
    if ids is not None:
        q = q.where(m.Notice.id.in_(ids))
    await s.execute(q.values(read_at=now))


async def subscribe(s: AsyncSession, tenant_id: UUID, who: str, ident: UUID, *, endpoint: str, p256dh: str, auth: str, **sign_in: Any) -> None:
    """This browser now pushes to this person. Whoever of the same side (console / student) it pushed to before no longer gets anything."""
    column = getattr(m.PushSubscription, who)
    await s.execute(delete(m.PushSubscription).where(m.PushSubscription.endpoint == endpoint, column.is_not(None)))
    s.add(m.PushSubscription(tenant_id=tenant_id, endpoint=endpoint, p256dh=p256dh, auth=auth, **{who: ident}, **sign_in))


async def unsubscribe(s: AsyncSession, who: str, ident: UUID, endpoint: str) -> None:
    await s.execute(delete(m.PushSubscription).where(getattr(m.PushSubscription, who) == ident, m.PushSubscription.endpoint == endpoint))
