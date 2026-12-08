"""Lịch học (Q3): the weekly slots of a class; the lessons they give; a lesson called off, moved or added; the lesson day made when one starts
or is opened, once; a teacher of another class reaches none of it; a student sees their own classes' timetable."""
from datetime import date, datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select
from support import PASSWORD, h, sign_in

from cortex_leads.auth.users import create_user
from cortex_leads.core.timefmt import local, wire_date
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.timetable import occurrences as occ
from cortex_leads.timetable.days import make_due

TZ = "Asia/Ho_Chi_Minh"
MON = date(2026, 12, 7)


def slot(**kw):
    return m.ClassSchedule(**({"id": UUID(int=1), "class_id": UUID(int=2), "weekday": 0, "start_min": 1110, "minutes": 90,
                               "valid_from": MON, "valid_to": None, "place": "P1"} | kw))


def change(**kw):
    return m.ScheduleChange(**({"id": UUID(int=3), "class_id": UUID(int=2), "slot_id": UUID(int=1), "on_date": MON, "cancelled": False} | kw))


def test_a_weekly_slot_gives_one_lesson_a_week_between_its_dates():
    got = occ.expand([slot(valid_to=MON + timedelta(days=14))], [], MON - timedelta(days=14), MON + timedelta(days=60))
    assert [o.date for o in got] == [MON, MON + timedelta(days=7), MON + timedelta(days=14)]
    assert {o.status for o in got} == {"regular"}


def test_a_lesson_moved_leaves_the_week_it_was_in_and_joins_the_one_it_goes_to():
    moved = change(new_date=MON + timedelta(days=9), new_start_min=480, new_minutes=60)
    assert occ.expand([slot()], [moved], MON, MON + timedelta(days=6)) == []
    there = occ.expand([slot()], [moved], MON + timedelta(days=7), MON + timedelta(days=13))
    assert [(o.date, o.status, o.slot_date) for o in there] == [(MON + timedelta(days=7), "regular", MON + timedelta(days=7)),
                                                                (MON + timedelta(days=9), "moved", MON)]


def test_a_lesson_called_off_stays_listed_and_a_makeup_is_added():
    off = change(cancelled=True, note="Cô bận")
    makeup = change(id=UUID(int=4), slot_id=None, on_date=None, new_date=MON + timedelta(days=2), new_start_min=600, new_minutes=90)
    got = occ.expand([slot()], [off, makeup], MON, MON + timedelta(days=6))
    assert [(o.status, o.note) for o in got] == [("cancelled", "Cô bận"), ("makeup", None)]


@pytest.fixture
async def room(world, seed):
    recap = await seed(m.Sandbox(tenant_id=world.t.id, name="lesson_recap", purpose="lesson_recap", profile_ref="lesson_recapper@1"))
    a = await seed(m.Class(tenant_id=world.t.id, name="Lớp A", recap_sandbox_id=recap.id, source_kind="local", source_ref="/a"))
    b = await seed(m.Class(tenant_id=world.t.id, name="Lớp B", recap_sandbox_id=recap.id, source_kind="local", source_ref="/b"))
    return {"a": a, "b": b}


def today() -> date:
    return local(datetime.now(ZoneInfo(TZ)), TZ).date()


async def owner(client, world, api_key_factory):
    _, key = await api_key_factory(world.t, "owner", None)
    client.cookies.clear()
    return await sign_in(client, key)


async def add(client, csrf, cls, *weekdays, **kw):
    body = {"weekdays": list(weekdays), "start_min": 1110, "minutes": 90, "place": " Phòng  2 "} | kw
    return await client.post(f"/api/v1/classes/{cls.id}/schedule", json=body, headers=h(csrf))


async def week(client, first, days=7, **params):
    r = await client.get("/api/v1/schedule", params={"first": wire_date(first), "last": wire_date(first + timedelta(days=days - 1))} | params)
    assert r.status_code == 200, r.text
    return r.json()["items"]


async def days_of(world, cls):
    async with tenant_session(world.t.id) as s:
        return list((await s.execute(select(m.ClassSession).where(m.ClassSession.class_id == cls.id).order_by(m.ClassSession.held_on))).scalars())


def at(day: date, hour: int) -> datetime:
    return datetime(day.year, day.month, day.day, hour, tzinfo=ZoneInfo(TZ))


