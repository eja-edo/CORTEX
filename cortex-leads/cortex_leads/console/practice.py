"""Ôn tập lại (WP69, docs/PHIEU-ontap.md), the teacher's side: question sets of the business, their questions, tying a set to a lesson day,
saving a question from a recording into a set, and how often each question is answered right.

A set is the business's, like an assignment template: anyone who reads lessons sees every set; whoever may let lessons out writes one. A set
in use in a class outside the person's own is edited only with `templates.manage`; anyone else makes their own copy (the answer says so).
Tying a set to a day and saving a question from a recording point at a class, so they are `need_class`. What other classes a set is used in
is shown to a teacher only as a number: the names stay with whoever runs those classes."""
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from cortex_leads.auth.perms import Perm
from cortex_leads.console.auth import Session, need
from cortex_leads.console.scope import my_classes, need_class
from cortex_leads.console.trail import audit
from cortex_leads.core.ids import uuid7
from cortex_leads.core.timefmt import wire
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.lessons import questions as qs

router = APIRouter()
NAME_MAX = 120


class SetIn(BaseModel):
    name: str = Field(min_length=1, max_length=NAME_MAX)
    topic: str | None = Field(default=None, max_length=200)


class SetEdit(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=NAME_MAX)
    topic: str | None = Field(default=None, max_length=200)
    archived: bool | None = None


class SpecIn(BaseModel):
    spec: dict[str, Any]


class CopyIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=NAME_MAX)


class Attach(BaseModel):
    set_id: UUID


def _spec(raw: dict[str, Any]) -> qs.Spec:
    try:
        return qs.Spec.model_validate(raw)
    except ValueError as e:  # pydantic's ValidationError is one; its first message is ours, in Vietnamese
        errs = e.errors() if hasattr(e, "errors") else []
        ours = next((x["msg"].removeprefix("Value error, ") for x in errs if x["type"] == "value_error"), "Câu hỏi chưa đủ hoặc quá dài")
        raise HTTPException(422, {"code": "BAD_QUESTION", "message": ours[:1].upper() + ours[1:]}) from None


async def _set(s: Any, set_id: UUID, *, lock: bool = False) -> m.QuestionSet:
    row = await s.get(m.QuestionSet, set_id, with_for_update=lock)
    if row is None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có bộ câu này"})
    return row


async def _classes_of(s: Any, set_id: UUID) -> set[UUID]:
    return set((await s.execute(select(m.SessionQuestionSet.class_id).where(m.SessionQuestionSet.set_id == set_id))).scalars())


async def _may_edit(s: Any, sess: Session, set_id: UUID) -> None:
    """Refused when the set is in use in a class outside this person's own and they may not change the business's shared material."""
    if sess.can(Perm.TEMPLATES_MANAGE):
        return
    mine = await my_classes(s, sess)
    if mine is not None and not (await _classes_of(s, set_id)) <= mine:
        raise HTTPException(403, {"code": "SHARED", "message": "Bộ câu này đang dùng ở lớp khác. Hãy tạo bản riêng để sửa"})


def _rate(right: int, asked: int) -> dict[str, Any]:
    return {"asked": asked, "right": right, "pct": round(100 * right / asked) if asked else None}


async def _rates(s: Any, ids: list[UUID], class_id: UUID | None = None) -> dict[UUID, dict[str, Any]]:
    """How often each practice question was answered right the first time, in this class or in all."""
    if not ids:
        return {}
    q = select(m.PracticeAnswer.practice_question_id, func.count(), func.count().filter(m.PracticeAnswer.first_correct.is_(True))).where(
        m.PracticeAnswer.practice_question_id.in_(ids), m.PracticeAnswer.first_correct.is_not(None))
    if class_id is not None:
        q = q.where(m.PracticeAnswer.class_id == class_id)
    return {qid: _rate(right, asked) for qid, asked, right in (await s.execute(q.group_by(m.PracticeAnswer.practice_question_id))).all()}


def _question(q: m.PracticeQuestion, rate: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"id": str(q.id), "spec": qs.Spec.model_validate(q.spec).model_dump(mode="json"), "origin": q.origin, "version": q.version,
            "rate": rate or _rate(0, 0)}


async def _counts(s: Any, set_ids: list[UUID]) -> dict[UUID, int]:
    if not set_ids:
        return {}
    return dict((await s.execute(select(m.PracticeQuestion.set_id, func.count()).where(m.PracticeQuestion.set_id.in_(set_ids), m.PracticeQuestion.archived_at.is_(None))
                                 .group_by(m.PracticeQuestion.set_id))).all())


def _set_row(x: m.QuestionSet, count: int, classes: int) -> dict[str, Any]:
    return {"id": str(x.id), "name": x.name, "topic": x.topic, "questions": count, "classes": classes, "created_by": x.created_by,
            "created_at": wire(x.created_at), "archived": x.archived_at is not None}


