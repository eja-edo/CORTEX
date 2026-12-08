"""How much of a recording a student has watched (WP65). The page sends the parts it played; they are merged here into second ranges, kept
within the recording, and only as much as could really have been played since the last report is taken. What a teacher cut for a question is
never played, so it is not counted against the student either. This measures playing, not attention: a tab playing in the background counts."""
from datetime import datetime
from typing import Any

DONE_AT = 0.9  # this much of what there is to watch counts as watched to the end
REQUIRED_AT = 0.85  # a student who missed the lesson day must watch this much of it, at normal speed, with no skipping ahead
OWED_RATE = 1.25  # what counts for such a student: a little over real time, so a stalled clock or a slow report does not cost them, but not 2x
MAX_RATE = 2.0  # the fastest a player plays; more seconds than this per second of wall time were not watched
SLACK_S = 30.0  # a first report, or one after a pause, may carry this much without a clock behind it
MAX_RANGES = 200

Range = tuple[float, float]


def merge(ranges: list[Range]) -> list[Range]:
    """Sorted, overlapping or touching ranges joined, empty ones dropped."""
    out: list[list[float]] = []
    for a, b in sorted((float(a), float(b)) for a, b in ranges if b > a):
        if out and a <= out[-1][1] + 0.5:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return [(round(a, 1), round(b, 1)) for a, b in out]


def length(ranges: list[Range]) -> float:
    return sum(b - a for a, b in ranges)


def minus(ranges: list[Range], cuts: list[Range]) -> list[Range]:
    """`ranges` without the parts inside `cuts`."""
    out = list(ranges)
    for c0, c1 in cuts:
        nxt: list[Range] = []
        for a, b in out:
            if b <= c0 or a >= c1:
                nxt.append((a, b))
                continue
            if a < c0:
                nxt.append((a, c0))
            if b > c1:
                nxt.append((c1, b))
        out = nxt
    return out


def clean(raw: Any, duration: float) -> list[Range]:
    """What the page sent, as ranges inside the recording. Anything that is not a pair of numbers is dropped."""
    out: list[Range] = []
    for x in (raw or [])[:MAX_RANGES]:
        try:
            a, b = float(x[0]), float(x[1])
        except (TypeError, ValueError, IndexError):
            continue
        a, b = max(0.0, a), min(duration, b)
        if b > a:
            out.append((a, b))
    return merge(out)


def take(kept: list[Range], sent: list[Range], last_at: datetime | None, now: datetime, rate: float = MAX_RATE) -> list[Range]:
    """`kept` with what is new in `sent`, but no more new seconds than wall time allows since the last report: a page cannot claim the whole
    lesson in one request. New seconds beyond the allowance are dropped from the end."""
    new = minus(sent, kept)
    allowed = SLACK_S + (rate * max(0.0, (now - last_at).total_seconds()) if last_at else 0.0)
    took: list[Range] = []
    for a, b in new:
        if allowed <= 0:
            break
        b = min(b, a + allowed)
        took.append((a, b))
        allowed -= b - a
    return merge(kept + took)


def to_watch(duration: float, cuts: list[Range]) -> float:
    """The seconds there are to watch: the recording without what is cut for questions."""
    return length(minus([(0.0, duration)], merge(cuts)))


def share(ranges: list[Range], duration: float, cuts: list[Range]) -> float:
    """0..1 of what there is to watch."""
    total = to_watch(duration, cuts)
    return min(1.0, length(minus(ranges, merge(cuts))) / total) if total > 0 else 0.0


async def cuts_of(s: Any, lesson_ids: list[Any]) -> dict[Any, list[Range]]:
    """Per lesson, the parts a student's player leaves out: the cuts of the questions let out to students (an unpublished quiz cuts nothing)."""
    from sqlalchemy import select

    from cortex_leads.db import models as m

    rows = (await s.execute(select(m.LessonQuestion.lesson_id, m.LessonQuestion.at_s, m.LessonQuestion.cut_to)
                            .join(m.LessonQuiz, m.LessonQuiz.lesson_id == m.LessonQuestion.lesson_id)
                            .where(m.LessonQuestion.lesson_id.in_(lesson_ids), m.LessonQuestion.status == "approved",
                                   m.LessonQuestion.cut_to.is_not(None), m.LessonQuiz.published_at.is_not(None)))).all()
    out: dict[Any, list[Range]] = {}
    for lid, a, b in rows:
        out.setdefault(lid, []).append((float(a), float(b)))
    return out


def summary(v: Any, cuts: list[Range]) -> dict[str, Any]:
    """What the pages show of one student's watching of one lesson."""
    total = to_watch(v.duration_s, cuts) if v.duration_s else 0.0
    got = length(minus([tuple(r) for r in v.ranges], merge(cuts)))
    return {"pct": round(100 * min(1.0, got / total)) if total else 0, "watched_s": round(got), "to_watch_s": round(total), "position": round(v.position_s, 1),
            "done": v.done_at is not None, "opens": v.opens, "spent_s": round(v.spent_s), "ranges": [list(r) for r in v.ranges]}


def met(v: Any, cuts: list[Range]) -> bool:
    """A student's watching reaches `REQUIRED_AT` of what there is to watch."""
    total = to_watch(v.duration_s, cuts) if v.duration_s else 0.0
    return total > 0 and length(minus([tuple(r) for r in v.ranges], merge(cuts))) >= REQUIRED_AT * total


def reach(v: Any) -> float:
    """The furthest second this student has played: they may seek anywhere up to it, not past it."""
    return max((float(r[1]) for r in v.ranges), default=0.0)
