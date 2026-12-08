# ruff: noqa: F811  (the fixtures of test_student_portal are imported to be used, and a test naming them is what pytest wants)
"""WP60: the owner adds a student by name and Gmail in Nhân viên & quyền and gives them classes, before the student is in any Classroom course.
The student signs in with Google under that (verified) address; a class where the roster has the same Google id becomes one row."""
from datetime import UTC, datetime

from sqlalchemy import func, select
from support import h, sign_in
from test_student_portal import google, google_sign_in, roster  # noqa: F401

from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.progress.sync import store
from cortex_leads.student import auth


async def owner(client, world, api_key_factory):
    _, key = await api_key_factory(world.t, "owner", None)
    client.cookies.clear()
    return await sign_in(client, key)


async def add(client, csrf, name, email, *classes):
    return await client.post("/api/v1/students", json={"name": name, "email": email, "class_ids": [str(c.id) for c in classes]}, headers=h(csrf))


async def test_the_owner_adds_a_student_by_gmail_and_gives_classes(app_client, world, api_key_factory, roster):
    csrf = await owner(app_client, world, api_key_factory)
    r = await add(app_client, csrf, "Lê Cường", "  Cuong.Le@Gmail.com ", roster["a"], roster["c"])
    assert r.status_code == 201, r.text
    got = r.json()
    assert got["email"] == "cuong.le@gmail.com" and got["state"] == "waiting" and got["last_login_at"] is None
    assert [(c["name"], c["from_classroom"]) for c in got["classes"]] == [("Lớp A", False), ("Lớp C", False)]
    listed = (await app_client.get("/api/v1/students")).json()
    assert any(x["email"] == "cuong.le@gmail.com" for x in listed["items"]) and {c["name"] for c in listed["classes"]} >= {"Lớp A", "Lớp B"}
    assert (await add(app_client, csrf, "Lê Cường", "cuong.le@gmail.com")).status_code == 409  # one account per address
    assert (await add(app_client, csrf, "X", "not-an-email")).status_code == 422
    async with tenant_session(world.t.id) as s:
        e = (await s.execute(select(m.AuditEvent).where(m.AuditEvent.action == "student.added"))).scalar_one()
        rows = (await s.execute(select(m.Student).where(m.Student.origin == "cortex"))).scalars().all()
    assert "Cường" not in e.summary and "gmail" not in e.summary  # the log never carries the child's name or address
    assert len(rows) == 2 and all(r.user_ref is None for r in rows)


async def test_a_student_not_in_any_classroom_course_signs_in_with_that_gmail(app_client, world, api_key_factory, google, roster):
    csrf = await owner(app_client, world, api_key_factory)
    await add(app_client, csrf, "Lê Cường", "cuong.le@gmail.com", roster["a"])
    google["who"] = {"sub": "g-cuong", "email": "cuong.le@gmail.com", "name": "Cuong Le"}
    app_client.cookies.clear()
    r = await google_sign_in(app_client, google, sub="g-cuong")
    assert r.headers["location"] == "https://cortex.example.vn/app/student", r.headers["location"]
    mine = (await app_client.get("/api/student/classes")).json()
    assert [c["name"] for c in mine["classes"]] == ["Lớp A"]
    async with tenant_session(world.t.id) as s:
        login = (await s.execute(select(m.StudentLogin).where(m.StudentLogin.email == "cuong.le@gmail.com"))).scalar_one()
        row = (await s.execute(select(m.Student).where(m.Student.login_id == login.id))).scalar_one()
    assert login.google_sub == "g-cuong" and row.user_ref == "g-cuong"  # the account and its class row now carry the Google id


