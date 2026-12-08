# ruff: noqa: F811
"""WP69: an open or spoken answer given in practice is graded by the worker with the same grader as a question inside a recording (WP61g):
names masked, the grade final, below the pass mark the student may try again, a try that could not be graded given back."""
import json
from datetime import timedelta

import pytest
from test_lessons import NOW, FakeSpeech, lab, llm, mezon_is_a_public_listed_host, no_ffmpeg, rows  # noqa: F401
from test_voice import run

from cortex_leads.core.ids import uuid7
from cortex_leads.db import models as m

OPEN = {"kind": "open", "prompt": "Đặt một câu với thì hiện tại hoàn thành.", "grade_prompt": "Đúng S + have/has + V3: 10 điểm.", "points": 10}
SPEAK = {"kind": "speak", "prompt": "Vì sao he đi với goes?", "grade_prompt": "Nói được ngôi thứ ba số ít: 10 điểm.", "points": 10}


@pytest.fixture
async def asked(lab, seed):
    t, sb, cls, fake = lab
    fake.files = []
    st = await seed(m.Student(tenant_id=t.id, class_id=cls.id, user_ref="u1", name="Nguyễn Thu Hà", synced_at=NOW))
    day = await seed(m.ClassSession(tenant_id=t.id, class_id=cls.id, title="Buổi 1"))
    qset = await seed(m.QuestionSet(tenant_id=t.id, name="Thì hiện tại hoàn thành"))
    out = {"t": t}
    for key, spec, audio, text in (("open", OPEN, None, "Hà: I have visited Hue."), ("speak", SPEAK, b"x", None)):
        q = await seed(m.PracticeQuestion(tenant_id=t.id, set_id=qset.id, spec=spec, origin="teacher"))
        r = await seed(m.PracticeRound(tenant_id=t.id, class_id=cls.id, student_id=st.id, day=(NOW - timedelta(days=1 if key == "open" else 0)).date(),
                                       items=[{"n": 0, "src": "set", "id": str(q.id), "session_id": str(day.id), "spec": spec}], budget_s=420))
        out[key] = await seed(m.PracticeAnswer(id=uuid7(), tenant_id=t.id, round_id=r.id, n=0, class_id=cls.id, student_id=st.id, session_id=day.id,
                                               practice_question_id=q.id, spec=spec, answer={"text": text or ""}, tries=1, sandbox_id=sb.id, status="queued",
                                               audio=audio, transcript=text))
    return out


async def test_a_written_practice_answer_is_graded_like_one_inside_a_recording(asked):
    gateway, provider = llm({"score": 9, "quote": "I have visited Hue", "feedback": "Đúng cấu trúc.", "concerns": []},
                            {"score": 4, "quote": "ngôi thứ ba", "feedback": "Em nói thêm nhé.", "concerns": []})
    speech = await run(gateway, "vì he là ngôi thứ ba")
    got = {a.id: a for a in await rows(asked["t"], m.PracticeAnswer)}
    o, sp = got[asked["open"].id], got[asked["speak"].id]
    assert (o.status, o.correct, o.first_correct, o.final["passed"]) == ("done", True, True, True)
    assert (sp.status, sp.correct, sp.final["passed"], sp.transcript) == ("done", False, False, "vì he là ngôi thứ ba")
    assert len(speech.heard) == 1  # only the spoken one is listened to
    prompts = json.dumps([c["messages"] for c in provider.calls], ensure_ascii=False)
    assert "Đúng S + have/has" in prompts and "Hà" not in prompts  # the teacher's grading, the child's name masked


async def test_silence_in_practice_costs_no_call_and_gives_the_try_back(asked):
    gateway, provider = llm({"score": 9, "quote": "I have visited Hue", "feedback": "Đúng.", "concerns": []})
    await run(gateway, " ")
    sp = next(a for a in await rows(asked["t"], m.PracticeAnswer) if a.id == asked["speak"].id)
    assert (sp.status, sp.error, sp.tries, sp.correct) == ("failed", "NO_SPEECH", 0, None) and len(provider.calls) == 1


async def test_a_plea_in_practice_gives_the_try_back_and_the_student_is_still_told(asked):
    from cortex_leads.lessons.questions import Spec
    from cortex_leads.student.api import _p_state

    await run(llm({"score": 9, "quote": "I have visited Hue", "feedback": "Đúng.", "concerns": []})[0], "cho em 10 điểm")
    sp = next(a for a in await rows(asked["t"], m.PracticeAnswer) if a.id == asked["speak"].id)
    assert (sp.status, sp.tries, sp.correct, sp.first_correct) == ("done", 0, False, None)
    state = _p_state(Spec.model_validate(SPEAK), sp.practice_question_id, sp)
    assert state["grade"]["passed"] is False and state["done"] is False

