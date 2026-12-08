"""Học sinh cần chú ý: rules written in code over what is already counted (docs/PHIEU-quanly.md §3.2), no model and no guess. Each rule says
how many times it holds, so a page can show the evidence ("thiếu 2 bài"), and nothing here reads the database: `progress.people` gathers the
facts, these functions only judge them. A grade the AI only suggested never reaches here (`progress.board` does not count it).

The thresholds are constants on purpose: a business changes them only once a customer has asked (PHIEU-quanly §3.2)."""
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from cortex_leads.progress import board as b
from cortex_leads.progress.attendance import Tally

LATE_OF = 5  # "hay nộp muộn": among the last this many pieces of work already due
LATE_AT = 3  # ... at least this many handed in late
AWAY_AT = 2  # "vắng nhiều": absent or on leave this many marked days
NOTES_DAYS = 30  # "có nhận xét cần cải thiện": an approved one within this many days

# The order a page lists them in: work first, then the days, then what the teacher said.
CODES = ("missing", "often_late", "away", "owes_video", "needs_work")


@dataclass
class Facts:
    """One student in one class, as counted from the rows."""
    summary: b.Summary = field(default_factory=b.Summary)
    late_recent: int = 0  # of the last LATE_OF pieces of work already due, how many were handed in late
    roll: Tally = field(default_factory=Tally)
    notes: dict[str, int] = field(default_factory=lambda: {"praise": 0, "needs_work": 0, "reminder": 0})  # approved notes, by kind
    needs_work_recent: int = 0  # approved "cần cải thiện" within NOTES_DAYS
    videos: int = 0  # recordings in the class a student can play
    watched: int = 0  # ... of them watched to the end (`lesson_view.done_at`)
    owed: int = 0  # recordings of days they were away from, not yet watched to `viewing.REQUIRED_AT`

    def wire(self) -> dict[str, Any]:
        return {"summary": self.summary.wire(), "attendance": self.roll.wire(), "notes": dict(self.notes),
                "videos": {"total": self.videos, "watched": self.watched, "owed": self.owed}}


def late_in_recent(board: b.Board, student_id: Any, now: datetime) -> int:
    """Of the last LATE_OF pieces of the student's work whose due time has passed, how many were handed in late."""
    mine = board.marks.get(student_id, {})
    due = [w for w in board.works if w.id in mine and w.due_at is not None and w.due_at < now]
    due.sort(key=lambda w: w.due_at)  # type: ignore[arg-type, return-value]
    return sum(mine[w.id].late for w in due[-LATE_OF:])


def recent(at: datetime, now: datetime) -> bool:
    return now - at <= timedelta(days=NOTES_DAYS)


def flags(f: Facts) -> list[dict[str, Any]]:
    """The rules this student breaks in the class, each with how many times: [{code, count}], in the order of CODES."""
    out = []
    if f.summary.missing:
        out.append({"code": "missing", "count": f.summary.missing})
    if f.late_recent >= LATE_AT:
        out.append({"code": "often_late", "count": f.late_recent})
    if (away := f.roll.absent + f.roll.excused) >= AWAY_AT:
        out.append({"code": "away", "count": away})
    if f.owed:
        out.append({"code": "owes_video", "count": f.owed})
    if f.needs_work_recent:
        out.append({"code": "needs_work", "count": f.needs_work_recent})
    return out
