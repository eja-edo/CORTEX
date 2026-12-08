"""WP37: a recording is sent by the browser straight to the teacher's Drive folder (Cortex only opens the upload); the watcher is the one pipeline that summarises it."""
import asyncio
import json
import shutil
import struct
import subprocess
import wave
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import select
from support import h, sign_in

from cortex_leads.config import get_settings
from cortex_leads.connectors.object_store import memory_store
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.lessons import job, uploads
from cortex_leads.llm.gateway import LLMGateway
from cortex_leads.llm.providers import FakeProvider
from cortex_leads.llm.types import LLMResult
from cortex_leads.skills.loader import sync_dir
from cortex_leads.skills.profile import SANDBOXES_DIR
from cortex_leads.skills.registry import promote

TRANSCRIPT = "Hôm nay chúng ta học thì hiện tại hoàn thành. " * 8
RECAP = {"summary": "Lớp học thì hiện tại hoàn thành và làm bài luyện tập.", "topics": ["Thì hiện tại hoàn thành"],
         "homework": [{"task": "Bài 3 trang 45", "due": None}], "class_notes": ""}


def wav_bytes(tmp_path, seconds: float = 1.0) -> bytes:
    path = tmp_path / "in.wav"
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(8000)
        w.writeframes(struct.pack("<h", 100) * int(8000 * seconds))
    return path.read_bytes()


ORIGIN = "https://cortex.example"


@pytest.fixture(autouse=True)
def public_address(monkeypatch):
    monkeypatch.setenv("CL_PUBLIC_BASE_URL", ORIGIN + "/app")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


async def as_(app_client, world, api_key_factory, role="owner"):
    _, key = await api_key_factory(world.t, role, "nv1" if role == "staff" else None)
    app_client.cookies.clear()
    return await sign_in(app_client, key)


@pytest.fixture
async def lab(world, seed):
    sb = await seed(m.Sandbox(tenant_id=world.t.id, name="lesson_recap", purpose="lesson_recap", profile_ref="lesson_recapper@1", domain_pack={},
                                budget={"runs_per_day": 100, "tokens_per_day": 100000}))
    async with tenant_session(world.t.id) as s:
        for row in await sync_dir(s, world.t.id, sb.id, SANDBOXES_DIR / "lesson_recap" / "skills"):
            await promote(s, sb.id, row.name, row.version, "shadow")
            await promote(s, sb.id, row.name, row.version, "live")
    return sb


async def ask(app_client, csrf, name="Lớp A1 - buổi 6.wav", size=1000, language="en", headers=None, **extra):
    return await app_client.post("/api/v1/lessons/upload/session", json={"name": name, "size": size, "language": language, **extra}, headers={**h(csrf), **(headers or {})})


class Bearer:
    async def headers(self):
        return {"Authorization": "Bearer t"}


def uploader_for(fc):
    from cortex_leads.connectors.drive_store import DriveUploader
    return lambda secret: DriveUploader(httpx.AsyncClient(transport=fc.transport()), Bearer(), base="https://x/drive/v3", upload_base="https://x/upload/drive/v3")


@pytest.fixture
async def account(world, seed):
    from cryptography.fernet import Fernet
    secret = json.dumps({"client_id": "c", "client_secret": "s", "refresh_token": "r"}).encode()
    return await seed(m.GoogleAccount(tenant_id=world.t.id, label="Cô Lan", scopes=["drive.file"], connected_by="staff:owner",
                                      secret_enc=Fernet(get_settings().CONNECTOR_SECRET_KEY).encrypt(secret)))


@pytest.fixture
async def drive(world, lab, seed, account):
    """A class: a folder Cortex made in the teacher's Drive, read as the account."""
    return await seed(m.Class(tenant_id=world.t.id, recap_sandbox_id=lab.id, source_kind="drive", source_ref="watched1", name="Lớp A1", owned=True, drive_account_id=account.id, recap_mode="auto"))


@pytest.fixture
def fc(monkeypatch):
    from dev.local.fake_classroom import FakeClassroom
    fake = FakeClassroom()
    fake.folders["watched1"] = {"id": "watched1", "name": "Lớp A1", "trashed": False}  # the class's folder, made earlier
    monkeypatch.setattr("cortex_leads.console.lessons.open_uploader", uploader_for(fake))
    return fake


@pytest.fixture
def store():
    """Cortex's store for these tests: the in-process one (CL_STORAGE_ENDPOINT=memory:// in .env.test), emptied."""
    st = memory_store()
    st.objects.clear()
    st.uploads.clear()
    return st


def send(store, ticket, data: bytes) -> None:
    """What the browser does with a ticket: each part of the file to its URL."""
    size = ticket["part_bytes"]
    for p in ticket["parts"]:
        upload_ref = p["url"].rsplit("uploadId=", 1)[1]
        store.put_part(upload_ref, p["n"], data[(p["n"] - 1) * size:p["n"] * size])


async def uploads_made(world) -> list[m.MediaUpload]:
    async with tenant_session(world.t.id) as s:
        return list((await s.execute(select(m.MediaUpload).order_by(m.MediaUpload.created_at))).scalars())


