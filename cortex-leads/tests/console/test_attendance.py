"""Q2: điểm danh tay. A teacher marks who was at a lesson day; the roll is the class's students; a mark is a person's, never guessed; the counts
are code's; a teacher of another class reaches none of it; a child's name or the reason they were away never goes in the activity log."""
from datetime import UTC, datetime

import pytest
from sqlalchemy import select
from support import PASSWORD, h, sign_in

from cortex_leads.auth.users import create_user
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.progress.attendance import tally

NOW = datetime(2026, 11, 20, 3, 0, tzinfo=UTC)


@pytest.fixture
async def room(world, seed):
    recap = await seed(m.Sandbox(tenant_id=world.t.id, name="lesson_recap", purpose="lesson_recap", profile_ref="lesson_recapper@1"))
    a = await seed(m.Class(tenant_id=world.t.id, name="Lớp A", recap_sandbox_id=recap.id, source_kind="local", source_ref="/a"))
    b = await seed(m.Class(tenant_id=world.t.id, name="Lớp B", recap_sandbox_id=recap.id, source_kind="local", source_ref="/b"))
    kids = {}
    for ref, name, active in (("u1", "Nguyễn Minh An", True), ("u2", "Trần Bảo Châu", True), ("u3", "Lê Gia Huy", False)):
        kids[ref] = await seed(m.Student(tenant_id=world.t.id, class_id=a.id, user_ref=ref, name=name, active=active, synced_at=NOW))
    other = await seed(m.Student(tenant_id=world.t.id, class_id=b.id, user_ref="u9", name="Học sinh lớp B", synced_at=NOW))
    d1 = await seed(m.ClassSession(tenant_id=world.t.id, class_id=a.id, title="Buổi 1"))
    d2 = await seed(m.ClassSession(tenant_id=world.t.id, class_id=a.id, title="Buổi 2"))
    return {"a": a, "b": b, "kids": kids, "other": other, "d1": d1, "d2": d2}


async def owner(client, world, api_key_factory):
    _, key = await api_key_factory(world.t, "owner", None)
    client.cookies.clear()
    return await sign_in(client, key)


async def teacher_of(client, world, cls):
    async with tenant_session(world.t.id) as s:
        u = await create_user(s, world.t.id, email="co.mai@tt.vn", name="Cô Mai", role="teacher", password=PASSWORD, created_by="test")
        s.add(m.ClassTeacher(tenant_id=world.t.id, class_id=cls.id, user_id=u.id, assigned_by="test"))
    client.cookies.clear()
    return (await client.post("/api/v1/session/login", json={"email": "co.mai@tt.vn", "password": PASSWORD})).json()["csrf"]


async def mark(client, csrf, day, *marks):
    return await client.put(f"/api/v1/sessions/{day.id}/attendance", json={"marks": [
        {"student_id": str(st.id), "status": status, "note": note} for st, status, note in marks]}, headers=h(csrf))


def test_the_rate_counts_the_days_there_over_the_days_marked():
    t = tally(["present", "late", "absent", "excused"])
    assert t.wire() == {"marked": 4, "present": 1, "late": 1, "absent": 1, "excused": 1, "rate": 50.0}
    assert tally([]).rate is None  # nobody marked: no rate, not 0%


