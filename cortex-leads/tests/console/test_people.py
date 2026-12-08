"""Hồ sơ học sinh: one child across the classes they are in, joined by their account or their Google id, never by a name. A teacher sees a
student only in the classes they were given, and the student's other classes are not shown at all; the email is the owner's to see. Every
number is counted by code, and the rules of "cần chú ý" each say how many times they hold."""
from datetime import UTC, date, datetime, timedelta

import pytest
from support import PASSWORD, sign_in

from cortex_leads.auth.users import create_user
from cortex_leads.core.ids import uuid7
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.progress import attention
from cortex_leads.progress import board as b
from cortex_leads.progress.attendance import Tally

NOW = datetime.now(UTC)


@pytest.fixture
async def school(world, seed):
    """An (u1) is in Lớp A and Lớp B and has an account; Châu (u2) only in A; Huy (u3) left B; Dũng was added in Cortex to A (no Google id yet).
    In A: one piece of work An did not hand in, a lesson day An missed with its recording, remarks about An, and questions in the recording."""
    t = world.t.id
    sb = await seed(m.Sandbox(tenant_id=t, name="lesson_recap", purpose="lesson_recap", profile_ref="lesson_recapper@1"))
    a = await seed(m.Class(tenant_id=t, name="Lớp A", recap_sandbox_id=sb.id, source_kind="local", source_ref="/a"))
    bb = await seed(m.Class(tenant_id=t, name="Lớp B", recap_sandbox_id=sb.id, source_kind="local", source_ref="/b"))
    an_login = await seed(m.StudentLogin(tenant_id=t, google_sub="u1", email="an@hs.vn", display_name="Nguyễn Minh An", status="active"))
    dung_login = await seed(m.StudentLogin(tenant_id=t, google_sub=None, email="dung@hs.vn", display_name="Lê Dũng", status="active", created_by="owner"))
    an_a = await seed(m.Student(tenant_id=t, class_id=a.id, user_ref="u1", name="Nguyễn Minh An", aliases=["Bin"], synced_at=NOW))
    an_b = await seed(m.Student(tenant_id=t, class_id=bb.id, user_ref="u1", name="Nguyễn Minh An", aliases=["An nhỏ", "bin"], synced_at=NOW))
    chau = await seed(m.Student(tenant_id=t, class_id=a.id, user_ref="u2", name="Trần Bảo Châu", synced_at=NOW))
    huy = await seed(m.Student(tenant_id=t, class_id=bb.id, user_ref="u3", name="Lê Gia Huy", active=False, synced_at=NOW))
    dung = await seed(m.Student(tenant_id=t, class_id=a.id, user_ref=None, name="Dũng", origin="cortex", login_id=dung_login.id, synced_at=NOW))
    work = await seed(m.ClassWork(tenant_id=t, class_id=a.id, coursework_id="w1", title="Bài 1", max_points=10, due_at=NOW - timedelta(days=2), synced_at=NOW))
    await seed(m.StudentWork(tenant_id=t, work_id=work.id, student_id=an_a.id, submission_id="s1", state="CREATED", synced_at=NOW))
    await seed(m.StudentWork(tenant_id=t, work_id=work.id, student_id=chau.id, submission_id="s2", state="TURNED_IN", assigned_grade=8, synced_at=NOW))
    day = await seed(m.ClassSession(tenant_id=t, class_id=a.id, title="Buổi 1", held_on=date.today()))
    lesson = await seed(m.Lesson(tenant_id=t, sandbox_id=sb.id, class_id=a.id, session_id=day.id, file_id="f1", object_key="k1", name="buổi 1.mp4", status="done"))
    await seed(m.Attendance(tenant_id=t, class_id=a.id, session_id=day.id, student_id=an_a.id, status="absent", note="ốm"))
    await seed(m.Attendance(tenant_id=t, class_id=a.id, session_id=day.id, student_id=chau.id, status="present"))
    await seed(m.LessonNote(tenant_id=t, lesson_id=lesson.id, class_id=a.id, student_id=an_a.id, kind="needs_work", note="Phát âm -ed", quote="An đọc lại", status="approved"))
    await seed(m.LessonNote(tenant_id=t, session_id=day.id, class_id=a.id, student_id=an_a.id, kind="praise", note="Chăm chỉ", quote="", status="approved"))
    await seed(m.LessonNote(tenant_id=t, lesson_id=lesson.id, class_id=a.id, student_id=an_a.id, kind="praise", note="nháp", quote="x", status="draft"))
    quiz = await seed(m.LessonQuiz(id=uuid7(), tenant_id=t, lesson_id=lesson.id, class_id=a.id, sandbox_id=sb.id, kinds=["choice"], published_at=NOW))
    q1 = await seed(m.LessonQuestion(id=uuid7(), tenant_id=t, lesson_id=lesson.id, class_id=a.id, at_s=10, cut_to=13, quote="", spec={}, origin="teacher", status="approved"))
    await seed(m.LessonQuestion(id=uuid7(), tenant_id=t, lesson_id=lesson.id, class_id=a.id, at_s=20, quote="", spec={}, origin="teacher", status="approved"))
    await seed(m.LessonAnswer(id=uuid7(), tenant_id=t, question_id=q1.id, student_id=an_a.id, answer={}, correct=True, first_correct=True))
    await seed(m.LessonView(tenant_id=t, lesson_id=lesson.id, student_id=chau.id, ranges=[[0, 100]], watched_s=100, duration_s=100, done_at=NOW))
    return {"a": a, "b": bb, "an_a": an_a, "an_b": an_b, "chau": chau, "huy": huy, "dung": dung, "day": day, "lesson": lesson, "quiz": quiz, "an_login": an_login}


