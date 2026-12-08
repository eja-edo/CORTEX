"""WP65: how much of a recording each student has watched. The page reports what it played; the server merges it, keeps it inside the
recording, takes no more than wall time allows, and leaves the parts cut for questions out of what there is to watch."""
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update
from support import h
from test_lesson_notes import owner
from test_lesson_quiz import asked, student
from test_student_portal import google, google_sign_in, roster, school

from cortex_leads.core.ids import uuid7
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.lessons import viewing

NOW = datetime(2026, 12, 2, 9, 0, tzinfo=UTC)


def test_parts_played_are_merged_and_the_cut_parts_are_not_there_to_watch():
    assert viewing.merge([(30, 40), (0, 10), (9.8, 20), (50, 50)]) == [(0, 20), (30, 40)]
    assert viewing.minus([(0, 100)], [(10, 20), (90, 120)]) == [(0, 10), (20, 90)]
    assert viewing.to_watch(100, [(10, 20)]) == 90
    assert viewing.share([(0, 20)], 100, [(10, 20)]) == 10 / 90  # the cut seconds played (or skipped) count for nothing
    assert viewing.clean([[-5, 10], [95, 300], ["x", 1], [7]], 100) == [(0, 10), (95, 100)]


def test_no_more_new_seconds_than_wall_time_allows():
    got = viewing.take([], [(0, 3600)], NOW, NOW)  # the whole lesson claimed at once
    assert viewing.length(got) == viewing.SLACK_S
    got = viewing.take([(0, 30)], [(0, 3600)], NOW - timedelta(seconds=60), NOW)  # a minute later: at most 2× a minute more
    assert viewing.length(got) == 30 + viewing.SLACK_S + 120
    assert viewing.take([(0, 30)], [(0, 30)], NOW, NOW) == [(0, 30)]  # watching again adds nothing


async def _with_media(school, lesson):
    async with tenant_session(school["t"].id) as s:
        await s.execute(update(m.Lesson).where(m.Lesson.id == lesson.id).values(object_key=f"t/x/lessons/{lesson.id}/original.mp4", file_id=f"t/x/lessons/{lesson.id}/original.mp4"))


async def _back(school, seconds):
    async with tenant_session(school["t"].id) as s:  # as if the student had been watching this long since the last report
        await s.execute(update(m.LessonView).values(last_at=m.LessonView.last_at - timedelta(seconds=seconds)))


async def test_the_student_reports_what_was_played_and_the_teacher_sees_how_much(app_client, google, school, asked, world, api_key_factory, seed):
    lesson = asked["lesson"]  # its published question cuts 10–20
    await _with_media(school, lesson)
    csrf = await student(app_client, google)
    url = f"/api/student/lessons/{lesson.id}/progress"
    assert (await app_client.post(url, json={"duration": 100})).status_code == 403  # no CSRF token
    r = await app_client.post(url, json={"duration": 100, "position": 25, "ranges": [[0, 25]], "played": 25, "opened": True}, headers=h(csrf))
    assert r.status_code == 200 and r.json() == {"pct": 17, "position": 25, "done": False}  # 15 of the 90 seconds there are to watch
    r = await app_client.post(url, json={"duration": 100, "position": 100, "ranges": [[0, 100]], "played": 75}, headers=h(csrf))
    assert r.json()["pct"] < 60 and r.json()["done"] is False  # the rest claimed at once: only what wall time allows
    await _back(school, 60)
    r = await app_client.post(url, json={"duration": 100, "position": 100, "ranges": [[0, 100]], "played": 75}, headers=h(csrf))
    assert r.json() == {"pct": 100, "position": 100, "done": True}
    mine = (await app_client.get(f"/api/student/classes/{school['a'].id}")).json()
    assert next(x for x in mine["lessons"] if x["id"] == str(lesson.id))["view"] == {"pct": 100, "position": 100, "done": True}
    async with tenant_session(school["t"].id) as s:
        v = (await s.execute(select(m.LessonView))).scalar_one()
    assert (v.opens, v.ranges, v.done_at is not None) == (1, [[0, 100]], True)
    app_client.cookies.clear()
    await owner(app_client, world, api_key_factory)
    r = (await app_client.get(f"/api/v1/lessons/{lesson.id}/quiz/results")).json()
    an = next(x for x in r["students"] if x["name"] == "Nguyễn An")
    assert an["view"]["pct"] == 100 and an["view"]["done"] is True and an["view"]["to_watch_s"] == 90 and an["view"]["last_at"].endswith("Z")
    assert next(x for x in r["students"] if x["name"] != "Nguyễn An")["view"] is None  # has not opened it


