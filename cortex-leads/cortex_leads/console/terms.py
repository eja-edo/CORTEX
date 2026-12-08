"""The business's agreement to the terms and the privacy policy (WP67, DESIGN 2026-12-07). The owner agrees for the business, to the version
the public pages show (`public.pages.POLICY_VERSION`), and confirms the centre has the consent of its students, or of their parents or
guardians: the centre decides what is recorded, Cortex handles it on its behalf. Raising POLICY_VERSION asks again.

Until the business has agreed, no Google account can be connected or signed in again (`ensure_agreed`): that is where students' data comes in."""
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from cortex_leads.auth.perms import Perm
from cortex_leads.console.auth import Session, need
from cortex_leads.console.trail import audit
from cortex_leads.core.timefmt import wire
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.public.pages import POLICY_VERSION

router = APIRouter()
NEEDED = HTTPException(409, {"code": "TERMS_NEEDED", "message": "Chủ trung tâm cần đồng ý Điều khoản và Chính sách quyền riêng tư trước khi kết nối Google"})


def state(t: m.Tenant, sess: Session) -> dict[str, Any]:
    """What the console is told at sign-in: the version in force, whether the business agreed to it, and whether this person must now."""
    agreed = t.terms_version == POLICY_VERSION
    return {"version": POLICY_VERSION, "agreed": agreed, "must_agree": not agreed and sess.can(Perm.SETTINGS_MANAGE),
            "agreed_at": wire(t.terms_accepted_at) if agreed and t.terms_accepted_at else None}


async def ensure_agreed(s: AsyncSession, tenant_id: UUID) -> None:
    t = await s.get(m.Tenant, tenant_id)
    if t is None or t.terms_version != POLICY_VERSION:
        raise NEEDED


class Agree(BaseModel):
    version: str  # the version the owner read: a page left open across a change does not agree to a text it never showed
    consent_confirmed: bool


@router.post("/terms/accept")
async def accept(body: Agree, sess: Session = need(Perm.SETTINGS_MANAGE)) -> dict[str, Any]:
    if body.version != POLICY_VERSION:
        raise HTTPException(409, {"code": "TERMS_CHANGED", "message": "Điều khoản vừa được cập nhật. Hãy tải lại trang và đọc bản mới"})
    if not body.consent_confirmed:
        raise HTTPException(422, {"code": "CONSENT_NOT_CONFIRMED", "message": "Hãy xác nhận trung tâm đã có đồng ý của học viên hoặc phụ huynh"})
    now = datetime.now(UTC)
    async with tenant_session(sess.caller.tenant_id) as s:
        t = await s.get(m.Tenant, sess.caller.tenant_id)
        if t.terms_version != POLICY_VERSION:  # agreeing twice is one agreement, and one line in the log
            t.terms_version, t.terms_accepted_at, t.terms_accepted_by = POLICY_VERSION, now, sess.actor
            await audit(sess, s, "config", "terms.accepted",
                        f"Đồng ý Điều khoản và Chính sách quyền riêng tư bản {POLICY_VERSION}; xác nhận trung tâm đã có đồng ý của học viên hoặc phụ huynh",
                        obj=("tenant", str(t.id), t.name))
        return state(t, sess)