async def test_the_ticket_opens_an_upload_into_cortexs_store_and_nothing_passes_through_this_server(app_client, world, api_key_factory, lab, drive, store):
    csrf = await as_(app_client, world, api_key_factory)
    r = await ask(app_client, csrf, size=40 * 1024 * 1024)
    assert r.status_code == 201, r.text
    body = r.json()
    (up,) = await uploads_made(world)
    assert body["name"] == "Lớp A1 - buổi 6.wav" and body["upload_id"] == str(up.id) and body["part_bytes"] == 16 * 1024 * 1024
    assert [p["n"] for p in body["parts"]] == [1, 2, 3]  # 40 MB in 16 MB parts
    assert up.object_key == f"t/{world.t.id}/class/{drive.id}/lessons/{up.id}/original.wav"  # chosen here: tenant, class, a fresh id; never the person's file name
    assert (up.language, up.size, up.kind, up.content_type) == ("en", 40 * 1024 * 1024, "lesson", "audio/wav")
    assert up.upload_ref in store.uploads and not store.objects  # an upload is open, no byte has arrived
    async with tenant_session(world.t.id) as s:
        assert (await s.execute(select(m.Lesson))).first() is None  # nothing is a lesson before the upload is finished
    trail = str((await app_client.get("/api/v1/audit")).json()["items"])
    assert "Bắt đầu tải lên bản ghi" in trail and body["parts"][0]["url"] not in trail  # the signed URLs are never written down


@pytest.mark.parametrize("name,size,status,code", [("ghi.exe", 10, 415, "BAD_TYPE"), ("ghi.txt", 10, 415, "BAD_TYPE"), ("ghi.wav", 0, 422, "EMPTY")])
async def test_what_cannot_be_a_recording_gets_no_ticket(app_client, world, api_key_factory, lab, drive, store, name, size, status, code):
    r = await ask(app_client, await as_(app_client, world, api_key_factory), name=name, size=size)
    assert r.status_code == status and r.json()["detail"]["code"] == code and not store.uploads


async def test_a_size_over_the_limit_or_an_unknown_language_gets_no_ticket(app_client, world, api_key_factory, lab, drive, store, monkeypatch):
    monkeypatch.setattr(uploads, "max_bytes", lambda: 1000)
    csrf = await as_(app_client, world, api_key_factory)
    r = await ask(app_client, csrf, size=1001)
    assert r.status_code == 413 and r.json()["detail"]["code"] == "TOO_LARGE"
    assert (await ask(app_client, csrf, size=10, language="klingon")).status_code == 422 and not store.uploads


