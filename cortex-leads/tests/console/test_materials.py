"""WP62/WP64: documents of a lesson day. They go into Cortex's store (older ones stay in the class's Drive), and only the class's people and
students read them, through Cortex."""
import pytest
from sqlalchemy import select
from support import h
from test_lesson_upload import account, as_, drive, lab, public_address, send, store, uploader_for  # noqa: F401
from test_student_portal import google, google_sign_in, roster, school  # noqa: F401
from test_teacher import login, make_teacher

from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.lessons import materials


@pytest.fixture
def fc(monkeypatch):
    """An older document still in the class's Drive (before WP64) is read from there."""
    from dev.local.fake_classroom import FakeClassroom
    fake = FakeClassroom()
    fake.folders["watched1"] = {"id": "watched1", "name": "Lớp A1", "trashed": False}
    monkeypatch.setattr(materials, "open_uploader", uploader_for(fake))
    return fake


@pytest.fixture
async def day(world, seed, drive):  # noqa: F811
    return await seed(m.ClassSession(tenant_id=world.t.id, class_id=drive.id, title="Buổi 1"))


async def put(client, csrf, store, day, name="Từ vựng.pdf", data=b"%PDF-1 hello", done_day=None):  # noqa: F811
    r = await client.post(f"/api/v1/sessions/{day.id}/materials/upload", json={"name": name, "size": len(data)}, headers=h(csrf))
    assert r.status_code == 201, r.text
    send(store, r.json(), data)
    return r.json()["upload_id"], await client.post(f"/api/v1/sessions/{(done_day or day).id}/materials", json={"upload_id": r.json()["upload_id"]}, headers=h(csrf))


async def test_a_document_goes_into_cortexs_store_and_is_read_back(app_client, world, api_key_factory, drive, day, store):  # noqa: F811
    csrf = await as_(app_client, world, api_key_factory)
    upload_id, r = await put(app_client, csrf, store, day)
    assert r.status_code == 201 and r.json()["kind"] == "pdf" and r.json()["size"] == 12 and r.json()["preparing"] is False
    async with tenant_session(world.t.id) as s:
        x = (await s.execute(select(m.ClassMaterial))).scalar_one()
        assert x.object_key == f"t/{world.t.id}/class/{drive.id}/materials/{upload_id}/original.pdf" and x.status == "done"
    await put(app_client, csrf, store, day, "nghe.mp3", b"ID3")
    again = await app_client.post(f"/api/v1/sessions/{day.id}/materials", json={"upload_id": upload_id}, headers=h(csrf))
    assert again.json()["id"] == r.json()["id"]
    d = (await app_client.get(f"/api/v1/sessions/{day.id}")).json()
    assert [x["name"] for x in d["materials"]] == ["Từ vựng.pdf", "nghe.mp3"] and d["lessons"] == []
    url = f"/api/v1/sessions/{day.id}/materials/{r.json()['id']}/file"
    got = await app_client.get(url)
    assert got.content == b"%PDF-1 hello" and got.headers["content-type"] == "application/pdf" and got.headers["content-disposition"].startswith("inline")
    assert "sandbox" in got.headers["content-security-policy"]
    got = await app_client.get(url + "?download=true")
    assert got.headers["content-disposition"].startswith("attachment") and got.headers["content-type"] == "application/octet-stream"
    assert (await app_client.delete(url.removesuffix("/file"), headers=h(csrf))).status_code == 200
    assert x.object_key not in store.objects and (await app_client.get(url)).status_code == 404


