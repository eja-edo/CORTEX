"""WP56: lesson days. A teacher makes a day; its videos and work are sorted into it, never guessed; the day is a Classroom topic, so work
filed under the topic in Classroom belongs to it; the day shows per student how far they got and what the teacher said to them."""
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from cryptography.fernet import Fernet
from sqlalchemy import select
from support import PASSWORD, h, sign_in

from cortex_leads.auth.users import create_user
from cortex_leads.config import get_settings
from cortex_leads.connectors.classroom import ClassroomClient
from cortex_leads.connectors.lesson_sources import RemoteFile
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.grader import job as grader_job
from cortex_leads.lessons import job as lesson_job
from dev.local.fake_classroom import demo

CRIT = [{"id": "dung", "label": "Đúng", "points": 10, "descriptor": ""}]
NOW = datetime(2026, 11, 20, 3, 0, tzinfo=UTC)


class Bearer:
    async def headers(self):
        return {"Authorization": "Bearer t"}


@pytest.fixture
async def school(world, seed, monkeypatch):
    fc = demo()
    recap = await seed(m.Sandbox(tenant_id=world.t.id, name="lesson_recap", purpose="lesson_recap", profile_ref="lesson_recapper@1"))
    grader = await seed(m.Sandbox(tenant_id=world.t.id, name="classroom_grader", purpose="classroom_grader", profile_ref="classroom_grader@1"))
    secret = Fernet(get_settings().CONNECTOR_SECRET_KEY).encrypt(b"{}")
    a = await seed(m.Class(tenant_id=world.t.id, name="Lớp A", recap_sandbox_id=recap.id, grader_sandbox_id=grader.id, source_kind="local",
                           source_ref="/a", course_id="c1", auth_kind="delegated", classroom_secret_enc=secret, created_at=NOW - timedelta(days=30)))
    b = await seed(m.Class(tenant_id=world.t.id, name="Lớp B", recap_sandbox_id=recap.id, source_kind="local", source_ref="/b"))
    lesson = await seed(m.Lesson(tenant_id=world.t.id, sandbox_id=recap.id, class_id=a.id, file_id="f1", name="Buổi 5 - phần 1.mp4", status="done",
                                 transcript="...", recap={"summary": "x"}, finished_at=NOW))
    lesson2 = await seed(m.Lesson(tenant_id=world.t.id, sandbox_id=recap.id, class_id=a.id, file_id="f2", name="Buổi 5 - phần 2.mp4", status="done",
                                  transcript="...", recap={"summary": "y"}, finished_at=NOW))
    monkeypatch.setattr(grader_job, "open_source", lambda s: ClassroomClient(httpx.AsyncClient(transport=fc.transport()), Bearer(), base="https://x/v1",
                                                                               drive_base="https://x/drive/v3"))
    return {"fc": fc, "a": a, "b": b, "lesson": lesson, "lesson2": lesson2, "recap": recap, "grader": grader}


async def owner(client, world, api_key_factory):
    _, key = await api_key_factory(world.t, "owner", None)
    client.cookies.clear()
    return await sign_in(client, key)


async def new_day(client, csrf, class_id, title="Buổi 5 - Thì hiện tại", held_on="2026-11-20"):
    r = await client.post(f"/api/v1/classes/{class_id}/sessions", json={"title": title, "held_on": held_on}, headers=h(csrf))
    assert r.status_code == 201, r.text
    return r.json()


async def test_a_day_is_a_classroom_topic_when_the_class_has_a_course(app_client, world, api_key_factory, school):
    csrf = await owner(app_client, world, api_key_factory)
    day = await new_day(app_client, csrf, school["a"].id)
    assert day["in_classroom"] is True and day["held_on"] == "2026-11-20" and day["topic_problem"] is None
    assert [t["name"] for t in school["fc"].topics.values()] == ["Buổi 5 - Thì hiện tại"]
    plain = await new_day(app_client, csrf, school["b"].id, "Buổi 1")  # no Classroom course: a day of Cortex only
    assert plain["in_classroom"] is False and len(school["fc"].topics) == 1


