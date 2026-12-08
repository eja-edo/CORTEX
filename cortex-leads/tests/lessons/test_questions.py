"""WP61: one question of each kind: what makes it valid, what a student is shown, and marking."""
from types import SimpleNamespace as W
from uuid import uuid4

import pytest

from cortex_leads.connectors.speech import sentences
from cortex_leads.lessons import questions as qs

QID = uuid4()
SPECS = {
    "single": {"prompt": "Thì nào?", "options": ["HTĐ", "HTTD", "QKĐ"], "correct": [1]},
    "multi": {"prompt": "Chọn danh từ", "options": ["dog", "run", "cat"], "correct": [2, 0]},
    "true_false": {"prompt": "He cần thêm s.", "truth": False},
    "fill": {"prompt": "She ___ to school.", "accept": ["goes", "does go"]},
    "order": {"prompt": "Xếp câu", "options": ["I", "am", "a", "student"]},
    "match": {"prompt": "Nối", "pairs": [["dog", "chó"], ["cat", "mèo"], ["cow", "bò"]]},
    "open": {"prompt": "Vì sao?", "sample": "Vì thế."},
    "speak": {"prompt": "Nói thử"},
}


def spec(kind, **over):
    return qs.Spec.model_validate({"kind": kind, **SPECS[kind], **over})


@pytest.mark.parametrize("kind", [k for k in qs.KINDS if k != "speak"])
def test_the_solution_marks_as_right_and_is_not_in_what_is_shown(kind):
    for _ in range(20):
        qid, s = uuid4(), spec(kind)
        sol = qs.solution(s, qid)
        sol.pop("explanation")
        sol.pop("follow")
        assert qs.mark(s, qid, qs.Answer(**sol)) is (None if kind == "open" else True)
        shown = qs.public(s, qid)
        assert set(shown) == {"kind", "prompt", "lead", "max_tries", "options", "left"} | ({"points", "pass_at"} if kind == "open" else set())
        if kind in ("order", "match"):
            assert sol["choice"] != list(range(len(sol["choice"])))  # never shown already in the right order


def test_wrong_answers_are_wrong():
    assert qs.mark(spec("true_false"), QID, qs.Answer(truth=True)) is False
    assert qs.mark(spec("fill"), QID, qs.Answer(text="go")) is False
    assert qs.mark(spec("fill"), QID, qs.Answer(text="  GOES. ")) is True
    sol = qs.solution(spec("multi"), QID)["choice"]
    assert qs.mark(spec("multi"), QID, qs.Answer(choice=sol[:1])) is False


@pytest.mark.parametrize(("kind", "answer"), [("single", {"choice": [0, 1]}), ("single", {"choice": [9]}), ("single", {"choice": [-1]}), ("single", {}), ("multi", {"choice": [0, 0]}),
                                              ("order", {"choice": [0, 1]}), ("match", {"choice": [0, 0, 1]}), ("true_false", {}), ("fill", {"text": " "}), ("open", {})])
def test_what_is_not_an_answer_is_refused(kind, answer):
    with pytest.raises(qs.BadAnswer):
        qs.mark(spec(kind), QID, qs.Answer(**answer))


@pytest.mark.parametrize(("kind", "over"), [("single", {"correct": [0, 1]}), ("single", {"correct": [7]}), ("multi", {"correct": []}), ("single", {"options": ["a", "a"]}), ("true_false", {"truth": None}),
                                            ("fill", {"prompt": "không có chỗ trống"}), ("fill", {"accept": []}), ("order", {"options": ["a", "b"]}), ("match", {"pairs": [["a", "x"], ["b", "x"]]}),
                                            ("open", {"prompt": "xem https://x.vn"})])
def test_a_question_that_cannot_be_asked_is_not_valid(kind, over):
    with pytest.raises(ValueError):
        spec(kind, **over)


def test_a_sign_or_a_capital_can_be_what_is_asked():
    assert spec("single", options=["Monday", "monday"], correct=[0]).options == ["Monday", "monday"]
    assert qs.mark(spec("fill", accept=["-5"]), QID, qs.Answer(text="5")) is False
    assert qs.mark(spec("fill", accept=["+"]), QID, qs.Answer(text="-")) is False


def test_a_segment_is_cut_into_sentences_by_the_times_of_its_words():
    seg = W(words=[W(start=1, end=2, word=" Học"), W(start=2, end=3, word=" xong."), W(start=4, end=5, word=" Ai"), W(start=5, end=6, word=" biết?")], text="x", start=1, end=6)
    assert sentences(seg) == [[1, 3, "Học xong."], [4, 6, "Ai biết?"]]


def test_a_spoken_question_never_shows_how_it_is_graded_and_is_not_answered_by_text():
    s = spec("speak", speak="read", passage="She goes.", grade_prompt="BÍ MẬT", ai_grade=True)
    assert "BÍ MẬT" not in str(qs.public(s, QID)) + str(qs.solution(s, QID)) and qs.public(s, QID)["passage"] == "She goes."
    with pytest.raises(qs.BadAnswer):
        qs.mark(s, QID, qs.Answer(text="She goes."))
    with pytest.raises(ValueError):
        spec("speak", speak="read")


def test_an_open_question_keeps_its_answer_key_and_points_but_never_shows_the_key():
    s = qs.Spec(kind="open", prompt="Đặt một câu với thì hiện tại hoàn thành.", sample="I have eaten.", grade_prompt="Đúng S + have/has + V3 là đủ điểm.",
                ai_grade=True, points=5, max_s=90)
    assert (s.grade_prompt, s.ai_grade, s.points, s.max_s) == ("Đúng S + have/has + V3 là đủ điểm.", True, 5, 60)  # the recording's length is not an open question's
    shown = qs.public(s, uuid4())
    assert shown["points"] == 5 and "Đúng S" not in str(shown) and "I have eaten" not in str(shown)
    assert qs.Spec(kind="fill", prompt="I ___ eaten.", accept=["have"], grade_prompt="x", ai_grade=True).grade_prompt == ""  # marked by code


def test_an_answer_in_the_students_own_words_passes_at_half_the_points_unless_the_question_says():
    s = qs.Spec(kind="open", prompt="Đặt một câu.", points=5)
    assert qs.pass_mark(s) == 3 and qs.max_tries(s) == qs.GRADED_TRIES == 3
    assert qs.pass_mark(qs.Spec(kind="speak", prompt="Nói thử.", points=10, pass_at=8)) == 8
    with pytest.raises(ValueError, match="điểm đạt"):
        qs.Spec(kind="open", prompt="Đặt một câu.", points=5, pass_at=6)
    assert qs.Spec(kind="fill", prompt="I ___ eaten.", accept=["have"], pass_at=3).pass_at is None  # marked by code
    assert qs.done(s, None, 3) is False and qs.done(s, False, 3) is True and qs.done(s, False, 2) is False  # waits for the grade; three fails end it
