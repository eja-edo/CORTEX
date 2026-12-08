"""One question asked inside a recording (WP61): its kinds, what makes one valid, what a student is shown of it, and marking an answer.
Plain code with no model and no database: the student page uses it (S5), and so do the console and the reader that drafts questions.

A student is never sent the right answer before they are done with the question. Options are shown in an order drawn from the question's
id, and an answer names positions in THAT order, so neither the order nor the ids give the answer away."""
import hashlib
import re
import unicodedata
from typing import Any, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Kind = Literal["single", "multi", "true_false", "fill", "order", "match", "open", "speak"]
KINDS: tuple[str, ...] = ("single", "multi", "true_false", "fill", "order", "match", "open", "speak")
BLANK = "___"
GRADED = ("open", "speak")  # answered in the student's own words: the AI grades them against the question's pass mark, code does not mark them
GRADED_TRIES = 3  # an answer the AI graded below the pass mark may be tried again, up to this many times in all
_LINK = re.compile(r"https?:|www\.", re.IGNORECASE)
_EDGE = re.compile(r"^[\"'“”‘’]+|[.,!?;:…\"'“”‘’]+$")  # quotes and closing punctuation only: "-5" is not "5"


class Spec(BaseModel):
    """All kinds in one flat shape; fields a kind does not use are emptied, so nothing stale is kept."""

    model_config = ConfigDict(extra="ignore")
    kind: Kind
    prompt: str = Field(min_length=3, max_length=500)
    lead: str = Field(default="", max_length=300)  # said above the question: ties it to what the teacher was just teaching
    follow: str = Field(default="", max_length=400)  # said once the question is done: leads back into the recording (may give the teacher's own answer)
    options: list[str] = Field(default_factory=list, max_length=8)  # single, multi: what to choose from; order: the items in the RIGHT order
    correct: list[int] = Field(default_factory=list, max_length=8)  # single, multi: indexes in `options`
    truth: bool | None = None  # true_false
    accept: list[str] = Field(default_factory=list, max_length=10)  # fill: every answer that counts as right
    pairs: list[tuple[str, str]] = Field(default_factory=list, max_length=8)  # match: left, its right
    sample: str = Field(default="", max_length=800)  # open: what a good answer says, shown after the student wrote theirs
    speak: Literal["read", "answer"] = "answer"  # speak: read the passage aloud, or answer the question aloud
    passage: str = Field(default="", max_length=2000)  # speak/read: what to read
    max_s: int = Field(default=60, ge=10, le=180)  # speak: how long a recording may be
    voice_lang: Literal["vi", "en", "auto"] = "vi"  # speak: what the speech model is told to hear
    ai_grade: bool = False  # no longer read: every open and spoken answer is graded by the AI (2026-12-01); kept so older questions still load
    grade_prompt: str = Field(default="", max_length=4000)  # speak, open: the answer and how to grade it, for the AI; never shown to a student
    points: int = Field(default=10, ge=1, le=100)  # speak, open
    pass_at: int | None = Field(default=None, ge=0, le=100)  # speak, open: the score that passes; None = half the points, rounded up (`pass_mark`)
    explanation: str = Field(default="", max_length=800)

    @model_validator(mode="before")
    @classmethod
    def _no_nulls(cls, v: Any) -> Any:
        return {k: x for k, x in v.items() if x is not None} if isinstance(v, dict) else v

    @field_validator("prompt", "lead", "follow", "sample", "explanation", "passage", "grade_prompt")
    @classmethod
    def _text(cls, v: str) -> str:
        return v.strip()

    @field_validator("options", "accept")
    @classmethod
    def _list(cls, v: list[str]) -> list[str]:
        out = [x.strip() for x in v if x.strip()]
        if any(len(x) > 200 for x in out):
            raise ValueError("mỗi đáp án tối đa 200 ký tự")
        if len(set(out)) != len(out):
            raise ValueError("các đáp án phải khác nhau")
        return out

    @field_validator("pairs")
    @classmethod
    def _pairs(cls, v: list[tuple[str, str]]) -> list[tuple[str, str]]:
        out = [(a.strip(), b.strip()) for a, b in v]
        if any(not a or not b or len(a) > 200 or len(b) > 200 for a, b in out):
            raise ValueError("mỗi cặp cần đủ hai vế, mỗi vế tối đa 200 ký tự")
        if len({a for a, _ in out}) != len(out) or len({b for _, b in out}) != len(out):
            raise ValueError("các vế phải khác nhau")
        return out

    @model_validator(mode="after")
    def _fits(self) -> Self:
        k = self.kind
        if k in ("single", "multi"):
            if len(self.options) < 2:
                raise ValueError("cần ít nhất 2 lựa chọn")
            self.correct = sorted(set(self.correct))
            if not self.correct or any(not 0 <= i < len(self.options) for i in self.correct):
                raise ValueError("hãy đánh dấu đáp án đúng")
            if k == "single" and len(self.correct) != 1:
                raise ValueError("câu một đáp án chỉ có đúng một đáp án đúng")
        if k == "true_false" and self.truth is None:
            raise ValueError("hãy chọn Đúng hoặc Sai")
        if k == "fill" and (BLANK not in self.prompt or not self.accept):
            raise ValueError("câu điền từ cần chỗ trống ___ và ít nhất một đáp án")
        if k == "order" and len(self.options) < 3:
            raise ValueError("câu sắp xếp cần ít nhất 3 mục")
        if k == "match" and len(self.pairs) < 2:
            raise ValueError("câu nối cần ít nhất 2 cặp")
        if k not in ("single", "multi", "order"):
            self.options = []
        if k not in ("single", "multi"):
            self.correct = []
        self.truth = self.truth if k == "true_false" else None
        self.accept = self.accept if k == "fill" else []
        self.pairs = self.pairs if k == "match" else []
        self.sample = self.sample if k in ("open", "speak") else ""
        if k == "speak" and self.speak == "read" and not self.passage:
            raise ValueError("hãy nhập bài để học sinh đọc")
        if k != "speak":
            self.speak, self.max_s, self.voice_lang = "answer", 60, "vi"
        if k not in GRADED:
            self.ai_grade, self.grade_prompt, self.points, self.pass_at = False, "", 10, None
        elif self.pass_at is not None and self.pass_at > self.points:
            raise ValueError("điểm đạt không được lớn hơn điểm tối đa")
        if k != "speak" or self.speak != "read":
            self.passage = ""
        if any(_LINK.search(t) for t in self.words()):
            raise ValueError("câu hỏi không được chứa đường dẫn")
        return self

    def words(self) -> list[str]:
        """Every piece of text a student may be shown."""
        return [self.prompt, self.lead, self.follow, *self.options, *self.accept, *(x for p in self.pairs for x in p), self.passage, self.sample, self.explanation]


