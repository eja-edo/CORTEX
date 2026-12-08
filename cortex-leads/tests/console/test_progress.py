"""Bảng theo dõi học sinh, giai đoạn 1: the roster, the work and every submission's state copied from Classroom when a person asks, and each
student's results counted by code. A grade the AI only suggested is never counted; a teacher sees only their own classes' students."""
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from cryptography.fernet import Fernet
from sqlalchemy import select
from support import PASSWORD, h, sign_in

from cortex_leads.auth.users import create_user
from cortex_leads.config import get_settings
from cortex_leads.connectors.classroom import ClassroomClient
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.grader import job
from cortex_leads.progress import board as b
from dev.local.fake_classroom import demo

CRIT = [{"id": "dung_thi", "label": "Dùng đúng thì", "points": 6, "descriptor": ""}, {"id": "du_so_cau", "label": "Đủ 5 câu", "points": 4, "descriptor": ""}]
PAST = {"year": 2026, "month": 1, "day": 5}


class Bearer:
    async def headers(self):
        return {"Authorization": "Bearer t"}


@pytest.fixture
async def course(world, seed, monkeypatch):
    """The demo course: u1, u2, u3; "ours" (Cortex made it, all three handed in) and "manual" (made in Classroom, overdue, only u1 handed in).
    u2's work on "ours" was approved in Cortex (5 + 2 of 10); u1 got 4 of 5 on "manual" in Classroom, late."""
    fc = demo()
    ours = next(w for w in fc.work.values() if w["associatedWithDeveloper"])["id"]
    manual = next(w for w in fc.work.values() if not w["associatedWithDeveloper"])["id"]
    fc.work[manual]["dueDate"] = PAST
    fc.add_submission(manual, "u2", state="CREATED")
    late_missing = fc.add_submission(manual, "u3", state="NEW")
    fc.subs[late_missing]["late"] = True  # Classroom flags overdue work not handed in as late too: it must count once, as missing
    first = next(s for s in fc.subs.values() if s["_work"] == manual and s["userId"] == "u1")
    first.update(assignedGrade=4, late=True)
    sb = await seed(m.Sandbox(tenant_id=world.t.id, name="classroom_grader", purpose="classroom_grader", profile_ref="classroom_grader@1"))
    secret = Fernet(get_settings().CONNECTOR_SECRET_KEY).encrypt(b"{}")
    a = await seed(m.Class(tenant_id=world.t.id, name="Lớp A", grader_sandbox_id=sb.id, course_id="c1", auth_kind="delegated", classroom_secret_enc=secret))
    other = await seed(m.Class(tenant_id=world.t.id, name="Lớp B", grader_sandbox_id=sb.id, course_id="c2", auth_kind="delegated", classroom_secret_enc=secret))
    work = await seed(m.Assignment(tenant_id=world.t.id, class_id=a.id, coursework_id=ours, origin="app", state="created", title="Viết 5 câu", max_points=10, criteria=CRIT))
    u2_sub = next(k for k, s in fc.subs.items() if s["_work"] == ours and s["userId"] == "u2")
    u3_sub = next(k for k, s in fc.subs.items() if s["_work"] == ours and s["userId"] == "u3")
    await seed(m.GradeItem(tenant_id=world.t.id, sandbox_id=sb.id, assignment_id=work.id, submission_id=u2_sub, student_ref="u2", student_name="Trần Bảo Châu",
                           status="approved", final={"scores": {"dung_thi": 5, "du_so_cau": 2}, "total": 7, "max_points": 10, "write": "none", "feedback": ""}))
    await seed(m.GradeItem(tenant_id=world.t.id, sandbox_id=sb.id, assignment_id=work.id, submission_id=u3_sub, student_ref="u3", student_name="Lê Hoàng Dũng",
                           status="proposed", proposal={"total": 10}))  # only suggested: must not count
    monkeypatch.setattr(job, "open_source", lambda s: ClassroomClient(httpx.AsyncClient(transport=fc.transport()), Bearer(), base="https://x/v1", drive_base="https://x/drive/v3"))
    return {"fc": fc, "a": a, "b": other, "ours": ours, "manual": manual}