async def test_a_page_that_is_not_the_console_gets_no_ticket_and_an_unset_address_uses_the_one_asked(app_client, world, api_key_factory, lab, drive, store, monkeypatch):
    csrf = await as_(app_client, world, api_key_factory)
    r = await ask(app_client, csrf, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "BAD_ORIGIN"
    assert (await ask(app_client, csrf, headers={"Origin": ORIGIN})).status_code == 201
    monkeypatch.setenv("CL_PUBLIC_BASE_URL", "")  # unset (and a developer's own .env must not fill it in)
    get_settings.cache_clear()
    assert (await ask(app_client, csrf, headers={"Origin": "http://test"})).status_code == 201  # running locally: the address the console was opened at


async def test_it_needs_a_running_sandbox_with_its_skill_and_a_class(app_client, world, api_key_factory, lab, store):
    csrf = await as_(app_client, world, api_key_factory)
    r = await ask(app_client, csrf)  # no class yet
    assert r.status_code == 409 and r.json()["detail"]["code"] == "NO_CLASS"
    assert (await app_client.get("/api/v1/lessons")).json()["can_upload"] is False
    async with tenant_session(world.t.id) as s:
        for v in (await s.execute(select(m.SkillVersion))).scalars():
            v.status = "retired"
    assert (await ask(app_client, csrf)).json()["detail"]["code"] == "NO_SKILL"


async def test_a_class_needs_no_google_sign_in_to_take_a_recording(app_client, world, api_key_factory, lab, drive, account, store):
    """WP64: the 502 of 2026-11-30 (a Google sign-in that ran out) can no longer stop an upload, nor its playback."""
    async with tenant_session(world.t.id) as s:
        (await s.get(m.GoogleAccount, account.id)).status = "revoked"
    cls = drive
    csrf = await as_(app_client, world, api_key_factory)
    assert (await app_client.get("/api/v1/lessons")).json()["can_upload"] is True
    ticket = (await ask(app_client, csrf, size=10, class_id=str(cls.id))).json()
    send(store, ticket, b"0123456789")
    r = await app_client.post("/api/v1/lessons/upload/done", json={"upload_id": ticket["upload_id"]}, headers=h(csrf))
    assert r.status_code == 201 and r.json()["has_media"] is True and r.json()["storage"] == "store"
    media = await app_client.get(f"/api/v1/lessons/{r.json()['id']}/media", headers={"Range": "bytes=2-4"})
    assert media.status_code == 206 and media.content == b"234" and "no-store" in media.headers["cache-control"]


async def test_without_a_store_nothing_can_be_uploaded(app_client, world, api_key_factory, lab, drive, monkeypatch):
    monkeypatch.setenv("CL_STORAGE_ENDPOINT", "")
    get_settings.cache_clear()
    csrf = await as_(app_client, world, api_key_factory)
    assert (await app_client.get("/api/v1/lessons")).json()["can_upload"] is False
    r = await ask(app_client, csrf)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "STORE_UNCONFIGURED" and r.json()["detail"]["message"]


async def test_without_a_lesson_sandbox_there_is_no_upload(app_client, world, api_key_factory):
    r = await ask(app_client, await as_(app_client, world, api_key_factory))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "NO_SANDBOX"
    assert (await app_client.get("/api/v1/lessons")).json()["can_upload"] is False


async def test_a_class_that_is_not_this_sandboxes_or_is_switched_off_gets_no_ticket(app_client, world, api_key_factory, lab, drive, store):
    from uuid import uuid4
    csrf = await as_(app_client, world, api_key_factory)
    r = await ask(app_client, csrf, class_id=str(uuid4()))
    assert r.status_code == 422 and r.json()["detail"]["code"] == "BAD_CLASS"
    async with tenant_session(world.t.id) as s:
        (await s.get(m.Class, drive.id)).active = False
    assert (await ask(app_client, csrf, class_id=str(drive.id))).status_code == 409 and not store.uploads


async def test_one_person_and_one_business_can_only_start_so_many_a_day(app_client, world, api_key_factory, lab, drive, store, monkeypatch):
    monkeypatch.setenv("CL_UPLOAD_PER_USER_DAY", "2")
    get_settings.cache_clear()
    csrf = await as_(app_client, world, api_key_factory)
    assert [(await ask(app_client, csrf)).status_code for _ in range(3)] == [201, 201, 429]
    assert len(store.uploads) == 2  # the refused one never reached the store
    monkeypatch.setenv("CL_UPLOAD_PER_USER_DAY", "50")
    monkeypatch.setenv("CL_UPLOAD_PER_TENANT_DAY", "2")
    get_settings.cache_clear()
    r = await ask(app_client, csrf)
    assert r.status_code == 429 and r.json()["detail"]["code"] == "TOO_MANY"


# --- the one pipeline: whatever lands in the watched folder is found, summarised and played from there -----------------
class Speech:
    def __init__(self):
        self.languages = []

    async def transcribe(self, audio, language=None):
        self.languages.append(language)
        return TRANSCRIPT


@pytest.fixture
async def watched(world, lab, seed, account):
    return await seed(m.Class(tenant_id=world.t.id, recap_sandbox_id=lab.id, source_kind="drive", source_ref="watched1", drive_account_id=account.id, name="watched1", listed=False, recap_mode="auto"))


class Listing:
    def __init__(self, files, data=b""):
        self.files, self.data = files, data

    async def list_files(self, now):
        return self.files

    async def fetch(self, f):
        yield self.data


def test_the_language_told_to_the_speech_model():
    get_settings.cache_clear()
    assert job.spoken_language("en") == "en" and job.spoken_language("vi") == "vi"
    assert job.spoken_language("auto") is None  # let the model recognise it
    assert job.spoken_language(None) == "vi"  # lessons from a folder: the settings' default


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="needs ffmpeg")
async def test_the_watcher_finds_an_uploaded_file_takes_its_language_and_summarises_it_once(app_client, world, api_key_factory, lab, watched, tmp_path):
    from cortex_leads.connectors.lesson_sources import RemoteFile
    from cortex_leads.skills.registry import live_skills_for
    later = datetime(2030, 1, 1, tzinfo=UTC)
    files = [RemoteFile("up1", "Lớp A1.wav", later, {"cortex_language": "en"}), RemoteFile("up2", "tay.wav", later, {"cortex_language": "klingon"}), RemoteFile("up3", "thả.wav", later)]
    source, speech = Listing(files, wav_bytes(tmp_path, 2)), Speech()
    now = datetime(2030, 2, 1, tzinfo=UTC)
    async with tenant_session(world.t.id) as s:
        sandbox = await s.get(m.Sandbox, lab.id)
        assert await job.discover(s, sandbox, watched, source, now) == 3
        assert await job.discover(s, sandbox, watched, source, now) == 0  # the same files again: nothing new
        skill = (await live_skills_for(s, lab.id, job.EVENT))[0]
        langs = {r.name: r.language for r in (await s.execute(select(m.Lesson))).scalars()}
    assert langs == {"Lớp A1.wav": "en", "tay.wav": None, "thả.wav": None}  # a made-up language is ignored, not trusted
    async with tenant_session(world.t.id) as s:
        jobs = await job.claim(s, sandbox, now)
    gateway = LLMGateway(FakeProvider([LLMResult(content=json.dumps(RECAP, ensure_ascii=False), tokens_in=10, tokens_out=10, model="f")] * 3))
    first = next(j for j in jobs if j.name == "Lớp A1.wav")
    assert await job.process(world.t.id, lab.id, first, source, speech, gateway, now, skill)
    assert speech.languages == ["en"]


