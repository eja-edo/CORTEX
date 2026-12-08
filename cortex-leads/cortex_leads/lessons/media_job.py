"""The player's version of a lesson video, and the original's removal (WP66). Its own loop (`cli media`), apart from `lessons`: an encode on a
small server takes as long as the lesson, and the teacher should not wait for it to see the words. It starts only once a recording's words
are written (or it has failed for good), so the speech never waits behind a video.

1. A video in the store with no player's version gets one (`media.video.for_player`: 720p at most; rewrapped only when already small). Until
   then the original plays. A file that cannot be made into one is tried MAX_TRIES times, then the original stays the one that plays.
2. Once a video has its player's version, its `speech.ogg` and its words, and KEEP_ORIGINAL_DAYS have passed, the original leaves the store:
   the two versions it kept were nearly the same file. `object_key` still names it (it is the uploaded lesson's identity); `original_removed_at`
   says it is gone. A sound-only recording keeps its original: it is what plays.
Two workers never encode the same lesson: a row is claimed (`play_claimed_at`) under SKIP LOCKED, and only the claimant writes the result."""
import logging
import tempfile
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import or_, select

from cortex_leads.config import get_settings
from cortex_leads.connectors import object_store
from cortex_leads.core.errors import CortexError
from cortex_leads.db import models as m
from cortex_leads.db.session import list_active_tenants, system_session, tenant_session
from cortex_leads.lessons import uploads
from cortex_leads.media.video import ENCODE_TIMEOUT_S, for_player

log = logging.getLogger(__name__)
MAX_TRIES = 3
CLAIM_TTL = timedelta(seconds=ENCODE_TIMEOUT_S + 3600)  # a worker that died mid-encode lets go after the longest encode could have taken
VIDEO_SUFFIXES = tuple(k for k, v in uploads.MEDIA_TYPES.items() if v.startswith("video"))
DROP_PER_PASS = 20


def _is_video():
    return or_(*(m.Lesson.name.ilike(f"%{suffix}") for suffix in VIDEO_SUFFIXES))


async def _claim(tid: Any, now: datetime) -> tuple[m.Lesson, datetime] | None:
    """The oldest video whose words are done and that still needs a player's version, claimed by this worker."""
    async with tenant_session(tid) as s:
        row = (await s.execute(select(m.Lesson).where(
            m.Lesson.object_key.is_not(None), m.Lesson.play_key.is_(None), m.Lesson.original_removed_at.is_(None),
            m.Lesson.status.in_(("done", "failed")), m.Lesson.play_tries < MAX_TRIES, _is_video(),
            or_(m.Lesson.play_claimed_at.is_(None), m.Lesson.play_claimed_at < now - CLAIM_TTL),
        ).order_by(m.Lesson.created_at).limit(1).with_for_update(skip_locked=True))).scalar_one_or_none()
        if row is None:
            return None
        row.play_claimed_at, row.play_tries = now, row.play_tries + 1
        await s.flush()  # written before the row leaves the session, or the claim is lost
        s.expunge(row)
        return row, now


async def _play_version(tid: Any, now: datetime) -> int:
    got = await _claim(tid, now)
    if got is None:
        return 0
    x, token = got
    store = object_store.get_store()
    key, gave_up = None, False
    try:
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp) / f"recording{Path(x.name.lower()).suffix}"
            await store.download(x.object_key, raw)  # type: ignore[arg-type]
            if await for_player(raw, Path(tmp) / "play.mp4"):
                key = uploads.sibling(x.object_key, "play.mp4")  # type: ignore[arg-type]
                await store.put_file(key, Path(tmp) / "play.mp4", "video/mp4")
            else:
                gave_up = True  # no picture in it after all: it plays as it is
    except (CortexError, object_store.StoreError) as e:
        log.warning("lesson %s: no version for the player yet (%s); the original is played", x.id, str(e)[:120])
    async with tenant_session(tid) as s:
        row = await s.get(m.Lesson, x.id, with_for_update=True)
        if row is None or row.play_claimed_at != token:  # deleted meanwhile, or another worker took it over: its result wins
            if key and (row is None or row.play_key != key):
                await store.delete(key)
            return 0
        row.play_claimed_at = None
        if key:
            row.play_key = key
        elif gave_up:
            row.play_tries = MAX_TRIES
    return 1 if key else 0


async def _drop_originals(tid: Any, now: datetime) -> int:
    """Removes originals nobody needs any more: the player's version plays, the sound is kept for any later reading, the words are written."""
    keep = timedelta(days=get_settings().KEEP_ORIGINAL_DAYS)
    async with tenant_session(tid) as s:
        rows = list((await s.execute(select(m.Lesson.id, m.Lesson.object_key).where(
            m.Lesson.object_key.is_not(None), m.Lesson.original_removed_at.is_(None), m.Lesson.play_key.is_not(None),
            m.Lesson.audio_key.is_not(None), m.Lesson.transcript.is_not(None), m.Lesson.status == "done",
            m.Lesson.finished_at < now - keep).limit(DROP_PER_PASS))).all())
    dropped = 0
    for lesson_id, key in rows:
        try:
            await object_store.get_store().delete(key)
        except object_store.StoreError as e:
            log.warning("lesson %s: original not removed yet (%s)", lesson_id, e.code)
            continue
        async with tenant_session(tid) as s:
            row = await s.get(m.Lesson, lesson_id)
            if row is not None:
                row.original_removed_at = now
                dropped += 1
    return dropped


async def media_once(now: datetime) -> int:
    """One pass over every business: at most one encode each (an encode is long), then the originals due to go. Returns versions made."""
    if not object_store.configured():
        return 0
    async with system_session() as sys_s:
        tenants = await list_active_tenants(sys_s)
    made = 0
    for tid in tenants:
        try:
            made += await _play_version(tid, now)
            await _drop_originals(tid, now)
        except Exception:
            log.exception("media pass failed for a tenant")
    return made