async def test_a_recording_of_another_class_or_without_a_file_is_not_theirs(app_client, google, school, seed):
    other = await seed(m.Lesson(id=uuid7(), tenant_id=school["t"].id, sandbox_id=(await _sandbox(school)), class_id=school["b"].id, file_id="k", object_key="k",
                                name="B.mp4", status="done", created_at=datetime.now(UTC)))
    csrf = await student(app_client, google)  # u1 is not on Lớp B
    r = await app_client.post(f"/api/student/lessons/{other.id}/progress", json={"duration": 100, "ranges": [[0, 10]]}, headers=h(csrf))
    assert r.status_code == 404
    async with tenant_session(school["t"].id) as s:
        lesson = (await s.execute(select(m.Lesson).where(m.Lesson.class_id == school["a"].id))).scalar_one()
    r = await app_client.post(f"/api/student/lessons/{lesson.id}/progress", json={"duration": 100, "ranges": [[0, 10]]}, headers=h(csrf))
    assert r.status_code == 404  # no recording to watch
    async with tenant_session(school["t"].id) as s:
        assert (await s.execute(select(m.LessonView))).first() is None


async def _sandbox(school):
    async with tenant_session(school["t"].id) as s:
        return (await s.execute(select(m.Lesson.sandbox_id).where(m.Lesson.class_id == school["a"].id))).scalar_one()


def test_a_student_who_missed_the_day_is_credited_at_about_normal_speed_only():
    fast = viewing.take([], [(0, 3600)], NOW - timedelta(seconds=100), NOW)
    slow = viewing.take([], [(0, 3600)], NOW - timedelta(seconds=100), NOW, viewing.OWED_RATE)
    assert viewing.length(fast) == viewing.SLACK_S + 200 and viewing.length(slow) == viewing.SLACK_S + 125  # 2× against 1.25×
    class V:  # a watch row
        duration_s, ranges = 100.0, [[0, 84]]
    assert viewing.met(V, []) is False
    V.ranges = [[0, 85]]
    assert viewing.met(V, []) is True
    assert viewing.met(V, [(0, 50)]) is False  # the 35 seconds played of the 50 left to watch is 70%


async def test_a_lesson_day_missed_asks_for_the_recording_to_be_watched(app_client, google, school, asked, seed):
    lesson = asked["lesson"]
    await _with_media(school, lesson)
    csrf = await student(app_client, google)
    async def entry():
        got = (await app_client.get(f"/api/student/classes/{school['a'].id}")).json()
        return next(x for x in got["lessons"] if x["id"] == str(lesson.id))["must_watch"]

    assert await entry() is None  # no roll call mark: nothing asked
    mark = await seed(m.Attendance(tenant_id=school["t"].id, class_id=school["a"].id, session_id=lesson.session_id, student_id=school["u1"].id, status="present"))
    assert await entry() is None  # was there
    async with tenant_session(school["t"].id) as s:
        await s.execute(update(m.Attendance).where(m.Attendance.id == mark.id).values(status="absent"))
    assert await entry() == {"at": 85, "met": False, "reach": 0.0}
    url = f"/api/student/lessons/{lesson.id}/progress"
    r = await app_client.post(url, json={"duration": 100, "position": 100, "ranges": [[0, 100]], "played": 100, "opened": True}, headers=h(csrf))
    assert r.json()["met"] is False and r.json()["pct"] < 85  # the whole recording claimed at once: only the allowance counts
    await _back(school, 100)
    r = await app_client.post(url, json={"duration": 100, "position": 100, "ranges": [[0, 100]], "played": 100}, headers=h(csrf))
    assert r.json()["met"] is True
    assert await entry() == {"at": 85, "met": True, "reach": 100.0}
