"""A student's practice round (WP69), against the database: which questions each lesson day of the class has, what the student answered
before, and today's round made once and kept for the day. The choosing itself is `practice.pick` (plain code).

A day's questions are those of the sets tied to it and the questions let out inside its recordings (S3: only what a teacher let out).
A round keeps the spec of each question as it was when the round was made: an edit after that is for the next round, and an answer
keeps the spec it was asked with."""
from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from cortex_leads.core.ids import uuid7
from cortex_leads.core.timefmt import local, tenant_tz
from cortex_leads.db import models as m
from cortex_leads.practice import pick as p

VIDEO_OUT = (m.LessonQuiz.published_at.is_not(None), m.LessonQuestion.status == "approved")


async def pool(s: Any, class_id: UUID) -> dict[UUID, list[tuple[str, UUID, dict[str, Any]]]]:
    """{lesson day: [(src, question id, spec)]} for the class: practice questions of its sets, then the questions inside its recordings."""
    out: dict[UUID, list[tuple[str, UUID, dict[str, Any]]]] = {}
    rows = await s.execute(select(m.SessionQuestionSet.session_id, m.PracticeQuestion).join(
        m.PracticeQuestion, m.PracticeQuestion.set_id == m.SessionQuestionSet.set_id).join(m.QuestionSet, m.QuestionSet.id == m.SessionQuestionSet.set_id).where(
        m.SessionQuestionSet.class_id == class_id, m.PracticeQuestion.archived_at.is_(None), m.QuestionSet.archived_at.is_(None))
        .order_by(m.PracticeQuestion.position, m.PracticeQuestion.created_at))
    for sid, q in rows.all():
        if all(x[1] != q.id for x in out.get(sid, [])):  # one question in two sets of the same day is still one question
            out.setdefault(sid, []).append(("set", q.id, q.spec))
    rows = await s.execute(select(m.Lesson.session_id, m.LessonQuestion).join(m.Lesson, m.Lesson.id == m.LessonQuestion.lesson_id).join(
        m.LessonQuiz, m.LessonQuiz.lesson_id == m.LessonQuestion.lesson_id).where(m.LessonQuestion.class_id == class_id, m.Lesson.session_id.is_not(None), *VIDEO_OUT)
        .order_by(m.LessonQuestion.at_s))
    for sid, q in rows.all():
        out.setdefault(sid, []).append(("video", q.id, q.spec))
    return out


async def history(s: Any, student_id: UUID, class_id: UUID, now: datetime, tz: str) -> tuple[dict[UUID, list[p.Event]], dict[tuple[str, str], list[p.Seen]]]:
    """Every first-time answer of the student in the class: by lesson day (for the error rates) and by question (for when it is due again).
    An open or spoken answer counts once the AI has graded it."""
    events: dict[UUID, list[p.Event]] = {}
    seen: dict[tuple[str, str], list[p.Seen]] = {}

    def add(sid: UUID, key: tuple[str, str], at: datetime, right: bool, weight: float) -> None:
        events.setdefault(sid, []).append(p.Event((now - at).total_seconds() / 86400, right, weight))
        seen.setdefault(key, []).append(p.Seen(local(at, tz).date(), right))

    rows = await s.execute(select(m.Lesson.session_id, m.LessonAnswer).join(m.LessonQuestion, m.LessonQuestion.id == m.LessonAnswer.question_id).join(
        m.Lesson, m.Lesson.id == m.LessonQuestion.lesson_id).where(m.LessonAnswer.student_id == student_id, m.LessonQuestion.class_id == class_id,
                                                                   m.Lesson.session_id.is_not(None), m.LessonAnswer.first_correct.is_not(None)))
    for sid, a in rows.all():
        add(sid, ("video", str(a.question_id)), a.answered_at, bool(a.first_correct), 1.0)
    rows = await s.execute(select(m.PracticeAnswer).where(m.PracticeAnswer.student_id == student_id, m.PracticeAnswer.class_id == class_id,
                                                          m.PracticeAnswer.first_correct.is_not(None)))
    for a in rows.scalars():
        key = ("set", str(a.practice_question_id)) if a.practice_question_id else ("video", str(a.lesson_question_id))
        add(a.session_id, key, a.answered_at, bool(a.first_correct), p.PRACTICE_WEIGHT)
    return events, seen


async def business_day(s: Any, tenant_id: UUID, now: datetime) -> tuple[date, str]:
    tz = await tenant_tz(s, tenant_id)
    return local(now, tz).date(), tz


async def today(s: Any, tenant_id: UUID, st: m.Student, now: datetime, *, make: bool = True) -> m.PracticeRound | None:
    """Today's round of this roster row, made on first asking. None when nothing is due (no row is kept for it, so a question let out later
    the same day still makes one)."""
    day, tz = await business_day(s, tenant_id, now)
    got = (await s.execute(select(m.PracticeRound).where(m.PracticeRound.student_id == st.id, m.PracticeRound.day == day))).scalar_one_or_none()
    if got is not None or not make:
        return got
    picks, _ = await plan(s, st, now, tz)
    if not picks:
        return None
    specs = {(src, str(qid)): spec for qs_ in (await pool(s, st.class_id)).values() for src, qid, spec in qs_}
    items = [{"n": n, "src": x.key[0], "id": x.key[1], "session_id": x.session_id, "spec": specs[x.key]} for n, x in enumerate(picks)]
    await s.execute(insert(m.PracticeRound).values(id=uuid7(), tenant_id=tenant_id, class_id=st.class_id, student_id=st.id, day=day, items=items,
                                                   budget_s=p.BUDGET_S).on_conflict_do_nothing())  # two pages opened at once: one round
    return (await s.execute(select(m.PracticeRound).where(m.PracticeRound.student_id == st.id, m.PracticeRound.day == day))).scalar_one()


async def plan(s: Any, st: m.Student, now: datetime, tz: str) -> tuple[list[p.Pick], dict[str, float]]:
    day = local(now, tz).date()
    questions = await pool(s, st.class_id)
    events, seen = await history(s, st.id, st.class_id, now, tz)
    days = [p.Day(str(sid), events.get(sid, []), [p.Item((src, str(qid)), str(spec.get("kind")), seen.get((src, str(qid)), [])) for src, qid, spec in qs_])
            for sid, qs_ in questions.items()]
    picks, rates = p.choose(days, day)
    return [p.Pick(x.session_id, x.key, x.kind) for x in picks], rates


async def rates_of(s: Any, st: m.Student, now: datetime, tz: str) -> dict[UUID, float]:
    """Each lesson day's error rate for this student, for showing which days need practice most."""
    events, _ = await history(s, st.id, st.class_id, now, tz)
    return {sid: p.error_rate(ev) for sid, ev in events.items()}
