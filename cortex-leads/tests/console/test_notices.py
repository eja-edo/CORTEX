"""The bell (WP72): a timetable change is told to the class's students and teachers and not to who made it; a lesson is announced once five
minutes before; the push goes only to a browser whose sign-in still holds."""
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import select
from support import h
from test_student_portal import google, google_sign_in, roster, school  # noqa: F401
from test_timetable import add, at, owner, today

from cortex_leads.auth.users import create_user
from cortex_leads.config import get_settings
from cortex_leads.core.timefmt import wire_date
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.notify import webpush
from cortex_leads.notify.notices import notices_once

# the browser keys of RFC 8291's example
P256DH = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"
AUTH = "BTBZMqHH6r4Tts7J_aSIgg"


async def rows(tenant_id, model, *order):
    async with tenant_session(tenant_id) as s:
        return list((await s.execute(select(model).order_by(*order or (model.created_at,)))).scalars())


@pytest.fixture
def pushed(monkeypatch):
    """A fake push service: what was posted, and the status it answers."""
    monkeypatch.setattr(get_settings(), "VAPID_PRIVATE_KEY", webpush.new_key())
    monkeypatch.setattr(get_settings(), "VAPID_SUBJECT", "mailto:ops@example.test")
    box = {"sent": [], "status": 201}

    def answer(request: httpx.Request) -> httpx.Response:
        box["sent"].append(request)
        return httpx.Response(box["status"])

    box["client"] = httpx.AsyncClient(transport=httpx.MockTransport(answer))
    return box


@pytest.fixture
async def classroom(app_client, world, api_key_factory, google, school):  # noqa: F811
    """Lớp A with a teacher; u1 signed in to the student page. The owner is who changes things."""
    async with tenant_session(world.t.id) as s:
        teacher = await create_user(s, world.t.id, email="co@lop.test", name="Cô Lan", role="teacher", password="Test-pass-12345",
                                    created_by="test", staff_ref="co")
        s.add(m.ClassTeacher(tenant_id=world.t.id, class_id=school["a"].id, user_id=teacher.id, assigned_by="test"))
    csrf = await owner(app_client, world, api_key_factory)  # first: it clears the cookies
    assert (await google_sign_in(app_client, google, "u1")).status_code == 302
    student = (await app_client.get("/api/student/session")).json()
    return {"csrf": csrf, "student": student["csrf"], "teacher": teacher, **school}


async def bell(client, side="student"):
    r = await client.get("/api/student/notices" if side == "student" else "/api/v1/notices")
    assert r.status_code == 200, r.text
    return r.json()


async def test_each_change_of_the_timetable_is_told_to_the_class_and_not_to_who_made_it(app_client, classroom):
    csrf, a = classroom["csrf"], classroom["a"]
    day = today() + timedelta(days=7)
    slot = (await add(app_client, csrf, a, day.weekday())).json()["slots"][0]
    base = f"/api/v1/classes/{a.id}"
    lesson = {"slot_id": slot["id"], "date": wire_date(day)}
    assert (await app_client.put(f"{base}/schedule-place", json=lesson | {"place": "https://meet.example.test/abc"}, headers=h(csrf))).status_code == 200
    assert (await app_client.put(f"{base}/schedule-place", json=lesson | {"place": "https://meet.example.test/abc"}, headers=h(csrf))).status_code == 200
    moved = lesson | {"new_date": wire_date(day + timedelta(days=1)), "start_min": 540, "note": "Cô bận"}
    for _ in range(2):  # saved twice as it is: told once
        assert (await app_client.put(f"{base}/schedule-changes", json=moved, headers=h(csrf))).status_code == 200
    change = (await app_client.put(f"{base}/schedule-changes", json=lesson | {"cancelled": True}, headers=h(csrf))).json()["change_id"]
    assert (await app_client.delete(f"{base}/schedule-changes/{change}", headers=h(csrf))).status_code == 200
    made = (await app_client.post(f"{base}/schedule-makeups", json={"date": wire_date(day), "start_min": 480, "minutes": 60}, headers=h(csrf))).json()
    assert (await app_client.delete(f"{base}/schedule-changes/{made['change_id']}", headers=h(csrf))).status_code == 200

    got = await bell(app_client)
    titles = [x["title"].split(":")[0] for x in reversed(got["items"])]
    assert titles == ["Lịch học mới", "Đổi phòng/link", "Đổi lịch học", "Nghỉ học", "Đổi lịch học", "Học bù", "Bỏ buổi học bù"]
    assert got["unread"] == 7 and got["push_key"] is None
    place, move = got["items"][5], got["items"][4]
    assert place["join"] == "https://meet.example.test/abc" and place["link"] == f"/student/classes/{a.id}"
    assert "chuyển sang" in move["body"] and "lúc 09:00" in move["body"] and "Lời nhắn: Cô bận" in move["body"]
    everyone = await rows(a.tenant_id, m.Notice)
    assert {x.user_id for x in everyone if x.user_id} == {classroom["teacher"].id}  # the owner did it: not told
    assert len({x.login_id for x in everyone if x.login_id}) == 2  # both students of the class
    assert (await bell(app_client, "console"))["items"] == []

    one = got["items"][0]["id"]
    assert (await app_client.post("/api/student/notices/read", json={"ids": [one]})).status_code == 403  # no CSRF
    assert (await app_client.post("/api/student/notices/read", json={"ids": [one]}, headers=h(classroom["student"]))).status_code == 200
    assert (await bell(app_client))["unread"] == 6
    assert (await app_client.post("/api/student/notices/read", json={}, headers=h(classroom["student"]))).status_code == 200
    assert (await bell(app_client))["unread"] == 0


