"""Cổng học sinh (WP58a, docs/PHIEU-hocsinh.md). A student signs in with Google and sees their own classes, work and results, and nothing else.

The invariants each have a test here: S1 the student comes from the token only; S2 only their own classes (open to students) and their own row;
S3 only what a person let out (a returned or approved grade, an approved remark); S4 a student token opens nothing of the console and a
console token nothing here; S5 no model is asked."""
import base64
import json
import pathlib
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

from zoneinfo import ZoneInfo

import httpx
import pytest
from sqlalchemy import select
from support import h, sign_in

from cortex_leads.config import get_settings
from cortex_leads.connectors import google_accounts
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.student import auth

CLIENT_ID = "student-client.apps.googleusercontent.com"
NOW = datetime.now(UTC)


def _jwt(claims: dict) -> str:
    enc = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b"=").decode()
    return f"{enc({'alg': 'RS256'})}.{enc(claims)}.sig"


@pytest.fixture
def google(monkeypatch):
    """A fake Google: `who` is the account that signs in next. The token endpoint hands back an id token with the nonce the state carried."""
    cfg = get_settings()
    monkeypatch.setattr(cfg, "GOOGLE_OAUTH_CLIENT_ID", CLIENT_ID)
    monkeypatch.setattr(cfg, "GOOGLE_OAUTH_CLIENT_SECRET", "secret")
    monkeypatch.setattr(cfg, "STUDENT_GOOGLE_CLIENT_ID", None)  # a developer's .env may hold the student client: these tests choose for themselves
    monkeypatch.setattr(cfg, "STUDENT_GOOGLE_CLIENT_SECRET", None)
    monkeypatch.setattr(cfg, "PUBLIC_BASE_URL", "https://cortex.example.vn/app")
    box = {"who": {"sub": "u1", "email": "an@hs.vn", "name": "Nguyễn An"}, "nonce": None, "aud": CLIENT_ID}

    def answer(request: httpx.Request) -> httpx.Response:
        claims = {"iss": "https://accounts.google.com", "aud": box["aud"], "nonce": box["nonce"], "email_verified": True} | box["who"]
        return httpx.Response(200, json={"access_token": "a", "id_token": _jwt(claims), "token_type": "Bearer"})

    monkeypatch.setattr(google_accounts, "new_http", lambda: httpx.AsyncClient(transport=httpx.MockTransport(answer)))
    return box


async def google_sign_in(client, google, sub="u1", follow_choice=None, back=None):
    """What the browser does: our start link, Google, back to our callback. Returns the callback's answer."""
    google["who"] = google["who"] | {"sub": sub}
    start = await client.get("/api/student/auth/start", params={"next": back} if back is not None else None)
    assert start.status_code == 302
    q = parse_qs(urlsplit(start.headers["location"]).query)
    assert q["scope"] == ["openid email profile"] and "access_type" not in q  # who the student is, nothing more, and no refresh token
    google["nonce"] = q["nonce"][0]
    return await client.get("/api/student/auth/callback", params={"code": "c", "state": q["state"][0]})


