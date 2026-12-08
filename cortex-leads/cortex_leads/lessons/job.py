"""The lesson_recap sandbox's loop (WP31): find new recordings, turn each into a recap, tell the team. Since WP64 a recording lives in Cortex's
store: one uploaded there joins the queue when the upload is finished; one found in a class's Drive folder is copied there on its first try.
Either way the worker takes the sound out (`speech.ogg`, kept: every later reading starts there) and writes out the words FIRST (WP66): the
teacher waits minutes, not the hours a video encode takes on a small server. The player's version is made afterwards by its own loop
(`lessons/media_job.py`).
Three short database turns around the slow part (download + speech to text), so no transaction stays open for
minutes. A crash mid-way leaves a `working` row that is released after CLAIM_TTL and tried again."""
import json
import logging
import tempfile
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from cortex_leads.config import get_settings
from cortex_leads.connectors import object_store
from cortex_leads.connectors.drive_store import DriveError
from cortex_leads.connectors.google_accounts import secret_of_account
from cortex_leads.connectors.google_auth import RefreshToken
from cortex_leads.connectors.lesson_sources import (
    DriveFolder,
    LocalFolder,
    RemoteFile,
    Source,
    new_client,
)
from cortex_leads.connectors.speech import SpeechBusy, Timed, Transcriber, make_transcriber, timed
from cortex_leads.core.errors import CortexError
from cortex_leads.core.ids import uuid7
from cortex_leads.db import models as m
from cortex_leads.db.session import list_active_tenants, system_session, tenant_session
from cortex_leads.lessons import uploads
from cortex_leads.lessons.notes import notes_pass, roster
from cortex_leads.lessons.quiz import quiz_pass
from cortex_leads.lessons.recap import RecapFailed, make_recap
from cortex_leads.lessons.voice import voice_pass
from cortex_leads.llm.gateway import LLMGateway
from cortex_leads.media.audio import audio_pieces, speech_audio
from cortex_leads.notify import service as notify
from cortex_leads.practice.grading import practice_pass
from cortex_leads.sandbox.policy import check_budget
from cortex_leads.skills.registry import LoadedSkill, live_skills_for
from cortex_leads.work import queue

Client = Any  # an httpx.AsyncClient; the network library stays in connectors/ (A9 guard)
log = logging.getLogger(__name__)
PER_PASS = 2  # recordings processed per pass and sandbox: a long lesson is minutes of work
MAX_ATTEMPTS = queue.MAX_ATTEMPTS
CLAIM_TTL = queue.CLAIM_TTL
PURPOSE = "lesson_recap"
EVENT = "lesson.recorded"


def open_source(src: m.Class, client: Client) -> Source:
    if src.source_kind == "local":
        return LocalFolder(src.source_ref)
    data = json.loads(secret_of_account(src.drive_account, DriveError("UNAUTHENTICATED")))
    return DriveFolder(src.source_ref, RefreshToken(data["client_id"], data["client_secret"], data["refresh_token"], client), client)


async def discover(session: AsyncSession, sandbox: m.Sandbox, src: m.Class, source: Source,
                   now: datetime) -> int:
    """Queue files that appeared after the source was connected. Idempotent on (sandbox, file)."""
    n = 0
    days: set[str] | None = None
    for f in await source.list_files(now):
        if f.modified < src.created_at:
            continue
        language = f.tags.get("cortex_language")  # a recording uploaded in the console carries the language its uploader chose
        day = f.tags.get("cortex_session")  # ... and the lesson day it was uploaded into (WP56): kept only if it is a day of THIS class
        if day and days is None:
            days = {str(x) for x in (await session.execute(select(m.ClassSession.id).where(m.ClassSession.class_id == src.id))).scalars()}
        got = await session.execute(insert(m.Lesson).values(
            id=uuid7(), tenant_id=sandbox.tenant_id, sandbox_id=sandbox.id, class_id=src.id, file_id=f.id,
            name=f.name, language=language if language in ("vi", "en", "auto") else None, session_id=day if day in (days or set()) else None,
            created_at=now).on_conflict_do_nothing().returning(m.Lesson.id))
        n += got.scalar() is not None
    return n