async def test_a_recording_in_the_drive_plays_with_ranges_through_cortex_and_only_for_its_business(app_client, world, api_key_factory, lab, watched, fc, monkeypatch, seed, tenant_factory, tmp_path):
    data = wav_bytes(tmp_path, 2)
    fc.files["fileA"] = {"mimeType": "audio/wav", "bytes": data}
    lesson = await seed(m.Lesson(tenant_id=world.t.id, sandbox_id=lab.id, class_id=watched.id, file_id="fileA", name="Lớp A1.wav", status="done"))
    monkeypatch.setattr("cortex_leads.lessons.files.open_uploader", uploader_for(fc))  # an older recording, not copied into the store yet
    await as_(app_client, world, api_key_factory)
    url = f"/api/v1/lessons/{lesson.id}/media"
    full = await app_client.get(url)
    assert full.status_code == 200 and full.content == data and full.headers["content-type"] == "audio/wav" and "no-store" in full.headers["cache-control"]
    part = await app_client.get(url, headers={"Range": "bytes=100-199"})
    assert part.status_code == 206 and part.content == data[100:200] and part.headers["content-range"] == f"bytes 100-199/{len(data)}"
    assert (await app_client.get(url, headers={"Range": "bytes=999999999-"})).status_code == 416
    assert "authorization" not in {k.lower() for k in full.headers}  # no credential reaches the browser
    item = next(i for i in (await app_client.get("/api/v1/lessons")).json()["items"] if i["id"] == str(lesson.id))
    assert item["storage"] == "drive" and item["has_media"] is True and item["media_type"] == "audio"
    other = await tenant_factory("Khác")
    await as_(app_client, type("W", (), {"t": other})(), api_key_factory)
    assert (await app_client.get(url)).status_code == 404
    app_client.cookies.clear()
    assert (await app_client.get(url)).status_code in (401, 403)


async def test_a_file_gone_from_the_drive_is_said_so(app_client, world, api_key_factory, lab, watched, fc, monkeypatch, seed):
    lesson = await seed(m.Lesson(tenant_id=world.t.id, sandbox_id=lab.id, class_id=watched.id, file_id="nope", name="x.wav", status="done"))
    monkeypatch.setattr("cortex_leads.lessons.files.open_uploader", uploader_for(fc))  # an older recording, not copied into the store yet
    await as_(app_client, world, api_key_factory)
    r = await app_client.get(f"/api/v1/lessons/{lesson.id}/media")
    assert r.status_code == 404 and r.json()["detail"]["code"] == "NOT_FOUND"


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="needs ffmpeg")
@pytest.mark.parametrize("body,code", [(b"this is plain text pretending to be sound", "NOT_MEDIA")])
async def test_the_watcher_refuses_what_the_browser_sent_but_is_not_a_recording(app_client, world, api_key_factory, lab, watched, body, code):
    from cortex_leads.connectors.lesson_sources import RemoteFile
    from cortex_leads.skills.registry import live_skills_for
    now = datetime(2030, 2, 1, tzinfo=UTC)
    source = Listing([RemoteFile("bad", "fake.wav", datetime(2030, 1, 1, tzinfo=UTC))], body)
    async with tenant_session(world.t.id) as s:
        sandbox = await s.get(m.Sandbox, lab.id)
        await job.discover(s, sandbox, watched, source, now)
        skill = (await live_skills_for(s, lab.id, job.EVENT))[0]
    async with tenant_session(world.t.id) as s:
        (lesson,) = await job.claim(s, sandbox, now)
    speech = Speech()
    assert not await job.process(world.t.id, lab.id, lesson, source, speech, LLMGateway(FakeProvider([])), now, skill) and not speech.languages
    async with tenant_session(world.t.id) as s:
        assert (await s.execute(select(m.Lesson.error))).scalar_one() == code  # said in words on the page, no transcription was paid for


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="needs ffmpeg")
async def test_the_watcher_refuses_a_video_without_sound(app_client, world, api_key_factory, lab, watched, tmp_path):
    from cortex_leads.connectors.lesson_sources import RemoteFile
    from cortex_leads.skills.registry import live_skills_for
    mp4 = tmp_path / "mute.mp4"
    await asyncio.to_thread(subprocess.run, ["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=1", "-c:v", "libx264", str(mp4)], check=True)
    now = datetime(2030, 2, 1, tzinfo=UTC)
    source = Listing([RemoteFile("mute", "cam.mp4", datetime(2030, 1, 1, tzinfo=UTC))], mp4.read_bytes())
    async with tenant_session(world.t.id) as s:
        sandbox = await s.get(m.Sandbox, lab.id)
        await job.discover(s, sandbox, watched, source, now)
        skill = (await live_skills_for(s, lab.id, job.EVENT))[0]
    async with tenant_session(world.t.id) as s:
        (lesson,) = await job.claim(s, sandbox, now)
    assert not await job.process(world.t.id, lab.id, lesson, source, Speech(), LLMGateway(FakeProvider([])), now, skill)
    async with tenant_session(world.t.id) as s:
        assert (await s.execute(select(m.Lesson.error))).scalar_one() == "NO_AUDIO"