@pytest.fixture
async def roster(world, seed):
    """Lớp A: u1 and u2; work "Bài 1" (due, u1 got 8/10 in Classroom), "Bài 2" (u1 turned in, the AI proposed 9: not
    shown), "Bài 3" (overdue, u1 never handed it in). Lớp B (u2 only). Lớp C (u1 is on it, but it has stopped). Nobody has an account."""
    t = world.t
    sb = await seed(m.Sandbox(tenant_id=t.id, name="lesson_recap", purpose="lesson_recap", profile_ref="lesson_recap@1"))
    a = await seed(m.Class(tenant_id=t.id, name="Lớp A", recap_sandbox_id=sb.id, source_kind="upload", source_ref="a"))
    bb = await seed(m.Class(tenant_id=t.id, name="Lớp B", recap_sandbox_id=sb.id, source_kind="upload", source_ref="b"))
    c = await seed(m.Class(tenant_id=t.id, name="Lớp C", recap_sandbox_id=sb.id, source_kind="upload", source_ref="c", active=False))
    st = {}
    for cls, ref, name in ((a, "u1", "Nguyễn An"), (a, "u2", "Trần Bình"), (bb, "u2", "Trần Bình"), (c, "u1", "Nguyễn An")):
        st[(cls.name, ref)] = await seed(m.Student(tenant_id=t.id, class_id=cls.id, user_ref=ref, name=name, synced_at=NOW))
    day = await seed(m.ClassSession(tenant_id=t.id, class_id=a.id, title="Buổi 1: Thì hiện tại", topic_id="topic1"))
    graded = await seed(m.ClassWork(tenant_id=t.id, class_id=a.id, coursework_id="w1", title="Bài 1", max_points=10, due_at=NOW - timedelta(days=2),
                                    topic_id="topic1", synced_at=NOW))
    work = await seed(m.Assignment(tenant_id=t.id, class_id=a.id, coursework_id="w2", origin="app", state="created", title="Bài 2", max_points=10))
    proposed = await seed(m.ClassWork(tenant_id=t.id, class_id=a.id, coursework_id="w2", title="Bài 2", max_points=10, assignment_id=work.id,
                                      due_at=NOW + timedelta(days=1), synced_at=NOW))
    missing = await seed(m.ClassWork(tenant_id=t.id, class_id=a.id, coursework_id="w3", title="Bài 3", due_at=NOW - timedelta(days=1), synced_at=NOW))
    soon = await seed(m.ClassWork(tenant_id=t.id, class_id=a.id, coursework_id="w4", title="Bài 4", due_at=NOW + timedelta(days=2), synced_at=NOW))
    u1, u2 = st[("Lớp A", "u1")], st[("Lớp A", "u2")]
    await seed(m.StudentWork(tenant_id=t.id, work_id=graded.id, student_id=u1.id, submission_id="s1", state="RETURNED", assigned_grade=8,
                             link="https://classroom.google.com/s1", synced_at=NOW))
    await seed(m.StudentWork(tenant_id=t.id, work_id=proposed.id, student_id=u1.id, submission_id="s2", state="TURNED_IN", synced_at=NOW))
    await seed(m.StudentWork(tenant_id=t.id, work_id=missing.id, student_id=u1.id, submission_id="s3", state="CREATED", synced_at=NOW))
    await seed(m.StudentWork(tenant_id=t.id, work_id=soon.id, student_id=u1.id, submission_id="s4", state="CREATED", synced_at=NOW))
    await seed(m.StudentWork(tenant_id=t.id, work_id=graded.id, student_id=u2.id, submission_id="s5", state="RETURNED", assigned_grade=3, synced_at=NOW))
    gsb = await seed(m.Sandbox(tenant_id=t.id, name="classroom_grader", purpose="classroom_grader", profile_ref="classroom_grader@1"))
    await seed(m.GradeItem(tenant_id=t.id, sandbox_id=gsb.id, assignment_id=work.id, submission_id="s2", student_ref="u1", status="proposed",
                           proposal={"total": 9}))
    lesson = await seed(m.Lesson(tenant_id=t.id, sandbox_id=sb.id, class_id=a.id, file_id="f1", name="buoi1.mp4", session_id=day.id, status="done",
                                 transcript="Lời giáo viên: An làm tốt lắm"))
    for kind, note, status, who in (("praise", "Em An phát âm tốt", "approved", u1), ("needs_work", "Em An cần ôn thì quá khứ", "draft", u1),
                                    ("praise", "Em Bình chăm chỉ", "approved", u2)):
        await seed(m.LessonNote(tenant_id=t.id, lesson_id=lesson.id, class_id=a.id, student_id=who.id, kind=kind, note=note, quote="...", status=status))
    return {"t": t, "a": a, "b": bb, "c": c, "u1": u1, "u2": u2, "day": day}


@pytest.fixture
async def school(roster, seed):
    """The roster, with both students added by the owner (they have an account)."""
    for ref in ("u1", "u2"):
        await seed(m.StudentLogin(tenant_id=roster["t"].id, google_sub=ref, email=f"{ref}@hs.vn", status="active", created_by="owner"))
    return roster