async def test_an_office_file_waits_in_the_queue_for_its_pdf_and_is_downloaded_as_it_was(app_client, world, api_key_factory, day, store, monkeypatch):
    from datetime import UTC, datetime

    from cortex_leads.core.errors import CortexError
    from cortex_leads.lessons import files_job

    async def fake_pdf(src, out_dir):
        if src.read_bytes() == b"broken":
            raise CortexError("soffice failed")
        made = out_dir / (src.stem + ".pdf")
        made.write_bytes(b"%PDF-made from " + src.read_bytes())
        return made
    monkeypatch.setattr(files_job.office, "to_pdf", fake_pdf)
    csrf = await as_(app_client, world, api_key_factory)
    _, r = await put(app_client, csrf, store, day, "Bài.docx", b"word")
    assert (r.json()["kind"], r.json()["preparing"]) == ("file", True)  # listed at once, a download until its PDF is there
    await put(app_client, csrf, store, day, "Hỏng.docx", b"broken")
    assert await files_job.files_once(datetime.now(UTC)) == 1
    d = {x["name"]: x for x in (await app_client.get(f"/api/v1/sessions/{day.id}")).json()["materials"]}
    assert (d["Bài.docx"]["kind"], d["Bài.docx"]["preparing"]) == ("pdf", False)
    assert (d["Hỏng.docx"]["kind"], d["Hỏng.docx"]["preparing"]) == ("file", False)  # no PDF is not a lost document, and it is not tried forever
    url = f"/api/v1/sessions/{day.id}/materials/{r.json()['id']}/file"
    got = await app_client.get(url)
    assert got.content == b"%PDF-made from word" and got.headers["content-type"] == "application/pdf"
    assert (await app_client.get(url + "?download=true")).content == b"word"
    assert (await app_client.delete(url.removesuffix("/file"), headers=h(csrf))).status_code == 200
    assert len(store.objects) == 1  # the broken one's original; the PDF and original of the deleted one are gone


async def test_an_upload_nobody_finished_is_aborted_by_the_worker(app_client, world, api_key_factory, day, store):
    from datetime import UTC, datetime, timedelta

    from cortex_leads.lessons import files_job
    csrf = await as_(app_client, world, api_key_factory)
    r = await app_client.post(f"/api/v1/sessions/{day.id}/materials/upload", json={"name": "a.pdf", "size": 3}, headers=h(csrf))
    assert len(store.uploads) == 1
    await files_job.files_once(datetime.now(UTC))
    assert len(store.uploads) == 1  # not stale yet
    await files_job.files_once(datetime.now(UTC) + timedelta(hours=25))
    assert not store.uploads
    async with tenant_session(world.t.id) as s:
        assert (await s.get(m.MediaUpload, r.json()["upload_id"])).aborted_at is not None
    assert (await app_client.post(f"/api/v1/sessions/{day.id}/materials", json={"upload_id": r.json()["upload_id"]}, headers=h(csrf))).status_code == 404


@pytest.mark.parametrize("name,size,status", [("x.html", 5, 415), ("x.svg", 5, 415), ("x.exe", 5, 415), ("x.pdf", 0, 422), ("x.pdf", 10**9, 413)])
async def test_what_is_not_a_document_gets_no_ticket(app_client, world, api_key_factory, day, store, name, size, status):
    csrf = await as_(app_client, world, api_key_factory)
    r = await app_client.post(f"/api/v1/sessions/{day.id}/materials/upload", json={"name": name, "size": size}, headers=h(csrf))
    assert r.status_code == status and not store.uploads


async def test_a_file_not_uploaded_for_this_day_is_not_taken(app_client, world, api_key_factory, seed, drive, day, store):  # noqa: F811
    csrf = await as_(app_client, world, api_key_factory)
    other = await seed(m.ClassSession(tenant_id=world.t.id, class_id=drive.id, title="Buổi 2"))
    _, r = await put(app_client, csrf, store, day, done_day=other)
    assert r.status_code == 404
    _, r = await put(app_client, csrf, store, day)
    assert (await app_client.get(f"/api/v1/sessions/{other.id}/materials/{r.json()['id']}/file")).status_code == 404
    async with tenant_session(world.t.id) as s:
        assert len(list((await s.execute(select(m.ClassMaterial))).scalars())) == 1