async def test_deleting_a_recording_bins_the_drive_file_and_drops_the_lesson(app_client, world, api_key_factory, lab, drive, fc):
    fc.uploaded["file9"] = {"name": "buổi 6.wav", "parents": ["watched1"], "bytes": bytearray(b"x"), "mime": "audio/wav"}
    async with tenant_session(world.t.id) as s:
        lesson = m.Lesson(tenant_id=world.t.id, sandbox_id=lab.id, class_id=drive.id, file_id="file9", name="buổi 6.wav", status="done")
        s.add(lesson)
        await s.flush()
        lid = lesson.id
    csrf = await as_(app_client, world, api_key_factory)
    r = await app_client.delete(f"/api/v1/lessons/{lid}", headers=h(csrf))
    assert r.status_code == 200 and "file9" in fc.trashed
    async with tenant_session(world.t.id) as s:
        assert (await s.execute(select(m.Lesson))).first() is None


async def test_a_recording_in_a_read_only_folder_is_not_deleted_from_here(app_client, world, api_key_factory, lab, drive, fc):
    async with tenant_session(world.t.id) as s:
        (await s.get(m.Class, drive.id)).owned = False
        lesson = m.Lesson(tenant_id=world.t.id, sandbox_id=lab.id, class_id=drive.id, file_id="file9", name="meet.mp4", status="done")
        s.add(lesson)
        await s.flush()
        lid = lesson.id
    r = await app_client.delete(f"/api/v1/lessons/{lid}", headers=h(await as_(app_client, world, api_key_factory)))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "READ_ONLY" and not fc.trashed


async def test_a_console_opened_as_localhost_is_the_same_page_as_127_0_0_1_and_nothing_else_is(app_client, world, api_key_factory, lab, drive, store, monkeypatch):
    monkeypatch.setenv("CL_PUBLIC_BASE_URL", "http://127.0.0.1:8200")
    get_settings.cache_clear()
    csrf = await as_(app_client, world, api_key_factory)
    assert (await ask(app_client, csrf, headers={"Origin": "http://localhost:8200"})).status_code == 201
    for evil in ("http://localhost:9999", "https://localhost:8200", "http://evil.example:8200"):
        r = await ask(app_client, csrf, headers={"Origin": evil})
        assert r.status_code == 403 and r.json()["detail"]["code"] == "BAD_ORIGIN", evil


# --- WP59/WP64: finished = checked, put together, listed at once and in the queue ------------------------------------------------
async def test_a_finished_upload_is_listed_at_once_in_its_lesson_day_and_queued(app_client, world, api_key_factory, lab, drive, store, seed):
    day = await seed(m.ClassSession(tenant_id=world.t.id, class_id=drive.id, title="Buổi 6"))
    csrf = await as_(app_client, world, api_key_factory)
    data = bytes(range(256)) * 80
    ticket = (await ask(app_client, csrf, size=len(data), class_id=str(drive.id), session_id=str(day.id))).json()
    send(store, ticket, data)
    r = await app_client.post("/api/v1/lessons/upload/done", json={"upload_id": ticket["upload_id"]}, headers=h(csrf))
    assert r.status_code == 201, r.text
    d = r.json()
    assert (d["status"], d["status_label"], d["session_id"], d["new"], d["origin"]) == ("queued", "Đang chờ xử lý", str(day.id), True, "Tải lên")
    (up,) = await uploads_made(world)
    assert store.objects[up.object_key][0] == data and up.done_at is not None and not store.uploads
    async with tenant_session(world.t.id) as s:
        (lesson,) = (await s.execute(select(m.Lesson))).scalars()
        assert (lesson.object_key, lesson.file_id, lesson.language, lesson.status) == (up.object_key, up.object_key, "en", "queued")
    again = await app_client.post("/api/v1/lessons/upload/done", json={"upload_id": ticket["upload_id"]}, headers=h(csrf))
    assert again.status_code == 201 and again.json()["new"] is False  # asked twice: one lesson
    async with tenant_session(world.t.id) as s:
        assert len((await s.execute(select(m.Lesson))).scalars().all()) == 1


async def test_an_upload_with_parts_missing_or_of_another_size_is_not_taken(app_client, world, api_key_factory, lab, drive, store):
    csrf = await as_(app_client, world, api_key_factory)
    ticket = (await ask(app_client, csrf, size=20 * 1024 * 1024)).json()  # two parts
    send(store, {**ticket, "parts": ticket["parts"][:1]}, b"x" * (20 * 1024 * 1024))  # only the first arrived
    r = await app_client.post("/api/v1/lessons/upload/done", json={"upload_id": ticket["upload_id"]}, headers=h(csrf))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "STORE_INCOMPLETE"
    send(store, ticket, b"x" * (20 * 1024 * 1024 + 7))  # every part, but more than was declared
    assert (await app_client.post("/api/v1/lessons/upload/done", json={"upload_id": ticket["upload_id"]}, headers=h(csrf))).status_code == 409
    async with tenant_session(world.t.id) as s:
        assert (await s.execute(select(m.Lesson))).first() is None and not store.objects