# --- signing in ------------------------------------------------------------------------------------------------------------------------------
async def test_a_student_with_an_account_signs_in_with_google_and_sees_who_they_are(app_client, google, school):
    r = await google_sign_in(app_client, google)
    assert r.status_code == 302 and r.headers["location"] == "https://cortex.example.vn/app/student"
    assert auth.COOKIE in r.headers["set-cookie"] and "httponly" in r.headers["set-cookie"].lower() and "Path=/api/student" in r.headers["set-cookie"]
    me = (await app_client.get("/api/student/session")).json()
    assert me["name"] == "Nguyễn An" and me["email"] == "an@hs.vn" and me["centre"] == school["t"].name and me["csrf"]
    async with tenant_session(school["t"].id) as s:
        row = (await s.execute(select(m.StudentLogin).where(m.StudentLogin.google_sub == "u1"))).scalar_one()
        events = (await s.execute(select(m.AuditEvent.action).where(m.AuditEvent.actor == f"student:{row.id}"))).scalars().all()
    assert row.google_sub == "u1" and row.last_login_at is not None and "student.signed_in" in events


CLASS_ID, LESSON_ID = "01a207bc-ff49-79c1-9d3a-33027d99f71e", "01a20b37-8cbd-794b-b3a1-23823fa61de5"


@pytest.mark.parametrize("back", ["/practice", "/practice/01a207bc-ff49-79c1-9d3a-33027d99f71e"])
def test_practice_is_a_place_to_come_back_to(back):
    assert auth.safe_return(back) == back


async def test_a_link_to_a_lesson_brings_the_student_back_to_it_after_google(app_client, google, school):
    """A Classroom post links to a lesson on the student page; signing in on the way must not lose it."""
    back = f"/classes/{CLASS_ID}?lesson={LESSON_ID}"
    r = await google_sign_in(app_client, google, back=back)
    assert r.headers["location"] == f"https://cortex.example.vn/app/student{back}" and auth.COOKIE in r.headers["set-cookie"]


@pytest.mark.parametrize("back", ["https://evil.example/x", "//evil.example/x", "/classes/../../admin", f"/classes/{CLASS_ID}?lesson=a b",
                                  "/admin", f"/classes/{CLASS_ID}#x", f"/classes/{CLASS_ID}\\evil"])
async def test_a_place_to_come_back_to_that_is_not_plainly_one_of_ours_is_dropped(app_client, google, school, back):
    r = await google_sign_in(app_client, google, back=back)
    assert r.headers["location"] == "https://cortex.example.vn/app/student"


def test_the_place_to_come_back_to_is_sealed_in_the_state_and_checked_again_on_the_way_back():
    assert auth.return_of("not-ours") == ""
    assert auth.safe_return(f"/classes/{CLASS_ID}?tab=docs&doc={LESSON_ID}") == f"/classes/{CLASS_ID}?tab=docs&doc={LESSON_ID}"
    assert auth.safe_return(f"/classes/{CLASS_ID}" + "?a=b" * 10) == ""


async def test_a_child_the_owner_has_not_added_is_told_so_and_gets_no_session(app_client, google, roster):
    r = await google_sign_in(app_client, google, sub="stranger")
    assert r.headers["location"].endswith("/student/sign-in?error=NO_ACCOUNT") and auth.COOKIE not in r.headers.get("set-cookie", "")
    r = await google_sign_in(app_client, google, sub="u1")  # on the Classroom roster, but with no account
    assert r.headers["location"].endswith("error=NO_ACCOUNT")


