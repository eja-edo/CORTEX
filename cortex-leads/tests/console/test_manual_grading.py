"""WP57: a teacher grades by hand in Cortex. The submission is read for them with no model; each attached file is opened through Cortex,
only a file of that submission, and what a browser could run is only downloaded; the marks are the teacher's, checked like an approval."""
import json

import httpx
import pytest
from cryptography.fernet import Fernet
from sqlalchemy import select
from support import h, sign_in

from cortex_leads.config import get_settings
from cortex_leads.connectors.classroom import ClassroomClient
from cortex_leads.connectors.drive_store import DriveUploader
from cortex_leads.console import grading as grading_screen
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.grader import job
from dev.local.fake_classroom import demo, minimal_pdf

CRIT = [{"id": "dung", "label": "Đúng", "points": 6, "descriptor": ""}, {"id": "du", "label": "Đủ", "points": 4, "descriptor": ""}]
SLIDES = "application/vnd.google-apps.presentation"


class Bearer:
    async def headers(self):
        return {"Authorization": "Bearer t"}


@pytest.fixture
async def desk(world, seed, monkeypatch):
    fc = demo()
    ours = next(w for w in fc.work.values() if w["associatedWithDeveloper"])["id"]
    theirs = next(w for w in fc.work.values() if not w["associatedWithDeveloper"])["id"]
    sid = fc.add_submission(ours, "u2", answer="Câu trả lời ngắn của em.")
    files = {"d1": {"mimeType": "application/vnd.google-apps.document", "text": "I have finished my homework."},
             "p1": {"mimeType": "application/pdf", "bytes": minimal_pdf("She has visited Hue twice.")},
             "i1": {"mimeType": "image/png", "bytes": b"\x89PNG fake"},
             "a1": {"mimeType": "audio/mpeg", "bytes": b"ID3" + bytes(997)},
             "s1": {"mimeType": SLIDES, "text": "%PDF-1.4 slides"},
             "h1": {"mimeType": "text/html", "bytes": b"<script>alert(1)</script>"}}
    fc.files.update(files)
    titles = {"d1": "Bài làm - Trần Bảo Châu", "p1": "bai.pdf", "i1": "anh.png", "a1": "noi.mp3", "s1": "slide", "h1": "trang.html"}
    fc.subs[sid]["assignmentSubmission"] = {"attachments": [{"driveFile": {"id": k, "title": v}} for k, v in titles.items()]
                                            + [{"link": {"url": "https://example.com/bai", "title": "Link bài"}}]}
    secret = Fernet(get_settings().CONNECTOR_SECRET_KEY).encrypt(json.dumps({"client_id": "x", "client_secret": "y", "refresh_token": "z"}).encode())
    acc = await seed(m.GoogleAccount(tenant_id=world.t.id, label="Google lớp", secret_enc=secret, connected_by="t", scopes=["drive.readonly"]))
    sb = await seed(m.Sandbox(tenant_id=world.t.id, name="classroom_grader", purpose="classroom_grader", profile_ref="classroom_grader@1"))
    cls = await seed(m.Class(tenant_id=world.t.id, name="Lớp A", grader_sandbox_id=sb.id, course_id="c1", auth_kind="oauth", classroom_account_id=acc.id,
                             grading_mode="manual"))
    work = await seed(m.Assignment(tenant_id=world.t.id, class_id=cls.id, coursework_id=ours, origin="app", state="created", title="Viết 3 câu", max_points=10,
                                   criteria=CRIT, answer_key="have/has + V3"))
    hand = await seed(m.Assignment(tenant_id=world.t.id, class_id=cls.id, coursework_id=theirs, origin="classroom", state="created", title="Bài đọc", max_points=10,
                                   criteria=CRIT))
    item = await seed(m.GradeItem(tenant_id=world.t.id, sandbox_id=sb.id, assignment_id=work.id, submission_id=sid, student_ref="u2", student_name="Trần Bảo Châu",
                                  status="pending"))
    sub2 = next(k for k, v in fc.subs.items() if v["_work"] == theirs)
    other = await seed(m.GradeItem(tenant_id=world.t.id, sandbox_id=sb.id, assignment_id=hand.id, submission_id=sub2, student_ref="u1", student_name="Nguyễn Minh An",
                                   status="skipped", error="UNSUPPORTED_ATTACHMENT"))
    http = httpx.AsyncClient(transport=fc.transport())
    monkeypatch.setattr(job, "open_source", lambda c: ClassroomClient(http, Bearer(), base="https://x/v1", drive_base="https://x/drive/v3"))
    monkeypatch.setattr(grading_screen, "open_uploader", lambda secret: DriveUploader(http, Bearer(), base="https://x/drive/v3", upload_base="https://x/upload/drive/v3"))
    return {"fc": fc, "item": item, "other": other, "sid": sid, "ours": ours}


async def owner(client, world, api_key_factory):
    _, key = await api_key_factory(world.t, "owner", None)
    client.cookies.clear()
    return await sign_in(client, key)


async def test_reading_a_submission_needs_no_model_and_lists_every_file(app_client, world, api_key_factory, desk):
    csrf = await owner(app_client, world, api_key_factory)
    before = (await app_client.get(f"/api/v1/grading/{desk['item'].id}")).json()
    assert before["content"] is None and before["attachments"] == [] and before["by_hand"] is True
    r = await app_client.post(f"/api/v1/grading/{desk['item'].id}/read", headers=h(csrf))
    assert r.status_code == 200, r.text
    got = r.json()
    for words in ("Câu trả lời ngắn của em.", "I have finished my homework.", "She has visited Hue twice."):
        assert words in got["content"]  # the short answer, the Google Doc, the PDF's text
    kinds = [(a["kind"], a["title"]) for a in got["attachments"]]
    assert ("image", "anh.png") in kinds and ("audio", "noi.mp3") in kinds and ("google", "slide") in kinds and ("link", "Link bài") in kinds
    assert got["notes"] == []
    async with tenant_session(world.t.id) as s:
        assert (await s.execute(select(m.TriggerRun))).scalars().all() == []  # no model was asked
        e = (await s.execute(select(m.AuditEvent).where(m.AuditEvent.action == "grade.read"))).scalar_one()
    assert "Châu" not in e.summary  # the log names neither the child nor their file


