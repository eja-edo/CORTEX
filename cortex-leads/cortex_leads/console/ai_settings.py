"""Cài đặt AI of a page (0065): the lesson page and the assignment page each show the skills they use, and the owner changes a skill's
instructions and its few numbers right there, instead of in one list of every skill. The change is the business's own, laid over the
shipped skill when it is loaded (`skills.tuning`), and it changes the AI for every class at once, so only the owner makes it
(`skills.manage`). Every change and every "back to the shipped text" is a config line in the trail with what it was before."""
from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from cortex_leads.auth.perms import Perm
from cortex_leads.console.auth import Session, need
from cortex_leads.console.skills import trigger_text
from cortex_leads.console.trail import audit
from cortex_leads.core.ids import uuid7
from cortex_leads.core.timefmt import wire
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.skills.forms import PREFIX
from cortex_leads.skills.tuning import (
    KIND_SKILL,
    PAGES,
    PARAMS,
    SHIPPED_KINDS,
    check,
    check_kinds,
    cleared,
    kinds_of,
    models,
    params_of,
)

router = APIRouter()
Page = Literal["lessons", "assignments"]
TITLES = {"tom-tat-buoi-hoc": "Tóm tắt buổi học", "nhan-xet-hoc-sinh": "Nhận xét riêng từng học sinh", "cau-hoi-trong-video": "Câu hỏi trong video",
          "cham-bai": "Chấm bài", "soan-bai-tap": "Soạn bài tập"}
# Not tuned here: a spoken answer is graded by what the teacher wrote on that question (its answer and how to grade it), not by one
# business-wide prompt; the skill only frames that per-question text, and the place to change it is the question itself.
NOT_HERE = {"cham-ghi-am"}
ORDER = list(TITLES)
STATUS = {"live": "Đang chạy", "shadow": "Đang chạy thử", "draft": "Chưa bật", "retired": "Đã tắt"}


async def _skills(s: AsyncSession, page: str) -> tuple[m.Sandbox | None, list[m.SkillVersion]]:
    """The page's skills, one row each: the one that runs, else the one on trial, else the newest."""
    sb = (await s.execute(select(m.Sandbox).where(m.Sandbox.purpose == PAGES[page]).order_by(m.Sandbox.created_at).limit(1))).scalar_one_or_none()
    if sb is None:
        return None, []
    rows = (await s.execute(select(m.SkillVersion).where(m.SkillVersion.sandbox_id == sb.id, m.SkillVersion.deleted_at.is_(None))
                            .order_by(m.SkillVersion.name, m.SkillVersion.version.desc()))).scalars().all()
    best: dict[str, m.SkillVersion] = {}
    rank = {"live": 0, "shadow": 1}
    for r in rows:
        if r.name.startswith(PREFIX) or r.name in NOT_HERE:
            continue
        cur = best.get(r.name)
        if cur is None or rank.get(r.status, 2) < rank.get(cur.status, 2):
            best[r.name] = r
    return sb, sorted(best.values(), key=lambda r: (ORDER.index(r.name) if r.name in ORDER else len(ORDER), r.name))


async def _tuning(s: AsyncSession, sb: m.Sandbox, name: str) -> m.SkillTuning | None:
    return (await s.execute(select(m.SkillTuning).where(m.SkillTuning.sandbox_id == sb.id, m.SkillTuning.skill_name == name))).scalar_one_or_none()


def _item(r: m.SkillVersion, t: m.SkillTuning | None) -> dict[str, Any]:
    shipped = params_of(r.name, r.manifest.get("limits") or {})
    mine = t.limits if t else {}
    default, others = models()
    return {"name": r.name, "title": TITLES.get(r.name, r.name), "description": r.manifest.get("description", ""), "trigger": trigger_text(r.manifest),
            "status": r.status, "status_label": STATUS.get(r.status, r.status), "version": r.version,
            "shipped_body": r.body, "body": t.body if t and t.body is not None else r.body, "body_changed": bool(t and t.body is not None),
            "params": [{"key": k, "label": PARAMS[k].label, "unit": PARAMS[k].unit, "min": PARAMS[k].lo, "max": PARAMS[k].hi, "step": PARAMS[k].step,
                        "hint": PARAMS[k].hint, "shipped": v, "value": mine.get(k, v)} for k, v in shipped.items()],
            # the model: the default unless the owner picked one of the cleared others; a pick taken off the list shows as the default
            "model": {"value": cleared(t.model if t else None), "default": default, "choices": others,
                      "dropped": t.model if t and t.model and cleared(t.model) is None else None},
            "changed": t is not None, "changed_by": t.updated_by if t else None, "changed_at": wire(t.updated_at) if t else None,
            # the shipped text moved on after the business wrote its own: worth a look, never applied over theirs
            "shipped_newer": bool(t and t.body is not None and t.based_on_version < r.version),
            # «Câu hỏi trong video» only: the kinds of question it may draft, and the ones it puts first
            **({"kinds": {**kinds_of(t.choices if t else None), "shipped": SHIPPED_KINDS}} if r.name == KIND_SKILL else {})}