async def test_a_forged_or_replayed_sign_in_is_refused(app_client, google, school):
    r = await app_client.get("/api/student/auth/callback", params={"code": "c", "state": "not-ours"})
    assert r.headers["location"].endswith("error=BAD_STATE")
    start = await app_client.get("/api/student/auth/start")
    state = parse_qs(urlsplit(start.headers["location"]).query)["state"][0]
    google["nonce"] = "someone-elses"  # an id token minted for another sign-in
    assert (await app_client.get("/api/student/auth/callback", params={"code": "c", "state": state})).headers["location"].endswith("error=BAD_ID_TOKEN")
    google["nonce"], google["aud"] = parse_qs(urlsplit(start.headers["location"]).query)["nonce"][0], "another-app"
    assert (await app_client.get("/api/student/auth/callback", params={"code": "c", "state": state})).headers["location"].endswith("error=BAD_ID_TOKEN")
    assert (await app_client.get("/api/student/auth/callback", params={"error": "access_denied"})).headers["location"].endswith("error=CANCELLED")


async def test_a_console_google_state_does_not_sign_a_student_in(app_client, google, school):
    console_state = google_accounts.begin(school["t"].id, "owner", "x", ["drive"])
    state = parse_qs(urlsplit(console_state).query)["state"][0]
    r = await app_client.get("/api/student/auth/callback", params={"code": "c", "state": state})
    assert r.headers["location"].endswith("error=BAD_STATE")


async def test_a_child_at_two_centres_picks_one_and_only_one_of_those(app_client, google, school, tenant_factory, seed):
    other = await tenant_factory("Trung tâm Hai")
    osb = await seed(m.Sandbox(tenant_id=other.id, name="lesson_recap", purpose="lesson_recap", profile_ref="lesson_recap@1"))
    cls = await seed(m.Class(tenant_id=other.id, name="Lớp X", recap_sandbox_id=osb.id, source_kind="upload", source_ref="x"))
    await seed(m.Student(tenant_id=other.id, class_id=cls.id, user_ref="u1", name="Nguyễn An", synced_at=NOW))
    await seed(m.StudentLogin(tenant_id=other.id, google_sub="u1", status="active"))
    r = await google_sign_in(app_client, google, back=f"/classes/{CLASS_ID}?lesson={LESSON_ID}")
    assert r.headers["location"].endswith(f"/student/choose?next=%2Fclasses%2F{CLASS_ID}%3Flesson%3D{LESSON_ID}")  # the page picks, then goes on there
    assert auth.COOKIE + "=" not in r.headers["set-cookie"]
    got = (await app_client.get("/api/student/auth/choices")).json()
    assert sorted(p["name"] for p in got["places"]) == sorted([school["t"].name, "Trung tâm Hai"])
    stranger = await tenant_factory("Không liên quan")
    assert (await app_client.post("/api/student/auth/choose", json={"tenant_id": str(stranger.id)})).status_code == 401
    assert (await app_client.post("/api/student/auth/choose", json={"tenant_id": str(other.id)})).status_code == 200
    assert [c["name"] for c in (await app_client.get("/api/student/classes")).json()["classes"]] == ["Lớp X"]


# --- S2, S3: what a student sees -------------------------------------------------------------------------------------------------------------
async def test_a_student_sees_their_open_classes_with_what_needs_doing(app_client, google, school):
    await google_sign_in(app_client, google)
    got = (await app_client.get("/api/student/classes")).json()["classes"]
    assert [c["name"] for c in got] == ["Lớp A"]  # not B (not on its roster), not C (stopped)
    assert got[0]["summary"] == {"given": 4, "done": 2, "late": 0, "missing": 1, "graded": 1, "average": 80.0}
    assert got[0]["due_soon"] == 1  # Bài 4; Bài 2 is due tomorrow too but already handed in


async def test_the_classes_name_the_work_that_is_overdue_or_due_soon(app_client, google, school):
    await google_sign_in(app_client, google)
    classes = (await app_client.get("/api/student/classes")).json()["classes"]
    for c in classes:  # the same pieces the card counts
        assert [w["state"] for w in c["todo"]].count("missing") == c["summary"]["missing"]
        assert [w["state"] for w in c["todo"]].count("open") == c["due_soon"]
        assert all(set(w) == {"id", "title", "due", "state"} for w in c["todo"])
    assert any(c["todo"] for c in classes)


