"""WP55 in the console: a lesson's remarks per student, a teacher's decision on each, and the approved ones in the student's record."""
from datetime import UTC, datetime
from uuid import UUID

import pytest
from sqlalchemy import select
from support import PASSWORD, h, sign_in

from cortex_leads.auth.users import create_user
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.skills.loader import sync_dir
from cortex_leads.skills.profile import SANDBOXES_DIR
from cortex_leads.skills.registry import promote

NOW = datetime(2026, 11, 20, 3, 0, tzinfo=UTC)


@pytest.fixture
async def room(world, seed):
    sb = await seed(m.Sandbox(tenant_id=world.t.id, name="lesson_recap", purpose="lesson_recap", profile_ref="lesson_recapper@1"))
    async with tenant_session(world.t.id) as s:
        for row in await sync_dir(s, world.t.id, sb.id, SANDBOXES_DIR / "lesson_recap" / "skills"):
            await promote(s, sb.id, row.name, row.version, "shadow")
            await promote(s, sb.id, row.name, row.version, "live")
    cls = await seed(m.Class(tenant_id=world.t.id, name="Lớp A", recap_sandbox_id=sb.id, source_kind="local", source_ref="/a"))
    other = await seed(m.Class(tenant_id=world.t.id, name="Lớp B", recap_sandbox_id=sb.id, source_kind="local", source_ref="/b"))
    ha = await seed(m.Student(tenant_id=world.t.id, class_id=cls.id, user_ref="u1", name="Nguyễn Thu Hà", synced_at=NOW))
    ha2 = await seed(m.Student(tenant_id=world.t.id, class_id=cls.id, user_ref="u2", name="Phạm Thu Hà", synced_at=NOW))
    stranger = await seed(m.Student(tenant_id=world.t.id, class_id=other.id, user_ref="u9", name="Lê Văn Khoa", synced_at=NOW))
    lesson = await seed(m.Lesson(tenant_id=world.t.id, sandbox_id=sb.id, class_id=cls.id, file_id="f1", name="Buổi 5.mp4", status="done",
                                 transcript="...", recap={"summary": "x"}, notes_done_at=NOW, finished_at=NOW))
    sure = await seed(m.LessonNote(tenant_id=world.t.id, lesson_id=lesson.id, class_id=cls.id, student_id=ha.id, kind="praise",
                                   note="Hà đọc to rõ.", quote="Hà đọc to rõ lắm."))
    unsure = await seed(m.LessonNote(tenant_id=world.t.id, lesson_id=lesson.id, class_id=cls.id, candidates=[str(ha.id), str(ha2.id)],
                                     kind="needs_work", note="Hà còn quên s.", quote="Hà vẫn quên thêm s."))
    return {"class": cls, "other": other, "ha": ha, "ha2": ha2, "stranger": stranger, "lesson": lesson, "sure": sure, "unsure": unsure}


async def owner(client, world, api_key_factory):
    _, key = await api_key_factory(world.t, "owner", None)
    client.cookies.clear()
    return await sign_in(client, key)


async def test_a_lesson_lists_its_remarks_with_who_they_could_be(app_client, world, api_key_factory, room):
    await owner(app_client, world, api_key_factory)
    r = (await app_client.get(f"/api/v1/lessons/{room['lesson'].id}/student-notes")).json()
    assert r["state"] == "done" and len(r["items"]) == 2 and len(r["students"]) == 2  # only this class's students to pick from
    sure = next(x for x in r["items"] if x["kind"] == "praise")
    assert sure["student"]["name"] == "Nguyễn Thu Hà" and sure["status"] == "draft"
    unsure = next(x for x in r["items"] if x["kind"] == "needs_work")
    assert unsure["student"] is None and {c["name"] for c in unsure["candidates"]} == {"Nguyễn Thu Hà", "Phạm Thu Hà"}