async def test_a_teacher_marks_the_roll_and_reads_it_back(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    an, chau, huy = room["kids"]["u1"], room["kids"]["u2"], room["kids"]["u3"]
    roll = (await app_client.get(f"/api/v1/sessions/{room['d1'].id}/attendance")).json()
    assert [(x["name"], x["status"]) for x in roll["students"]] == [("Nguyễn Minh An", None), ("Trần Bảo Châu", None)]  # no longer on the roster: not on the roll
    assert roll["summary"] == {"marked": 0, "present": 0, "late": 0, "absent": 0, "excused": 0, "rate": None, "students": 2}
    r = await mark(app_client, csrf, room["d1"], (an, "present", None), (chau, "excused", "  ốm,   mẹ  xin phép "))
    assert r.status_code == 200, r.text
    got = {x["name"]: x for x in r.json()["students"]}
    assert got["Nguyễn Minh An"]["status"] == "present" and got["Nguyễn Minh An"]["marked_at"].endswith("Z")
    assert (got["Trần Bảo Châu"]["status"], got["Trần Bảo Châu"]["note"]) == ("excused", "ốm, mẹ xin phép")
    assert r.json()["summary"]["rate"] == 50.0
    r = await mark(app_client, csrf, room["d1"], (huy, "absent", None), (an, None, None))  # a student who left still can be marked; a mark taken back
    got = {x["name"]: x["status"] for x in r.json()["students"]}
    assert got == {"Nguyễn Minh An": None, "Trần Bảo Châu": "excused", "Lê Gia Huy": "absent"}


async def test_saving_the_same_roll_again_changes_nothing_and_the_log_holds_no_name(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    an, chau = room["kids"]["u1"], room["kids"]["u2"]
    await mark(app_client, csrf, room["d1"], (an, "late", None), (chau, "excused", "ốm"))
    await mark(app_client, csrf, room["d1"], (an, "late", None), (chau, "excused", "ốm"))
    async with tenant_session(world.t.id) as s:
        lines = list((await s.execute(select(m.AuditEvent).where(m.AuditEvent.action == "attendance.marked"))).scalars())
    assert len(lines) == 1
    text = f"{lines[0].summary} {lines[0].metadata_}"
    assert "An" not in text.replace("Điểm danh", "") and "Châu" not in text and "ốm" not in text


async def test_a_student_of_another_class_is_refused_and_nothing_is_written(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    r = await mark(app_client, csrf, room["d1"], (room["kids"]["u1"], "present", None), (room["other"], "present", None))
    assert r.status_code == 422 and r.json()["detail"]["code"] == "BAD_STUDENT"
    async with tenant_session(world.t.id) as s:
        assert (await s.execute(select(m.Attendance))).first() is None
    bad = await app_client.put(f"/api/v1/sessions/{room['d1'].id}/attendance", json={"marks": [{"student_id": str(room["kids"]["u1"].id), "status": "maybe"}]}, headers=h(csrf))
    assert bad.status_code == 422


async def test_the_days_and_the_students_show_the_counts(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    an, chau = room["kids"]["u1"], room["kids"]["u2"]
    await mark(app_client, csrf, room["d1"], (an, "present", None), (chau, "absent", None))
    await mark(app_client, csrf, room["d2"], (an, "late", None), (chau, "present", None))
    days = {d["title"]: d["attendance"] for d in (await app_client.get(f"/api/v1/classes/{room['a'].id}/sessions")).json()["items"]}
    assert (days["Buổi 1"]["present"], days["Buổi 1"]["absent"], days["Buổi 2"]["rate"]) == (1, 1, 100.0)
    d = (await app_client.get(f"/api/v1/sessions/{room['d1'].id}")).json()
    assert d["session"]["attendance"]["marked"] == 2
    rows = {x["name"]: x for x in d["students"]}
    assert rows["Trần Bảo Châu"]["present"] == "absent"  # this day's mark
    assert rows["Trần Bảo Châu"]["attendance"]["rate"] == 50.0 and rows["Nguyễn Minh An"]["attendance"]["late"] == 1  # across the class's days


async def test_deleting_a_day_takes_its_roll_with_it(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    await mark(app_client, csrf, room["d1"], (room["kids"]["u1"], "present", None))
    assert (await app_client.delete(f"/api/v1/sessions/{room['d1'].id}", headers=h(csrf))).status_code == 200
    async with tenant_session(world.t.id) as s:
        assert (await s.execute(select(m.Attendance))).first() is None


async def test_a_teacher_marks_their_own_class_and_cannot_reach_another(app_client, world, room, seed):
    theirs = await seed(m.ClassSession(tenant_id=world.t.id, class_id=room["b"].id, title="Buổi lớp B"))
    csrf = await teacher_of(app_client, world, room["a"])
    assert (await mark(app_client, csrf, room["d1"], (room["kids"]["u1"], "present", None))).status_code == 200
    assert (await app_client.get(f"/api/v1/sessions/{theirs.id}/attendance")).status_code == 404
    assert (await mark(app_client, csrf, theirs, (room["other"], "present", None))).status_code == 404
    async with tenant_session(world.t.id) as s:
        assert [a.session_id for a in (await s.execute(select(m.Attendance))).scalars()] == [room["d1"].id]