async def owner(client, world, api_key_factory):
    _, key = await api_key_factory(world.t, "owner", None)
    client.cookies.clear()
    return await sign_in(client, key)


async def synced(client, world, api_key_factory, course):
    csrf = await owner(client, world, api_key_factory)
    r = await client.post(f"/api/v1/classes/{course['a'].id}/students/sync", headers=h(csrf))
    assert r.status_code == 200, r.text
    return csrf, r.json()


async def test_the_board_is_empty_until_someone_reads_classroom(app_client, world, api_key_factory, course):
    await owner(app_client, world, api_key_factory)
    r = (await app_client.get(f"/api/v1/classes/{course['a'].id}/students")).json()
    assert r["students"] == [] and r["works"] == [] and r["synced_at"] is None and r["can_sync"] is True


async def test_sync_copies_the_roster_the_work_and_every_state(app_client, world, api_key_factory, course):
    _, got = await synced(app_client, world, api_key_factory, course)
    assert got == {"students": 3, "works": 2, "submissions": 6}
    r = (await app_client.get(f"/api/v1/classes/{course['a'].id}/students")).json()
    assert r["synced_at"].endswith("Z")
    works = {w["title"]: w for w in r["works"]}
    assert works["Bài đọc tuần 5"]["given"] == 3 and works["Bài đọc tuần 5"]["done"] == 1 and works["Bài đọc tuần 5"]["assignment_id"] is None
    assert works["Viết 5 câu thì hiện tại hoàn thành"]["assignment_id"] is not None  # Cortex's own work is tied to its assignment
    by = {s["name"]: s for s in r["students"]}
    manual_id = works["Bài đọc tuần 5"]["id"]
    ours_id = works["Viết 5 câu thì hiện tại hoàn thành"]["id"]
    an, chau, dung = by["Nguyễn Minh An"], by["Trần Bảo Châu"], by["Lê Hoàng Dũng"]
    assert an["marks"][manual_id] == {"state": "graded", "late": True, "score": 4.0, "source": "classroom"}
    assert an["marks"][ours_id]["state"] == "turned_in"
    assert an["summary"] == {"given": 2, "done": 2, "late": 1, "missing": 0, "graded": 1, "average": 80.0}
    assert chau["marks"][ours_id] == {"state": "graded", "late": False, "score": 7.0, "source": "cortex"}
    assert chau["marks"][manual_id]["state"] == "missing"  # overdue and not handed in
    assert chau["summary"]["average"] == 70.0 and chau["summary"]["missing"] == 1
    assert dung["marks"][ours_id]["state"] == "turned_in" and dung["marks"][ours_id]["score"] is None  # the AI's 10 is only a suggestion
    assert dung["summary"]["graded"] == 0 and dung["summary"]["average"] is None
    assert dung["marks"][manual_id] == {"state": "missing", "late": False, "score": None, "source": None} and dung["summary"]["late"] == 0


async def test_one_student_shows_their_work_and_where_they_lose_marks(app_client, world, api_key_factory, course):
    await synced(app_client, world, api_key_factory, course)
    board = (await app_client.get(f"/api/v1/classes/{course['a'].id}/students")).json()
    chau = next(s for s in board["students"] if s["name"] == "Trần Bảo Châu")
    d = (await app_client.get(f"/api/v1/classes/{course['a'].id}/students/{chau['id']}")).json()
    assert d["student"]["name"] == "Trần Bảo Châu" and len(d["works"]) == 2
    graded = next(w for w in d["works"] if w["mark"]["state"] == "graded")
    assert graded["item_id"] is not None and graded["link"].startswith("https://classroom.google.com/")
    assert [c["label"] for c in d["criteria"]] == ["Đủ 5 câu", "Dùng đúng thì"]  # weakest first: 2/4 = 50 %, then 5/6
    assert d["criteria"][0] == {"label": "Đủ 5 câu", "score": 2.0, "points": 4.0, "percent": 50.0, "works": 1}