async def test_everything_from_before_waits_unsorted_until_a_teacher_places_it(app_client, world, api_key_factory, school):
    csrf = await owner(app_client, world, api_key_factory)
    day = await new_day(app_client, csrf, school["a"].id)
    listing = (await app_client.get(f"/api/v1/classes/{school['a'].id}/sessions")).json()
    assert {x["name"] for x in listing["unsorted"]["lessons"]} == {"Buổi 5 - phần 1.mp4", "Buổi 5 - phần 2.mp4"}
    assert listing["items"][0]["lessons"] == 0
    for lesson in (school["lesson"], school["lesson2"]):  # one lesson day, two videos
        r = await app_client.put(f"/api/v1/lessons/{lesson.id}/session", json={"session_id": day["id"]}, headers=h(csrf))
        assert r.status_code == 200
    listing = (await app_client.get(f"/api/v1/classes/{school['a'].id}/sessions")).json()
    assert listing["unsorted"]["lessons"] == [] and listing["items"][0]["lessons"] == 2
    other = await new_day(app_client, csrf, school["b"].id, "Buổi B")
    r = await app_client.put(f"/api/v1/lessons/{school['lesson'].id}/session", json={"session_id": other["id"]}, headers=h(csrf))
    assert r.status_code == 422 and r.json()["detail"]["code"] == "BAD_SESSION"  # another class's day is no place for it
    await app_client.delete(f"/api/v1/sessions/{day['id']}", headers=h(csrf))
    listing = (await app_client.get(f"/api/v1/classes/{school['a'].id}/sessions")).json()
    assert listing["items"] == [] and len(listing["unsorted"]["lessons"]) == 2  # the videos stay, not sorted


async def test_work_composed_for_a_day_is_posted_under_its_topic(app_client, world, api_key_factory, school):
    csrf = await owner(app_client, world, api_key_factory)
    day = await new_day(app_client, csrf, school["a"].id)
    body = {"class_id": str(school["a"].id), "session_id": day["id"], "title": "Viết 5 câu", "description": "Viết năm câu dùng thì hiện tại đơn.",
            "max_points": 10, "criteria": CRIT}
    r = await app_client.post("/api/v1/assignments", json=body, headers=h(csrf))
    assert r.status_code == 201, r.text
    draft = r.json()
    r = await app_client.post(f"/api/v1/assignments/{draft['id']}/decision", json={"action": "approve", "publish": True}, headers=h(csrf))
    assert r.status_code == 200, r.text
    (topic_id,) = school["fc"].topics
    made = next(w for w in school["fc"].work.values() if w.get("title") == "Viết 5 câu")
    assert made["topicId"] == topic_id
    detail = (await app_client.get(f"/api/v1/sessions/{day['id']}")).json()
    assert [x["title"] for x in detail["drafts"]] == ["Viết 5 câu"]  # in the day before the board is read from Classroom