async def test_one_class_shows_only_the_students_own_work_grades_and_approved_remarks(app_client, google, school):
    await google_sign_in(app_client, google)
    r = (await app_client.get(f"/api/student/classes/{school['a'].id}")).json()
    by = {w["title"]: w for w in r["works"]}
    assert by["Bài 1"]["state"] == "graded" and by["Bài 1"]["score"] == 8 and by["Bài 1"]["link"] == "https://classroom.google.com/s1"
    assert by["Bài 1"]["day"]["title"] == "Buổi 1: Thì hiện tại"  # filed under the day's Classroom topic
    assert by["Bài 2"]["state"] == "turned_in" and by["Bài 2"]["score"] is None  # the AI's 9 is only a proposal (S3)
    assert by["Bài 3"]["state"] == "missing"
    assert [n["note"] for n in r["notes"]] == ["Em An phát âm tốt"]  # not the draft, not Bình's (S2, S3)
    assert r["notes"][0]["day"] == "Buổi 1: Thì hiện tại"
    body = json.dumps(r, ensure_ascii=False)
    assert "Trần Bình" not in body and "transcript" not in body and "Lời giáo viên" not in body and "proposal" not in body


async def test_remarks_stay_off_the_page_when_the_class_says_so(app_client, google, school):
    async with tenant_session(school["t"].id) as s:
        (await s.get(m.Class, school["a"].id)).student_sees_notes = False
    await google_sign_in(app_client, google)
    r = (await app_client.get(f"/api/student/classes/{school['a'].id}")).json()
    assert r["notes"] == [] and r["notes_shown"] is False


async def test_another_class_a_closed_class_or_no_class_answers_like_nothing_is_there(app_client, google, school):
    await google_sign_in(app_client, google)
    for cid in (school["b"].id, school["c"].id, "00000000-0000-0000-0000-000000000000"):
        r = await app_client.get(f"/api/student/classes/{cid}")
        assert r.status_code == 404 and r.json()["detail"]["code"] == "NOT_FOUND"


async def test_a_student_who_left_the_roster_no_longer_sees_the_class(app_client, google, school):
    await google_sign_in(app_client, google)
    async with tenant_session(school["t"].id) as s:
        (await s.get(m.Student, school["u1"].id)).active = False
    assert (await app_client.get("/api/student/classes")).json()["classes"] == []
    assert (await app_client.get(f"/api/student/classes/{school['a'].id}")).status_code == 404


async def _lesson(seed, school, cls, name, **kw):
    sb = cls.recap_sandbox_id
    return await seed(m.Lesson(tenant_id=school["t"].id, sandbox_id=sb, class_id=cls.id, file_id=f"file-{name}", name=name, status="done",
                               transcript="Lời giáo viên: bí mật", recap={"summary": f"Tổng kết {name}", "topics": [], "homework": [], "class_notes": "x"}, **kw))


async def test_every_recording_shows_but_a_recap_only_once_let_out_and_never_the_transcript(app_client, google, school, seed):
    await _lesson(seed, school, school["a"], "ra.mp4", released_at=NOW, session_id=school["day"].id)
    await _lesson(seed, school, school["a"], "cho-duyet.mp4")
    await _lesson(seed, school, school["b"], "lop-khac.mp4", released_at=NOW)
    await google_sign_in(app_client, google)
    r = (await app_client.get(f"/api/student/classes/{school['a'].id}")).json()
    assert {x["name"]: x["recap"] and x["recap"]["summary"] for x in r["lessons"]} == {"ra.mp4": "Tổng kết ra.mp4", "cho-duyet.mp4": None, "buoi1.mp4": None}
    assert "Tổng kết cho-duyet" not in json.dumps(r, ensure_ascii=False)
    assert [d["title"] for d in r["days"]] == ["Buổi 1: Thì hiện tại"] and "bí mật" not in json.dumps(r, ensure_ascii=False)


