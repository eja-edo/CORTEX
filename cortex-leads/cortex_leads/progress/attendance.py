"""Chuyên cần (Q2): a student's roll call across a class's lesson days, counted by code from the `attendance` rows a teacher typed. No model,
no guess, and a day nobody marked is not counted either way: `marked` is how many of the student's days have a mark.

- present, late: the student was there (late is there, and said so);
- absent: not there, no reason given; excused: not there, with leave.
`rate` = days there / days marked, in percent. Excused days count as not there, but are shown apart so a teacher can tell the two."""
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy import select

from cortex_leads.db import models as m

STATUSES = ("present", "late", "absent", "excused")
THERE = ("present", "late")


@dataclass
class Tally:
    marked: int = 0
    present: int = 0
    late: int = 0
    absent: int = 0
    excused: int = 0

    def add(self, status: str) -> None:
        self.marked += 1
        setattr(self, status, getattr(self, status) + 1)

    @property
    def rate(self) -> float | None:
        return round((self.present + self.late) / self.marked * 100, 1) if self.marked else None

    def wire(self) -> dict[str, Any]:
        return {"marked": self.marked, "present": self.present, "late": self.late, "absent": self.absent, "excused": self.excused, "rate": self.rate}


def tally(statuses: list[str]) -> Tally:
    out = Tally()
    for x in statuses:
        out.add(x)
    return out


async def of_class(s: Any, class_id: UUID) -> dict[UUID, Tally]:
    """Each student's tally over every day of the class that marked them."""
    out: dict[UUID, Tally] = {}
    for student_id, status in (await s.execute(select(m.Attendance.student_id, m.Attendance.status).where(m.Attendance.class_id == class_id))).all():
        out.setdefault(student_id, Tally()).add(status)
    return out


async def of_days(s: Any, class_id: UUID) -> dict[UUID, Tally]:
    """Each lesson day's tally over the students marked in it."""
    out: dict[UUID, Tally] = {}
    for session_id, status in (await s.execute(select(m.Attendance.session_id, m.Attendance.status).where(m.Attendance.class_id == class_id))).all():
        out.setdefault(session_id, Tally()).add(status)
    return out