async def test_slots_show_in_the_week_without_making_any_lesson_day(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    first = today() + timedelta(days=7)
    r = await add(app_client, csrf, room["a"], first.weekday(), (first.weekday() + 2) % 7)
    assert r.status_code == 201, r.text
    got = await week(app_client, first)
    assert [(x["class_name"], x["date"], x["place"], x["status"], x["session_id"]) for x in got] == [
        ("Lớp A", wire_date(first), "Phòng 2", "regular", None), ("Lớp A", wire_date(first + timedelta(days=2)), "Phòng 2", "regular", None)]
    assert await days_of(world, room["a"]) == []
    assert (await add(app_client, csrf, room["a"], first.weekday())).status_code == 409
    assert (await add(app_client, csrf, room["a"], 7)).status_code == 422
    assert (await app_client.get("/api/v1/schedule", params={"first": "2026-01-01", "last": "2026-12-31"})).status_code == 422


async def test_a_lesson_day_is_made_when_the_lesson_starts_once_and_stays_deleted(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    day = today() + timedelta(days=7)
    await add(app_client, csrf, room["a"], day.weekday(), valid_from=wire_date(day))
    assert await make_due(world.t.id, TZ, at(day, 18)) == 0  # 18:00, the lesson is at 18:30
    assert await make_due(world.t.id, TZ, at(day, 19)) == 1
    assert await make_due(world.t.id, TZ, at(day, 20)) == 0
    [made] = await days_of(world, room["a"])
    assert (made.held_on, made.slot_date, made.created_by, made.title.startswith("Buổi ")) == (day, day, "system:timetable", True)
    assert (await week(app_client, day))[0]["session_id"] == str(made.id)
    assert (await app_client.delete(f"/api/v1/sessions/{made.id}", headers=h(csrf))).status_code == 200
    assert await make_due(world.t.id, TZ, at(day, 21)) == 0
    assert await days_of(world, room["a"]) == []


async def test_opening_a_lesson_makes_its_day_or_takes_the_one_made_by_hand(app_client, world, api_key_factory, room, seed):
    csrf = await owner(app_client, world, api_key_factory)
    day = today() + timedelta(days=7)
    hand = await seed(m.ClassSession(tenant_id=world.t.id, class_id=room["a"].id, title="Ôn tập chương 1", held_on=day))
    slot_id = (await add(app_client, csrf, room["a"], day.weekday())).json()["slots"][0]["id"]
    body = {"slot_id": slot_id, "date": wire_date(day)}
    for _ in range(2):
        r = await app_client.post(f"/api/v1/classes/{room['a'].id}/schedule-open", json=body, headers=h(csrf))
        assert r.json() == {"session_id": str(hand.id)}, r.text
    later = await app_client.post(f"/api/v1/classes/{room['a'].id}/schedule-open", json=body | {"date": wire_date(day + timedelta(days=7))}, headers=h(csrf))
    assert later.status_code == 200 and later.json()["session_id"] != str(hand.id)
    wrong = await app_client.post(f"/api/v1/classes/{room['a'].id}/schedule-open", json=body | {"date": wire_date(day + timedelta(days=1))}, headers=h(csrf))
    assert wrong.status_code == 422 and "NO_LESSON" in wrong.text


async def test_a_lesson_moved_takes_its_day_along_and_one_with_work_is_not_called_off(app_client, world, api_key_factory, room, seed):
    csrf = await owner(app_client, world, api_key_factory)
    day = today() + timedelta(days=7)
    cls = room["a"]
    slot_id = (await add(app_client, csrf, cls, day.weekday())).json()["slots"][0]["id"]
    url = f"/api/v1/classes/{cls.id}/schedule-changes"
    opened = (await app_client.post(f"/api/v1/classes/{cls.id}/schedule-open", json={"slot_id": slot_id, "date": wire_date(day)}, headers=h(csrf))).json()
    to = day + timedelta(days=1)
    r = await app_client.put(url, json={"slot_id": slot_id, "date": wire_date(day), "new_date": wire_date(to), "start_min": 480}, headers=h(csrf))
    assert r.status_code == 200, r.text
    [x] = await week(app_client, day)
    assert (x["date"], x["start_min"], x["minutes"], x["place"], x["status"], x["session_id"]) == (wire_date(to), 480, 90, "Phòng 2", "moved", opened["session_id"])
    assert (await days_of(world, cls))[0].held_on == to
    await seed(m.ClassMaterial(tenant_id=world.t.id, class_id=cls.id, session_id=UUID(opened["session_id"]), file_id="f1", name="bai.pdf"))
    off = {"slot_id": slot_id, "date": wire_date(day), "cancelled": True, "note": "Cô bận"}
    assert (await app_client.put(url, json=off, headers=h(csrf))).status_code == 409
    assert (await week(app_client, day))[0]["status"] == "moved"  # refused: nothing changed
    r = await app_client.delete(f"{url}/{x['change_id']}", headers=h(csrf))
    assert r.status_code == 200 and (await days_of(world, cls))[0].held_on == day


async def test_calling_off_removes_an_empty_day_and_a_makeup_can_be_added_and_taken_back(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    day = today() + timedelta(days=7)
    cls = room["a"]
    slot_id = (await add(app_client, csrf, cls, day.weekday())).json()["slots"][0]["id"]
    await app_client.post(f"/api/v1/classes/{cls.id}/schedule-open", json={"slot_id": slot_id, "date": wire_date(day)}, headers=h(csrf))
    r = await app_client.put(f"/api/v1/classes/{cls.id}/schedule-changes", json={"slot_id": slot_id, "date": wire_date(day), "cancelled": True}, headers=h(csrf))
    assert r.status_code == 200 and await days_of(world, cls) == []
    assert await make_due(world.t.id, TZ, at(day, 23)) == 0
    makeup = {"date": wire_date(day + timedelta(days=2)), "start_min": 600, "minutes": 60, "note": "Bù buổi nghỉ"}
    made = (await app_client.post(f"/api/v1/classes/{cls.id}/schedule-makeups", json=makeup, headers=h(csrf))).json()["change_id"]
    assert [x["status"] for x in await week(app_client, day)] == ["cancelled", "makeup"]
    assert await make_due(world.t.id, TZ, at(day + timedelta(days=2), 11)) == 1
    assert (await days_of(world, cls))[0].title.startswith("Học bù ")
    assert (await app_client.delete(f"/api/v1/classes/{cls.id}/schedule-changes/{made}", headers=h(csrf))).status_code == 200
    assert await days_of(world, cls) == []
    past = await app_client.post(f"/api/v1/classes/{cls.id}/schedule-makeups", json=makeup | {"date": wire_date(today() - timedelta(days=1))}, headers=h(csrf))
    assert past.status_code == 422


async def test_ending_a_slot_stops_the_lessons_from_today(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    old = today() - timedelta(days=14)
    cls = room["a"]
    slot_id = (await add(app_client, csrf, cls, old.weekday(), valid_from=wire_date(old))).json()["slots"][0]["id"]
    assert (await app_client.delete(f"/api/v1/classes/{cls.id}/schedule/{slot_id}", headers=h(csrf))).status_code == 200
    assert len(await week(app_client, old, days=7)) == 1  # what happened keeps its place
    assert await week(app_client, today(), days=28) == []
    assert (await app_client.get(f"/api/v1/classes/{cls.id}/schedule")).json()["slots"] == []


async def test_a_teacher_reaches_only_their_own_classes_timetable(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    day = today() + timedelta(days=7)
    await add(app_client, csrf, room["a"], day.weekday())
    other = (await add(app_client, csrf, room["b"], day.weekday(), start_min=480)).json()["slots"][0]["id"]
    async with tenant_session(world.t.id) as s:
        u = await create_user(s, world.t.id, email="co.mai@tt.vn", name="Cô Mai", role="teacher", password=PASSWORD, created_by="test")
        s.add(m.ClassTeacher(tenant_id=world.t.id, class_id=room["a"].id, user_id=u.id, assigned_by="test"))
    app_client.cookies.clear()
    csrf = (await app_client.post("/api/v1/session/login", json={"email": "co.mai@tt.vn", "password": PASSWORD})).json()["csrf"]
    assert [x["class_name"] for x in await week(app_client, day)] == ["Lớp A"]
    assert await week(app_client, day, class_id=str(room["b"].id)) == []
    assert [x["class_name"] for x in (await app_client.get("/api/v1/schedule-slots")).json()["slots"]] == ["Lớp A"]
    assert (await add(app_client, csrf, room["b"], 1)).status_code == 404
    assert (await app_client.get(f"/api/v1/classes/{room['b'].id}/schedule")).status_code == 404
    # another class's slot under their own class's address
    assert (await app_client.delete(f"/api/v1/classes/{room['a'].id}/schedule/{other}", headers=h(csrf))).status_code == 404
    assert (await add(app_client, csrf, room["a"], (day.weekday() + 1) % 7)).status_code == 201


async def test_a_slot_stopped_with_todays_lesson_open_can_be_replaced_at_the_same_hour(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    now, cls = today(), room["a"]
    slot_id = (await add(app_client, csrf, cls, now.weekday(), valid_from=wire_date(now - timedelta(days=7)))).json()["slots"][0]["id"]
    await app_client.post(f"/api/v1/classes/{cls.id}/schedule-open", json={"slot_id": slot_id, "date": wire_date(now)}, headers=h(csrf))
    assert (await app_client.delete(f"/api/v1/classes/{cls.id}/schedule/{slot_id}", headers=h(csrf))).status_code == 200
    r = await add(app_client, csrf, cls, now.weekday(), minutes=120)
    assert r.status_code == 201, r.text
    assert r.json()["slots"][0]["valid_from"] == wire_date(now + timedelta(days=1))
    assert [(x["date"], x["minutes"]) for x in await week(app_client, now, days=8)] == [(wire_date(now), 90), (wire_date(now + timedelta(days=7)), 120)]


async def test_the_room_or_link_is_set_for_that_lesson_only(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    a, first = room["a"], today()
    assert (await add(app_client, csrf, a, first.weekday())).status_code == 201
    one, two = (await week(app_client, first, days=14))[:2]

    async def put(x, place):
        return await app_client.put(f"/api/v1/classes/{a.id}/schedule-place", json={"slot_id": x["slot_id"], "date": x["slot_date"], "place": place}, headers=h(csrf))

    async def places():
        return [(x["place"], x["status"], x["date"]) for x in await week(app_client, first, days=14)]

    assert (await put(one, " https://meet.google.com/abc ")).status_code == 200
    assert await places() == [("https://meet.google.com/abc", "moved", one["date"]), ("Phòng 2", "regular", two["date"])]
    assert (await app_client.get(f"/api/v1/classes/{a.id}/schedule")).json()["slots"][0]["place"] == "Phòng 2"  # the weekly slot is untouched
    assert (await put(one, "  ")).status_code == 200
    assert (await places())[0] == (None, "moved", one["date"])
    assert (await put(one, "Phòng 2")).status_code == 200  # back to the weekly one: no change is left behind
    assert await places() == [("Phòng 2", "regular", one["date"]), ("Phòng 2", "regular", two["date"])]


async def test_the_room_of_a_moved_a_makeup_and_a_called_off_lesson(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    a, first = room["a"], today()
    assert (await add(app_client, csrf, a, first.weekday())).status_code == 201
    one = (await week(app_client, first))[0]
    url, changes = f"/api/v1/classes/{a.id}/schedule-place", f"/api/v1/classes/{a.id}/schedule-changes"
    base = {"slot_id": one["slot_id"], "date": one["slot_date"]}
    assert (await app_client.put(changes, json=base | {"start_min": 600, "minutes": 60, "note": "Đổi giờ"}, headers=h(csrf))).status_code == 200
    assert (await app_client.put(url, json=base | {"place": "P5"}, headers=h(csrf))).status_code == 200
    (x,) = await week(app_client, first)
    assert (x["place"], x["status"], x["start_min"], x["note"]) == ("P5", "moved", 600, "Đổi giờ")  # its new time and note stay
    made = await app_client.post(f"/api/v1/classes/{a.id}/schedule-makeups", json={"date": wire_date(first + timedelta(days=1)), "start_min": 600, "minutes": 60},
                                 headers=h(csrf))
    assert (await app_client.put(url, json={"change_id": made.json()["change_id"], "place": "P7"}, headers=h(csrf))).status_code == 200
    assert [y["place"] for y in await week(app_client, first, days=8) if y["status"] == "makeup"] == ["P7"]
    assert (await app_client.put(changes, json=base | {"cancelled": True}, headers=h(csrf))).status_code == 200
    r = await app_client.put(url, json=base | {"place": "P8"}, headers=h(csrf))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "CANCELLED"
