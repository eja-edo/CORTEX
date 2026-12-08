"""Câu hỏi trong video bài giảng (WP61), the teacher's side: ask the AI to draft, edit, add by hand, approve, let the students have them, and see
what they answered. Reading needs `lessons.read`; everything else is `lessons.release`, like letting a recap out. The recording is never changed."""
from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import undefer

from cortex_leads.auth.perms import Perm
from cortex_leads.console.auth import Session
from cortex_leads.console.scope import need_class
from cortex_leads.console.trail import audit
from cortex_leads.core.ids import uuid7
from cortex_leads.core.timefmt import wire
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.lessons import questions as qs
from cortex_leads.lessons import viewing
from cortex_leads.lessons.quiz import EVENT
from cortex_leads.lessons.voice import EVENT as VOICE_EVENT
from cortex_leads.skills.registry import live_skills_for
from cortex_leads.skills.tuning import KIND_SKILL, kinds_of

router = APIRouter()
ERRORS = {"NO_TIMES": "Bộ chép lời đang dùng không cho biết mốc thời gian, nên chưa tìm được đoạn để cắt. Thầy cô vẫn thêm câu hỏi bằng tay được",
          "BAD_SHAPE": "AI trả lời sai khuôn", "LLM_ERROR": "Chưa gọi được AI", "SOURCE_UNAVAILABLE": "Không mở được bản ghi gốc",
          "NO_AUDIO": "Tệp không có âm thanh", "NOT_MEDIA": "Tệp này không phải video hay âm thanh đọc được"}
NO_NAME = "Học sinh (chưa có tên)"


def _question(q: m.LessonQuestion, answered: int = 0) -> dict[str, Any]:
    return {"id": str(q.id), "at": q.at_s, "cut_to": q.cut_to, "quote": q.quote, "spec": qs.Spec.model_validate(q.spec).model_dump(mode="json"), "asked_as": q.asked_as, "mode": q.mode, "origin": q.origin, "status": q.status, "answered": answered}


async def _lesson(s: Any, lesson_id: UUID) -> m.Lesson:
    lesson = await s.get(m.Lesson, lesson_id)
    if lesson is None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có buổi học này"})
    return lesson


async def _quiz(s: Any, lesson: m.Lesson) -> m.LessonQuiz:
    """The lesson's quiz row, locked; made when there is none."""
    await s.get(m.Lesson, lesson.id, with_for_update=True)  # two people at once make one row
    row = (await s.execute(select(m.LessonQuiz).where(m.LessonQuiz.lesson_id == lesson.id).with_for_update())).scalar_one_or_none()
    if row is None:
        row = m.LessonQuiz(id=uuid7(), tenant_id=lesson.tenant_id, lesson_id=lesson.id, class_id=lesson.class_id, sandbox_id=lesson.sandbox_id,
                           kinds=[], max_items=10, status="done", attempts=0)
        s.add(row)
        await s.flush()
    return row