@dataclass(frozen=True)
class Job:
    id: object
    class_id: object
    file_id: str
    name: str
    transcript: str | None  # kept from an earlier try: speech to text is the slow, costly part
    notes: dict | None  # likewise what each piece of it yielded
    language: str | None  # what the person who uploaded it said it is in: vi, en, auto; None = the settings' default
    token: datetime  # when this worker took the job: only the holder of the latest may write its result
    object_key: str | None = None  # WP64: the recording in Cortex's store; None = still only in the class's folder
    play_key: str | None = None  # WP64: the player's version, once made
    audio_key: str | None = None  # WP66: the sound the speech model hears, once taken out


async def claim(session: AsyncSession, sandbox: m.Sandbox, now: datetime, active_classes: list | None = None) -> list[Job]:
    """`active_classes`: only lessons of these classes are taken, so a class that is switched off keeps its queued files waiting instead of failing them."""
    where = [m.Lesson.sandbox_id == sandbox.id] + ([m.Lesson.class_id.in_(active_classes)] if active_classes is not None else [])
    rows = await queue.claim(session, m.Lesson, where, now, limit=PER_PASS, ttl=CLAIM_TTL)
    return [Job(r.id, r.class_id, r.file_id, r.name, r.transcript, r.notes, r.language, now, r.object_key, r.play_key, r.audio_key) for r in rows]


def spoken_language(chosen: str | None) -> str | None:
    """What to tell the speech model: the uploader's choice ("auto" = let it recognise), else the settings' default (Vietnamese)."""
    return None if chosen == "auto" else (chosen or get_settings().WHISPER_LANGUAGE or None)


_speech_free_at: datetime | None = None  # the speech endpoint said "too many" (429): nothing is sent to it before then (one lessons loop per process)


def speech_busy(now: datetime) -> bool:
    return _speech_free_at is not None and now < _speech_free_at


def _busy_for(now: datetime, seconds: float) -> None:
    global _speech_free_at
    _speech_free_at = now + timedelta(seconds=seconds)


def whisper_prompt(class_name: str | None, day_title: str | None, language: str | None) -> str | None:
    """What the speech model reads before the recording (WP66): the class's and the lesson day's names, then, unless the lesson is in English
    only, an example of the Vietnamese-with-English way teachers talk, so English words come out as English. Never the file's name: people
    name files after students."""
    head = ". ".join(x.strip() for x in (class_name, day_title) if x and x.strip())
    style = "" if language == "en" else get_settings().WHISPER_PROMPT.strip()
    return " ".join(x for x in (f"{head}." if head else "", style) if x) or None


async def _prompt_for(tenant_id, job: Job) -> str | None:
    async with tenant_session(tenant_id) as s:
        row = await s.get(m.Lesson, job.id)
        cls = await s.get(m.Class, job.class_id)
        day = await s.get(m.ClassSession, row.session_id) if row is not None and row.session_id else None
        return whisper_prompt(cls.name if cls is not None and cls.listed is not False else None, day.title if day else None, job.language)


class NotRecording(Exception):
    """The file in the folder is not sound or video we can read; `.code` is what the page says."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


async def _fetch(source: Source, f: RemoteFile, to: Path) -> None:
    with to.open("wb") as out:
        async for chunk in source.fetch(f):
            out.write(chunk)


async def sound_of(raw: Path) -> Path:
    """The sound the speech model hears (`speech.ogg` next to `raw`). The bytes came from a browser, so this is the first place anything has
    listened to them: NotRecording when they are not a recording, or one without sound."""
    try:
        return await speech_audio(raw, raw.parent / "speech.ogg")
    except CortexError as e:
        raise NotRecording("NO_AUDIO" if ("no sound track" in str(e) or "does not contain any stream" in str(e)) else "NOT_MEDIA") from None


async def words_of(audio: Path, transcriber: Transcriber, language: str | None = None, prompt: str | None = None) -> tuple[str, Timed]:
    """The words of `audio` (from `sound_of`) and when each sentence was said (seconds from the start of the recording; empty when the speech
    model does not say). Sent whole when it fits; a longer one in pieces cut at pauses, each piece's times moved by where it starts."""
    parts_dir = audio.parent / "pieces"
    parts_dir.mkdir(exist_ok=True)
    texts, times = [], []
    for piece, start in await audio_pieces(audio, parts_dir):
        text, said = await timed(transcriber, piece, spoken_language(language), prompt)
        texts.append(text)
        times += [[round(a + start, 2), round(b + start, 2), t] for a, b, t in said]
    return "\n".join(texts), times