async def test_an_address_google_has_not_verified_finds_nothing(app_client, world, api_key_factory, google, roster, monkeypatch):
    csrf = await owner(app_client, world, api_key_factory)
    await add(app_client, csrf, "Lê Cường", "cuong.le@gmail.com", roster["a"])
    real = auth.finish

    async def unverified(code, state):
        who = await real(code, state)
        return auth.GoogleUser(who.sub, None, who.name)  # what `finish` makes of an address with email_verified false
    monkeypatch.setattr(auth, "finish", unverified)
    google["who"] = {"sub": "g-x", "email": "cuong.le@gmail.com", "name": "?"}
    app_client.cookies.clear()
    r = await google_sign_in(app_client, google, sub="g-x")
    assert r.headers["location"].endswith("error=NO_ACCOUNT")


async def test_a_student_also_on_the_classroom_roster_becomes_one_row(app_client, world, api_key_factory, google, roster):
    csrf = await owner(app_client, world, api_key_factory)
    await add(app_client, csrf, "Nguyễn An", "an@hs.vn", roster["a"])  # u1 is on Lớp A's Classroom roster already
    app_client.cookies.clear()
    r = await google_sign_in(app_client, google, sub="u1")  # Google: sub u1, an@hs.vn
    assert r.status_code == 302 and "error" not in r.headers["location"]
    async with tenant_session(world.t.id) as s:
        rows = (await s.execute(select(m.Student).where(m.Student.class_id == roster["a"].id, m.Student.user_ref == "u1"))).scalars().all()
        cortex_rows = (await s.execute(select(func.count()).select_from(m.Student).where(m.Student.origin == "cortex"))).scalar_one()
        login = (await s.execute(select(m.StudentLogin).where(m.StudentLogin.google_sub == "u1"))).scalar_one()
    assert len(rows) == 1 and rows[0].origin == "classroom" and rows[0].login_id == login.id  # the roster row kept, its grades and remarks with it
    assert cortex_rows == 0


async def test_a_classroom_sync_never_switches_off_a_student_given_the_class_in_cortex(app_client, world, api_key_factory, roster):
    csrf = await owner(app_client, world, api_key_factory)
    await add(app_client, csrf, "Lê Cường", "cuong.le@gmail.com", roster["a"])
    async with tenant_session(world.t.id) as s:
        await store(s, world.t.id, roster["a"].id, [{"id": "u2", "name": "Trần Bình"}], [], {}, datetime.now(UTC))  # u1 has left Classroom
    async with tenant_session(world.t.id) as s:
        rows = {(r.origin, r.user_ref): r.active for r in (await s.execute(select(m.Student).where(m.Student.class_id == roster["a"].id))).scalars()}
    assert rows[("cortex", None)] is True and rows[("classroom", "u1")] is False and rows[("classroom", "u2")] is True


async def test_classes_are_changed_and_a_locked_student_cannot_sign_in(app_client, world, api_key_factory, google, roster):
    csrf = await owner(app_client, world, api_key_factory)
    sid = (await add(app_client, csrf, "Nguyễn An", "an@hs.vn", roster["b"])).json()["id"]
    r = await app_client.put(f"/api/v1/students/{sid}/classes", json={"class_ids": []}, headers=h(csrf))
    assert r.json()["classes"] == []  # the class given in Cortex is taken away
    await app_client.put(f"/api/v1/students/{sid}/classes", json={"class_ids": [str(roster["b"].id)]}, headers=h(csrf))
    r = await app_client.patch(f"/api/v1/students/{sid}", json={"status": "disabled", "name": "Nguyễn Văn An"}, headers=h(csrf))
    assert r.json()["state"] == "disabled" and r.json()["name"] == "Nguyễn Văn An"
    app_client.cookies.clear()
    r = await google_sign_in(app_client, google, sub="u1")
    assert r.headers["location"].endswith("error=LOCKED")


