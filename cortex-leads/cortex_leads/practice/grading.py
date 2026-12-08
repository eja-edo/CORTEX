"""Grading open and spoken answers given in practice (WP69), in the worker, never in the student page (S5). The same grader as the questions
inside a recording (`lessons.voice.grade_spec`, WP61g): the speech model writes out what was said, names are masked, the grade is final and
says it is the AI's; at or above the pass mark the answer passes. A try the AI could not grade is given back. Uses the class's lesson
sandbox and its live `lesson.voice` skill: no new skill, no new budget."""
import logging
import tempfile
from datetime import datetime
from pathlib import Path
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import undefer

from cortex_leads.connectors.speech import Transcriber
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.lessons.notes import roster
from cortex_leads.lessons.questions import Spec, pass_mark, words_of
from cortex_leads.lessons.voice import EVENT, GIVE_BACK, PER_PASS, count, grade_spec
from cortex_leads.llm.ask import AskFailed
from cortex_leads.llm.gateway import LLMGateway
from cortex_leads.sandbox.policy import check_budget
from cortex_leads.skills.registry import LoadedSkill, live_skills_for
from cortex_leads.work import queue

log = logging.getLogger(__name__)


async def practice_pass(tid: UUID, sandbox: m.Sandbox, gateway: LLMGateway, now: datetime, transcriber: Transcriber) -> int:
    async with tenant_session(tid) as s:
        skills = await live_skills_for(s, sandbox.id, EVENT)
        if not skills:
            return 0
        ids = [a.id for a in await queue.claim(s, m.PracticeAnswer, [m.PracticeAnswer.sandbox_id == sandbox.id], now, limit=PER_PASS)]
    made = 0
    for aid in ids:
        try:
            code = await _one(tid, sandbox.id, aid, skills[0], gateway, now, transcriber)
        except Exception:
            log.exception("practice answer %s failed", aid)
            code = "ERROR"
        if code is None:
            made += 1
        elif code != "WAIT":
            async with tenant_session(tid) as s:
                if (row := await queue.mine(s, m.PracticeAnswer, aid, now)) is not None:
                    queue.fail(row, code, now, max_attempts=1 if code in GIVE_BACK else queue.MAX_ATTEMPTS)
                    if row.status == "failed":  # not graded: this try does not count, the student answers again
                        row.tries, row.correct = max(row.tries - 1, 0), None
    return made


async def _one(tid: UUID, sandbox_id: UUID, aid: UUID, skill: LoadedSkill, gateway: LLMGateway, now: datetime, transcriber: Transcriber) -> str | None:
    async with tenant_session(tid) as s:
        a = (await s.execute(select(m.PracticeAnswer).where(m.PracticeAnswer.id == aid).options(undefer(m.PracticeAnswer.audio)))).scalar_one()
        spec, heard, audio = Spec.model_validate(a.spec), a.transcript, a.audio
    if heard is None:  # the slow part, outside any transaction
        if audio is None:
            return "NO_AUDIO"
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "voice.m4a"
            path.write_bytes(audio)
            heard = (await transcriber.transcribe(path, language=None if spec.voice_lang == "auto" else spec.voice_lang)).strip()
        async with tenant_session(tid) as s:
            if (row := await queue.mine(s, m.PracticeAnswer, aid, now)) is None:
                return "WAIT"
            row.transcript = heard
    if not words_of(heard):
        return "NO_SPEECH"
    async with tenant_session(tid) as s:
        a = await queue.mine(s, m.PracticeAnswer, aid, now)
        if a is None:
            return "WAIT"
        sb = await s.get(m.Sandbox, sandbox_id)
        if await check_budget(s, sb, "tokens", now) or await check_budget(s, sb, "runs", now):
            queue.release(a)
            return "WAIT"
        names, _ = await roster(s, a.class_id)
        try:
            a.proposal = await grade_spec(s, sb, skill, spec, heard, names, [], gateway, now)
        except AskFailed as e:
            return e.code
        passed = a.proposal["score"] >= pass_mark(spec)
        a.final = {"score": a.proposal["score"], "points": spec.points, "feedback": a.proposal["feedback"], "passed": passed, "pass_at": pass_mark(spec)}
        count(a, passed, a.proposal)
        a.status, a.error, a.finished_at = "done", None, now
    return None