async def owner(client, world, api_key_factory):
    _, key = await api_key_factory(world.t, "owner", None)
    client.cookies.clear()
    return await sign_in(client, key)


async def teacher_of(client, world, cls):
    async with tenant_session(world.t.id) as s:
        u = await create_user(s, world.t.id, email="co.mai@tt.vn", name="Cô Mai", role="teacher", password=PASSWORD, created_by="test")
        s.add(m.ClassTeacher(tenant_id=world.t.id, class_id=cls.id, user_id=u.id, assigned_by="test"))
    client.cookies.clear()
    assert (await client.post("/api/v1/session/login", json={"email": "co.mai@tt.vn", "password": PASSWORD})).status_code == 200


async def test_the_list_has_one_row_per_child_with_their_classes_and_what_needs_attention(app_client, world, api_key_factory, school):
    await owner(app_client, world, api_key_factory)
    r = (await app_client.get("/api/v1/students/overview")).json()
    assert [c["name"] for c in r["classes"]] == ["Lớp A", "Lớp B"]
    by = {p["name"]: p for p in r["people"]}
    assert set(by) == {"Nguyễn Minh An", "Trần Bảo Châu", "Lê Gia Huy", "Lê Dũng"}
    assert r["people"][-1]["name"] == "Lê Gia Huy" and by["Lê Gia Huy"]["active"] is False  # left every class: last
    an = by["Nguyễn Minh An"]
    assert [(c["name"], c["current"]) for c in an["classes"]] == [("Lớp A", True), ("Lớp B", True)]
    assert an["id"] == str(school["an_a"].id) and an["email"] == "an@hs.vn" and an["aliases"] == ["Bin", "An nhỏ"]
    assert an["summary"] == {"given": 1, "done": 0, "missing": 1, "late": 0}
    assert an["attendance"]["absent"] == 1 and an["notes"] == {"praise": 1, "needs_work": 1, "reminder": 0}  # a draft is not counted
    assert [(f["code"], f["count"], f["class_name"]) for f in an["flags"]] == [("missing", 1, "Lớp A"), ("owes_video", 1, "Lớp A"), ("needs_work", 1, "Lớp A")]
    assert by["Trần Bảo Châu"]["flags"] == [] and by["Trần Bảo Châu"]["videos"] == {"total": 1, "watched": 1, "owed": 0}
    assert by["Lê Dũng"]["email"] == "dung@hs.vn" and [c["name"] for c in by["Lê Dũng"]["classes"]] == ["Lớp A"]


async def test_a_profile_gathers_a_child_from_any_of_their_rows(app_client, world, api_key_factory, school):
    await owner(app_client, world, api_key_factory)
    r = (await app_client.get(f"/api/v1/students/people/{school['an_b'].id}")).json()
    assert r["student"]["name"] == "Nguyễn Minh An" and r["student"]["portal"]["account"] is True and r["student"]["account_id"] == str(school["an_login"].id)
    a, bb = r["classes"]
    assert a["class"]["name"] == "Lớp A" and a["student_id"] == str(school["an_a"].id) and bb["class"]["name"] == "Lớp B"
    assert a["summary"]["missing"] == 1 and a["videos"] == {"total": 1, "watched": 0, "owed": 1} and a["quiz"] == {"asked": 2, "answered": 1, "right_first": 1}
    assert [f["code"] for f in a["flags"]] == ["missing", "owes_video", "needs_work"] and bb["flags"] == [] and bb["summary"]["given"] == 0