async def test_the_recording_plays_for_a_student_of_the_class_and_for_nobody_else(app_client, google, school, seed, monkeypatch):
    from cortex_leads.connectors.drive_store import DriveError
    from cortex_leads.student import api
    asked = []

    class Stream:
        status, headers, media_type = 206, {"content-range": "bytes 0-3/9"}, "video/mp4"

        async def chunks(self):
            yield b"abcd"

    class Drive:
        async def open_stream(self, file_id, rng):
            asked.append((file_id, rng))
            if len(asked) > 1:
                raise DriveError("NOT_FOUND")
            return Stream()
    from cortex_leads.lessons import files
    monkeypatch.setattr(files, "secret_of_account", lambda account, err: b"s")  # a recording still in Drive (before WP64)
    monkeypatch.setattr(files, "open_uploader", lambda secret: Drive())
    async with tenant_session(school["t"].id) as s:
        for k in ("a", "b"):
            (await s.get(m.Class, school[k].id)).source_kind = "drive"
    out = await _lesson(seed, school, school["a"], "ra.mp4")  # its recap still waits for the teacher
    other = await _lesson(seed, school, school["b"], "khac.mp4", released_at=NOW)
    assert (await app_client.get(f"/api/student/lessons/{out.id}/media")).status_code == 401
    await google_sign_in(app_client, google)
    assert (await app_client.get(f"/api/student/lessons/{other.id}/media")).status_code == 404
    assert asked == []
    r = await app_client.get(f"/api/student/lessons/{out.id}/media", headers={"Range": "bytes=0-3"})
    assert r.status_code == 206 and r.content == b"abcd" and asked == [("file-ra.mp4", "bytes=0-3")] and r.headers["x-content-type-options"] == "nosniff"
    assert (await app_client.get(f"/api/student/lessons/{out.id}/media")).status_code == 404  # gone from Drive


async def test_a_student_not_in_classroom_sees_the_work_given_to_the_whole_class(app_client, google, school, seed):
    t, a = school["t"], school["a"]
    async with tenant_session(t.id) as s:
        (await s.get(m.Student, school["u1"].id)).origin = "cortex"
    base = {"tenant_id": t.id, "class_id": a.id, "origin": "app", "state": "created"}
    await seed(m.Assignment(**base, coursework_id="n1", title="Cả lớp", publish=True))
    await seed(m.Assignment(**base, coursework_id="n2", title="Riêng Bình", publish=True, assignees=[{"id": "u2", "name": "B"}]))
    await seed(m.Assignment(**base, coursework_id="n3", title="Chưa đăng", publish=False))
    await seed(m.Assignment(**base, coursework_id="n4", title="Hẹn giờ", publish=True, scheduled_at=NOW + timedelta(days=1)))
    await google_sign_in(app_client, google)
    r = (await app_client.get(f"/api/student/classes/{a.id}")).json()
    assert [w["title"] for w in r["works"] if w["state"] == "given"] == ["Cả lớp"]
    assert r["on_classroom"] is False and r["synced_at"] is None and r["summary"]["given"] == 4  # counted from Classroom only


# --- S1, S4: who is asking -------------------------------------------------------------------------------------------------------------------
def test_every_student_endpoint_learns_who_is_asking_from_the_token_only():
    """S1: every endpoint that answers about a student takes `student_dep`, and none takes a student or login id from the request."""
    from fastapi.routing import APIRoute

    from cortex_leads.student.api import router
    sign_in_paths = {"/auth/start", "/auth/callback", "/auth/choices", "/auth/choose"}
    for r in router.routes:
        assert isinstance(r, APIRoute)
        deps = {d.call for d in r.dependant.dependencies}
        params = {p.name for p in r.dependant.path_params + r.dependant.query_params}
        assert not params & {"student_id", "login_id", "sub", "google_sub", "tenant_id"}, r.path
        if r.path not in sign_in_paths:
            assert auth.student_dep in deps, r.path


async def test_a_student_token_opens_nothing_of_the_console_and_a_console_token_nothing_here(app_client, google, school, world, api_key_factory):
    await google_sign_in(app_client, google)
    student_cookie = app_client.cookies.get(auth.COOKIE)
    assert (await app_client.get("/api/v1/session")).status_code == 401
    app_client.cookies.set("cl_session", student_cookie)  # the same token offered to the console under its cookie name
    assert (await app_client.get("/api/v1/session")).status_code == 401
    app_client.cookies.clear()
    _, key = await api_key_factory(world.t, "owner", None)
    await sign_in(app_client, key)
    assert (await app_client.get("/api/student/session")).status_code == 401
    app_client.cookies.set(auth.COOKIE, app_client.cookies.get("cl_session"), path="/api/student")
    assert (await app_client.get("/api/student/classes")).status_code == 401