async def text_of(raw: Path, transcriber: Transcriber, language: str | None = None, prompt: str | None = None) -> tuple[str, Timed]:
    """The words of a recording on disk, and their times."""
    return await words_of(await sound_of(raw), transcriber, language, prompt)


async def to_text(source: Source, f: RemoteFile, transcriber: Transcriber, language: str | None = None) -> tuple[str, Timed]:
    """The words of a recording still in its folder."""
    with tempfile.TemporaryDirectory() as tmp:
        raw = Path(tmp) / "recording"
        await _fetch(source, f, raw)
        return await text_of(raw, transcriber, language)


def kept_file(x: m.Lesson | Job) -> str | None:
    """The file in the store that holds this recording's sound, smallest first: its `speech.ogg`, else the original while it is still there,
    else the player's version (WP66: a video's original is removed once the other two are made)."""
    removed = getattr(x, "original_removed_at", None) is not None
    return x.audio_key or (x.object_key if not removed else None) or x.play_key


async def listen_again(x: m.Lesson, source: Source | None, transcriber: Transcriber, now: datetime) -> tuple[str, Timed]:
    """The words of an old recording, read again (the quiz needs the times of each sentence): from Cortex's store, else from its folder."""
    key = kept_file(x) if x.object_key else None
    if key and object_store.configured():
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp) / ("speech.ogg" if key == x.audio_key else "recording")
            await object_store.get_store().download(key, raw)
            if key == x.audio_key:
                return await words_of(raw, transcriber, x.language)
            return await text_of(raw, transcriber, x.language)
    if source is None:
        raise NotRecording("SOURCE_UNAVAILABLE")
    return await to_text(source, RemoteFile(x.file_id, x.name, now), transcriber, x.language)


def _is_video(name: str) -> bool:
    return uploads.MEDIA_TYPES.get(Path(name.lower()).suffix, "").startswith("video")


async def _keep(tenant_id, job: Job, **cols: str) -> bool:
    """Writes where a file of this recording now is, at once, so a later try does not copy or encode it again. False: taken over."""
    async with tenant_session(tenant_id) as s:
        if (row := await queue.mine(s, m.Lesson, job.id, job.token)) is None:
            return False
        for k, v in cols.items():
            setattr(row, k, v)
        return True


async def prepare(tenant_id, job: Job, source: Source | None, transcriber: Transcriber, now: datetime) -> tuple[str, Timed | None]:
    """Everything the words need from a recording, on one copy of it on disk (WP64, WP66): copied into Cortex's store when it came from a Drive
    folder, its sound taken out and kept (`speech.ogg`), the words written out. Each step that is done is written down at once and skipped next
    time; a retry after the sound was kept downloads those few MB, not the video. The player's version is NOT made here: the teacher waits for
    the words, not for an encode (`media_job`)."""
    store = object_store.get_store() if object_store.configured() else None
    copy = store is not None and job.object_key is None
    if job.transcript and not copy:
        return job.transcript, None
    if job.object_key is None and source is None:
        raise NotRecording("SOURCE_UNAVAILABLE")
    prompt = await _prompt_for(tenant_id, job)
    with tempfile.TemporaryDirectory() as tmp:
        if not copy and job.audio_key and store is not None:
            await _stage(tenant_id, job, "transcribing")
            audio = Path(tmp) / "speech.ogg"
            await store.download(job.audio_key, audio)
            return await words_of(audio, transcriber, job.language, prompt)
        raw = Path(tmp) / f"recording{Path(job.name.lower()).suffix}"
        if job.object_key and store is not None:
            await store.download(job.object_key, raw)
        else:
            await _fetch(source, RemoteFile(job.file_id, job.name, now), raw)  # type: ignore[arg-type]
        key = job.object_key
        if copy:
            await _stage(tenant_id, job, "preparing")
            key = uploads.object_key(tenant_id, job.class_id, "lesson", job.id, raw.suffix)
            await store.put_file(key, raw, uploads.MEDIA_TYPES.get(raw.suffix, "application/octet-stream"))  # type: ignore[union-attr]
            await _keep(tenant_id, job, object_key=key)
        if job.transcript:
            return job.transcript, None
        await _stage(tenant_id, job, "transcribing")
        audio = await sound_of(raw)
        if store is not None and key is not None:
            await store.put_file(uploads.sibling(key, "speech.ogg"), audio, "audio/ogg")
            await _keep(tenant_id, job, audio_key=uploads.sibling(key, "speech.ogg"))
        return await words_of(audio, transcriber, job.language, prompt)


