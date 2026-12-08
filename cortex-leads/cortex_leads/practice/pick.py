"""Choosing a student's practice round (WP69, docs/PHIEU-ontap.md §2). Plain code: no database, no model, so every rule has a test.

1. How much a lesson day needs practice: its error rate, smoothed `(wrong+1)/(asked+2)`, old answers fading (half-life 14 days), answers
   given in practice counting half (they are asked again on purpose).
2. The round's time (7 minutes) is turned into a number of questions and shared out by those rates: at least one question from every day that
   has one to ask, never more than 60% from one day.
3. Inside a day: a question the student got wrong and that is due again, then one they have never seen, then one due again after being
   right, then one long since learnt. A question is due again 1, 3, 7 days after it was last asked, by how many times in a row it was right
   the first time; three times right and it is learnt (asked again only as a filler, 14 days on).
4. The round goes day by day in turn (practice of several days mixed beats one day at a time), within its time, with at most two answers
   the AI must grade (open, spoken). A question tied to several days is asked once."""
import math
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date

HALF_LIFE_DAYS = 14.0
PRACTICE_WEIGHT = 0.5
FLOOR = 1
CAP = 0.6
BUDGET_S = 420  # "Ôn 7 phút"
COST_S = {"open": 120, "speak": 90}
CODE_COST_S = 40  # a question code marks: about 30 s to answer and 10 s to read the explanation
MAX_GRADED = 2
INTERVALS = (1, 3, 7)  # days until asked again, by right-first-time answers in a row: 0, 1, 2
LEARNT = len(INTERVALS)
LEARNT_REST_DAYS = 14


@dataclass(frozen=True)
class Event:
    """One answer that counts toward a day's error rate: how many days ago, right the first time or not, and how much it weighs."""

    age_days: float
    right: bool
    weight: float = 1.0


@dataclass(frozen=True)
class Seen:
    """One earlier asking of a question, on a business day, right the first time or not."""

    day: date
    right: bool


@dataclass
class Item:
    key: tuple[str, str]  # (src, id): src "set" for a practice question, "video" for a question asked inside a recording
    kind: str
    seen: list[Seen] = field(default_factory=list)

    def cost(self) -> int:
        return COST_S.get(self.kind, CODE_COST_S)


@dataclass
class Day:
    session_id: str
    events: list[Event]
    items: list[Item]


def error_rate(events: Iterable[Event]) -> float:
    wrong = asked = 0.0
    for e in events:
        w = e.weight * 0.5 ** (max(e.age_days, 0.0) / HALF_LIFE_DAYS)
        asked += w
        wrong += w * (not e.right)
    return (wrong + 1) / (asked + 2)


def streak(seen: list[Seen]) -> int:
    """Right first time, in a row, counted back from the latest asking."""
    n = 0
    for x in sorted(seen, key=lambda x: x.day, reverse=True):
        if not x.right:
            break
        n += 1
    return n


def rank(item: Item, today: date) -> tuple[int, int] | None:
    """(group, order within it) where lower comes first; None: not due today."""
    if not item.seen:
        return (1, 0)
    last = max(x.day for x in item.seen)
    gap = (today - last).days
    box = streak(item.seen)
    if box >= LEARNT:
        return (3, -gap) if gap >= LEARNT_REST_DAYS else None
    if gap < INTERVALS[box]:
        return None
    return (0, -gap) if box == 0 else (2, -(gap - INTERVALS[box]))


def share(weights: list[float], n: int, floor: int = FLOOR, cap: float = CAP) -> list[int]:
    """n questions shared by weight: largest remainders, a floor for each, no one above `cap` of n (what is over goes to the others)."""
    k = len(weights)
    if k == 0 or n <= 0:
        return [0] * k
    if n < k * floor:
        floor = 0
    total = sum(weights) or 1.0
    left = n - floor * k
    raw = [left * w / total for w in weights]
    out = [floor + math.floor(r) for r in raw]
    for i in sorted(range(k), key=lambda i: raw[i] - math.floor(raw[i]), reverse=True)[: n - sum(out)]:
        out[i] += 1
    top = max(1, math.floor(cap * n)) if k > 1 else n
    over = sum(max(0, x - top) for x in out)
    out = [min(x, top) for x in out]
    while over > 0 and any(x < top for x in out):
        for i in sorted(range(k), key=lambda i: -weights[i]):
            if over and out[i] < top:
                out[i] += 1
                over -= 1
    return out


@dataclass(frozen=True)
class Pick:
    session_id: str
    key: tuple[str, str]
    kind: str


def _once(queues: dict[str, list[Item]], ids: list[str]) -> dict[str, list[Item]]:
    """One question may be tied to several lesson days (one set put on two of them): it belongs to one of them in a round. The days take
    turns, the one that needs it most first, so the shared ones are split between them."""
    rest = {sid: list(queues[sid]) for sid in ids}
    out: dict[str, list[Item]] = {}
    taken: set[tuple[str, str]] = set()
    while any(rest.values()):
        for sid in ids:
            while rest[sid]:
                item = rest[sid].pop(0)
                if item.key not in taken:
                    taken.add(item.key)
                    out.setdefault(sid, []).append(item)
                    break
    return out


def choose(days: list[Day], today: date, budget_s: int = BUDGET_S) -> tuple[list[Pick], dict[str, float]]:
    """The round, and each day's error rate (for showing which days need it most). Empty when nothing is due."""
    rates = {d.session_id: error_rate(d.events) for d in days}
    queues: dict[str, list[Item]] = {}
    for d in days:
        due = [(r, i) for i in d.items if (r := rank(i, today)) is not None]
        due.sort(key=lambda x: (x[0], x[1].key))
        if due:
            queues[d.session_id] = [i for _, i in due]
    ids = sorted(queues, key=lambda sid: (-rates[sid], sid))
    queues = _once(queues, ids)
    if not queues:
        return [], rates
    ids = [sid for sid in ids if sid in queues]
    n = max(1, budget_s // CODE_COST_S)
    counts = dict(zip(ids, share([rates[sid] for sid in ids], n), strict=True))
    spare = 0  # a day with fewer due questions than its share hands the rest to the days that need it most
    for sid in ids:
        if counts[sid] > len(queues[sid]):
            spare += counts[sid] - len(queues[sid])
            counts[sid] = len(queues[sid])
    for sid in ids:
        room = len(queues[sid]) - counts[sid]
        take = min(room, spare)
        counts[sid] += take
        spare -= take
    lanes = {sid: queues[sid][: counts[sid]] for sid in ids}
    out: list[Pick] = []
    used = graded = 0
    while any(lanes.values()):
        for sid in ids:
            if not lanes[sid]:
                continue
            item = lanes[sid].pop(0)
            is_graded = item.kind in COST_S
            if is_graded and graded >= MAX_GRADED:
                continue
            if out and used + item.cost() > budget_s:
                continue
            out.append(Pick(sid, item.key, item.kind))
            used += item.cost()
            graded += is_graded
    return out, rates