async def test_signing_out_ends_the_session_and_needs_the_csrf_token(app_client, google, school):
    await google_sign_in(app_client, google)
    csrf = (await app_client.get("/api/student/session")).json()["csrf"]
    assert (await app_client.delete("/api/student/session")).status_code == 403
    token = app_client.cookies.get(auth.COOKIE)
    assert (await app_client.delete("/api/student/session", headers=h(csrf))).status_code == 200
    app_client.cookies.set(auth.COOKIE, token, path="/api/student")  # the old token, kept by someone: no longer good
    assert (await app_client.get("/api/student/session")).status_code == 401


def test_the_student_page_never_asks_a_model():
    """S5."""
    for f in pathlib.Path(auth.__file__).parent.glob("*.py"):
        text = f.read_text()
        assert "cortex_leads.llm" not in text and "cortex_leads.runner" not in text, f.name


# --- the console's side ----------------------------------------------------------------------------------------------------------------------
async def test_locking_a_student_ends_their_session_and_refuses_the_next_sign_in(app_client, google, school, world, api_key_factory):
    await google_sign_in(app_client, google)
    student = app_client.cookies.get(auth.COOKIE)
    app_client.cookies.clear()
    _, key = await api_key_factory(world.t, "owner", None)
    csrf = await sign_in(app_client, key)
    board = (await app_client.get(f"/api/v1/classes/{school['a'].id}/students")).json()
    assert {s["name"]: s["portal"]["signed_in_at"] is not None for s in board["students"]} == {"Nguyễn An": True, "Trần Bình": False}
    r = await app_client.put(f"/api/v1/classes/{school['a'].id}/students/{school['u1'].id}/portal", json={"locked": True}, headers=h(csrf))
    assert r.status_code == 200 and r.json()["portal"]["locked"] is True
    app_client.cookies.clear()
    app_client.cookies.set(auth.COOKIE, student, path="/api/student")
    assert (await app_client.get("/api/student/classes")).status_code == 401
    r = await google_sign_in(app_client, google)
    assert r.headers["location"].endswith("error=LOCKED")


async def test_an_account_not_used_yet_can_be_locked_and_a_child_without_one_cannot(app_client, google, roster, seed, world, api_key_factory):
    await seed(m.StudentLogin(tenant_id=world.t.id, google_sub="u2", status="active"))
    _, key = await api_key_factory(world.t, "owner", None)
    csrf = await sign_in(app_client, key)
    path = f"/api/v1/classes/{roster['a'].id}/students"
    r = await app_client.put(f"{path}/{roster['u2'].id}/portal", json={"locked": True}, headers=h(csrf))
    assert r.json()["portal"] == {"account": True, "signed_in_at": None, "locked": True}
    r = await app_client.put(f"{path}/{roster['u1'].id}/portal", json={"locked": True}, headers=h(csrf))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "NO_ACCOUNT"
    board = (await app_client.get(path)).json()
    assert {s["name"]: s["portal"]["account"] for s in board["students"]} == {"Nguyễn An": False, "Trần Bình": True}
    app_client.cookies.clear()
    assert (await google_sign_in(app_client, google, sub="u2")).headers["location"].endswith("error=LOCKED")


async def test_a_class_has_no_switch_for_the_student_page(app_client, school, world, api_key_factory):
    _, key = await api_key_factory(world.t, "owner", None)
    csrf = await sign_in(app_client, key)
    r = await app_client.patch(f"/api/v1/classes/{school['a'].id}", json={"student_sees_notes": False}, headers=h(csrf))
    assert r.status_code == 200 and r.json()["students"] == {"sees_notes": False}