async def test_someone_elses_upload_cannot_be_finished_by_you(app_client, world, api_key_factory, lab, drive, store, tenant_factory):
    from uuid import uuid4
    csrf = await as_(app_client, world, api_key_factory)
    ticket = (await ask(app_client, csrf, size=10)).json()
    send(store, ticket, b"0123456789")
    other = await tenant_factory("Khác")
    csrf2 = await as_(app_client, type("W", (), {"t": other})(), api_key_factory)
    assert (await app_client.post("/api/v1/lessons/upload/done", json={"upload_id": ticket["upload_id"]}, headers=h(csrf2))).status_code == 404
    assert (await app_client.post("/api/v1/lessons/upload/done", json={"upload_id": str(uuid4())}, headers=h(csrf2))).status_code == 404
    assert not store.objects


async def test_deleting_an_uploaded_recording_removes_its_files_from_the_store(app_client, world, api_key_factory, lab, drive, store, seed):
    key = f"t/{world.t.id}/class/{drive.id}/lessons/x/original.mp4"
    store.objects[key] = (b"v", "video/mp4")
    store.objects[key.replace("original.mp4", "play.mp4")] = (b"p", "video/mp4")
    lesson = await seed(m.Lesson(tenant_id=world.t.id, sandbox_id=lab.id, class_id=drive.id, file_id=key, object_key=key,
                                 play_key=key.replace("original.mp4", "play.mp4"), name="buổi 7.mp4", status="done"))
    csrf = await as_(app_client, world, api_key_factory)
    assert (await app_client.get(f"/api/v1/lessons/{lesson.id}/media")).content == b"p"  # the player's version, once there is one
    r = await app_client.delete(f"/api/v1/lessons/{lesson.id}", headers=h(csrf))
    assert r.status_code == 200 and not store.objects


async def test_while_it_is_worked_on_the_page_is_told_the_step(app_client, world, api_key_factory, lab, drive, seed, monkeypatch):
    lesson = await seed(m.Lesson(tenant_id=world.t.id, sandbox_id=lab.id, class_id=drive.id, file_id="f-busy", name="Đang làm.mp4", status="working", stage="transcribing"))
    await as_(app_client, world, api_key_factory)
    d = (await app_client.get(f"/api/v1/lessons/{lesson.id}")).json()
    assert (d["status"], d["stage"], d["status_label"]) == ("working", "transcribing", "Đang chép lời")
    async with tenant_session(world.t.id) as s:
        (await s.get(m.Lesson, lesson.id)).stage = "summarizing"
    assert (await app_client.get(f"/api/v1/lessons/{lesson.id}")).json()["status_label"] == "Đang viết tổng kết"
    async with tenant_session(world.t.id) as s:
        row = await s.get(m.Lesson, lesson.id)
        row.status = "done"
    d = (await app_client.get(f"/api/v1/lessons/{lesson.id}")).json()
    assert d["stage"] is None and d["status_label"] == "Xong"  # an old step is never shown once it is done


# --- WP64: the worker makes the player's version, and copies a recording found in Drive into the store ---------------------------------------
async def _codecs(path) -> tuple[str | None, str | None]:
    from cortex_leads.media.video import streams
    have = await streams(path)
    return have["video"], have["audio"]


async def _clip(tmp_path, name: str, vcodec: list[str], acodec: list[str]):
    out = tmp_path / name
    await asyncio.to_thread(subprocess.run, ["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=s=160x120:d=2", "-f", "lavfi", "-i", "sine=f=440:d=2",
                                             *vcodec, *acodec, "-shortest", str(out)], check=True)
    return out


async def _height(path) -> int:
    from cortex_leads.media.video import _probe
    return int(next(st for st in (await _probe(path))["streams"] if st["codec_type"] == "video")["height"])


async def _process_one(world, lab, now, speech=None, source=None):
    from cortex_leads.skills.registry import live_skills_for
    async with tenant_session(world.t.id) as s:
        sandbox = await s.get(m.Sandbox, lab.id)
        skill = (await live_skills_for(s, lab.id, job.EVENT))[0]
        (lesson,) = await job.claim(s, sandbox, now)
    gateway = LLMGateway(FakeProvider([LLMResult(content=json.dumps(RECAP, ensure_ascii=False), tokens_in=10, tokens_out=10, model="f")] * 3))
    return await job.process(world.t.id, lab.id, lesson, source, speech or Speech(), gateway, now, skill)


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="needs ffmpeg")
@pytest.mark.parametrize("size,vcodec,acodec,height", [("160x120", ["-c:v", "mpeg4"], ["-c:a", "libmp3lame"], 120), ("160x120", ["-c:v", "libx264"], ["-c:a", "aac"], 120),
                                                        ("1920x1080", ["-c:v", "libx264"], ["-c:a", "aac"], 720)], ids=["encoded", "rewrapped", "phone-1080p"])