def release(row: m.Lesson, by: str, now: datetime) -> None:
    """Lets a finished recap go out: the team's Mezon channel (the `notify` worker) and the Classroom course (`lessons.post`) both wait for this."""
    row.released_at, row.released_by = now, by


async def _fail(tenant_id, job: Job, code: str, now: datetime) -> None:
    async with tenant_session(tenant_id) as s:
        if (row := await queue.mine(s, m.Lesson, job.id, job.token)) is not None:
            queue.fail(row, code, now, max_attempts=MAX_ATTEMPTS)


async def _let_go(tenant_id, job: Job) -> None:
    async with tenant_session(tenant_id) as s:
        if (row := await queue.mine(s, m.Lesson, job.id, job.token)) is not None:
            queue.release(row)
            row.stage = None


async def _stage(tenant_id, job: Job, stage: str) -> None:
    """Says where the recording is (WP59), in a short transaction of its own so the page sees it while the slow part runs. Only the worker
    that holds the job writes it."""
    async with tenant_session(tenant_id) as s:
        if (row := await queue.mine(s, m.Lesson, job.id, job.token)) is not None:
            row.stage = stage


async def process(tenant_id, sandbox_id, lesson: Job, source: Source | None, transcriber: Transcriber,
                  gateway: LLMGateway, now: datetime, skill: LoadedSkill) -> bool:
    try:
        text, times = await prepare(tenant_id, lesson, source, transcriber, now)
    except SpeechBusy as e:  # the endpoint's hour is used up: the recording waits for it, without losing a try
        _busy_for(now, e.retry_after)
        await _let_go(tenant_id, lesson)
        return False
    except NotRecording as e:
        await _fail(tenant_id, lesson, e.code, now)
        return False
    except Exception as e:  # a bad file or a down endpoint costs this lesson a try, not the pass
        log.exception("lesson %s: could not prepare or transcribe", lesson.id)
        await _fail(tenant_id, lesson, ("STORE_" + e.code if isinstance(e, object_store.StoreError) else f"TRANSCRIBE_{type(e).__name__}")[:80], now)
        return False
    if len(text.split()) < 30:
        await _fail(tenant_id, lesson, "TOO_SHORT", now)
        return False
    saved = dict(lesson.notes or {})
    await _stage(tenant_id, lesson, "summarizing")
    async with tenant_session(tenant_id) as s:
        sandbox = await s.get(m.Sandbox, sandbox_id)
        row = await queue.mine(s, m.Lesson, lesson.id, lesson.token)
        if row is None:
            log.warning("lesson %s was taken over by another worker: result dropped", lesson.id)
            return False
        row.transcript = text
        if times:
            row.segments = times
        if await check_budget(s, sandbox, "tokens", now) or await check_budget(s, sandbox, "runs", now):
            queue.release(row)  # over budget: wait, don't burn a try
            return False
        names, _ = await roster(s, row.class_id)  # the class's students, masked wherever they are named
        try:
            async with s.begin_nested():
                row.recap = await make_recap(s, sandbox, skill, row.name, text, gateway, now, saved, known_names=names)
        except RecapFailed as e:
            row.notes = saved or None  # the pieces already read survive the failure; the next try starts after them
            queue.fail(row, e.code, now, max_attempts=MAX_ATTEMPTS)
            return False
        row.status, row.error, row.finished_at = "done", None, now
        row.notes = saved or None
        cls = await s.get(m.Class, row.class_id)
        if cls is not None and cls.recap_mode == "auto":  # review: the recap waits for a person (console: release_lesson)
            release(row, "auto", now)
            await notify.enqueue(s, tenant_id, "lesson", row.id, now)
    return True