@router.get("/ai-settings/{page}")
async def page_settings(page: Page, sess: Session = need(Perm.SKILLS_MANAGE)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        sb, rows = await _skills(s, page)
        tuned = {t.skill_name: t for t in (await s.execute(select(m.SkillTuning).where(m.SkillTuning.sandbox_id == sb.id))).scalars()} if sb else {}
        return {"page": page, "items": [_item(r, tuned.get(r.name)) for r in rows]}


class TuningIn(BaseModel):
    body: str | None = Field(default=None, max_length=40_000)  # None: keep the shipped instructions
    limits: dict[str, int] = Field(default_factory=dict, max_length=10)
    model: str | None = Field(default=None, max_length=120)  # None: the default model
    kinds: list[str] | None = Field(default=None, max_length=20)  # «Câu hỏi trong video» only; None: keep what is set
    prefer: list[str] | None = Field(default=None, max_length=20)


async def _row(s: AsyncSession, page: str, name: str) -> tuple[m.Sandbox, m.SkillVersion]:
    sb, rows = await _skills(s, page)
    r = next((x for x in rows if x.name == name), None)
    if sb is None or r is None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Trang này không dùng kỹ năng đó"})
    return sb, r


def _was(t: m.SkillTuning | None) -> dict[str, Any]:
    return {"body": t.body, "limits": dict(t.limits), "model": t.model, "choices": dict(t.choices)} if t else {"body": None, "limits": {}, "model": None, "choices": {}}


@router.put("/ai-settings/{page}/{name}")
async def tune(page: Page, name: str, body: TuningIn, sess: Session = need(Perm.SKILLS_MANAGE)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        sb, r = await _row(s, page, name)
        shipped = r.manifest.get("limits") or {}
        errs = check(name, shipped, body.body, body.limits, body.model)
        if body.kinds is not None or body.prefer is not None:
            errs += ["Kỹ năng này không chọn dạng câu hỏi."] if name != KIND_SKILL else check_kinds(body.kinds or [], body.prefer or [])
        if errs:
            raise HTTPException(422, {"code": "BAD_TUNING", "message": " ".join(errs), "errors": errs})
        text = body.body.strip() if body.body is not None else None
        if text is not None and text == r.body.strip():
            text = None  # the shipped text, unchanged: nothing of the business's own to keep
        base = params_of(name, shipped)
        limits = {k: v for k, v in body.limits.items() if v != base.get(k)}
        model = body.model
        t = await _tuning(s, sb, name)
        before = _was(t)
        choices = before["choices"]
        if body.kinds is not None:
            picked = kinds_of({"kinds": body.kinds, "prefer": body.prefer or []})
            choices = {} if picked == SHIPPED_KINDS else picked  # the shipped pick: nothing of the business's own to keep
        if text is None and not limits and model is None and not choices:
            if t is not None:
                await s.delete(t)
        elif t is None:
            t = m.SkillTuning(id=uuid7(), tenant_id=sess.caller.tenant_id, sandbox_id=sb.id, skill_name=name, body=text, limits=limits, model=model,
                              choices=choices, based_on_version=r.version, updated_by=sess.actor)
            s.add(t)
        else:
            if text != t.body:
                t.based_on_version = r.version
            t.body, t.limits, t.model, t.choices, t.updated_by = text, limits, model, choices, sess.actor
            t.updated_at = func.now()
        await s.flush()
        after = {"body": text, "limits": limits, "model": model, "choices": choices}
        if before != after:
            what = [*(["hướng dẫn cho AI"] if before["body"] != text else []), *([f"model {model or 'mặc định'}"] if before["model"] != model else []),
                    *(["dạng câu hỏi"] if before["choices"] != choices else []),
                    *(PARAMS[k].label.lower() for k in sorted(set(before["limits"]) | set(limits)) if before["limits"].get(k) != limits.get(k))]
            await audit(sess, s, "config", "skill.tuned", f"Chỉnh kỹ năng {TITLES.get(name, name)}: {', '.join(what)}", obj=("skill", str(r.id), name),
                        metadata={"page": page, "version": r.version, "before": before, "after": after})
        t = await _tuning(s, sb, name)
        return _item(r, t)


@router.delete("/ai-settings/{page}/{name}")
async def back_to_shipped(page: Page, name: str, sess: Session = need(Perm.SKILLS_MANAGE)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        sb, r = await _row(s, page, name)
        t = await _tuning(s, sb, name)
        if t is not None:
            before = _was(t)
            await s.delete(t)
            await s.flush()
            await audit(sess, s, "config", "skill.tuned", f"Đưa kỹ năng {TITLES.get(name, name)} về bản gốc", obj=("skill", str(r.id), name),
                        metadata={"page": page, "version": r.version, "before": before, "after": {"body": None, "limits": {}, "model": None, "choices": {}}})
        return _item(r, None)

