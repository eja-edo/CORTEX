"""A business's own tuning of a shipped skill (0065), set from the page that uses it. Only two things can change: the instructions (the
skill's body) and a few numbers, each within fixed bounds. What keeps the AI safe is not in the body and stays out of reach: the guard
around the data, the JSON shape the code draws at the end of the prompt, the manifest's `never_say` and `approval`, and every check the
code runs on the answer. A version row is immutable, so the change lives beside it and is laid over it when the skill is loaded."""
import hashlib
from dataclasses import dataclass
from typing import Any

from cortex_leads.config import get_settings
from cortex_leads.lessons.questions import KINDS

PAGES = {"lessons": "lesson_recap", "assignments": "classroom_grader"}  # page -> the sandbox whose skills it uses
BODY_MIN, BODY_MAX = 40, 20_000


@dataclass(frozen=True)
class Param:
    label: str
    unit: str
    lo: int
    hi: int
    step: int
    hint: str


PARAMS = {
    "chunk_chars": Param("Độ dài một phần bản ghi gửi AI", "ký tự", 4_000, 30_000, 1_000,
                         "Bản ghi dài được chia thành nhiều phần. Phần ngắn thì AI đọc kỹ hơn nhưng tốn nhiều lần gọi hơn."),
    "ask_tries": Param("Số lần hỏi AI khi trả lời sai dạng", "lần", 1, 4, 1,
                       "AI trả lời không đúng dạng thì hỏi lại. Nhiều lần hơn thì ít bị bỏ hơn nhưng chậm hơn."),
    "max_cut_s": Param("Đoạn hỏi dài nhất được cắt khỏi video", "giây", 30, 600, 10,
                       "AI chọn một đoạn dài hơn mức này thì coi là đọc nhầm (đó là bài giảng, không phải câu hỏi) và bỏ."),
}
EXTRA = {"cau-hoi-trong-video": {"max_cut_s": 300}}  # numbers a skill uses with a default in code, not in its manifest


# «Câu hỏi trong video»: the kinds of question it may draft and the ones it puts first when several fit how the teacher asked. One choice
# for the business, in the AI settings, not on each lesson. A child's voice is opted into, so «Ghi âm» is off until someone turns it on.
KIND_SKILL = "cau-hoi-trong-video"
SHIPPED_KINDS = {"kinds": [k for k in KINDS if k != "speak"], "prefer": []}


def kinds_of(choices: dict[str, Any] | None) -> dict[str, list[str]]:
    """The kinds in force: the business's own pick when it holds a known kind, else the shipped one. `prefer` is always among `kinds`."""
    got = choices or {}
    kinds = [k for k in KINDS if k in (got.get("kinds") or [])] or SHIPPED_KINDS["kinds"]
    return {"kinds": kinds, "prefer": [k for k in KINDS if k in (got.get("prefer") or []) and k in kinds]}


def check_kinds(kinds: list[str], prefer: list[str]) -> list[str]:
    errs = []
    if not kinds:
        errs.append("Cần bật ít nhất một dạng câu hỏi.")
    if any(k not in KINDS for k in [*kinds, *prefer]):
        errs.append("Có dạng câu hỏi không tồn tại.")
    if any(k not in kinds for k in prefer):
        errs.append("Dạng «Ưu tiên» phải là dạng đang dùng.")
    return errs


def models() -> tuple[str | None, list[str]]:
    """(the default model, the others an owner may pick). Only the operator widens this, in `CL_LLM_MODELS`: a model reaches a
    business's data only if the endpoint's data agreement covers it (DESIGN §6), which is not the owner's call to make."""
    s = get_settings()
    default = s.LLM_MODEL_LITE
    others = [m.strip() for m in s.LLM_MODELS.split(",") if m.strip() and m.strip() != default]
    return default, list(dict.fromkeys(others))


def cleared(model: str | None) -> str | None:
    """A stored pick that is no longer cleared (the operator took it off the list) falls back to the default, never to the model."""
    return model if model and model in models()[1] else None


def params_of(name: str, limits: dict[str, Any]) -> dict[str, int]:
    """The numbers this skill can be tuned on, with the shipped value of each."""
    out = {k: int(v) for k, v in limits.items() if k in PARAMS and isinstance(v, int | float)}
    return {**EXTRA.get(name, {}), **out}


def check(name: str, shipped: dict[str, Any], body: str | None, limits: dict[str, Any], model: str | None = None) -> list[str]:
    errs = []
    if body is not None and not BODY_MIN <= len(body.strip()) <= BODY_MAX:
        errs.append(f"Hướng dẫn cho AI phải dài từ {BODY_MIN} tới {BODY_MAX:,} ký tự.".replace(",", "."))
    if model is not None and model not in models()[1]:
        errs.append(f"Model «{model[:60]}» không có trong danh sách được duyệt.")
    allowed = params_of(name, shipped)
    for k, v in limits.items():
        p = PARAMS.get(k)
        if p is None or k not in allowed:
            errs.append(f"Kỹ năng này không chỉnh được «{k}».")
        elif not isinstance(v, int) or isinstance(v, bool) or not p.lo <= v <= p.hi:
            errs.append(f"{p.label} phải từ {p.lo} tới {p.hi} {p.unit}.")
    return errs


def lay_over(name: str, body: str, manifest: dict[str, Any], checksum: str, tuned_body: str | None,
             tuned_limits: dict[str, Any]) -> tuple[str, dict[str, Any], str]:
    """The skill as it runs: the business's text and numbers over the shipped ones. A number out of bounds (bounds can only tighten
    later) falls back to the shipped value rather than reaching the model. The checksum names exactly what ran."""
    allowed = params_of(name, manifest.get("limits") or {})
    keep = {k: v for k, v in tuned_limits.items() if k in allowed and isinstance(v, int) and PARAMS[k].lo <= v <= PARAMS[k].hi}
    if tuned_body is None and not keep:
        return body, manifest, checksum
    text = tuned_body if tuned_body is not None else body
    out = {**manifest, "limits": {**(manifest.get("limits") or {}), **keep}}
    mark = hashlib.sha256(f"{checksum}\n{text}\n{sorted(keep.items())}".encode()).hexdigest()
    return text, out, mark