@router.get("/lessons/{lesson_id}/quiz")
async def get_quiz(lesson_id: UUID, sess: Session = need_class(Perm.LESSONS_READ)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        lesson = await _lesson(s, lesson_id)
        quiz = (await s.execute(select(m.LessonQuiz).where(m.LessonQuiz.lesson_id == lesson_id))).scalar_one_or_none()
        rows = list((await s.execute(select(m.LessonQuestion).where(m.LessonQuestion.lesson_id == lesson_id, m.LessonQuestion.status != "rejected")
                                     .order_by(m.LessonQuestion.at_s, m.LessonQuestion.id))).scalars())
        answered = dict((await s.execute(select(m.LessonAnswer.question_id, func.count()).where(
            m.LessonAnswer.question_id.in_([q.id for q in rows])).group_by(m.LessonAnswer.question_id))).all())
        ai = bool(await live_skills_for(s, lesson.sandbox_id, EVENT))
        voice = bool(await live_skills_for(s, lesson.sandbox_id, VOICE_EVENT))
        setup = _setup(quiz, await s.get(m.Class, lesson.class_id) if lesson.class_id else None, await _kinds(s, lesson.sandbox_id))
    error = quiz.error if quiz and quiz.status == "failed" else None
    return {"ai_voice": voice, "ai": ai and lesson.status == "done", "status": quiz.status if quiz else "done", "drafted": quiz is not None and quiz.finished_at is not None,
            "has_times": bool(lesson.segments), "setup": setup, "error": (ERRORS.get(error) or "Lỗi khi soạn câu hỏi") if error else None,
            "published_at": wire(quiz.published_at) if quiz else None, "seen": quiz.seen if quiz else [], "items": [_question(q, answered.get(q.id, 0)) for q in rows]}


class Draft(BaseModel):
    max_items: int = Field(default=10, ge=1, le=30)
    mode: Literal["auto", "same", "similar"] = "auto"
    # Which kinds and which first is not asked here: it is the business's one choice in Cài đặt AI (`skills.tuning.kinds_of`).


async def _kinds(s: Any, sandbox_id: UUID) -> dict[str, list[str]]:
    """The kinds of question in force for the business (Cài đặt AI → Câu hỏi trong video), else the shipped ones."""
    t = (await s.execute(select(m.SkillTuning.choices).where(m.SkillTuning.sandbox_id == sandbox_id, m.SkillTuning.skill_name == KIND_SKILL))).scalar_one_or_none()
    return kinds_of(t)


def _setup(quiz: m.LessonQuiz | None, cls: m.Class | None, kinds: dict[str, list[str]]) -> dict[str, Any]:
    """What the drafting box shows: the kinds in force for the business; how many and how to ask again as this lesson was last drafted,
    else as this class last was."""
    got = {"mode": quiz.mode, "max_items": quiz.max_items} if quiz is not None and quiz.kinds else (cls.quiz_setup if cls else None) or {}
    return {**kinds, "mode": got.get("mode", "auto"), "max_items": got.get("max_items", 10)}


@router.post("/lessons/{lesson_id}/quiz", status_code=202)
async def draft_quiz(lesson_id: UUID, body: Draft, sess: Session = need_class(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    """Queues the drafting. Earlier AI drafts are replaced when it is done; what a teacher wrote or decided stays."""
    async with tenant_session(sess.caller.tenant_id) as s:
        lesson = await _lesson(s, lesson_id)
        if lesson.status != "done":
            raise HTTPException(409, {"code": "NOT_DONE", "message": "Buổi học này chưa tổng kết xong"})
        if not await live_skills_for(s, lesson.sandbox_id, EVENT):
            raise HTTPException(409, {"code": "NO_SKILL", "message": "Sandbox chưa bật kỹ năng Câu hỏi trong video"})
        quiz = await _quiz(s, lesson)
        if quiz.status in ("queued", "working"):
            raise HTTPException(409, {"code": "BUSY", "message": "AI đang soạn câu hỏi cho bài này"})
        picked = await _kinds(s, lesson.sandbox_id)  # kept on the row: what this drafting was asked for, even if the setting changes later
        quiz.kinds, quiz.prefer, quiz.max_items, quiz.mode = picked["kinds"], picked["prefer"], body.max_items, body.mode
        if (cls := await s.get(m.Class, lesson.class_id)) is not None:  # remembered for the class: the next lesson starts from it
            cls.quiz_setup = {"mode": quiz.mode, "max_items": quiz.max_items}
        quiz.status, quiz.attempts, quiz.error, quiz.claimed_at, quiz.finished_at = "queued", 0, None, None, None
        await audit(sess, s, "config", "lesson_quiz.drafted", f"Nhờ AI soạn câu hỏi trong video {lesson.name}", obj=("lesson", str(lesson.id), lesson.name),
                    metadata={"kinds": quiz.kinds, "prefer": quiz.prefer, "mode": quiz.mode})
    return {"status": "queued"}


class QuestionIn(BaseModel):
    at: float = Field(ge=0, le=86_400)
    cut_to: float | None = Field(default=None, ge=0, le=86_400)
    spec: dict[str, Any]


def _valid(body: QuestionIn) -> qs.Spec:
    if body.cut_to is not None and body.cut_to <= body.at:
        raise HTTPException(422, {"code": "BAD_CUT", "message": "Điểm hết cắt phải sau điểm bắt đầu"})
    try:
        return qs.Spec.model_validate(body.spec)
    except ValueError as e:  # pydantic's ValidationError is one; its first message is ours, in Vietnamese
        errs = e.errors() if hasattr(e, "errors") else []
        ours = next((x["msg"].removeprefix("Value error, ") for x in errs if x["type"] == "value_error"), "Câu hỏi chưa đủ hoặc quá dài")
        raise HTTPException(422, {"code": "BAD_QUESTION", "message": ours[:1].upper() + ours[1:]}) from None


async def _no_overlap(s: Any, lesson_id: UUID, at: float, cut_to: float | None, but: UUID | None = None) -> None:
    """A question inside another's left-out stretch would never be reached, and two stretches must not fight over where to go on."""
    end = cut_to if cut_to is not None else at
    rows = (await s.execute(select(m.LessonQuestion).where(m.LessonQuestion.lesson_id == lesson_id, m.LessonQuestion.status != "rejected"))).scalars()
    for q in rows:
        q_end = q.cut_to if q.cut_to is not None else q.at_s
        if q.id != but and (max(at, q.at_s) < min(end, q_end) or q.at_s < at < q_end or at < q.at_s < end):
            raise HTTPException(409, {"code": "OVERLAP", "message": "Đoạn này chồng lên một câu hỏi khác, hãy chỉnh lại mốc"})


@router.post("/lessons/{lesson_id}/quiz/questions", status_code=201)
async def add_question(lesson_id: UUID, body: QuestionIn, sess: Session = need_class(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    """A question a teacher writes: theirs, so approved as it is."""
    spec = _valid(body)
    async with tenant_session(sess.caller.tenant_id) as s:
        lesson = await _lesson(s, lesson_id)
        await _quiz(s, lesson)
        await _no_overlap(s, lesson_id, body.at, body.cut_to)
        q = m.LessonQuestion(id=uuid7(), tenant_id=lesson.tenant_id, lesson_id=lesson.id, class_id=lesson.class_id, at_s=body.at, cut_to=body.cut_to, quote="",
                             spec=spec.model_dump(mode="json"), origin="teacher", status="approved", decided_by=sess.actor, decided_at=datetime.now(UTC))
        s.add(q)
        await audit(sess, s, "config", "lesson_question.added", f"Thêm câu hỏi vào video {lesson.name}", obj=("lesson", str(lesson.id), lesson.name))
        return _question(q)


async def _one(s: Any, question_id: UUID) -> m.LessonQuestion:
    q = await s.get(m.LessonQuestion, question_id, with_for_update=True)
    if q is None or q.status == "rejected":
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có câu hỏi này"})
    return q


@router.put("/lesson-questions/{question_id}")
async def edit_question(question_id: UUID, body: QuestionIn, sess: Session = need_class(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    """Changing what is asked drops the answers to what was asked before (`dropped`); moving the cut keeps them."""
    spec = _valid(body).model_dump(mode="json")
    async with tenant_session(sess.caller.tenant_id) as s:
        q = await _one(s, question_id)
        await s.get(m.Lesson, q.lesson_id, with_for_update=True)
        await _no_overlap(s, q.lesson_id, body.at, body.cut_to, q.id)
        dropped = 0
        was = qs.Spec.model_validate(q.spec).model_dump(mode="json")
        for_ai = {"ai_grade", "grade_prompt"}  # how it is graded is not what was asked
        if {k: v for k, v in spec.items() if k not in for_ai} != {k: v for k, v in was.items() if k not in for_ai}:
            dropped = (await s.execute(delete(m.LessonAnswer).where(m.LessonAnswer.question_id == q.id))).rowcount
        q.at_s, q.cut_to, q.spec = body.at, body.cut_to, spec
        lesson = await s.get(m.Lesson, q.lesson_id)
        await audit(sess, s, "config", "lesson_question.edited", f"Sửa câu hỏi trong video {lesson.name}", obj=("lesson", str(lesson.id), lesson.name),
                    metadata={"answers_dropped": dropped})
        return {**_question(q), "dropped": dropped}


class Decision(BaseModel):
    action: Literal["approve", "reject"]


@router.post("/lesson-questions/{question_id}/decision")
async def decide_question(question_id: UUID, body: Decision, sess: Session = need_class(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    """`reject` also takes out one approved before: students stop seeing it, and its stretch of the recording is played again."""
    async with tenant_session(sess.caller.tenant_id) as s:
        q = await _one(s, question_id)
        q.status, q.decided_by, q.decided_at = ("approved" if body.action == "approve" else "rejected"), sess.actor, datetime.now(UTC)
        lesson = await s.get(m.Lesson, q.lesson_id)
        await audit(sess, s, "config", f"lesson_question.{q.status}", f"{'Duyệt' if q.status == 'approved' else 'Bỏ'} một câu hỏi trong video {lesson.name}",
                    obj=("lesson", str(lesson.id), lesson.name))
        return _question(q)


class Publish(BaseModel):
    on: bool


@router.post("/lessons/{lesson_id}/quiz/publish")
async def publish_quiz(lesson_id: UUID, body: Publish, sess: Session = need_class(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    """On: students watching get the approved questions in place of what they cut. Off: the recording plays whole again; the answers stay."""
    async with tenant_session(sess.caller.tenant_id) as s:
        lesson = await _lesson(s, lesson_id)
        quiz = await _quiz(s, lesson)
        ready = (await s.execute(select(func.count()).select_from(m.LessonQuestion).where(m.LessonQuestion.lesson_id == lesson_id, m.LessonQuestion.status == "approved"))).scalar_one()
        if body.on and not ready:
            raise HTTPException(409, {"code": "NOTHING_APPROVED", "message": "Hãy duyệt ít nhất một câu hỏi trước"})
        quiz.published_at, quiz.published_by = (datetime.now(UTC), sess.actor) if body.on else (None, None)
        await audit(sess, s, "config", "lesson_quiz.published" if body.on else "lesson_quiz.unpublished",
                    f"{'Phát hành' if body.on else 'Thu hồi'} câu hỏi trong video {lesson.name}", obj=("lesson", str(lesson.id), lesson.name))
        return {"published_at": wire(quiz.published_at)}


def _readable(spec: qs.Spec, qid: UUID, a: dict[str, Any]) -> str:
    """A student's answer in words, for the teacher."""
    shown = qs.public(spec, qid)
    if spec.kind == "true_false":
        return "Đúng" if a.get("truth") else "Sai"
    if spec.kind == "speak":
        return "(ghi âm)"
    if spec.kind in ("fill", "open"):
        return a.get("text") or ""
    picked = [shown["options"][p] for p in a.get("choice") or [] if p < len(shown["options"])]
    if spec.kind == "match":
        return "; ".join(f"{x} – {y}" for x, y in zip(shown["left"], picked, strict=False))
    return (" → " if spec.kind == "order" else "; ").join(picked)


@router.get("/lessons/{lesson_id}/quiz/results")
async def quiz_results(lesson_id: UUID, sess: Session = need_class(Perm.LESSONS_READ)) -> dict[str, Any]:
    async with tenant_session(sess.caller.tenant_id) as s:
        lesson = await _lesson(s, lesson_id)
        asked = {q.id: q for q in (await s.execute(select(m.LessonQuestion).where(m.LessonQuestion.lesson_id == lesson_id, m.LessonQuestion.status == "approved")
                                                   .order_by(m.LessonQuestion.at_s, m.LessonQuestion.id))).scalars()}
        students = list((await s.execute(select(m.Student).where(m.Student.class_id == lesson.class_id, m.Student.active.is_(True)).order_by(m.Student.name))).scalars())
        answers = list((await s.execute(select(m.LessonAnswer).where(m.LessonAnswer.question_id.in_(list(asked))))).scalars())
        voices = {v.answer_id: v for v in (await s.execute(select(m.LessonVoice).where(m.LessonVoice.answer_id.in_([a.id for a in answers])))).scalars()}
        kept = set((await s.execute(select(m.LessonVoice.id).where(m.LessonVoice.id.in_([v.id for v in voices.values()]), m.LessonVoice.audio.is_not(None)))).scalars())
        cuts = (await viewing.cuts_of(s, [lesson_id])).get(lesson_id, [])
        views = {v.student_id: viewing.summary(v, cuts) | {"last_at": wire(v.last_at)}
                 for v in (await s.execute(select(m.LessonView).where(m.LessonView.lesson_id == lesson_id))).scalars()}  # WP65: how much each one watched
    specs = {i: qs.Spec.model_validate(q.spec) for i, q in asked.items()}
    out = []
    for st in students:
        mine = {a.question_id: a for a in answers if a.student_id == st.id}
        out.append({"id": str(st.id), "name": st.name or NO_NAME, "answered": len(mine), "right_first": sum(bool(a.first_correct) for a in mine.values()), "view": views.get(st.id),
                    "answers": [{"question_id": str(i), "text": _readable(specs[i], i, mine[i].answer), "correct": mine[i].correct,
                                 "first_correct": mine[i].first_correct, "tries": mine[i].tries,
                                 "voice": _voice(voices[mine[i].id], voices[mine[i].id].id in kept, specs[i]) if mine[i].id in voices else None} for i in asked if i in mine]})
    return {"questions": [{"id": str(i), "at": q.at_s, "prompt": specs[i].prompt, "kind": specs[i].kind} for i, q in asked.items()],
            "marked": len(specs), "students": out}  # an open or spoken answer is marked too now: passed the AI's grade or not


VOICE_ERRORS = {"NO_SPEECH": "Không nghe thấy lời nói, học sinh được gửi lại", "NO_AUDIO": "Bản ghi âm đã bị xoá", "BAD_SHAPE": "AI trả lời sai khuôn", "LLM_ERROR": "Chưa gọi được AI"}


def _voice(v: m.LessonVoice, has_audio: bool, spec: qs.Spec) -> dict[str, Any]:
    return {"id": str(v.id), "written": spec.kind == "open", "seconds": v.seconds, "has_audio": has_audio, "status": v.status, "transcript": v.transcript, "proposal": v.proposal, "final": v.final,
            "points": spec.points, "pass_at": qs.pass_mark(spec), "error": (VOICE_ERRORS.get(v.error or "") or "Lỗi khi chấm") if v.status == "failed" else None}


async def _spoken(s: Any, lesson_id: UUID, voice_id: UUID, *, audio: bool = False, lock: bool = False) -> tuple[m.LessonVoice, qs.Spec]:
    """A spoken answer of THIS lesson (the lesson is what the person was checked against)."""
    q = (select(m.LessonVoice, m.LessonQuestion.spec).join(m.LessonAnswer, m.LessonAnswer.id == m.LessonVoice.answer_id)
         .join(m.LessonQuestion, m.LessonQuestion.id == m.LessonAnswer.question_id).where(m.LessonVoice.id == voice_id, m.LessonQuestion.lesson_id == lesson_id))
    if audio:
        q = q.options(undefer(m.LessonVoice.audio))
    row = (await s.execute(q.with_for_update(of=m.LessonVoice) if lock else q)).first()
    if row is None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có câu trả lời này"})
    return row[0], qs.Spec.model_validate(row[1])


@router.get("/lessons/{lesson_id}/quiz/voices/{voice_id}/audio", response_class=Response)
async def voice_audio(lesson_id: UUID, voice_id: UUID, sess: Session = need_class(Perm.LESSONS_READ)) -> Response:
    async with tenant_session(sess.caller.tenant_id) as s:
        v, _ = await _spoken(s, lesson_id, voice_id, audio=True)
        data = v.audio
    if data is None:
        raise HTTPException(404, {"code": "NO_AUDIO", "message": "Bản ghi âm đã bị xoá"})
    return Response(data, media_type="audio/mp4", headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


@router.delete("/lessons/{lesson_id}/quiz/voices/{voice_id}/audio")
async def drop_voice(lesson_id: UUID, voice_id: UUID, sess: Session = need_class(Perm.LESSONS_RELEASE)) -> dict[str, Any]:
    """The voice goes; the words heard and the grade stay."""
    async with tenant_session(sess.caller.tenant_id) as s:
        v, _ = await _spoken(s, lesson_id, voice_id, lock=True)
        v.audio = None
        lesson = await _lesson(s, lesson_id)
        await audit(sess, s, "config", "lesson_voice.deleted", f"Xoá một bản ghi âm trả lời của bài {lesson.name}", obj=("lesson", str(lesson.id), lesson.name))
    return {"deleted": str(voice_id)}


# No teacher step on a grade (2026-12-01): the AI's grade of an open or spoken answer is final and the student sees it at once (`lessons.voice`).
# The teacher reads it here, with what was said or written, and may delete the recording.