async def test_the_student_page_uses_its_own_oauth_client_when_one_is_set(app_client, google, school, monkeypatch):
    """A client of its own for the students' sign-in: Google is asked with it, and the id token has to be minted for it."""
    cfg = get_settings()
    monkeypatch.setattr(cfg, "STUDENT_GOOGLE_CLIENT_ID", "students-only.apps.googleusercontent.com")
    monkeypatch.setattr(cfg, "STUDENT_GOOGLE_CLIENT_SECRET", "s2")
    start = await app_client.get("/api/student/auth/start")
    assert parse_qs(urlsplit(start.headers["location"]).query)["client_id"] == ["students-only.apps.googleusercontent.com"]
    r = await google_sign_in(app_client, google)  # the fake Google still mints for the shared client: refused
    assert r.headers["location"].endswith("error=BAD_ID_TOKEN")
    google["aud"] = "students-only.apps.googleusercontent.com"
    assert (await google_sign_in(app_client, google)).headers["location"].endswith("/app/student")


async def test_the_roll_call_shows_only_the_students_own_marks_and_never_the_teachers_note(app_client, google, school, seed):
    """Q2 on the student page: the days a teacher marked this student on, newest first, and the counts. Another student's mark, the teacher's
    note on why someone was away, and a class that stopped stay off the page."""
    t, a = school["t"], school["a"]
    day2 = await seed(m.ClassSession(tenant_id=t.id, class_id=a.id, title="Buổi 2", held_on=(NOW + timedelta(days=7)).date()))
    await seed(m.ClassSession(tenant_id=t.id, class_id=a.id, title="Buổi 3 chưa điểm danh"))
    await seed(m.Attendance(tenant_id=t.id, class_id=a.id, session_id=school["day"].id, student_id=school["u1"].id, status="present"))
    await seed(m.Attendance(tenant_id=t.id, class_id=a.id, session_id=day2.id, student_id=school["u1"].id, status="excused", note="ốm, mẹ xin phép"))
    await seed(m.Attendance(tenant_id=t.id, class_id=a.id, session_id=day2.id, student_id=school["u2"].id, status="absent"))
    await google_sign_in(app_client, google)
    r = await app_client.get("/api/student/attendance")
    assert r.status_code == 200, r.text
    (cls,) = r.json()["classes"]  # Lớp A only: not B (not on its roster), not C (stopped)
    assert cls["name"] == "Lớp A"
    assert cls["summary"] == {"marked": 2, "present": 1, "late": 0, "absent": 0, "excused": 1, "rate": 50.0}
    assert [(d["title"], d["status"]) for d in cls["days"]] == [("Buổi 2", "excused"), ("Buổi 1: Thì hiện tại", "present")]
    assert "ốm" not in r.text and "note" not in r.text
    assert cls["days"][0]["recording"] is None  # nothing recorded for it yet
    made = await _lesson(seed, school, a, "buoi2.mp4", session_id=day2.id, object_key="k/buoi2.mp4")
    (cls,) = (await app_client.get("/api/student/attendance")).json()["classes"]
    assert cls["days"][0]["recording"] == str(made.id)
    app_client.cookies.clear()
    assert (await app_client.get("/api/student/attendance")).status_code == 401


async def test_the_timetable_holds_only_the_students_own_running_classes(app_client, google, school, seed):
    today = datetime.now(ZoneInfo("Asia/Ho_Chi_Minh")).date()
    for cls in (school["a"], school["b"], school["c"]):  # u1 is on A; B is not theirs; C has stopped
        await seed(m.ClassSchedule(tenant_id=school["t"].id, class_id=cls.id, weekday=today.weekday(), start_min=1110, minutes=90,
                                   place="https://meet.google.com/abc", valid_from=today))
    await google_sign_in(app_client, google)
    got = (await app_client.get("/api/student/schedule")).json()
    assert (got["today"], got["weeks"], len(got["items"])) == (today.isoformat(), 5, 5)  # this week and four more, one lesson a week
    assert {x["class_name"] for x in got["items"]} == {"Lớp A"}
    assert got["items"][0]["place"] == "https://meet.google.com/abc" and "session_id" not in got["items"][0]