async def test_locking_one_waiting_student_from_a_class_leaves_the_other_waiting_students_alone(app_client, world, api_key_factory, roster):
    csrf = await owner(app_client, world, api_key_factory)
    await add(app_client, csrf, "Lê Cường", "cuong.le@gmail.com", roster["a"])
    await add(app_client, csrf, "Võ Dung", "dung.vo@gmail.com", roster["a"])
    async with tenant_session(world.t.id) as s:
        cuong = (await s.execute(select(m.Student).where(m.Student.name == "Lê Cường"))).scalar_one()
    r = await app_client.put(f"/api/v1/classes/{roster['a'].id}/students/{cuong.id}/portal", json={"locked": True}, headers=h(csrf))
    assert r.status_code == 200, r.text  # neither has a Google id yet: an empty id must not be what they are found by
    states = {x["email"]: x["state"] for x in (await app_client.get("/api/v1/students")).json()["items"]}
    assert states == {"cuong.le@gmail.com": "disabled", "dung.vo@gmail.com": "waiting"}


async def test_a_student_with_no_class_yet_still_signs_in_and_sees_a_class_given_later(app_client, world, api_key_factory, google, roster):
    csrf = await owner(app_client, world, api_key_factory)
    sid = (await add(app_client, csrf, "Lê Cường", "cuong.le@gmail.com")).json()["id"]
    google["who"] = {"sub": "g-cuong", "email": "cuong.le@gmail.com", "name": "Cuong Le"}
    app_client.cookies.clear()
    r = await google_sign_in(app_client, google, sub="g-cuong")
    assert r.headers["location"].endswith("/app/student")
    assert (await app_client.get("/api/student/classes")).json()["classes"] == []
    csrf = await owner(app_client, world, api_key_factory)
    await app_client.put(f"/api/v1/students/{sid}/classes", json={"class_ids": [str(roster["b"].id)]}, headers=h(csrf))
    app_client.cookies.clear()
    r = await google_sign_in(app_client, google, sub="g-cuong")
    assert [c["name"] for c in (await app_client.get("/api/student/classes")).json()["classes"]] == ["Lớp B"]


async def test_a_new_student_gets_a_mail_with_the_page_and_the_gmail_to_use(app_client, world, api_key_factory, roster, mail):
    csrf = await owner(app_client, world, api_key_factory)
    got = (await add(app_client, csrf, "Lê Cường", "cuong.le@gmail.com", roster["a"])).json()
    assert got["mail"] == "sent" and [x["to"] for x in mail.sent] == ["cuong.le@gmail.com"]
    body = mail.sent[0]["body"]
    assert "https://cortex.example.vn/app/student" in body and "cuong.le@gmail.com" in body and world.t.name in body
    assert (await add(app_client, csrf, "Lê Cường", "cuong.le@gmail.com")).status_code == 409 and len(mail.sent) == 1  # refused: no second mail
    r = await app_client.post(f"/api/v1/students/{got['id']}/send-mail", headers=h(csrf))
    assert r.json() == {"mail": "sent"} and len(mail.sent) == 2
    await app_client.patch(f"/api/v1/students/{got['id']}", json={"status": "disabled"}, headers=h(csrf))
    assert (await app_client.post(f"/api/v1/students/{got['id']}/send-mail", headers=h(csrf))).status_code == 409 and len(mail.sent) == 2


async def test_the_account_is_made_when_the_mail_fails_and_the_owner_is_told(app_client, world, api_key_factory, roster, mail, monkeypatch, tmp_path):
    from cortex_leads.console import students
    from cortex_leads.notify.mailer import FileMailer, set_mailer
    csrf = await owner(app_client, world, api_key_factory)
    mail.fail = True
    r = await add(app_client, csrf, "Lê Cường", "cuong.le@gmail.com")
    assert r.status_code == 201 and r.json()["mail"] == "failed"
    set_mailer(FileMailer(str(tmp_path), "x@y.vn"))
    assert (await add(app_client, csrf, "Võ Dung", "dung.vo@gmail.com")).json()["mail"] == "file"  # a development server never says it was sent
    monkeypatch.setattr(students.links, "enabled", lambda: False)
    assert (await add(app_client, csrf, "Trần Em", "em.tran@gmail.com")).json()["mail"] == "off"
