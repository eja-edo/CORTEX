"""The slow work on files in Cortex's store that is not a recording (WP64), on the same queue as everything else (`work/queue.py`): a Word,
PowerPoint or Excel document waits for its PDF; an upload nobody finished is aborted so its parts do not stay in the bucket. Runs in the
`lessons` loop. A document whose PDF cannot be made stays a download, as it was before the conversion existed."""
import logging
import tempfile
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import select

from cortex_leads.connectors import object_store
from cortex_leads.core.errors import CortexError
from cortex_leads.db import models as m
from cortex_leads.db.session import list_active_tenants, system_session, tenant_session
from cortex_leads.lessons import uploads
from cortex_leads.media import office
from cortex_leads.work import queue

log = logging.getLogger(__name__)
PER_PASS = 5
STALE = timedelta(hours=uploads.STALE_AFTER_H)


async def _pdf(tid: Any, job: m.ClassMaterial, token: datetime, now: datetime) -> bool:
    store = object_store.get_store()
    code = None
    key = None
    try:
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / f"document{Path(job.name.lower()).suffix}"
            await store.download(job.object_key, src)  # type: ignore[arg-type]
            out = Path(tmp) / "out"
            out.mkdir()
            made = await office.to_pdf(src, out)
            key = uploads.sibling(job.object_key, "preview.pdf")  # type: ignore[arg-type]
            await store.put_file(key, made, "application/pdf")
    except object_store.StoreError as e:
        code = f"STORE_{e.code}"
    except CortexError as e:
        code = "NO_PDF"
        log.warning("document %s: no PDF (%s)", job.id, str(e)[:120])
    async with tenant_session(tid) as s:
        row = await queue.mine(s, m.ClassMaterial, job.id, token)
        if row is None:  # deleted, or taken over: the PDF just made has no document left
            if key:
                await store.delete(key)
            return False
        if code is None:
            row.preview_key, row.status, row.error, row.finished_at = key, "done", None, now
            return True
        queue.fail(row, code, now, max_attempts=1 if code == "NO_PDF" else queue.MAX_ATTEMPTS)  # a file LibreOffice cannot read will not read next time
        return False


async def _abort_stale(tid: Any, now: datetime) -> int:
    async with tenant_session(tid) as s:
        rows = list((await s.execute(select(m.MediaUpload).where(m.MediaUpload.done_at.is_(None), m.MediaUpload.aborted_at.is_(None),
                                                                 m.MediaUpload.created_at < now - STALE).limit(20))).scalars())
        for r in rows:
            s.expunge(r)
    n = 0
    for r in rows:
        try:
            await object_store.get_store().abort_upload(r.object_key, r.upload_ref)
        except object_store.StoreError as e:
            log.warning("upload %s: could not abort (%s)", r.id, e.code)
            continue
        async with tenant_session(tid) as s:
            (await s.get(m.MediaUpload, r.id)).aborted_at = now
        n += 1
    return n


async def _backfill(tid: Any, now: datetime) -> int:
    """A finished recording still only in its class's Drive folder (from before WP64) is copied into the store with its sound (`speech.ogg`,
    WP66), one per pass: from then on it plays without anybody's Google sign-in. The player's version is the `media` loop's. Waits while the
    class's sign-in does not work."""
    from cortex_leads.lessons.job import new_client, open_source
    from cortex_leads.media.audio import speech_audio

    async with tenant_session(tid) as s:
        x = (await s.execute(select(m.Lesson).join(m.Class, m.Class.id == m.Lesson.class_id).join(m.GoogleAccount, m.GoogleAccount.id == m.Class.drive_account_id)
                             .where(m.Lesson.object_key.is_(None), m.Lesson.status.in_(("done", "failed")), m.Class.source_kind == "drive",
                                    m.GoogleAccount.status == "active").order_by(m.Lesson.created_at.desc()).limit(1))).scalar_one_or_none()
        if x is None:
            return 0
        cls = await s.get(m.Class, x.class_id)
        _ = cls.drive_account
        s.expunge_all()
    from cortex_leads.connectors.lesson_sources import RemoteFile
    store = object_store.get_store()
    async with new_client() as client:
        try:
            with tempfile.TemporaryDirectory() as tmp:
                raw = Path(tmp) / f"recording{Path(x.name.lower()).suffix}"
                with raw.open("wb") as out:
                    async for chunk in open_source(cls, client).fetch(RemoteFile(x.file_id, x.name, now)):
                        out.write(chunk)
                key = uploads.object_key(tid, x.class_id, "lesson", x.id, raw.suffix)
                await store.put_file(key, raw, uploads.MEDIA_TYPES.get(raw.suffix, "application/octet-stream"))
                audio = None
                try:
                    made = await speech_audio(raw, Path(tmp) / "speech.ogg")
                    audio = uploads.sibling(key, "speech.ogg")
                    await store.put_file(audio, made, "audio/ogg")
                except (CortexError, OSError) as e:  # no sound to take: it still plays; the original simply stays
                    log.warning("lesson %s: no sound kept (%s)", x.id, str(e)[:120])
        except Exception as e:  # noqa: BLE001 — Drive refused (a sign-in that ran out, a file gone): tried again on a later pass
            log.warning("lesson %s: not copied from Drive yet (%s)", x.id, type(e).__name__)
            return 0
    async with tenant_session(tid) as s:
        row = await s.get(m.Lesson, x.id, with_for_update=True)
        if row is None or row.object_key is not None:
            return 0
        row.object_key, row.audio_key = key, audio
    return 1


async def files_once(now: datetime) -> int:
    """Returns how many PDFs were made."""
    if not object_store.configured():
        return 0
    async with system_session() as sys_s:
        tenants = await list_active_tenants(sys_s)
    made = 0
    for tid in tenants:
        try:
            async with tenant_session(tid) as s:
                jobs = await queue.claim(s, m.ClassMaterial, [m.ClassMaterial.object_key.is_not(None)], now, limit=PER_PASS)
                await s.flush()
                for j in jobs:
                    s.expunge(j)
            for j in jobs:
                made += await _pdf(tid, j, now, now)
            await _abort_stale(tid, now)
            await _backfill(tid, now)
        except Exception:
            log.exception("files pass failed for a tenant")
    return made