async def test_approving_puts_the_remark_in_the_students_record_and_only_then(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    detail = f"/api/v1/classes/{room['class'].id}/students/{room['ha'].id}"
    assert (await app_client.get(detail)).json()["lesson_notes"] == []  # a draft is nobody's record yet
    r = await app_client.post(f"/api/v1/lesson-notes/{room['sure'].id}/decision", json={"action": "approve", "note": "Hà đọc to, rõ ràng."}, headers=h(csrf))
    assert r.status_code == 200 and r.json()["status"] == "approved"
    notes = (await app_client.get(detail)).json()["lesson_notes"]
    assert [(n["note"], n["lesson"], n["kind"]) for n in notes] == [("Hà đọc to, rõ ràng.", "Buổi 5.mp4", "praise")]
    again = await app_client.post(f"/api/v1/lesson-notes/{room['sure'].id}/decision", json={"action": "reject"}, headers=h(csrf))
    assert again.status_code == 409
    async with tenant_session(world.t.id) as s:
        e = (await s.execute(select(m.AuditEvent).where(m.AuditEvent.action == "lesson_note.approved"))).scalar_one()
    assert "Hà" not in e.summary  # the log never carries a remark or a child's name


async def test_a_remark_two_students_could_own_needs_the_teacher_to_pick_one_of_this_class(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    url = f"/api/v1/lesson-notes/{room['unsure'].id}/decision"
    r = await app_client.post(url, json={"action": "approve"}, headers=h(csrf))
    assert r.status_code == 422 and r.json()["detail"]["code"] == "NEED_STUDENT"
    r = await app_client.post(url, json={"action": "approve", "student_id": str(room["stranger"].id)}, headers=h(csrf))
    assert r.status_code == 422  # another class's student is no answer
    r = await app_client.post(url, json={"action": "approve", "student_id": str(room["ha2"].id)}, headers=h(csrf))
    assert r.status_code == 200 and r.json()["student"]["name"] == "Phạm Thu Hà" and r.json()["candidates"] == []


async def test_reading_again_drops_the_drafts_and_keeps_the_decisions(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    await app_client.post(f"/api/v1/lesson-notes/{room['sure'].id}/decision", json={"action": "approve"}, headers=h(csrf))
    r = await app_client.post(f"/api/v1/lessons/{room['lesson'].id}/student-notes/redo", headers=h(csrf))
    assert r.json() == {"dropped": 1}
    after = (await app_client.get(f"/api/v1/lessons/{room['lesson'].id}/student-notes")).json()
    assert after["state"] == "waiting" and [x["status"] for x in after["items"]] == ["approved"]


async def test_nicknames_are_kept_tidy(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    url = f"/api/v1/classes/{room['class'].id}/students/{room['ha'].id}/aliases"
    r = await app_client.put(url, json={"aliases": ["  Bống ", "bống", "B", "Hà béo"]}, headers=h(csrf))
    assert r.json() == {"aliases": ["Bống", "Hà béo"]}
    d = (await app_client.get(f"/api/v1/classes/{room['class'].id}/students/{room['ha'].id}")).json()
    assert d["student"]["aliases"] == ["Bống", "Hà béo"]
    wrong = await app_client.put(f"/api/v1/classes/{room['class'].id}/students/{room['stranger'].id}/aliases", json={"aliases": []}, headers=h(csrf))
    assert wrong.status_code == 404


async def test_a_teacher_of_another_class_cannot_see_or_decide(app_client, world, room):
    async with tenant_session(world.t.id) as s:
        u = await create_user(s, world.t.id, email="co.mai@tt.vn", name="Cô Mai", role="teacher", password=PASSWORD, created_by="test")
        s.add(m.ClassTeacher(tenant_id=world.t.id, class_id=room["other"].id, user_id=u.id, assigned_by="test"))
    app_client.cookies.clear()
    csrf = (await app_client.post("/api/v1/session/login", json={"email": "co.mai@tt.vn", "password": PASSWORD})).json()["csrf"]
    assert (await app_client.get(f"/api/v1/lessons/{room['lesson'].id}/student-notes")).status_code == 404
    r = await app_client.post(f"/api/v1/lesson-notes/{room['sure'].id}/decision", json={"action": "approve"}, headers=h(csrf))
    assert r.status_code == 404


# --- a teacher's own word (DESIGN 2026-12-07) --------------------------------------------------------------------------------------------
async def _day_with_lesson(seed, world, room):
    day = await seed(m.ClassSession(tenant_id=world.t.id, class_id=room["class"].id, title="Buổi 5"))
    async with tenant_session(world.t.id) as s:
        (await s.get(m.Lesson, room["lesson"].id)).session_id = day.id
    return day


def _notes_of(day_json, student_id):
    return next(x for x in day_json["students"] if x["id"] == str(student_id))["notes"]


async def test_a_teacher_writes_a_note_for_the_day_and_it_reaches_the_record_and_the_portal(app_client, world, api_key_factory, room, seed):
    day = await _day_with_lesson(seed, world, room)
    csrf = await owner(app_client, world, api_key_factory)
    r = await app_client.post(f"/api/v1/sessions/{day.id}/student-notes", json={"student_id": str(room["ha"].id), "kind": "reminder", "note": "  Nhớ  mang vở bài tập. "}, headers=h(csrf))
    assert r.status_code == 201 and r.json()["own"] is True and r.json()["lesson_id"] is None and r.json()["note"] == "Nhớ mang vở bài tập."
    notes = _notes_of((await app_client.get(f"/api/v1/sessions/{day.id}")).json(), room["ha"].id)
    assert [(n["note"], n["own"]) for n in notes] == [("Nhớ mang vở bài tập.", True)]
    record = (await app_client.get(f"/api/v1/classes/{room['class'].id}/students/{room['ha'].id}")).json()["lesson_notes"]
    assert [(n["note"], n["lesson"], n["lesson_id"]) for n in record] == [("Nhớ mang vở bài tập.", "Buổi 5", None)]
    async with tenant_session(world.t.id) as s:
        e = (await s.execute(select(m.AuditEvent).where(m.AuditEvent.action == "lesson_note.written"))).scalar_one()
    assert "vở" not in e.summary  # the log never carries the words


async def test_a_note_is_only_for_a_student_of_the_days_class(app_client, world, api_key_factory, room, seed):
    day = await _day_with_lesson(seed, world, room)
    csrf = await owner(app_client, world, api_key_factory)
    r = await app_client.post(f"/api/v1/sessions/{day.id}/student-notes", json={"student_id": str(room["stranger"].id), "kind": "praise", "note": "Giỏi lắm."}, headers=h(csrf))
    assert r.status_code == 422 and r.json()["detail"]["code"] == "NEED_STUDENT"


async def test_an_approved_note_is_edited_and_a_draft_is_not(app_client, world, api_key_factory, room, seed):
    day = await _day_with_lesson(seed, world, room)
    csrf = await owner(app_client, world, api_key_factory)
    edit = {"kind": "needs_work", "note": "Hà cần đọc chậm hơn."}
    assert (await app_client.patch(f"/api/v1/lesson-notes/{room['sure'].id}", json=edit, headers=h(csrf))).status_code == 409  # a draft: decided on the video's list
    await app_client.post(f"/api/v1/lesson-notes/{room['sure'].id}/decision", json={"action": "approve"}, headers=h(csrf))
    r = await app_client.patch(f"/api/v1/lesson-notes/{room['sure'].id}", json=edit, headers=h(csrf))
    assert r.status_code == 200 and (r.json()["kind"], r.json()["note"], r.json()["own"]) == ("needs_work", "Hà cần đọc chậm hơn.", False)
    notes = _notes_of((await app_client.get(f"/api/v1/sessions/{day.id}")).json(), room["ha"].id)
    assert [(n["kind"], n["note"]) for n in notes] == [("needs_work", "Hà cần đọc chậm hơn.")]
    assert (await app_client.patch(f"/api/v1/lesson-notes/{room['sure'].id}", json={**edit, "note": "x"}, headers=h(csrf))).status_code == 422


async def test_removing_drops_a_teachers_note_and_rejects_an_ai_one_so_it_is_not_offered_again(app_client, world, api_key_factory, room, seed):
    day = await _day_with_lesson(seed, world, room)
    csrf = await owner(app_client, world, api_key_factory)
    await app_client.post(f"/api/v1/lesson-notes/{room['sure'].id}/decision", json={"action": "approve"}, headers=h(csrf))
    own = (await app_client.post(f"/api/v1/sessions/{day.id}/student-notes", json={"student_id": str(room["ha"].id), "kind": "praise", "note": "Hôm nay rất chăm."}, headers=h(csrf))).json()
    assert (await app_client.delete(f"/api/v1/lesson-notes/{own['id']}", headers=h(csrf))).status_code == 200
    assert (await app_client.delete(f"/api/v1/lesson-notes/{room['sure'].id}", headers=h(csrf))).status_code == 200
    assert _notes_of((await app_client.get(f"/api/v1/sessions/{day.id}")).json(), room["ha"].id) == []
    async with tenant_session(world.t.id) as s:
        assert await s.get(m.LessonNote, UUID(own["id"])) is None
        assert (await s.get(m.LessonNote, room["sure"].id)).status == "rejected"  # kept: reading the video again will not bring it back
    assert (await app_client.delete(f"/api/v1/lesson-notes/{room['sure'].id}", headers=h(csrf))).status_code == 404


async def test_a_teacher_writes_only_in_a_class_they_teach(app_client, world, api_key_factory, room, seed):
    day = await _day_with_lesson(seed, world, room)
    async with tenant_session(world.t.id) as s:
        u = await create_user(s, world.t.id, email="co.lan@a.vn", name="Cô Lan", role="teacher", password=PASSWORD, created_by="test")
    app_client.cookies.clear()
    csrf = (await app_client.post("/api/v1/session/login", json={"email": "co.lan@a.vn", "password": PASSWORD})).json()["csrf"]
    body = {"student_id": str(room["ha"].id), "kind": "praise", "note": "Giỏi lắm em."}
    assert (await app_client.post(f"/api/v1/sessions/{day.id}/student-notes", json=body, headers=h(csrf))).status_code == 404  # not their class: as if it did not exist
    async with tenant_session(world.t.id) as s:
        s.add(m.ClassTeacher(tenant_id=world.t.id, class_id=room["class"].id, user_id=u.id, assigned_by="test"))
    assert (await app_client.post(f"/api/v1/sessions/{day.id}/student-notes", json=body, headers=h(csrf))).status_code == 201