async def test_an_uploaded_video_gets_its_words_first_and_its_player_version_after(app_client, world, api_key_factory, lab, drive, store, seed, tmp_path, size, vcodec, acodec, height):
    """WP66: the words do not wait for an encode. The sound is kept as speech.ogg; the `media` loop then makes the player's version, at most 720p."""
    from cortex_leads.lessons import media_job
    out = tmp_path / "in.mp4"
    await asyncio.to_thread(subprocess.run, ["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", f"testsrc=s={size}:d=2", "-f", "lavfi", "-i", "sine=f=440:d=2",
                                             *vcodec, *acodec, "-shortest", str(out)], check=True)
    key = f"t/{world.t.id}/class/{drive.id}/lessons/u1/original.mp4"
    store.objects[key] = (out.read_bytes(), "video/mp4")
    await seed(m.Lesson(tenant_id=world.t.id, sandbox_id=lab.id, class_id=drive.id, file_id=key, object_key=key, name="buổi 8.mp4"))
    now = datetime(2030, 2, 1, tzinfo=UTC)
    speech = Speech()
    assert await _process_one(world, lab, now, speech)  # no folder needed: the file is in the store
    async with tenant_session(world.t.id) as s:
        row = (await s.execute(select(m.Lesson))).scalar_one()
    assert row.status == "done" and speech.languages and row.play_key is None  # the words are out; no encode held them up
    assert row.audio_key == key.replace("original.mp4", "speech.ogg") and store.objects[row.audio_key][1] == "audio/ogg"
    assert await media_job.media_once(now) == 1
    async with tenant_session(world.t.id) as s:
        row = (await s.execute(select(m.Lesson))).scalar_one()
    assert row.play_key == key.replace("original.mp4", "play.mp4") and row.play_claimed_at is None
    (tmp_path / "play.mp4").write_bytes(store.objects[row.play_key][0])
    assert await _codecs(tmp_path / "play.mp4") == ("h264", "aac") and await _height(tmp_path / "play.mp4") == height
    assert await media_job.media_once(now) == 0  # made once
    await as_(app_client, world, api_key_factory)
    played = await app_client.get(f"/api/v1/lessons/{row.id}/media", headers={"Range": "bytes=4-11"})
    assert played.status_code == 206 and played.content == b"ftypisom"  # the player's mp4, index first


async def test_the_player_version_waits_for_the_words(world, lab, drive, store, seed):
    from cortex_leads.lessons import media_job
    key = f"t/{world.t.id}/class/{drive.id}/lessons/u4/original.mp4"
    store.objects[key] = (b"not yet", "video/mp4")
    lesson = await seed(m.Lesson(tenant_id=world.t.id, sandbox_id=lab.id, class_id=drive.id, file_id=key, object_key=key, name="buổi 9.mp4"))
    assert await media_job.media_once(datetime(2030, 2, 1, tzinfo=UTC)) == 0
    async with tenant_session(world.t.id) as s:
        assert (await s.get(m.Lesson, lesson.id)).play_tries == 0  # not even tried: the words come first


async def test_a_video_that_cannot_be_made_playable_is_tried_three_times_then_plays_as_it_is(world, lab, drive, store, seed):
    from cortex_leads.lessons import media_job
    key = f"t/{world.t.id}/class/{drive.id}/lessons/u5/original.mp4"
    store.objects[key] = (b"broken", "video/mp4")
    lesson = await seed(m.Lesson(tenant_id=world.t.id, sandbox_id=lab.id, class_id=drive.id, file_id=key, object_key=key, name="hỏng.mp4", status="done"))
    for _ in range(4):
        assert await media_job.media_once(datetime(2030, 2, 1, tzinfo=UTC)) == 0
    async with tenant_session(world.t.id) as s:
        row = await s.get(m.Lesson, lesson.id)
    assert (row.play_tries, row.play_key, row.play_claimed_at) == (media_job.MAX_TRIES, None, None) and key in store.objects


async def test_a_videos_original_leaves_the_store_once_nothing_needs_it(app_client, world, api_key_factory, lab, drive, store, seed):
    """WP66: a video was kept twice (original + a near copy for the player). After KEEP_ORIGINAL_DAYS, with its player's version, its sound and
    its words kept, the original goes; a sound-only recording keeps its original, which is what plays."""
    from cortex_leads.lessons import media_job
    now = datetime(2030, 2, 10, tzinfo=UTC)
    base = f"t/{world.t.id}/class/{drive.id}/lessons"
    for name in ("old/original.mp4", "old/play.mp4", "old/speech.ogg", "new/original.mp4", "new/play.mp4", "new/speech.ogg", "voice/original.wav", "voice/speech.ogg"):
        store.objects[f"{base}/{name}"] = (name.encode(), "application/octet-stream")

    def lesson(folder, name, play=True, days=8):
        key = f"{base}/{folder}/original.{name.rsplit('.', 1)[1]}"
        return seed(m.Lesson(tenant_id=world.t.id, sandbox_id=lab.id, class_id=drive.id, file_id=key, object_key=key, name=name, status="done",
                             transcript=TRANSCRIPT, play_key=f"{base}/{folder}/play.mp4" if play else None, audio_key=f"{base}/{folder}/speech.ogg",
                             finished_at=now - timedelta(days=days)))
    old, new, voice = await lesson("old", "a.mp4"), await lesson("new", "b.mp4", days=1), await lesson("voice", "c.wav", play=False)
    await media_job.media_once(now)
    assert f"{base}/old/original.mp4" not in store.objects and f"{base}/old/play.mp4" in store.objects and f"{base}/old/speech.ogg" in store.objects
    assert f"{base}/new/original.mp4" in store.objects and f"{base}/voice/original.wav" in store.objects  # too recent; the only playable file
    async with tenant_session(world.t.id) as s:
        row = await s.get(m.Lesson, old.id)
        assert row.original_removed_at == now and row.object_key == f"{base}/old/original.mp4"  # still its name
        assert job.kept_file(row) == f"{base}/old/speech.ogg"  # any later reading starts from the sound
        assert (await s.get(m.Lesson, new.id)).original_removed_at is None and (await s.get(m.Lesson, voice.id)).original_removed_at is None
    csrf = await as_(app_client, world, api_key_factory)
    assert (await app_client.get(f"/api/v1/lessons/{old.id}/media")).content == b"old/play.mp4"  # it still plays
    assert (await app_client.delete(f"/api/v1/lessons/{voice.id}", headers=h(csrf))).status_code == 200
    assert not any(k.startswith(f"{base}/voice/") for k in store.objects)  # deleting a lesson takes its kept sound too