async def test_a_lesson_is_announced_once_five_minutes_before_and_not_when_called_off(app_client, classroom, pushed):
    csrf, a = classroom["csrf"], classroom["a"]
    day = today() + timedelta(days=7)
    slot = (await add(app_client, csrf, a, day.weekday(), valid_from=wire_date(day), start_min=1080, place="P2")).json()["slots"][0]
    start = at(day, 18)

    async def reminders(now):
        return (await notices_once(now, client=pushed["client"]))[0]

    assert await reminders(start - timedelta(minutes=6)) == 0
    assert await reminders(start - timedelta(minutes=5)) == 3  # the two students and the teacher
    assert await reminders(start - timedelta(minutes=2)) == 0
    assert await reminders(start) == 0
    top = next(x for x in (await bell(app_client))["items"] if x["kind"] == "reminder")
    assert top["title"] == "Sắp vào học: Lớp A" and top["body"] == "Bắt đầu lúc 18:00. Địa điểm: P2"

    next_week = day + timedelta(days=7)
    await app_client.put(f"/api/v1/classes/{a.id}/schedule-changes", json={"slot_id": slot["id"], "date": wire_date(next_week), "cancelled": True},
                         headers=h(csrf))
    assert await reminders(at(next_week, 18) - timedelta(minutes=3)) == 0


async def test_the_push_goes_to_a_signed_in_browser_and_a_dead_one_is_forgotten(app_client, classroom, pushed):
    csrf, a = classroom["csrf"], classroom["a"]
    sub = {"endpoint": "https://fcm.googleapis.com/fcm/send/hs", "p256dh": P256DH, "auth": AUTH}
    bad = await app_client.put("/api/student/push-subscription", json=sub | {"endpoint": "https://10.0.0.1/x"}, headers=h(classroom["student"]))
    assert bad.status_code == 422
    for _ in range(2):  # the same browser again: one row
        assert (await app_client.put("/api/student/push-subscription", json=sub, headers=h(classroom["student"]))).status_code == 200
    assert len(await rows(a.tenant_id, m.PushSubscription)) == 1
    await add(app_client, csrf, a, today().weekday())

    pushed["status"] = 500
    now = datetime.now(UTC)
    await notices_once(now, client=pushed["client"])
    [mine] = [x for x in await rows(a.tenant_id, m.Notice) if x.push_attempts]
    assert (mine.push_status, mine.push_attempts) == ("queued", 1)
    pushed["status"] = 201
    await notices_once(now + timedelta(minutes=2), client=pushed["client"])
    assert {x.push_status for x in await rows(a.tenant_id, m.Notice)} == {"sent", "skipped"}  # the others have no browser
    request = pushed["sent"][-1]
    assert request.headers["authorization"].startswith("vapid t=") and request.headers["content-encoding"] == "aes128gcm"
    assert "Lớp A".encode() not in request.content  # encrypted

    pushed["status"] = 410
    await add(app_client, csrf, a, (today().weekday() + 1) % 7)
    await notices_once(datetime.now(UTC), client=pushed["client"])
    assert await rows(a.tenant_id, m.PushSubscription) == []


async def test_signing_out_ends_the_push_with_it(app_client, classroom, pushed):
    csrf, a = classroom["csrf"], classroom["a"]
    sub = {"endpoint": "https://fcm.googleapis.com/fcm/send/hs", "p256dh": P256DH, "auth": AUTH}
    await app_client.put("/api/student/push-subscription", json=sub, headers=h(classroom["student"]))
    assert (await app_client.delete("/api/student/session", headers=h(classroom["student"]))).status_code == 200
    await add(app_client, csrf, a, today().weekday())
    await notices_once(datetime.now(UTC), client=pushed["client"])
    assert pushed["sent"] == []
    mine = sub | {"endpoint": "https://web.push.apple.com/gv"}
    assert (await app_client.put("/api/v1/push-subscription", json=mine, headers=h(csrf))).status_code == 200
    assert (await app_client.post("/api/v1/push-subscription/remove", json={"endpoint": mine["endpoint"]}, headers=h(csrf))).status_code == 200
    assert [x.user_id for x in await rows(a.tenant_id, m.PushSubscription)] == [None]  # only the student's old row is left, and it pushes nothing