async def lessons_once(now: datetime, gateway: LLMGateway, *, transcriber: Transcriber | None = None,
                       client: Client | None = None) -> int:
    """Returns how many recaps were made."""
    own = client is None
    client = client or new_client()
    made = 0
    try:
        transcriber = transcriber or make_transcriber(get_settings(), client)
        async with system_session() as sys_s:
            tenants = await list_active_tenants(sys_s)
        for tid in tenants:
            try:
                made += await _tenant_pass(tid, now, gateway, transcriber, client)
            except Exception:
                log.exception("lesson pass failed for a tenant")
    finally:
        if own:
            await client.aclose()
    return made


async def _tenant_pass(tid, now: datetime, gateway: LLMGateway, transcriber: Transcriber,
                       client: Client) -> int:
    made = 0
    async with tenant_session(tid) as s:
        sandboxes = list((await s.execute(select(m.Sandbox).where(
            m.Sandbox.status == "active", m.Sandbox.purpose == PURPOSE))).scalars())
        classes = list((await s.execute(select(m.Class).where(m.Class.active.is_(True), m.Class.recap_sandbox_id.is_not(None)))).scalars())
        # a folder to watch: on this machine, or in Drive with a sign-in that still works (`upload` sources are from before WP37: nothing there)
        sources = [x for x in classes if x.source_kind == "local" or (x.source_kind == "drive" and x.drive_account is not None and x.drive_account.status == "active")]
    for sb in sandboxes:
        async with tenant_session(tid) as s:
            skills = await live_skills_for(s, sb.id, EVENT)
        if not skills:  # no live skill = nobody told the agent what to do: do nothing, like any sandbox without skills
            log.warning("sandbox %s has no live skill for %s: nothing to do", sb.id, EVENT)
            continue
        opened: dict[object, Source] = {}
        for src in (x for x in sources if x.recap_sandbox_id == sb.id):
            try:
                opened[src.id] = open_source(src, client)
                async with tenant_session(tid) as s:
                    await discover(s, sb, src, opened[src.id], now)
            except Exception:
                log.exception("lesson source %s: could not list", src.id)
        async with tenant_session(tid) as s:  # a recording in Cortex's store needs no folder: every active class's lessons are taken
            jobs = await claim(s, sb, now, [x.id for x in classes if x.recap_sandbox_id == sb.id])
        for lesson in jobs:
            if speech_busy(now):  # told "too many" a moment ago: the rest wait too, without losing a try
                await _let_go(tid, lesson)
                continue
            made += await process(tid, sb.id, lesson, opened.get(lesson.class_id), transcriber, gateway, now, skills[0])
        try:
            await notes_pass(tid, sb, gateway, now)  # what the teacher said to each student: after the recaps, never in their way
        except Exception:
            log.exception("lesson notes pass failed")

        async def listen(x: m.Lesson, opened: dict[object, Source] = opened) -> tuple[str, Timed]:
            return await listen_again(x, opened.get(x.class_id), transcriber, now)
        try:
            await quiz_pass(tid, sb, gateway, now, listen)  # questions teachers asked for, last: it may have to listen to an old recording again
        except Exception:
            log.exception("lesson quiz pass failed")
        try:
            await voice_pass(tid, sb, gateway, now, transcriber)
        except Exception:
            log.exception("lesson voice pass failed")
        try:
            await practice_pass(tid, sb, gateway, now, transcriber)  # open and spoken answers given in practice (WP69)
        except Exception:
            log.exception("practice grading pass failed")
    return made