async def test_a_day_shows_how_far_each_student_got_on_its_work_and_what_the_teacher_said(app_client, world, api_key_factory, school, seed):
    csrf = await owner(app_client, world, api_key_factory)
    day = await new_day(app_client, csrf, school["a"].id)
    fc = school["fc"]
    (topic_id,) = fc.topics
    manual = next(w for w in fc.work.values() if not w["associatedWithDeveloper"])
    manual["topicId"] = topic_id  # the teacher filed this one under the day's topic in Classroom
    await app_client.put(f"/api/v1/lessons/{school['lesson'].id}/session", json={"session_id": day["id"]}, headers=h(csrf))
    r = await app_client.post(f"/api/v1/classes/{school['a'].id}/students/sync", headers=h(csrf))
    assert r.status_code == 200, r.text
    async with tenant_session(world.t.id) as s:
        an = (await s.execute(select(m.Student).where(m.Student.user_ref == "u1"))).scalar_one()
    await seed(m.LessonNote(tenant_id=world.t.id, lesson_id=school["lesson"].id, class_id=school["a"].id, student_id=an.id, kind="praise",
                            note="An đọc to rõ.", quote="An đọc to rõ lắm.", status="approved"))
    await seed(m.LessonNote(tenant_id=world.t.id, lesson_id=school["lesson"].id, class_id=school["a"].id, student_id=an.id, kind="needs_work",
                            note="chưa duyệt", quote="x", status="draft"))
    d = (await app_client.get(f"/api/v1/sessions/{day['id']}")).json()
    assert [w["title"] for w in d["works"]] == ["Bài đọc tuần 5"]  # only the day's work, not the class's other piece
    assert [x["name"] for x in d["lessons"]] == ["Buổi 5 - phần 1.mp4"] and d["lessons"][0]["notes_to_review"] == 1
    row = next(x for x in d["students"] if x["name"] == "Nguyễn Minh An")
    assert row["summary"]["given"] == 1 and row["summary"]["done"] == 1
    assert [n["note"] for n in row["notes"]] == ["An đọc to rõ."]  # what a teacher approved, not the draft
    listing = (await app_client.get(f"/api/v1/classes/{school['a'].id}/sessions")).json()
    assert [w["title"] for w in listing["unsorted"]["classroom_works"]] == ["Viết 5 câu thì hiện tại hoàn thành"]


async def test_a_day_made_before_its_topic_takes_the_topic_of_the_same_name(app_client, world, api_key_factory, school, seed):
    csrf = await owner(app_client, world, api_key_factory)
    day = await seed(m.ClassSession(tenant_id=world.t.id, class_id=school["a"].id, title="Buổi 7"))
    school["fc"].topics["t9"] = {"topicId": "t9", "name": "buổi 7", "_course": "c1"}
    await app_client.post(f"/api/v1/classes/{school['a'].id}/students/sync", headers=h(csrf))
    async with tenant_session(world.t.id) as s:
        assert (await s.get(m.ClassSession, day.id)).topic_id == "t9"


async def test_a_video_uploaded_into_a_day_lands_in_it_and_a_forged_day_is_ignored(world, seed, school):
    good = await seed(m.ClassSession(tenant_id=world.t.id, class_id=school["a"].id, title="Buổi 8"))
    theirs = await seed(m.ClassSession(tenant_id=world.t.id, class_id=school["b"].id, title="Buổi của lớp B"))

    class Source:
        async def list_files(self, now):
            return [RemoteFile("up1", "Buổi 8.mp4", NOW, {"cortex_session": str(good.id)}),
                    RemoteFile("up2", "lạ.mp4", NOW, {"cortex_session": str(theirs.id)})]
    async with tenant_session(world.t.id) as s:
        sb = await s.get(m.Sandbox, school["recap"].id)
        cls = await s.get(m.Class, school["a"].id)
        await lesson_job.discover(s, sb, cls, Source(), NOW)
    async with tenant_session(world.t.id) as s:
        got = {x.file_id: x.session_id for x in (await s.execute(select(m.Lesson).where(m.Lesson.file_id.in_(["up1", "up2"])))).scalars()}
    assert got == {"up1": good.id, "up2": None}


async def test_a_teacher_of_another_class_cannot_reach_a_day(app_client, world, api_key_factory, school):
    csrf = await owner(app_client, world, api_key_factory)
    day = await new_day(app_client, csrf, school["a"].id)
    async with tenant_session(world.t.id) as s:
        u = await create_user(s, world.t.id, email="co.mai@tt.vn", name="Cô Mai", role="teacher", password=PASSWORD, created_by="test")
        s.add(m.ClassTeacher(tenant_id=world.t.id, class_id=school["b"].id, user_id=u.id, assigned_by="test"))
    app_client.cookies.clear()
    csrf = (await app_client.post("/api/v1/session/login", json={"email": "co.mai@tt.vn", "password": PASSWORD})).json()["csrf"]
    assert (await app_client.get(f"/api/v1/sessions/{day['id']}")).status_code == 404
    assert (await app_client.delete(f"/api/v1/sessions/{day['id']}", headers=h(csrf))).status_code == 404
