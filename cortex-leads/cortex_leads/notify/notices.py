"""The notices worker (WP72, `cli notices`): reminds a class a few minutes before a lesson, and pushes queued notices to the browsers that
asked. Its own loop, because a reminder must not wait behind a transcription."""
import asyncio
import json
import logging
from datetime import datetime, timedelta
from uuid import UUID

import httpx
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from cortex_leads.core.timefmt import local, tenant_tz, wire_date
from cortex_leads.db import models as m
from cortex_leads.db.session import list_active_tenants, system_session, tenant_session
from cortex_leads.notify import inbox, webpush
from cortex_leads.timetable import occurrences as occ

log = logging.getLogger(__name__)
REMIND_BEFORE = timedelta(minutes=5)
KEEP_FOR = timedelta(days=60)
MAX_ATTEMPTS = 3
BACKOFF = timedelta(seconds=30)
BATCH = 200


async def remind(s: AsyncSession, tenant_id: UUID, tz: str, now: datetime) -> int:
    """Every lesson starting within the next five minutes is told once. A lesson moved to another time is told again for the new one."""
    today = local(now, tz).date()
    running = select(m.Class.id).where(m.Class.active.is_(True), m.Class.listed.is_(True))
    slots = list((await s.execute(select(m.ClassSchedule).where(m.ClassSchedule.class_id.in_(running)))).scalars())
    changes = list((await s.execute(select(m.ScheduleChange).where(m.ScheduleChange.class_id.in_(running)))).scalars())
    made = 0
    for o in occ.expand(slots, changes, today, today + timedelta(days=1)):  # tomorrow: a lesson at 00:00 is announced tonight
        starts = occ.starts(o.date, o.start_min, tz)
        if o.status == "cancelled" or not starts - REMIND_BEFORE <= now < starts:
            continue
        made += await inbox.tell(s, tenant_id, o.class_id, "reminder", {"date": wire_date(o.date), "start_min": o.start_min, "place": o.place},
                                 now=now, key=f"reminder:{o.class_id}:{wire_date(o.date)}:{o.start_min}", expires_at=starts)
    return made


async def _browsers(s: AsyncSession, notices: list[m.Notice], now: datetime) -> dict[UUID, list[m.PushSubscription]]:
    """person -> the browsers whose sign-in still holds."""
    users = {n.user_id for n in notices if n.user_id}
    logins = {n.login_id for n in notices if n.login_id}
    out: dict[UUID, list[m.PushSubscription]] = {}
    staff = (await s.execute(
        select(m.PushSubscription).join(m.AuthSession, m.AuthSession.id == m.PushSubscription.session_id)
        .join(m.AppUser, m.AppUser.id == m.PushSubscription.user_id)
        .where(m.PushSubscription.user_id.in_(users), m.AuthSession.revoked_at.is_(None), m.AuthSession.expires_at > now,
               m.AppUser.status == "active"))).scalars()
    students = (await s.execute(
        select(m.PushSubscription).join(m.StudentLogin, m.StudentLogin.id == m.PushSubscription.login_id)
        .where(m.PushSubscription.login_id.in_(logins), m.StudentLogin.status == "active",
               m.StudentLogin.token_version == m.PushSubscription.login_version))).scalars()
    for sub in [*staff, *students]:
        out.setdefault(sub.user_id or sub.login_id, []).append(sub)
    return out


async def push(s: AsyncSession, client: httpx.AsyncClient, tz: str, now: datetime) -> int:
    rows = (await s.execute(
        select(m.Notice, m.Class.name).join(m.Class, m.Class.id == m.Notice.class_id)
        .where(m.Notice.push_status == "queued", or_(m.Notice.not_before.is_(None), m.Notice.not_before <= now))
        .order_by(m.Notice.expires_at).limit(BATCH).with_for_update(of=m.Notice, skip_locked=True))).all()
    if not rows:
        return 0
    on = webpush.public_key() is not None
    browsers = await _browsers(s, [n for n, _ in rows], now) if on else {}
    sends: list[tuple[m.Notice, m.PushSubscription, bytes, int]] = []
    for n, class_name in rows:
        subs = browsers.get(n.user_id or n.login_id, [])
        if not subs or n.expires_at <= now or n.read_at is not None:
            n.push_status = "skipped"
            continue
        title, body = inbox.words(n.kind, n.data, class_name, tz, now)
        who = "login_id" if n.login_id else "user_id"
        plain = json.dumps({"title": title, "body": body[:600], "url": "/app" + inbox.link_of(who, n.class_id), "tag": str(n.id)},
                           ensure_ascii=False).encode()
        sends += [(n, sub, plain, int((n.expires_at - now).total_seconds())) for sub in subs]
    limit = asyncio.Semaphore(20)

    async def one(sub: m.PushSubscription, plain: bytes, ttl: int) -> int:
        async with limit:
            return await webpush.send(client, sub.endpoint, sub.p256dh, sub.auth, plain, ttl=ttl, now=now)

    codes = await asyncio.gather(*(one(sub, plain, ttl) for _, sub, plain, ttl in sends))
    got: dict[UUID, tuple[m.Notice, list[int]]] = {}
    gone: set[UUID] = set()
    for (n, sub, _, _), code in zip(sends, codes, strict=True):
        got.setdefault(n.id, (n, []))[1].append(code)
        if code in (-1, 404, 410):
            gone.add(sub.id)
    for n, answers in got.values():
        if any(200 <= c < 300 for c in answers):  # one browser reached is enough: the others must not be pushed twice
            n.push_status = "sent"
        elif all(c in (-1, 404, 410) for c in answers):
            n.push_status = "skipped"
        else:
            n.push_attempts += 1
            log.warning("push failed (status %s)", sorted(set(answers)))
            if n.push_attempts >= MAX_ATTEMPTS:
                n.push_status = "failed"
            else:
                n.not_before = now + BACKOFF * n.push_attempts
    if gone:
        await s.execute(delete(m.PushSubscription).where(m.PushSubscription.id.in_(gone)))
    return len(rows)


async def notices_once(now: datetime, *, client: httpx.AsyncClient | None = None) -> tuple[int, int]:
    """(reminders written, notices dealt with)."""
    own = client is None
    client = client or httpx.AsyncClient()
    reminded = pushed = 0
    try:
        async with system_session() as sys_s:
            tenants = await list_active_tenants(sys_s)
        for tid in tenants:
            try:
                async with tenant_session(tid) as s:  # written first, so a push that fails never loses the bell
                    tz = await tenant_tz(s, tid)
                    reminded += await remind(s, tid, tz, now)
                    await s.execute(delete(m.Notice).where(m.Notice.created_at < now - KEEP_FOR))
                async with tenant_session(tid) as s:
                    pushed += await push(s, client, tz, now)
            except Exception:
                log.exception("notices pass failed for a tenant")
        return reminded, pushed
    finally:
        if own:
            await client.aclose()
