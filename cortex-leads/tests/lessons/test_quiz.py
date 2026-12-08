# ruff: noqa: F811
"""WP61: the AI drafts the questions asked inside a recording."""
import json

import httpx
from test_lessons import NOW, FakeSpeech, lab, llm, mezon_is_a_public_listed_host, no_ffmpeg, rows  # noqa: F401

from cortex_leads.core.ids import uuid7
from cortex_leads.db import models as m
from cortex_leads.lessons import job, quiz

SAID = [[0, 5, "Hôm nay học thì hiện tại đơn."], [5, 9, "Hà ơi, he đi với go hay goes?"], [9, 14, "Dạ goes ạ."], [14, 20, "Vì he là ngôi thứ ba số ít."],
        [20, 24, "Em là An"], [24, 30, "She thì sao các em?"], [30, 33, "Goes ạ."]]


def item(**over):
    return {"from": 1, "to": 2, "quote": "he đi với go hay goes?", "asked_as": "choose", "mode": "same", "skip": "", "lead": "Vừa học ngôi.", "follow": "Nghe giải thích.", "kind": "single", "prompt": "He đi với từ nào?", "options": ["go", "goes"], "correct": ["goes"],
            "truth": None, "accept": [], "pairs": [], "sample": None, "explanation": "Ngôi thứ ba số ít."} | over


async def asked(t, sb, cls, seed, segments=SAID, kinds=("single", "fill"), **over):
    lesson = await seed(m.Lesson(tenant_id=t.id, sandbox_id=sb.id, class_id=cls.id, file_id="f1", name="a.mp4", status="done", transcript="x", segments=segments, recap={"summary": "x"}, notes_done_at=NOW))
    await seed(m.Student(tenant_id=t.id, class_id=cls.id, user_ref="u1", name="Nguyễn Thu Hà", synced_at=NOW))
    q = await seed(m.LessonQuiz(id=uuid7(), tenant_id=t.id, lesson_id=lesson.id, class_id=cls.id, sandbox_id=sb.id, kinds=list(kinds), status="queued", **over))
    return lesson, q


async def run(gateway, speech=None):
    return await job.lessons_once(NOW, gateway, transcriber=speech or FakeSpeech(), client=httpx.AsyncClient())


async def test_drafts_carry_the_stretch_to_cut_and_what_is_not_grounded_is_dropped(lab, seed):
    t, sb, cls, _ = lab
    await asked(t, sb, cls, seed)
    gateway, provider = llm({"questions": [
        item(), item(**{"from": 5, "to": 6, "quote": "She thì sao các em?", "asked_as": "complete", "kind": "fill", "prompt": "She ___ to school.", "accept": ["goes"], "options": None, "correct": None}),
        item(quote="câu chưa ai nói"), item(**{"from": 5, "to": 99}), item(kind="open"), item(correct=["went"]), item(prompt="[NAME_1] trả lời gì?"),
        item(**{"from": 0, "to": 1}),  # overlaps the first; the earlier of the two is kept
        {"nonsense": 1}]})
    await run(gateway)
    prompt = json.dumps(provider.calls[0]["messages"], ensure_ascii=False)
    assert "Hà ơi" not in prompt and "[1] " in prompt and "[NAME_" in prompt and "open: tự luận" not in prompt  # masked, and only the kinds asked for
    got = sorted(await rows(t, m.LessonQuestion), key=lambda q: q.at_s)
    assert [(q.at_s, q.cut_to, q.spec["kind"], q.status, q.origin) for q in got] == [(0, 9, "single", "draft", "ai"), (24, 33, "fill", "draft", "ai")]
    (q,) = await rows(t, m.LessonQuiz)
    assert q.status == "done" and q.finished_at == NOW
    assert [r.skill_name for r in await rows(t, m.TriggerRun)] == ["cau-hoi-trong-video"]


def test_masking_keeps_one_line_per_sentence():
    lines = quiz.lines_of(SAID, ["Nguyễn Thu Hà"])
    assert len(lines) == len(SAID) and "Em là An" not in lines[4] and lines[5].startswith("[5] She")


async def test_drafting_again_keeps_what_a_teacher_decided(lab, seed):
    t, sb, cls, _ = lab
    lesson, _ = await asked(t, sb, cls, seed)
    for status, at, origin in (("approved", 5.0, "ai"), ("draft", 24.0, "ai"), ("rejected", 20.0, "ai")):
        await seed(m.LessonQuestion(id=uuid7(), tenant_id=t.id, lesson_id=lesson.id, class_id=cls.id, at_s=at, cut_to=at + 3, quote="", spec={}, origin=origin, status=status))
    await run(llm({"questions": [item()]})[0])
    assert sorted((q.at_s, q.status) for q in await rows(t, m.LessonQuestion)) == [(5, "approved"), (20, "rejected")]


async def test_an_old_lesson_is_listened_to_again_for_its_times_once(lab, seed):
    t, sb, cls, fake = lab
    fake.files = []  # the folder lists nothing new

    class Timed(FakeSpeech):
        async def timed(self, audio, language=None):
            self.heard.append(audio.name)
            return "x", [[1, 4, "He đi với go hay goes?"]]
    await asked(t, sb, cls, seed, segments=None)
    speech = Timed()
    await run(llm({"questions": [item(**{"from": 1, "to": 1})]})[0], speech)
    (lesson,) = await rows(t, m.Lesson)
    assert lesson.segments == [[1, 4, "He đi với go hay goes?"], [601, 604, "He đi với go hay goes?"]] and len(speech.heard) == 2  # the second piece starts at ten minutes
    (q,) = await rows(t, m.LessonQuestion)
    assert (q.at_s, q.cut_to) == (601, 604)