async def test_a_second_sync_follows_classroom(app_client, world, api_key_factory, course):
    csrf, _ = await synced(app_client, world, api_key_factory, course)
    fc = course["fc"]
    del fc.students["u3"]  # left the class
    fc.work[course["manual"]]["state"] = "DRAFT"  # taken back from the students
    sub = next(s for s in fc.subs.values() if s["_work"] == course["ours"] and s["userId"] == "u1")
    sub["assignedGrade"] = 9
    r = await app_client.post(f"/api/v1/classes/{course['a'].id}/students/sync", headers=h(csrf))
    assert r.json()["students"] == 2 and r.json()["works"] == 1
    board = (await app_client.get(f"/api/v1/classes/{course['a'].id}/students")).json()
    assert [w["title"] for w in board["works"]] == ["Viết 5 câu thì hiện tại hoàn thành"]
    by = {s["name"]: s for s in board["students"]}
    assert by["Lê Hoàng Dũng"]["active"] is False and by["Lê Hoàng Dũng"]["summary"]["given"] == 1  # their work stays theirs
    assert by["Nguyễn Minh An"]["summary"]["average"] == 90.0
    async with tenant_session(world.t.id) as s:
        assert (await s.execute(select(m.Student).where(m.Student.class_id == course["a"].id))).scalars().all().__len__() == 3


async def test_sync_is_refused_for_a_class_with_no_course_and_reports_google_failures(app_client, world, api_key_factory, course, seed):
    csrf = await owner(app_client, world, api_key_factory)
    recap = await seed(m.Sandbox(tenant_id=world.t.id, name="lesson_recap", purpose="lesson_recap", profile_ref="lesson_recapper@1"))
    bare = await seed(m.Class(tenant_id=world.t.id, name="Lớp không Classroom", recap_sandbox_id=recap.id, source_kind="local", source_ref="/x"))
    r = await app_client.post(f"/api/v1/classes/{bare.id}/students/sync", headers=h(csrf))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "NO_COURSE"

    def refuse(req):
        return httpx.Response(401, json={})
    course["fc"].handle = refuse
    r = await app_client.post(f"/api/v1/classes/{course['a'].id}/students/sync", headers=h(csrf))
    assert r.status_code == 502 and r.json()["detail"]["code"] == "UNAUTHENTICATED"


async def test_a_teacher_sees_only_their_classes_students(app_client, world, api_key_factory, course):
    await synced(app_client, world, api_key_factory, course)
    chau = next(s for s in (await app_client.get(f"/api/v1/classes/{course['a'].id}/students")).json()["students"] if s["name"] == "Trần Bảo Châu")
    async with tenant_session(world.t.id) as s:
        u = await create_user(s, world.t.id, email="co.mai@tt.vn", name="Cô Mai", role="teacher", password=PASSWORD, created_by="test")
        s.add(m.ClassTeacher(tenant_id=world.t.id, class_id=course["b"].id, user_id=u.id, assigned_by="test"))
    app_client.cookies.clear()
    csrf = (await app_client.post("/api/v1/session/login", json={"email": "co.mai@tt.vn", "password": PASSWORD})).json()["csrf"]
    assert (await app_client.get(f"/api/v1/classes/{course['a'].id}/students")).status_code == 404
    assert (await app_client.post(f"/api/v1/classes/{course['a'].id}/students/sync", headers=h(csrf))).status_code == 404
    # their own class's address with another class's student: like a student that does not exist
    r = await app_client.get(f"/api/v1/classes/{course['b'].id}/students/{chau['id']}")
    assert r.status_code == 404 and r.json()["detail"]["code"] == "NOT_FOUND"


def test_the_state_of_a_piece_of_work():
    now = datetime(2026, 11, 23, tzinfo=UTC)
    row = lambda st: m.StudentWork(state=st)
    assert b.state_of(row("TURNED_IN"), None, 8.0, now) == "graded"
    assert b.state_of(row("RETURNED"), None, None, now) == "turned_in"
    assert b.state_of(row("CREATED"), now - timedelta(days=1), None, now) == "missing"
    assert b.state_of(row("NEW"), now + timedelta(days=1), None, now) == "open"
    assert b.state_of(row("RECLAIMED_BY_STUDENT"), None, None, now) == "open"