class Answer(BaseModel):
    """`choice`: positions as shown (single, multi: the ticked ones; order: in the student's order; match: the right side picked for each left)."""

    model_config = ConfigDict(extra="forbid")
    choice: list[int] = Field(default_factory=list, max_length=8)
    truth: bool | None = None
    text: str = Field(default="", max_length=2000)


class BadAnswer(ValueError):
    """Not an answer to this kind of question (nothing chosen, a position that is not there)."""


def _plain(text: str) -> str:
    return _EDGE.sub("", " ".join(unicodedata.normalize("NFC", text).casefold().split()))


def words_of(text: str) -> list[str]:
    return re.findall(r"\w+", unicodedata.normalize("NFC", text).casefold())


def shown_order(question_id: UUID, n: int, *, never_sorted: bool = False) -> list[int]:
    """shown[position] = index in the stored list. The same for everyone, every time."""
    out = sorted(range(n), key=lambda i: hashlib.sha256(f"{question_id}:{i}".encode()).digest())
    return out[1:] + out[:1] if never_sorted and n > 1 and out == sorted(out) else out


def _order(spec: Spec, qid: UUID) -> list[int]:
    n = len(spec.pairs) if spec.kind == "match" else len(spec.options)
    return shown_order(qid, n, never_sorted=spec.kind in ("order", "match"))


def max_tries(spec: Spec) -> int:
    if spec.kind in GRADED:
        return GRADED_TRIES
    return 1 if spec.kind == "true_false" else 2  # a second try at true/false is just the other one


def pass_mark(spec: Spec) -> int:
    """The score an open or spoken answer needs to pass."""
    return spec.pass_at if spec.pass_at is not None else -(-spec.points // 2)


def public(spec: Spec, qid: UUID) -> dict[str, Any]:
    """What the student is asked with. Nothing here says which answer is right."""
    out: dict[str, Any] = {"kind": spec.kind, "prompt": spec.prompt, "lead": spec.lead, "max_tries": max_tries(spec), "options": [], "left": []}
    if spec.kind == "speak":
        out |= {"passage": spec.passage, "max_s": spec.max_s, "points": spec.points, "pass_at": pass_mark(spec)}
    elif spec.kind == "open":
        out |= {"points": spec.points, "pass_at": pass_mark(spec)}
    elif spec.kind in ("single", "multi", "order"):
        out["options"] = [spec.options[i] for i in _order(spec, qid)]
    elif spec.kind == "match":
        out["left"] = [a for a, _ in spec.pairs]
        out["options"] = [spec.pairs[i][1] for i in _order(spec, qid)]
    return out


def solution(spec: Spec, qid: UUID) -> dict[str, Any]:
    """The right answer in the shape of an `Answer`, and the explanation. Only for a student who is done with the question."""
    where = {i: p for p, i in enumerate(_order(spec, qid))}
    choice = [where[i] for i in (spec.correct if spec.kind in ("single", "multi") else range(len(where)))] if spec.kind in ("single", "multi", "order", "match") else []
    return {"choice": sorted(choice) if spec.kind in ("single", "multi") else choice, "truth": spec.truth,
            "text": spec.accept[0] if spec.accept else spec.sample, "explanation": spec.explanation, "follow": spec.follow}


def mark(spec: Spec, qid: UUID, a: Answer) -> bool | None:
    """Right or wrong; None for an open question, which code does not mark (the AI grades it, `lessons.voice`). Raises BadAnswer when it does not answer the question."""
    if spec.kind == "speak":  # answered with a recording, through its own endpoint
        raise BadAnswer
    if spec.kind in ("fill", "open"):
        if not a.text.strip():
            raise BadAnswer
        return None if spec.kind == "open" else _plain(a.text) in {_plain(x) for x in spec.accept}
    if spec.kind == "true_false":
        if a.truth is None:
            raise BadAnswer
        return a.truth == spec.truth
    order = _order(spec, qid)
    if not a.choice or len(set(a.choice)) != len(a.choice) or any(not 0 <= p < len(order) for p in a.choice):
        raise BadAnswer
    if spec.kind == "single" and len(a.choice) != 1 or spec.kind in ("order", "match") and len(a.choice) != len(order):
        raise BadAnswer
    picked = [order[p] for p in a.choice]
    return sorted(picked) == spec.correct if spec.kind in ("single", "multi") else picked == list(range(len(order)))


def done(spec: Spec, correct: bool | None, tries: int) -> bool:
    """Right (passed), or out of tries. An open or spoken answer counts only once the AI has graded it (`correct` is no longer None)."""
    return bool(correct) or tries >= max_tries(spec) and (correct is not None or spec.kind not in GRADED)