async def test_a_file_is_served_only_from_its_own_submission_and_never_run(app_client, world, api_key_factory, desk):
    csrf = await owner(app_client, world, api_key_factory)
    await app_client.post(f"/api/v1/grading/{desk['item'].id}/read", headers=h(csrf))
    base = f"/api/v1/grading/{desk['item'].id}/files"
    img = await app_client.get(f"{base}/i1")
    assert img.status_code == 200 and img.content == b"\x89PNG fake" and img.headers["content-type"] == "image/png"
    assert img.headers["content-disposition"].startswith("inline") and "bai-nop.png" in img.headers["content-disposition"]  # not the child's file name
    assert "no-store" in img.headers["cache-control"] and img.headers["x-frame-options"] == "SAMEORIGIN"
    part = await app_client.get(f"{base}/a1", headers={"Range": "bytes=0-9"})
    assert part.status_code == 206 and len(part.content) == 10  # a recording can be scrubbed
    slides = await app_client.get(f"{base}/s1")
    assert slides.status_code == 200 and slides.headers["content-type"] == "application/pdf"  # Google Slides come as a PDF
    page = await app_client.get(f"{base}/h1")
    assert page.headers["content-type"] == "application/octet-stream" and page.headers["content-disposition"].startswith("attachment")
    assert "sandbox" in page.headers["content-security-policy"]
    assert (await app_client.get(f"{base}/p9")).status_code == 404  # a Drive id not on this submission
    assert (await app_client.get(f"/api/v1/grading/{desk['other'].id}/files/i1")).status_code == 404  # nor another submission's file


async def test_the_teacher_grades_a_waiting_submission_and_returns_it(app_client, world, api_key_factory, desk):
    csrf = await owner(app_client, world, api_key_factory)
    url = f"/api/v1/grading/{desk['item'].id}/manual"
    bad = await app_client.post(url, json={"scores": {"dung": 7, "du": 4}}, headers=h(csrf))
    assert bad.status_code == 422 and bad.json()["detail"]["code"] == "BAD_SCORES"  # over a criterion's points
    r = await app_client.post(url, json={"scores": {"dung": 5, "du": 3.5}, "feedback": "Em cần thêm ví dụ.", "write": "return"}, headers=h(csrf))
    assert r.status_code == 200, r.text
    assert r.json()["total"] == 8.5 and r.json()["written"] is True
    sub = desk["fc"].subs[desk["sid"]]
    assert sub["assignedGrade"] == 8.5 and sub["state"] == "RETURNED"
    d = (await app_client.get(f"/api/v1/grading/{desk['item'].id}")).json()
    assert d["status"] == "approved" and d["final"]["manual"] is True and d["final"]["feedback"] == "Em cần thêm ví dụ." and d["by_hand"] is False
    again = await app_client.post(url, json={"scores": {"dung": 6, "du": 4}}, headers=h(csrf))
    assert again.status_code == 409
    async with tenant_session(world.t.id) as s:
        e = (await s.execute(select(m.AuditEvent).where(m.AuditEvent.action == "grade.manual"))).scalar_one()
    assert "Tự chấm" in e.summary and e.metadata_["total"] == 8.5


async def test_work_the_ai_could_not_read_is_graded_by_hand_and_kept_here_when_classroom_would_refuse(app_client, world, api_key_factory, desk):
    csrf = await owner(app_client, world, api_key_factory)
    url = f"/api/v1/grading/{desk['other'].id}/manual"
    r = await app_client.post(url, json={"scores": {"dung": 6, "du": 2}, "write": "return"}, headers=h(csrf))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "NOT_OURS"  # made in Classroom: Google takes no grade from Cortex
    r = await app_client.post(url, json={"scores": {"dung": 6, "du": 2}, "write": "none"}, headers=h(csrf))
    assert r.status_code == 200 and r.json() == {"status": "approved", "total": 8.0, "written": False}


async def test_while_the_ai_reads_it_the_teacher_waits_and_a_google_refusal_puts_it_back(app_client, world, api_key_factory, desk):
    csrf = await owner(app_client, world, api_key_factory)
    async with tenant_session(world.t.id) as s:
        (await s.get(m.GradeItem, desk["item"].id)).status = "working"
    r = await app_client.post(f"/api/v1/grading/{desk['item'].id}/manual", json={"scores": {"dung": 6, "du": 4}}, headers=h(csrf))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "BUSY"
    async with tenant_session(world.t.id) as s:
        (await s.get(m.GradeItem, desk["item"].id)).status = "pending"
    desk["fc"].work[desk["ours"]]["associatedWithDeveloper"] = False  # Google now refuses the grade
    r = await app_client.post(f"/api/v1/grading/{desk['item'].id}/manual", json={"scores": {"dung": 6, "du": 4}, "write": "draft"}, headers=h(csrf))
    assert r.status_code == 502 and r.json()["detail"]["code"] == "PERMISSION_DENIED"
    async with tenant_session(world.t.id) as s:
        item = await s.get(m.GradeItem, desk["item"].id)
    assert (item.status, item.final) == ("pending", None)  # back where it was, for the teacher to try again