# --- the library of sets -----------------------------------------------------------------------------------------------------------------
@router.get("/question-sets")
async def list_sets(q: str | None = None, archived: bool = False, sess: Session = need(Perm.LESSONS_READ)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        stmt = select(m.QuestionSet).where(m.QuestionSet.archived_at.is_not(None) if archived else m.QuestionSet.archived_at.is_(None))
        if q and q.strip():
            like = f"%{q.strip()}%"
            stmt = stmt.where(m.QuestionSet.name.ilike(like) | m.QuestionSet.topic.ilike(like))
        sets = list((await s.execute(stmt.order_by(m.QuestionSet.name).limit(200))).scalars())
        counts = await _counts(s, [x.id for x in sets])
        used = dict((await s.execute(select(m.SessionQuestionSet.set_id, func.count(func.distinct(m.SessionQuestionSet.class_id))).where(
            m.SessionQuestionSet.set_id.in_([x.id for x in sets])).group_by(m.SessionQuestionSet.set_id))).all()) if sets else {}
    return {"sets": [_set_row(x, counts.get(x.id, 0), used.get(x.id, 0)) for x in sets]}


@router.post("/question-sets", status_code=201)
async def create_set(body: SetIn, sess: Session = need(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        x = m.QuestionSet(id=uuid7(), tenant_id=sess.caller.tenant_id, name=body.name.strip(), topic=(body.topic or "").strip() or None, created_by=sess.actor)
        s.add(x)
        await audit(sess, s, "config", "question_set.created", f"Tạo bộ câu {x.name}", obj=("question_set", str(x.id), x.name))
        await s.flush()
        return _set_row(x, 0, 0)


@router.get("/question-sets/{set_id}")
async def get_set(set_id: UUID, sess: Session = need(Perm.LESSONS_READ)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        x = await _set(s, set_id)
        questions = list((await s.execute(select(m.PracticeQuestion).where(m.PracticeQuestion.set_id == set_id, m.PracticeQuestion.archived_at.is_(None))
                                          .order_by(m.PracticeQuestion.position, m.PracticeQuestion.created_at))).scalars())
        rates = await _rates(s, [q.id for q in questions])
        mine = await my_classes(s, sess)
        rows = (await s.execute(select(m.SessionQuestionSet.class_id, m.Class.name, m.ClassSession.id, m.ClassSession.title).join(
            m.Class, m.Class.id == m.SessionQuestionSet.class_id).join(m.ClassSession, m.ClassSession.id == m.SessionQuestionSet.session_id).where(
            m.SessionQuestionSet.set_id == set_id).order_by(m.Class.name, m.ClassSession.held_on))).all()
        try:
            await _may_edit(s, sess, set_id)
            editable = True
        except HTTPException:
            editable = False
    shown = [r for r in rows if mine is None or r[0] in mine]
    return {**_set_row(x, len(questions), len({r[0] for r in rows})), "editable": editable,
            "questions": [_question(q, rates.get(q.id)) for q in questions],
            "used_in": [{"class": {"id": str(cid), "name": cname}, "session": {"id": str(sid), "title": title}} for cid, cname, sid, title in shown],
            "other_classes": len({r[0] for r in rows} - {r[0] for r in shown})}


@router.patch("/question-sets/{set_id}")
async def edit_set(set_id: UUID, body: SetEdit, sess: Session = need(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        x = await _set(s, set_id, lock=True)
        await _may_edit(s, sess, set_id)
        if body.name is not None:
            x.name = body.name.strip()
        if "topic" in body.model_fields_set:
            x.topic = (body.topic or "").strip() or None
        if body.archived is not None:
            x.archived_at = datetime.now(UTC) if body.archived else None
        await audit(sess, s, "config", "question_set.changed", f"Sửa bộ câu {x.name}", obj=("question_set", str(x.id), x.name),
                    metadata={"fields": sorted(body.model_fields_set)})
        return _set_row(x, (await _counts(s, [x.id])).get(x.id, 0), len(await _classes_of(s, x.id)))


@router.post("/question-sets/{set_id}/copy", status_code=201)
async def copy_set(set_id: UUID, body: CopyIn, sess: Session = need(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    """A copy of the set and its questions, the person's own to change: what to do with a shared set they may not edit."""
    async with tenant_session(sess.caller.tenant_id) as s:
        src = await _set(s, set_id)
        x = m.QuestionSet(id=uuid7(), tenant_id=sess.caller.tenant_id, name=(body.name or f"{src.name} (bản riêng)").strip()[:NAME_MAX], topic=src.topic, created_by=sess.actor)
        s.add(x)
        await s.flush()
        n = 0
        for q in (await s.execute(select(m.PracticeQuestion).where(m.PracticeQuestion.set_id == set_id, m.PracticeQuestion.archived_at.is_(None))
                                  .order_by(m.PracticeQuestion.position, m.PracticeQuestion.created_at))).scalars():
            s.add(m.PracticeQuestion(id=uuid7(), tenant_id=x.tenant_id, set_id=x.id, spec=q.spec, origin=q.origin, from_question_id=q.from_question_id,
                                     position=n, created_by=sess.actor))
            n += 1
        await audit(sess, s, "config", "question_set.copied", f"Chép bộ câu {src.name} thành {x.name}", obj=("question_set", str(x.id), x.name))
        return _set_row(x, n, 0)


# --- questions of a set ------------------------------------------------------------------------------------------------------------------
@router.post("/question-sets/{set_id}/questions", status_code=201)
async def add_question(set_id: UUID, body: SpecIn, sess: Session = need(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    spec = _spec(body.spec)
    async with tenant_session(sess.caller.tenant_id) as s:
        x = await _set(s, set_id, lock=True)
        await _may_edit(s, sess, set_id)
        last = (await s.execute(select(func.max(m.PracticeQuestion.position)).where(m.PracticeQuestion.set_id == set_id))).scalar_one()
        q = m.PracticeQuestion(id=uuid7(), tenant_id=x.tenant_id, set_id=x.id, spec=spec.model_dump(mode="json"), origin="teacher",
                               position=(last or 0) + 1, created_by=sess.actor)
        s.add(q)
        await audit(sess, s, "config", "practice_question.added", f"Thêm câu vào bộ {x.name}", obj=("question_set", str(x.id), x.name))
        await s.flush()
        return _question(q)


async def _pq(s: Any, pq_id: UUID) -> m.PracticeQuestion:
    q = await s.get(m.PracticeQuestion, pq_id, with_for_update=True)
    if q is None or q.archived_at is not None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có câu hỏi này"})
    return q


@router.put("/practice-questions/{pq_id}")
async def edit_question(pq_id: UUID, body: SpecIn, sess: Session = need(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    """A new version of the question: rounds made from now on ask it; answers given before keep the version they were asked."""
    spec = _spec(body.spec)
    async with tenant_session(sess.caller.tenant_id) as s:
        q = await _pq(s, pq_id)
        await _may_edit(s, sess, q.set_id)
        q.spec, q.version, q.updated_at = spec.model_dump(mode="json"), q.version + 1, datetime.now(UTC)
        await audit(sess, s, "config", "practice_question.changed", "Sửa câu luyện tập", obj=("practice_question", str(q.id), None))
        return _question(q, (await _rates(s, [q.id])).get(q.id))


@router.delete("/practice-questions/{pq_id}")
async def drop_question(pq_id: UUID, sess: Session = need(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    """Archived, not deleted: answers already given still point at it."""
    async with tenant_session(sess.caller.tenant_id) as s:
        q = await _pq(s, pq_id)
        await _may_edit(s, sess, q.set_id)
        q.archived_at = datetime.now(UTC)
        await audit(sess, s, "config", "practice_question.removed", "Bỏ câu luyện tập", obj=("practice_question", str(q.id), None))
        return {"ok": True}


# --- a lesson day's practice -------------------------------------------------------------------------------------------------------------
async def _day(s: Any, session_id: UUID) -> m.ClassSession:
    d = await s.get(m.ClassSession, session_id)
    if d is None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có buổi học này"})
    return d


@router.get("/sessions/{session_id}/practice")
async def day_practice(session_id: UUID, sess: Session = need_class(Perm.LESSONS_READ)) -> dict[str, Any]:
    """The sets tied to the day with their questions and how this class answers them, the questions from its recordings that count too,
    and sets used for days of the same name in other classes (to tie here in one click)."""
    async with tenant_session(sess.caller.tenant_id) as s:
        d = await _day(s, session_id)
        tied = list((await s.execute(select(m.QuestionSet).join(m.SessionQuestionSet, m.SessionQuestionSet.set_id == m.QuestionSet.id).where(
            m.SessionQuestionSet.session_id == session_id).order_by(m.SessionQuestionSet.added_at))).scalars())
        questions = list((await s.execute(select(m.PracticeQuestion).where(m.PracticeQuestion.set_id.in_([x.id for x in tied]), m.PracticeQuestion.archived_at.is_(None))
                                          .order_by(m.PracticeQuestion.position, m.PracticeQuestion.created_at))).scalars()) if tied else []
        rates = await _rates(s, [q.id for q in questions], d.class_id)
        video = (await s.execute(select(func.count()).select_from(m.LessonQuestion).join(m.Lesson, m.Lesson.id == m.LessonQuestion.lesson_id).join(
            m.LessonQuiz, m.LessonQuiz.lesson_id == m.LessonQuestion.lesson_id).where(m.Lesson.session_id == session_id, m.LessonQuiz.published_at.is_not(None),
                                                                                       m.LessonQuestion.status == "approved"))).scalar_one()
        same = func.lower(func.trim(m.ClassSession.title)) == d.title.strip().lower()
        suggested = list((await s.execute(select(m.QuestionSet).join(m.SessionQuestionSet, m.SessionQuestionSet.set_id == m.QuestionSet.id).join(
            m.ClassSession, m.ClassSession.id == m.SessionQuestionSet.session_id).where(same, m.SessionQuestionSet.session_id != session_id,
                                                                                        m.QuestionSet.archived_at.is_(None)).distinct())).scalars())
        suggested = [x for x in suggested if x.id not in {t.id for t in tied}]
        counts = await _counts(s, [x.id for x in suggested])
        editable = {}
        for x in tied:
            try:
                await _may_edit(s, sess, x.id)
                editable[x.id] = True
            except HTTPException:
                editable[x.id] = False
    by_set: dict[UUID, list[m.PracticeQuestion]] = {}
    for q in questions:
        by_set.setdefault(q.set_id, []).append(q)
    return {"session": {"id": str(d.id), "title": d.title}, "video_questions": video,
            "sets": [{**_set_row(x, len(by_set.get(x.id, [])), 0), "editable": editable[x.id], "questions": [_question(q, rates.get(q.id)) for q in by_set.get(x.id, [])]}
                     for x in tied],
            "suggested": [_set_row(x, counts.get(x.id, 0), 0) for x in suggested]}


@router.post("/sessions/{session_id}/practice/sets", status_code=201)
async def tie_set(session_id: UUID, body: Attach, sess: Session = need_class(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        d = await _day(s, session_id)
        x = await _set(s, body.set_id)
        if x.archived_at is not None:
            raise HTTPException(409, {"code": "ARCHIVED", "message": "Bộ câu này đã lưu trữ"})
        if (await s.execute(select(m.SessionQuestionSet.id).where(m.SessionQuestionSet.session_id == session_id, m.SessionQuestionSet.set_id == x.id))).first() is None:
            s.add(m.SessionQuestionSet(id=uuid7(), tenant_id=d.tenant_id, class_id=d.class_id, session_id=d.id, set_id=x.id, added_by=sess.actor))
            await audit(sess, s, "config", "question_set.tied", f"Gắn bộ câu {x.name} vào buổi {d.title}", obj=("class_session", str(d.id), d.title))
        return {"ok": True}


@router.delete("/sessions/{session_id}/practice/sets/{set_id}")
async def untie_set(session_id: UUID, set_id: UUID, sess: Session = need_class(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    """The set leaves the day; its questions and the answers already given stay."""
    async with tenant_session(sess.caller.tenant_id) as s:
        d = await _day(s, session_id)
        row = (await s.execute(select(m.SessionQuestionSet).where(m.SessionQuestionSet.session_id == session_id, m.SessionQuestionSet.set_id == set_id))).scalar_one_or_none()
        if row is None:
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Bộ câu này không gắn với buổi"})
        await s.delete(row)
        await audit(sess, s, "config", "question_set.untied", f"Gỡ bộ câu khỏi buổi {d.title}", obj=("class_session", str(d.id), d.title))
        return {"ok": True}


@router.post("/lesson-questions/{question_id}/to-set", status_code=201)
async def save_to_set(question_id: UUID, body: Attach, sess: Session = need_class(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    """A question from a recording copied into a set, so other classes can practise it. Its lead-in and way back belong to the recording:
    they are left behind."""
    async with tenant_session(sess.caller.tenant_id) as s:
        src = await s.get(m.LessonQuestion, question_id)
        if src is None or src.status == "rejected":
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có câu hỏi này"})
        x = await _set(s, body.set_id, lock=True)
        await _may_edit(s, sess, x.id)
        spec = qs.Spec.model_validate(src.spec).model_dump(mode="json") | {"lead": "", "follow": ""}
        last = (await s.execute(select(func.max(m.PracticeQuestion.position)).where(m.PracticeQuestion.set_id == x.id))).scalar_one()
        q = m.PracticeQuestion(id=uuid7(), tenant_id=x.tenant_id, set_id=x.id, spec=spec, origin="video", from_question_id=src.id,
                               position=(last or 0) + 1, created_by=sess.actor)
        s.add(q)
        await audit(sess, s, "config", "practice_question.added", f"Lưu câu hỏi trong video vào bộ {x.name}", obj=("question_set", str(x.id), x.name))
        await s.flush()
        return _question(q)