async def test_a_speech_model_without_times_ends_it_at_once_with_a_reason(lab, seed):
    t, sb, cls, fake = lab
    fake.files = []
    await asked(t, sb, cls, seed, segments=None)
    gateway, provider = llm()
    await run(gateway)
    (q,) = await rows(t, m.LessonQuiz)
    assert (q.status, q.error) == ("failed", "NO_TIMES") and not provider.calls


async def test_a_broken_answer_is_tried_three_times_and_its_runs_are_kept(lab, seed):
    t, sb, cls, _ = lab
    await asked(t, sb, cls, seed)
    gateway, _ = llm(*["không phải json"] * 6)
    for _ in range(3):
        await run(gateway)
    (q,) = await rows(t, m.LessonQuiz)
    assert (q.status, q.error, q.attempts) == ("failed", "BAD_SHAPE", 3)
    assert len(await rows(t, m.TriggerRun)) == 3


async def test_a_new_recording_keeps_its_times(lab):
    t, *_ = lab

    class Timed(FakeSpeech):
        async def timed(self, audio, language=None):
            return self.text, [[0, 2, "Câu một."]]
    from test_lessons import GOOD
    await run(llm(GOOD)[0], Timed())
    (lesson,) = await rows(t, m.Lesson)
    assert lesson.status == "done" and lesson.segments == [[0, 2, "Câu một."], [600, 602, "Câu một."]]


async def test_every_question_the_teacher_asked_is_listed_and_the_kind_keeps_their_way_of_asking(lab, seed):
    t, sb, cls, _ = lab
    await asked(t, sb, cls, seed, mode="same")
    she = {"from": 5, "to": 6, "quote": "She thì sao các em?"}
    gateway, provider = llm({"questions": [item(), item(**she, skip="cần nhìn bảng"), item(**she, asked_as="explain", kind="fill", prompt="She ___ .", accept=["goes"]),
                                           item(**she, mode="similar"), item(**she, asked_as="lạ"), item(quote="không có")]})
    await run(gateway)
    (q,) = await rows(t, m.LessonQuestion)
    assert (q.asked_as, q.mode, q.spec["lead"], q.spec["follow"]) == ("choose", "same", "Vừa học ngôi.", "Nghe giải thích.")
    (z,) = await rows(t, m.LessonQuiz)
    assert [(x["at"], bool(x["why"])) for x in z.seen] == [(5, False), (24, True), (24, True), (24, True)]
    prompt = json.dumps(provider.calls[0]["messages"], ensure_ascii=False)
    assert "Chỉ dùng mode same" in prompt and "complete: giáo viên" in prompt and "Dàn ý cả buổi" in prompt


async def test_a_later_piece_reads_what_came_before_but_does_not_ask_about_it(lab, seed, monkeypatch):
    t, sb, cls, _ = lab
    monkeypatch.setattr(quiz, "_pieces", lambda lines, size: [(0, 3), (3, 7)])
    await asked(t, sb, cls, seed)
    gateway, provider = llm({"questions": [item()]}, {"questions": [item(**{"from": 1, "to": 2})]})
    await run(gateway)
    second = json.dumps(provider.calls[1]["messages"], ensure_ascii=False)
    assert "He đi với từ nào?" in second and "[2] " in second and "KHÔNG lấy câu hỏi ở đây" in second
    assert len(await rows(t, m.LessonQuestion)) == 1  # the second piece's answer pointed outside itself


async def test_fields_a_kind_does_not_use_never_cost_a_good_question(lab, seed):
    """Seen on the real model: "" where a choice is due, [["", ""]] for pairs."""
    t, sb, cls, _ = lab
    await asked(t, sb, cls, seed, kinds=("open",))
    gateway, _ = llm({"questions": [item(asked_as="produce", kind="open", prompt="Đặt một câu với he.", sample="He goes.", truth="", pairs=[["", ""]], options=["", ""],
                                         correct=[""], accept=[""], speak="", passage=None, grade_prompt="")]})
    await run(gateway)
    (q,) = await rows(t, m.LessonQuestion)
    assert q.spec["sample"] == "He goes." and q.spec["pairs"] == [] and q.spec["ai_grade"] is False


async def test_a_broken_question_is_sent_back_once_with_what_is_wrong(lab, seed):
    t, sb, cls, _ = lab
    await asked(t, sb, cls, seed)
    gateway, provider = llm({"questions": [item(correct=["went"])]}, {"questions": [item()]})
    await run(gateway)
    assert len(provider.calls) == 2 and "correct phải chép y nguyên" in json.dumps(provider.calls[1]["messages"], ensure_ascii=False)
    (q,) = await rows(t, m.LessonQuestion)
    (z,) = await rows(t, m.LessonQuiz)
    assert q.spec["correct"] == [1] and [x["why"] for x in z.seen] == [""]


async def test_what_was_asked_but_not_used_says_why(lab, seed):
    t, sb, cls, _ = lab
    await asked(t, sb, cls, seed, max_items=1)
    await run(llm({"questions": [item(), item(**{"from": 5, "to": 6, "quote": "She thì sao các em?"})]})[0])
    (z,) = await rows(t, m.LessonQuiz)
    assert [x["why"] for x in z.seen] == ["", "Vượt số câu tối đa"]


def test_the_preferred_kinds_come_first_where_they_keep_the_teachers_way_of_asking():
    from cortex_leads.lessons.quiz import prefer_text, style_lines
    lines = style_lines(["single", "open", "speak"], ["speak"]).split("\n")
    produce = next(x for x in lines if x.startswith("- produce"))
    choose = next(x for x in lines if x.startswith("- choose"))
    assert produce.endswith("speak (ưu tiên), open") and choose.endswith("dạng single")  # «go hay goes?» never becomes a recording
    assert prefer_text([]) is None and "speak (ghi âm)" in prefer_text(["speak"])