async def test_a_retry_reads_the_kept_sound_not_the_video(world, lab, drive, store, seed):
    """The sound was kept before the speech model failed: the next try downloads those few MB. The original is not even there any more."""
    key = f"t/{world.t.id}/class/{drive.id}/lessons/u6/original.mp4"
    store.objects[key.replace("original.mp4", "speech.ogg")] = (b"opus sound", "audio/ogg")
    await seed(m.Lesson(tenant_id=world.t.id, sandbox_id=lab.id, class_id=drive.id, file_id=key, object_key=key, name="buổi 10.mp4",
                        audio_key=key.replace("original.mp4", "speech.ogg")))
    assert key not in store.objects
    assert await _process_one(world, lab, datetime(2030, 2, 1, tzinfo=UTC))
    async with tenant_session(world.t.id) as s:
        assert (await s.execute(select(m.Lesson))).scalar_one().status == "done"


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="needs ffmpeg")
async def test_a_recording_found_in_the_drive_folder_is_copied_into_the_store_once(app_client, world, api_key_factory, lab, watched, store, tmp_path):
    from cortex_leads.connectors.lesson_sources import RemoteFile
    from cortex_leads.skills.registry import live_skills_for
    now = datetime(2030, 2, 1, tzinfo=UTC)
    source = Listing([RemoteFile("meet1", "Meet.wav", datetime(2030, 1, 1, tzinfo=UTC))], wav_bytes(tmp_path, 2))
    async with tenant_session(world.t.id) as s:
        sandbox = await s.get(m.Sandbox, lab.id)
        await job.discover(s, sandbox, watched, source, now)
        skill = (await live_skills_for(s, lab.id, job.EVENT))[0]
        (lesson,) = await job.claim(s, sandbox, now)
    gateway = LLMGateway(FakeProvider([LLMResult(content=json.dumps(RECAP, ensure_ascii=False), tokens_in=10, tokens_out=10, model="f")] * 3))
    assert await job.process(world.t.id, lab.id, lesson, source, Speech(), gateway, now, skill)
    async with tenant_session(world.t.id) as s:
        row = (await s.execute(select(m.Lesson))).scalar_one()
    assert row.file_id == "meet1" and row.object_key == f"t/{world.t.id}/class/{watched.id}/lessons/{row.id}/original.wav"
    assert store.objects[row.object_key][0] == wav_bytes(tmp_path, 2) and row.play_key is None  # sound only: played as it is
    await as_(app_client, world, api_key_factory)
    assert (await app_client.get(f"/api/v1/lessons/{row.id}/media")).content == store.objects[row.object_key][0]  # Drive no longer asked


async def test_a_finished_recording_still_in_drive_is_copied_over_once_the_sign_in_works(app_client, world, api_key_factory, lab, watched, account, store, seed, monkeypatch, tmp_path):
    """The 502 of 2026-11-30: a lesson finished before WP64 plays from Drive. Once the class's Google sign-in works it is copied into the store,
    and from then on it plays without Google."""
    from cortex_leads.lessons import files_job
    data = wav_bytes(tmp_path, 1)
    monkeypatch.setattr(job, "open_source", lambda cls, client: Listing([], data))
    lesson = await seed(m.Lesson(tenant_id=world.t.id, sandbox_id=lab.id, class_id=watched.id, file_id="old1", name="buổi cũ.wav", status="done"))
    async with tenant_session(world.t.id) as s:
        (await s.get(m.GoogleAccount, account.id)).status = "revoked"
    await files_job.files_once(datetime.now(UTC))
    assert not store.objects  # the sign-in does not work: it waits
    async with tenant_session(world.t.id) as s:
        (await s.get(m.GoogleAccount, account.id)).status = "active"
    await files_job.files_once(datetime.now(UTC))
    async with tenant_session(world.t.id) as s:
        row = await s.get(m.Lesson, lesson.id)
    assert row.object_key == f"t/{world.t.id}/class/{watched.id}/lessons/{lesson.id}/original.wav" and store.objects[row.object_key][0] == data
    monkeypatch.setattr(job, "open_source", lambda cls, client: (_ for _ in ()).throw(AssertionError("Drive asked again")))
    await files_job.files_once(datetime.now(UTC))  # nothing left to copy: Drive is not asked
    await as_(app_client, world, api_key_factory)
    assert (await app_client.get(f"/api/v1/lessons/{lesson.id}/media")).content == data