async def test_a_teacher_sees_a_child_only_in_their_own_classes(app_client, world, api_key_factory, school):
    await teacher_of(app_client, world, school["b"])
    r = (await app_client.get("/api/v1/students/overview")).json()
    assert [c["name"] for c in r["classes"]] == ["Lớp B"]
    by = {p["name"]: p for p in r["people"]}
    assert set(by) == {"Nguyễn Minh An", "Lê Gia Huy"}
    an = by["Nguyễn Minh An"]
    assert [c["name"] for c in an["classes"]] == ["Lớp B"] and an["id"] == str(school["an_b"].id)
    assert an["email"] is None and an["account_id"] is None and an["flags"] == [] and an["notes"]["needs_work"] == 0  # nothing of Lớp A leaks
    p = (await app_client.get(f"/api/v1/students/people/{school['an_b'].id}")).json()
    assert [c["class"]["name"] for c in p["classes"]] == ["Lớp B"] and p["student"]["email"] is None
    for gone in (school["an_a"].id, school["chau"].id, uuid7()):  # another class's row answers like one that does not exist
        r = await app_client.get(f"/api/v1/students/people/{gone}")
        assert r.status_code == 404 and r.json()["detail"]["code"] == "NOT_FOUND"
    assert (await app_client.get(f"/api/v1/classes/{school['a'].id}/students/{school['an_a'].id}")).status_code == 404


async def test_one_class_of_a_child_day_by_day(app_client, world, api_key_factory, school):
    await owner(app_client, world, api_key_factory)
    d = (await app_client.get(f"/api/v1/classes/{school['a'].id}/students/{school['an_a'].id}")).json()
    assert d["class"]["name"] == "Lớp A" and d["attendance"]["absent"] == 1 and d["quiz"] == {"asked": 2, "answered": 1, "right_first": 1}
    assert sorted(n["kind"] for n in d["lesson_notes"]) == ["needs_work", "praise"]  # the teacher's own note for the day is there too
    own = next(n for n in d["lesson_notes"] if n["own"])
    assert own["day"] == "Buổi 1" and own["lesson_id"] is None
    assert d["notes_waiting"] == [{"day_id": str(school["day"].id), "day": "Buổi 1", "count": 1}]
    day = d["days"][0]
    assert day["title"] == "Buổi 1" and day["attendance"] == {"status": "absent", "note": "ốm"} and day["waiting"] == 1 and len(day["notes"]) == 2
    assert day["works"] == [] and d["works"][0]["day_id"] is None  # the work is not filed under the day: it is in the loose row
    assert d["days"][-1]["id"] is None and d["days"][-1]["works"] == [d["works"][0]["id"]]
    (lesson,) = day["lessons"]
    assert lesson["must_watch"] is True and lesson["met"] is False and lesson["view"] is None and lesson["quiz"] == {"asked": 2, "answered": 1, "right_first": 1}
    assert [f["code"] for f in d["flags"]] == ["missing", "owes_video", "needs_work"]


async def test_watching_the_missed_recording_clears_the_flag(app_client, world, api_key_factory, school, seed):
    await seed(m.LessonView(tenant_id=world.t.id, lesson_id=school["lesson"].id, student_id=school["an_a"].id, ranges=[[0, 90]], watched_s=90, duration_s=100))
    await owner(app_client, world, api_key_factory)
    d = (await app_client.get(f"/api/v1/classes/{school['a'].id}/students/{school['an_a'].id}")).json()
    assert d["days"][0]["lessons"][0]["met"] is True and d["days"][0]["lessons"][0]["view"]["pct"] == 90  # the cut for a question is not counted
    assert "owes_video" not in [f["code"] for f in d["flags"]] and d["videos"]["owed"] == 0 and d["videos"]["watched"] == 0  # not to the end


def test_the_rules_say_how_many_times_they_hold():
    f = attention.Facts(summary=b.Summary(given=5, missing=2), late_recent=attention.LATE_AT - 1, roll=Tally(marked=3, absent=1))
    assert attention.flags(f) == [{"code": "missing", "count": 2}]
    f.late_recent, f.roll.excused, f.owed, f.needs_work_recent = attention.LATE_AT, 1, 1, 2
    assert [(x["code"], x["count"]) for x in attention.flags(f)] == [("missing", 2), ("often_late", 3), ("away", 2), ("owes_video", 1), ("needs_work", 2)]
    assert attention.flags(attention.Facts()) == []


def test_late_is_counted_over_the_last_pieces_already_due():
    now = datetime(2026, 12, 7, tzinfo=UTC)
    works = [m.ClassWork(id=uuid7(), due_at=now - timedelta(days=10 - i), title=str(i)) for i in range(7)] + [m.ClassWork(id=uuid7(), due_at=now + timedelta(days=1), title="sau")]
    board = b.Board(students=[], works=works)
    sid = uuid7()
    late = {0, 1, 6, 7}  # the first two are older than the last five; the last is not due yet
    board.marks[sid] = {w.id: b.Mark(w.id, "turned_in", i in late, None, None, None, None) for i, w in enumerate(works)}
    assert attention.late_in_recent(board, sid, now) == 1
    assert not attention.recent(now - timedelta(days=attention.NOTES_DAYS + 1), now) and attention.recent(now - timedelta(days=1), now)