async def test_a_teacher_of_another_class_and_a_switched_off_class_are_refused(app_client, world, api_key_factory, seed, drive, day, store):  # noqa: F811
    csrf = await as_(app_client, world, api_key_factory)
    _, r = await put(app_client, csrf, store, day)
    async with tenant_session(world.t.id) as s:
        (await s.get(m.Class, drive.id)).active = False
    body = {"name": "a.pdf", "size": 3}
    assert (await app_client.post(f"/api/v1/sessions/{day.id}/materials/upload", json=body, headers=h(csrf))).status_code == 409
    async with tenant_session(world.t.id) as s:
        (await s.get(m.Class, drive.id)).active = True
    other = await seed(m.Class(tenant_id=world.t.id, recap_sandbox_id=drive.recap_sandbox_id, name="Lớp khác", source_kind="drive", source_ref="z"))
    await make_teacher(world, other)
    csrf = await login(app_client)
    url = f"/api/v1/sessions/{day.id}/materials"
    assert (await app_client.get(f"{url}/{r.json()['id']}/file")).status_code == 404
    assert (await app_client.post(f"{url}/upload", json=body, headers=h(csrf))).status_code == 404
    assert (await app_client.delete(f"{url}/{r.json()['id']}", headers=h(csrf))).status_code == 404


async def test_students_read_the_documents_of_their_own_classes_only(app_client, google, school, seed, account, fc):  # noqa: F811
    t = school["t"]
    async with tenant_session(t.id) as s:
        for k in ("a", "b"):
            c = await s.get(m.Class, school[k].id)
            c.source_kind, c.drive_account_id = "drive", account.id
    day_b = await seed(m.ClassSession(tenant_id=t.id, class_id=school["b"].id, title="Buổi lớp B"))
    rows = []
    for cls, d, fid in ((school["a"], school["day"], "fa"), (school["b"], day_b, "fb")):
        fc.uploaded[fid] = {"name": "x.pdf", "parents": [], "bytes": bytearray(b"%PDF " + fid.encode()), "mime": "application/pdf"}
        rows.append(await seed(m.ClassMaterial(tenant_id=t.id, class_id=cls.id, session_id=d.id, file_id=fid, name=f"{fid}.pdf", size=7)))
    mine, other = (f"/api/student/materials/{x.id}/file" for x in rows)
    assert (await app_client.get(mine)).status_code == 401
    await google_sign_in(app_client, google)
    r = (await app_client.get(f"/api/student/classes/{school['a'].id}")).json()
    assert [(x["name"], x["kind"], x["day_id"]) for x in r["materials"]] == [("fa.pdf", "pdf", str(school["day"].id))]
    assert [d["id"] for d in r["days"]] == [str(school["day"].id)] and "file_id" not in str(r["materials"])
    got = await app_client.get(mine)
    assert got.status_code == 200 and got.content == b"%PDF fa" and got.headers["x-content-type-options"] == "nosniff"
    assert (await app_client.get(other)).status_code == 404
    fc.uploaded.clear()
    assert (await app_client.get(mine)).status_code == 404  # gone from Drive


async def test_students_read_a_document_from_cortexs_store(app_client, google, school, seed, store):  # noqa: F811
    t = school["t"]
    key = f"t/{t.id}/class/{school['a'].id}/materials/x/original.pdf"
    store.objects[key] = (b"%PDF in store", "application/pdf")
    row = await seed(m.ClassMaterial(tenant_id=t.id, class_id=school["a"].id, session_id=school["day"].id, file_id=key, object_key=key, name="a.pdf", size=13))
    await google_sign_in(app_client, google)
    got = await app_client.get(f"/api/student/materials/{row.id}/file")
    assert got.status_code == 200 and got.content == b"%PDF in store"
    del store.objects[key]
    assert (await app_client.get(f"/api/student/materials/{row.id}/file")).status_code == 404
