"""The console's bell (WP72): a person's own notices and the browsers they asked to be pushed to. Everything here is the signed-in
person's own: no id of someone else is ever taken."""
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter

from cortex_leads.auth.perms import Perm
from cortex_leads.console.auth import Session, need
from cortex_leads.db.session import tenant_session
from cortex_leads.notify import inbox, webpush
from cortex_leads.notify.schemas import Browser, Read, Subscription

router = APIRouter()


@router.get("/notices")
async def notices(sess: Session = need(Perm.ACCOUNT_SELF)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        out = await inbox.listing(s, "user_id", sess.user_id, str(sess.tz), datetime.now(UTC))
    return out | {"push_key": webpush.public_key()}


@router.post("/notices/read")
async def read(body: Read, sess: Session = need(Perm.ACCOUNT_SELF)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        await inbox.mark_read(s, "user_id", sess.user_id, body.ids, datetime.now(UTC))
    return {"ok": True}


@router.put("/push-subscription")
async def subscribe(body: Subscription, sess: Session = need(Perm.ACCOUNT_SELF)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        await inbox.subscribe(s, sess.caller.tenant_id, "user_id", sess.user_id, endpoint=body.endpoint, p256dh=body.p256dh, auth=body.auth,
                              session_id=sess.session_id)
    return {"ok": True}


@router.post("/push-subscription/remove")
async def unsubscribe(body: Browser, sess: Session = need(Perm.ACCOUNT_SELF)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        await inbox.unsubscribe(s, "user_id", sess.user_id, body.endpoint)
    return {"ok": True}
