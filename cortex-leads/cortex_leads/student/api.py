"""The student page's JSON (WP58a, docs/PHIEU-hocsinh.md), mounted at /api/student. Nothing here is the console's: a student's token opens
only these endpoints and a console token opens none of them (S4).

Every endpoint takes the student from `auth.STUDENT` and from nothing the browser sends (S1). A student sees the classes whose roster they are
on, and in them only their own row (S2): another class or another student's id answers 404, like something that
is not there. Only what a person has let out is shown (S3): a grade Classroom returned or a teacher approved in Cortex, a remark a teacher
approved, a recap let out (`released_at`). A recording
the teacher put in the class shows at once: it is the teacher's own, only what the AI wrote about it waits for them. One exception to S3, the
project owner's call of 2026-12-01: an open or spoken answer to a question in a recording is graded by the AI alone and the student sees that
grade at once, marked as the AI's. No model is asked anywhere in this package (S5): the worker grades."""
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from cortex_leads.connectors.drive_store import DriveError
from cortex_leads.connectors.object_store import StoreError
from cortex_leads.core.errors import CortexError
from cortex_leads.core.ids import uuid7
from cortex_leads.core.timefmt import local, wire, wire_date
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.lessons import files, uploads, viewing
from cortex_leads.lessons import materials as mat
from cortex_leads.lessons import questions as qs
from cortex_leads.media.audio import voice_m4a
from cortex_leads.notify import inbox, webpush
from cortex_leads.notify.schemas import Browser, Read, Subscription
from cortex_leads.practice import pick, rounds
from cortex_leads.progress import attendance as att
from cortex_leads.progress import board as b
from cortex_leads.student import auth
from cortex_leads.student.auth import STUDENT, StudentSession
from cortex_leads.timetable.view import lessons_between

router = APIRouter()
OUT = (m.LessonQuiz.published_at.is_not(None), m.LessonQuestion.status == "approved")  # the questions a teacher let out (S3)
SOON_DAYS = 3  # "sắp tới hạn": due within this many days
SCHEDULE_WEEKS = 5  # the student's timetable: this week and the four after it


def _page(path: str = "", error: str | None = None) -> RedirectResponse:
    """Back to the student page after Google. The site is ours (PUBLIC_BASE_URL); an error is a short code (`?error=`) the page explains."""
    try:
        base = auth.site()
    except auth.SignInError:
        base = ""
    return RedirectResponse(f"{base}{auth.PAGE}{path}" + (f"?error={error}" if error else ""), status_code=302)


# --- signing in ------------------------------------------------------------------------------------------------------------------------------
@router.get("/auth/start")
async def start(back: str = Query("", alias="next")) -> Response:
    """The "Đăng nhập bằng Google" link: straight on to Google. `next`: the page of the student page to come back to (a lesson a Classroom
    post links to); anything else is dropped and the student lands on their classes."""
    try:
        return RedirectResponse(auth.begin(back), status_code=302)
    except auth.SignInError as e:
        return _page("/sign-in", e.code)


@router.get("/auth/callback")
async def callback(request: Request, code: str = "", state: str = "", error: str = "") -> Response:
    """Where Google sends the student back. One business: signed in. Several: the student picks. None: told so, with the address they used."""
    if error or not code:
        return _page("/sign-in", "CANCELLED")
    now = datetime.now(UTC)
    try:
        who = await auth.finish(code, state)
    except auth.SignInError as e:
        return _page("/sign-in", e.code)
    places = await auth.places_of(who.sub, who.email)
    secure = request.url.scheme == "https"
    back = auth.return_of(state)
    if not places:
        return _page("/sign-in", "NO_ACCOUNT")
    if len(places) > 1:
        out = _page("/choose" + (f"?next={quote(back, safe='')}" if back else ""))
        out.set_cookie(auth.CHOICE_COOKIE, auth.choice_token(who, places, now), httponly=True, samesite="lax", secure=secure,
                       max_age=int(auth.CHOICE_TTL.total_seconds()), path=auth.CHOICE_PATH)
        return out
    return await _signed_in(places[0].tenant_id, who, now, secure, _page(back))


async def _signed_in(tenant_id: UUID, who: auth.GoogleUser, now: datetime, secure: bool, out: Response) -> Response:
    try:
        row = await auth.sign_in(tenant_id, who, now)
    except auth.SignInError as e:  # the account went between the two questions
        return _page("/sign-in", e.code)
    if row.status != "active":
        return _page("/sign-in", "LOCKED")
    auth.set_cookie(out, secure, auth.issue(row, now, now), now, auth.expiry(now, now))
    out.delete_cookie(auth.CHOICE_COOKIE, path=auth.CHOICE_PATH)
    return out


@router.get("/auth/choices")
async def choices(request: Request) -> dict[str, Any]:
    got = auth.read_choice(request.cookies.get(auth.CHOICE_COOKIE))
    if got is None:
        raise HTTPException(401, {"code": "NO_CHOICE", "message": "Hãy đăng nhập lại bằng Google."})
    places = {p.tenant_id: p for p in await auth.places_of(got[0].sub, got[0].email)}
    return {"email": got[0].email, "places": [{"id": str(t), "name": places[t].name} for t in got[1] if t in places]}


class Choose(BaseModel):
    tenant_id: UUID


@router.post("/auth/choose")
async def choose(body: Choose, request: Request, response: Response) -> dict[str, Any]:
    """Picks one of the businesses the Google sign-in found. Only one of those: the list is in the signed cookie, and asked again here."""
    got = auth.read_choice(request.cookies.get(auth.CHOICE_COOKIE))
    if got is None or body.tenant_id not in got[1] or body.tenant_id not in {p.tenant_id for p in await auth.places_of(got[0].sub, got[0].email)}:
        raise HTTPException(401, {"code": "NO_CHOICE", "message": "Hãy đăng nhập lại bằng Google."})
    now = datetime.now(UTC)
    try:
        row = await auth.sign_in(body.tenant_id, got[0], now)
    except auth.SignInError:
        raise HTTPException(401, {"code": "NO_CHOICE", "message": "Hãy đăng nhập lại bằng Google."}) from None
    if row.status != "active":
        raise HTTPException(403, {"code": "LOCKED", "message": "Tài khoản của em đã bị trung tâm khoá truy cập."})
    auth.set_cookie(response, request.url.scheme == "https", auth.issue(row, now, now), now, auth.expiry(now, now))
    response.delete_cookie(auth.CHOICE_COOKIE, path=auth.CHOICE_PATH)
    return {"ok": True}


@router.get("/session")
async def session(sess: StudentSession = STUDENT) -> dict[str, Any]:
    return {"name": sess.name, "email": sess.email, "centre": sess.tenant_name, "timezone": sess.timezone, "csrf": sess.csrf}


@router.delete("/session")
async def sign_out(response: Response, sess: StudentSession = STUDENT) -> dict[str, Any]:
    """Ends every sign-in of this student (their version goes up), on this device and any other."""
    async with tenant_session(sess.tenant_id) as s:
        row = await s.get(m.StudentLogin, sess.login_id)
        if row is not None:
            row.token_version += 1
    auth.clear_cookies(response)
    return {"ok": True}


# --- the bell (WP72) -------------------------------------------------------------------------------------------------------------------------
@router.get("/notices")
async def notices(sess: StudentSession = STUDENT) -> dict[str, Any]:
    async with tenant_session(sess.tenant_id) as s:
        out = await inbox.listing(s, "login_id", sess.login_id, sess.timezone, datetime.now(UTC))
    return out | {"push_key": webpush.public_key()}


@router.post("/notices/read")
async def read_notices(body: Read, sess: StudentSession = STUDENT) -> dict[str, Any]:
    async with tenant_session(sess.tenant_id) as s:
        await inbox.mark_read(s, "login_id", sess.login_id, body.ids, datetime.now(UTC))
    return {"ok": True}


@router.put("/push-subscription")
async def push_subscribe(body: Subscription, sess: StudentSession = STUDENT) -> dict[str, Any]:
    async with tenant_session(sess.tenant_id) as s:
        version = (await s.get(m.StudentLogin, sess.login_id)).token_version
        await inbox.subscribe(s, sess.tenant_id, "login_id", sess.login_id, endpoint=body.endpoint, p256dh=body.p256dh, auth=body.auth,
                              login_version=version)
    return {"ok": True}


@router.post("/push-subscription/remove")
async def push_unsubscribe(body: Browser, sess: StudentSession = STUDENT) -> dict[str, Any]:
    async with tenant_session(sess.tenant_id) as s:
        await inbox.unsubscribe(s, "login_id", sess.login_id, body.endpoint)
    return {"ok": True}


# --- what the student sees -------------------------------------------------------------------------------------------------------------------
async def _mine(s: Any, sess: StudentSession) -> list[tuple[m.Student, m.Class]]:
    """The student's own roster rows, in the classes that are running (S2)."""
    rows = await s.execute(select(m.Student, m.Class).join(m.Class, m.Class.id == m.Student.class_id).where(
        m.Student.user_ref == sess.google_sub, m.Student.active.is_(True), m.Class.active.is_(True),
        m.Class.listed.is_(True)).order_by(m.Class.name))
    return [(st, c) for st, c in rows.all()]


def _work(w: m.ClassWork, mk: b.Mark, day: m.ClassSession | None) -> dict[str, Any]:
    return {"id": str(w.id), "title": w.title, "due": wire(w.due_at), "max_points": float(w.max_points) if w.max_points is not None else None,
            "state": mk.state, "late": mk.late, "score": mk.score, "link": mk.link,
            "day": {"id": str(day.id), "title": day.title, "held_on": wire_date(day.held_on)} if day else None}


async def _given_in_cortex(s: Any, st: m.Student, cls: m.Class, seen: set[Any], now: datetime) -> list[m.Assignment]:
    """Work Cortex posted for the whole class that Classroom has said nothing about for this student: they are not on its roster, or it has
    not been read since. Classroom alone knows whether it was handed in, so it is shown as given and nothing more. Work read from Classroom
    and not given to a student who is on the roster stays out."""
    rows = list((await s.execute(select(m.Assignment).where(m.Assignment.class_id == cls.id, m.Assignment.origin == "app", m.Assignment.state == "created",
                                                            m.Assignment.publish.is_(True)).order_by(m.Assignment.created_at.desc()))).scalars())
    read = set((await s.execute(select(m.ClassWork.assignment_id).where(m.ClassWork.class_id == cls.id, m.ClassWork.assignment_id.is_not(None)))).scalars())
    return [a for a in rows if not a.assignees and a.id not in seen and not (a.scheduled_at and a.scheduled_at > now) and (st.origin == "cortex" or a.id not in read)]


def _is_video(name: str) -> bool:
    return uploads.MEDIA_TYPES.get("." + name.rsplit(".", 1)[-1].lower() if "." in name else "", "").startswith("video")


async def _owed(s: Any, student_id: UUID) -> set[UUID]:
    """The lesson days this student was marked away from (absent or on leave). The recordings of those days they must watch (`viewing.REQUIRED_AT`)."""
    return set((await s.execute(select(m.Attendance.session_id).where(m.Attendance.student_id == student_id, m.Attendance.status.in_(("absent", "excused"))))).scalars())


def _lesson(x: m.Lesson, cls: m.Class, asked: int = 0, view: dict[str, Any] | None = None, owed: bool = False, met: bool = False, reach: float = 0.0) -> dict[str, Any]:
    """The recording, and the recap once let out. Never the transcript. `view`: how much of it this student has watched, and where they stopped."""
    r = (x.recap or {}) if x.released_at is not None and x.status == "done" else {}
    return {"id": str(x.id), "name": x.name, "at": wire(x.created_at), "day_id": str(x.session_id) if x.session_id else None,
            "media": ("video" if _is_video(x.name) else "audio") if files.has_media(x, cls) else None, "questions": asked,
            "must_watch": {"at": round(viewing.REQUIRED_AT * 100), "met": met, "reach": round(reach, 1)} if owed and files.has_media(x, cls) else None,
            "view": {k: view[k] for k in ("pct", "position", "done")} if view else None,
            "recap": {"summary": r.get("summary") or "", "sections": [{"title": p.get("title") or "", "points": p.get("points") or []} for p in r.get("sections") or []],
                      "topics": r.get("topics") or [], "homework": [{"task": w.get("task") or "", "due": w.get("due")} for w in r.get("homework") or []]} if r else None}


def _soon(w: m.ClassWork, mk: b.Mark, now: datetime) -> bool:
    return mk.state == "open" and w.due_at is not None and 0 <= (w.due_at - now).total_seconds() <= SOON_DAYS * 86400


@router.get("/classes")
async def my_classes(sess: StudentSession = STUDENT) -> dict[str, Any]:
    """The student's classes, each with what needs doing: work due soon and work missing, counted and named (`todo`)."""
    now = datetime.now(UTC)
    out = []
    async with tenant_session(sess.tenant_id) as s:
        for st, c in await _mine(s, sess):
            board = await b.load(s, c.id, now, only=st.id)
            marks = board.marks.get(st.id, {})
            work_of = {w.id: w for w in board.works}
            summary = b.summary(board, st.id).wire()
            todo = [{"id": str(k), "title": work_of[k].title, "due": wire(work_of[k].due_at), "state": mk.state}
                    for k, mk in marks.items() if mk.state == "missing" or _soon(work_of[k], mk, now)]
            out.append({"id": str(c.id), "name": c.name, "summary": summary, "todo": todo,
                        "due_soon": sum(_soon(work_of[k], mk, now) for k, mk in marks.items())})
    return {"classes": out}


@router.get("/classes/{class_id}")
async def one_class(class_id: UUID, sess: StudentSession = STUDENT) -> dict[str, Any]:
    """One class from the student's side: their work in it (with the link to Classroom), their counts, and the remarks a teacher approved."""
    now = datetime.now(UTC)
    async with tenant_session(sess.tenant_id) as s:
        mine = next(((st, c) for st, c in await _mine(s, sess) if c.id == class_id), None)
        if mine is None:  # not their class, closed, or not a class at all: the same answer
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có lớp này"})
        st, c = mine
        board = await b.load(s, c.id, now, only=st.id)
        day_of = await b.day_of_works(s, c.id)
        days = {d.id: d for d in (await s.execute(select(m.ClassSession).where(m.ClassSession.class_id == c.id))).scalars()}
        more = await _given_in_cortex(s, st, c, {w.assignment_id for w in board.works if w.id in board.marks.get(st.id, {})}, now)
        lessons = list((await s.execute(select(m.Lesson).where(m.Lesson.class_id == c.id)
                                        .order_by(m.Lesson.created_at.desc()))).scalars())
        asked = dict((await s.execute(select(m.LessonQuestion.lesson_id, func.count()).join(m.LessonQuiz, m.LessonQuiz.lesson_id == m.LessonQuestion.lesson_id).where(
            m.LessonQuestion.class_id == c.id, *OUT).group_by(m.LessonQuestion.lesson_id))).all())
        materials = list((await s.execute(select(m.ClassMaterial).where(m.ClassMaterial.class_id == c.id).order_by(m.ClassMaterial.created_at))).scalars())
        cuts = await viewing.cuts_of(s, [x.id for x in lessons])
        seen = list((await s.execute(select(m.LessonView).where(m.LessonView.student_id == st.id, m.LessonView.lesson_id.in_([x.id for x in lessons])))).scalars())
        views = {v.lesson_id: viewing.summary(v, cuts.get(v.lesson_id, [])) for v in seen}
        reached = {v.lesson_id for v in seen if viewing.met(v, cuts.get(v.lesson_id, []))}
        farthest = {v.lesson_id: viewing.reach(v) for v in seen}
        owed = await _owed(s, st.id)
        notes: list[Any] = []
        if c.student_sees_notes:
            when = func.coalesce(m.Lesson.created_at, m.LessonNote.created_at)  # a teacher's own note is for a day, with no video (DESIGN 2026-12-07)
            notes = (await s.execute(select(m.LessonNote, func.coalesce(m.Lesson.name, m.ClassSession.title), func.coalesce(m.Lesson.session_id, m.LessonNote.session_id), when)
                                     .outerjoin(m.Lesson, m.Lesson.id == m.LessonNote.lesson_id).outerjoin(m.ClassSession, m.ClassSession.id == m.LessonNote.session_id)
                                     .where(m.LessonNote.student_id == st.id, m.LessonNote.class_id == c.id, m.LessonNote.status == "approved")
                                     .order_by(when.desc()))).all()
    marks = board.marks.get(st.id, {})
    works = []
    for w in board.works:
        if w.id in marks:  # only the work given to this student
            d = day_of.get(w.id)
            works.append(_work(w, marks[w.id], days.get(d) if d else None))
    for a in more:
        d = days.get(a.session_id) if a.session_id else None
        works.append({"id": str(a.id), "title": a.title, "due": wire(a.due_at), "max_points": float(a.max_points) if a.max_points is not None else None,
                      "state": "given", "late": False, "score": None, "link": None, "day": {"id": str(d.id), "title": d.title, "held_on": wire_date(d.held_on)} if d else None})
    on_classroom = st.origin == "classroom"
    used = {x.session_id for x in lessons} | {x.session_id for x in materials}
    return {"class": {"id": str(c.id), "name": c.name}, "on_classroom": on_classroom, "synced_at": wire(st.synced_at) if on_classroom else None,
            "days": [{"id": str(d.id), "title": d.title, "held_on": wire_date(d.held_on)}
                     for d in sorted(days.values(), key=lambda d: (d.held_on or d.created_at.date(), d.created_at), reverse=True)
                     if d.id in used],
            "materials": [mat.material_row(x) | {"day_id": str(x.session_id)} for x in materials],
            "lessons": [_lesson(x, c, asked.get(x.id, 0), views.get(x.id), x.session_id in owed, x.id in reached, farthest.get(x.id, 0.0)) for x in lessons], "summary": b.summary(board, st.id).wire(),
            "works": works, "due_soon": sum(_soon(w, marks[w.id], now) for w in board.works if w.id in marks),
            "notes_shown": c.student_sees_notes,
            "notes": [{"id": str(n.id), "kind": n.kind, "note": n.note, "lesson": name, "at": wire(at),
                       "day": days[sid].title if sid and sid in days else None} for n, name, sid, at in notes]}


@router.get("/attendance")
async def my_attendance(sess: StudentSession = STUDENT) -> dict[str, Any]:
    """The student's own roll call (Q2), class by class: each lesson day a teacher marked them on, and the counts. Only their own rows (S2);
    a mark is a teacher's, so it is shown as it is. The teacher's note on why they were away stays with the teacher: it is not sent here.
    `recording`: a recording of that day that plays, to catch up with."""
    out = []
    async with tenant_session(sess.tenant_id) as s:
        for st, c in await _mine(s, sess):
            rows = (await s.execute(select(m.Attendance.status, m.ClassSession).join(m.ClassSession, m.ClassSession.id == m.Attendance.session_id).where(
                m.Attendance.student_id == st.id, m.Attendance.class_id == c.id))).all()
            rows.sort(key=lambda r: (r[1].held_on or r[1].created_at.date(), r[1].created_at), reverse=True)
            recorded = {x.session_id: str(x.id) for x in (await s.execute(select(m.Lesson).where(m.Lesson.class_id == c.id, m.Lesson.session_id.is_not(None))
                                                                         .order_by(m.Lesson.created_at))).scalars() if files.has_media(x, c)}
            out.append({"id": str(c.id), "name": c.name, "summary": att.tally([status for status, _ in rows]).wire(),
                        "days": [{"id": str(d.id), "title": d.title, "held_on": wire_date(d.held_on), "status": status, "recording": recorded.get(d.id)}
                                 for status, d in rows]})
    return {"classes": out}


@router.get("/schedule")
async def my_schedule(sess: StudentSession = STUDENT) -> dict[str, Any]:
    """The lessons of the student's own classes (S2) for this week, from its Monday, and the four weeks after, the ones called off included: the timetable is the teacher's
    own word, so it shows as it is. The lesson day behind a lesson is not named here: what is in it shows on the class's page."""
    now = datetime.now(UTC)
    async with tenant_session(sess.tenant_id) as s:
        today = local(now, sess.timezone).date()
        monday = today - timedelta(days=today.weekday())
        items = await lessons_between(s, [c for _, c in await _mine(s, sess)], monday, monday + timedelta(days=SCHEDULE_WEEKS * 7 - 1))
    keep = ("class_id", "class_name", "date", "slot_date", "start_min", "minutes", "place", "status", "note")
    return {"today": wire_date(today), "weeks": SCHEDULE_WEEKS, "items": [{k: x[k] for k in keep} for x in items]}


@router.get("/lessons/{lesson_id}/media", response_model=None)
async def lesson_media(lesson_id: UUID, request: Request, sess: StudentSession = STUDENT) -> StreamingResponse:
    """The recording of a lesson in one of the student's own classes. Streamed through Cortex from the class's Drive folder and not
    kept: the student gets no Drive access and no link that works for anyone else."""
    async with tenant_session(sess.tenant_id) as s:
        mine = {c.id: c for _, c in await _mine(s, sess)}
        x = await s.get(m.Lesson, lesson_id)
    cls = mine.get(x.class_id) if x is not None else None
    if x is None or cls is None or not files.has_media(x, cls):
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có bản ghi này"})
    try:
        return await files.lesson_stream(x, cls, request.headers.get("range"))
    except (StoreError, DriveError) as e:
        status = {"NOT_FOUND": 404, "BAD_RANGE": 416, "RATE_LIMITED": 503}.get(e.code, 502)
        raise HTTPException(status, {"code": "NO_MEDIA", "message": "Chưa mở được bản ghi, em thử lại sau"}) from None


@router.get("/materials/{material_id}/file", response_model=None)
async def material_file(material_id: UUID, request: Request, download: bool = False, sess: StudentSession = STUDENT) -> StreamingResponse:
    """A document of one of the student's own classes (WP62), streamed through Cortex like a recording: no Drive access for the student."""
    async with tenant_session(sess.tenant_id) as s:
        mine = {c.id: c for _, c in await _mine(s, sess)}
        x = await s.get(m.ClassMaterial, material_id)
    cls = mine.get(x.class_id) if x is not None else None
    if x is None or cls is None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có tài liệu này"})
    try:
        return await mat.serve(x, cls, request.headers.get("range"), download)
    except (StoreError, DriveError) as e:
        status = {"NOT_FOUND": 404, "BAD_RANGE": 416, "RATE_LIMITED": 503}.get(e.code, 502)
        raise HTTPException(status, {"code": "NO_FILE", "message": "Chưa mở được tài liệu, em thử lại sau"}) from None


# --- how much of a recording was watched (WP65) ---------------------------------------------------------------------------------------------
class Progress(BaseModel):
    ranges: list[list[float]] = Field(default_factory=list, max_length=viewing.MAX_RANGES)  # the parts played, in seconds of the recording
    position: float = Field(default=0, ge=0, le=86_400)  # where the player is now
    duration: float = Field(gt=0, le=86_400)  # the recording's length, as the player read it
    played: float = Field(default=0, ge=0, le=3_600)  # seconds of playing since the last report, rewatching included
    opened: bool = False  # the first report since the lesson was opened


@router.post("/lessons/{lesson_id}/progress")
async def lesson_progress(lesson_id: UUID, body: Progress, sess: StudentSession = STUDENT) -> dict[str, Any]:
    """The player's report of what it played. Merged into the student's one row for the lesson; no more new seconds are taken than could have
    been played since the last report (`viewing.take`). The student is the token's, the lesson must be one of their classes'."""
    now = datetime.now(UTC)
    async with tenant_session(sess.tenant_id) as s:
        x = await s.get(m.Lesson, lesson_id)
        found = next(((st, c) for st, c in await _mine(s, sess) if x is not None and c.id == x.class_id), None)
        if found is None or not files.has_media(x, found[1]):
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có bản ghi này"})
        st = found[0]
        await s.execute(insert(m.LessonView).values(id=uuid7(), tenant_id=sess.tenant_id, lesson_id=lesson_id, student_id=st.id, first_at=now, last_at=now)
                        .on_conflict_do_nothing())
        v = (await s.execute(select(m.LessonView).where(m.LessonView.lesson_id == lesson_id, m.LessonView.student_id == st.id).with_for_update())).scalar_one()
        cuts = (await viewing.cuts_of(s, [lesson_id])).get(lesson_id, [])
        duration = body.duration
        kept = viewing.clean(v.ranges, duration)
        owes = x.session_id is not None and x.session_id in await _owed(s, st.id)
        rate = viewing.OWED_RATE if owes else viewing.MAX_RATE  # a student who missed the day gets credit at about normal speed only
        allowed = viewing.SLACK_S + rate * max(0.0, (now - v.last_at).total_seconds())
        v.ranges = [list(r) for r in viewing.take(kept, viewing.clean(body.ranges, duration), v.last_at, now, rate)]
        v.duration_s, v.position_s = duration, min(body.position, duration)
        v.watched_s = viewing.length(viewing.minus([tuple(r) for r in v.ranges], viewing.merge(cuts)))
        v.spent_s += min(body.played, allowed)
        v.opens += 1 if body.opened else 0
        v.last_at = now
        if v.done_at is None and viewing.share([tuple(r) for r in v.ranges], duration, cuts) >= viewing.DONE_AT:
            v.done_at = now
        got = viewing.summary(v, cuts)
        reached = viewing.met(v, cuts)
    return {k: got[k] for k in ("pct", "position", "done")} | ({"met": reached, "reach": round(viewing.reach(v), 1)} if owes else {})


# --- questions inside a recording (WP61) -----------------------------------------------------------------------------------------------------
async def _asked(s: Any, sess: StudentSession, lesson_id: UUID, question_id: UUID | None = None) -> tuple[m.Student, list[m.LessonQuestion]]:
    """The student's roster row in the lesson's class, and the questions let out there. Not theirs, or not let out: the same 404."""
    x = await s.get(m.Lesson, lesson_id)
    st = next((st for st, c in await _mine(s, sess) if x is not None and c.id == x.class_id), None)
    q = select(m.LessonQuestion).join(m.LessonQuiz, m.LessonQuiz.lesson_id == m.LessonQuestion.lesson_id).where(m.LessonQuestion.lesson_id == lesson_id, *OUT)
    rows = list((await s.execute((q.where(m.LessonQuestion.id == question_id) if question_id else q).order_by(m.LessonQuestion.at_s, m.LessonQuestion.id))).scalars()) if st else []
    if st is None or (question_id is not None and not rows):
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có câu hỏi này"})
    return st, rows


VOICE_PROBLEM = {"NO_SPEECH": "Chưa nghe thấy lời của em, em ghi âm lại nhé.", "NO_AUDIO": "Bản ghi âm bị mất, em ghi âm lại nhé."}


def _state(q: m.LessonQuestion, spec: qs.Spec, a: m.LessonAnswer | None, voice: m.LessonVoice | None = None) -> dict[str, Any] | None:
    """Where this student stands on a question. The right answer is here only once they are done with it. An open or spoken answer: `grading`
    while the AI grades it, then `grade` (the AI's, final); `problem` when it could not be graded and the try was given back."""
    if a is None:
        return None
    over = qs.done(spec, a.correct, a.tries)
    grading = voice is not None and voice.status in ("queued", "working")
    problem = (VOICE_PROBLEM.get(voice.error or "") or "Chưa chấm được câu trả lời, em gửi lại nhé.") if voice is not None and voice.status == "failed" else None
    return {"answer": a.answer, "correct": a.correct, "tries": a.tries, "done": over, "solution": qs.solution(spec, q.id) if over else None,
            "grade": voice.final if voice is not None and not grading else None, "grading": grading, "problem": problem}


@router.get("/lessons/{lesson_id}/quiz")
async def lesson_quiz(lesson_id: UUID, sess: StudentSession = STUDENT) -> dict[str, Any]:
    async with tenant_session(sess.tenant_id) as s:
        st, rows = await _asked(s, sess, lesson_id)
        mine = {a.question_id: a for a in (await s.execute(select(m.LessonAnswer).where(
            m.LessonAnswer.student_id == st.id, m.LessonAnswer.question_id.in_([q.id for q in rows])))).scalars()}
        voices = {v.answer_id: v for v in (await s.execute(select(m.LessonVoice).where(m.LessonVoice.answer_id.in_([a.id for a in mine.values()])))).scalars()}
    out = []
    for q in rows:
        spec = qs.Spec.model_validate(q.spec)
        out.append({"id": str(q.id), "at": q.at_s, "cut_to": q.cut_to, **qs.public(spec, q.id), "state": _state(q, spec, mine.get(q.id), voices.get(mine[q.id].id) if q.id in mine else None)})
    return {"items": out}


async def _open_row(s: Any, sess: StudentSession, q: m.LessonQuestion, st: m.Student, spec: qs.Spec) -> m.LessonAnswer:
    """The student's answer row, made and locked, if they may still answer: not done with it, and no answer of theirs waiting for the AI."""
    await s.execute(insert(m.LessonAnswer).values(id=uuid7(), tenant_id=sess.tenant_id, question_id=q.id, student_id=st.id, answer={}, tries=0,
                                                  answered_at=datetime.now(UTC)).on_conflict_do_nothing())
    a = (await s.execute(select(m.LessonAnswer).where(m.LessonAnswer.question_id == q.id, m.LessonAnswer.student_id == st.id).with_for_update())).scalar_one()
    if a.tries and qs.done(spec, a.correct, a.tries):
        raise HTTPException(409, {"code": "ALREADY_DONE", "message": "Em đã làm xong câu này"})
    if await _grading(s, a.id):
        raise HTTPException(409, {"code": "GRADING", "message": "AI đang chấm câu trả lời trước của em"})
    return a


async def _grading(s: Any, answer_id: UUID) -> bool:
    return (await s.execute(select(m.LessonVoice.id).where(m.LessonVoice.answer_id == answer_id, m.LessonVoice.status.in_(("queued", "working"))))).first() is not None


async def _to_grade(s: Any, tenant_id: UUID, a: m.LessonAnswer, sandbox_id: UUID, *, text: str | None, audio: bytes | None, seconds: float) -> m.LessonVoice:
    """Queues this try for the AI: the answer's one grading row, written over by each new try (the latest try is what counts)."""
    v = (await s.execute(select(m.LessonVoice).where(m.LessonVoice.answer_id == a.id).with_for_update())).scalar_one_or_none()
    if v is None:
        v = m.LessonVoice(id=uuid7(), tenant_id=tenant_id, answer_id=a.id, sandbox_id=sandbox_id)
        s.add(v)
    v.audio, v.seconds, v.transcript, v.status, v.attempts, v.error = audio, seconds, text, "queued", 0, None
    v.claimed_at = v.finished_at = v.decided_at = None
    v.proposal = v.final = v.decided_by = None
    a.correct = None  # not passed nor failed until the AI has graded it
    return v


@router.post("/lessons/{lesson_id}/questions/{question_id}/answer")
async def answer_question(lesson_id: UUID, question_id: UUID, body: qs.Answer, sess: StudentSession = STUDENT) -> dict[str, Any]:
    """Marked by code against what the teacher approved. The row is made first and locked, so two sends at once cannot buy an extra try."""
    async with tenant_session(sess.tenant_id) as s:
        st, rows = await _asked(s, sess, lesson_id, question_id)
        q = rows[0]
        spec = qs.Spec.model_validate(q.spec)
        try:
            right = qs.mark(spec, q.id, body)
        except qs.BadAnswer:
            raise HTTPException(422, {"code": "BAD_ANSWER", "message": "Em chưa trả lời câu này"}) from None
        a = await _open_row(s, sess, q, st, spec)
        if a.tries == 0:
            a.first_correct = right
        a.answer, a.correct, a.tries, a.answered_at = body.model_dump(), right, a.tries + 1, datetime.now(UTC)
        v = None
        if spec.kind == "open":  # graded like a spoken answer, only the words are already written: by the worker, never here (S5)
            lesson = await s.get(m.Lesson, lesson_id)
            v = await _to_grade(s, sess.tenant_id, a, lesson.sandbox_id, text=body.text.strip(), audio=None, seconds=0)
        return {"state": _state(q, spec, a, v)}


MAX_VOICE_BYTES = 8 * 1024 * 1024


@router.post("/lessons/{lesson_id}/questions/{question_id}/voice")
async def answer_aloud(lesson_id: UUID, question_id: UUID, request: Request, sess: StudentSession = STUDENT) -> dict[str, Any]:
    """The body is the recording itself. Checked that it may be answered before anything is read; re-encoded; graded later by the worker, never here
    (S5). Below the pass mark the student records again, up to the question's tries."""
    async with tenant_session(sess.tenant_id) as s:
        _, rows = await _asked(s, sess, lesson_id, question_id)
        spec = qs.Spec.model_validate(rows[0].spec)
        prior = (await s.execute(select(m.LessonAnswer).join(m.Student, m.Student.id == m.LessonAnswer.student_id).where(
            m.LessonAnswer.question_id == question_id, m.Student.user_ref == sess.google_sub))).scalar_one_or_none()
        busy = prior is not None and await _grading(s, prior.id)
    if spec.kind != "speak":
        raise HTTPException(422, {"code": "BAD_ANSWER", "message": "Câu này không trả lời bằng ghi âm"})
    if prior is not None and prior.tries and qs.done(spec, prior.correct, prior.tries):  # asked before the sound is read; asked again under the lock
        raise HTTPException(409, {"code": "ALREADY_DONE", "message": "Em đã làm xong câu này"})
    if busy:
        raise HTTPException(409, {"code": "GRADING", "message": "AI đang chấm câu trả lời trước của em"})
    raw = bytearray()
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > MAX_VOICE_BYTES:
            raise HTTPException(413, {"code": "TOO_LARGE", "message": "Bản ghi âm quá lớn"})
    try:
        audio, seconds = await voice_m4a(bytes(raw), spec.max_s)
    except CortexError:
        raise HTTPException(422, {"code": "BAD_AUDIO", "message": "Không nghe được bản ghi âm, em ghi lại nhé"}) from None
    async with tenant_session(sess.tenant_id) as s:
        st, rows = await _asked(s, sess, lesson_id, question_id)  # asked again: it may have been taken back while the sound came in
        q, spec = rows[0], qs.Spec.model_validate(rows[0].spec)
        if spec.kind != "speak":
            raise HTTPException(409, {"code": "CHANGED", "message": "Câu hỏi vừa được đổi, em tải lại trang"})
        a = await _open_row(s, sess, q, st, spec)
        a.answer, a.tries, a.answered_at = qs.Answer().model_dump(), a.tries + 1, datetime.now(UTC)
        lesson = await s.get(m.Lesson, lesson_id)
        v = await _to_grade(s, sess.tenant_id, a, lesson.sandbox_id, text=None, audio=audio, seconds=seconds)
        return {"state": _state(q, spec, a, v)}


# --- practice (WP69, docs/PHIEU-ontap.md) ----------------------------------------------------------------------------------------------------
def _cost(items: list[dict[str, Any]]) -> int:
    return sum(pick.COST_S.get(str(x["spec"].get("kind")), pick.CODE_COST_S) for x in items)


def _p_state(spec: qs.Spec, qid: UUID, a: m.PracticeAnswer | None) -> dict[str, Any] | None:
    """Like `_state` for a question inside a recording: the right answer only once the student is done with it; an open or spoken answer is
    `grading` while the AI grades it, then `grade` (the AI's, final)."""
    if a is None or (a.tries == 0 and a.status != "failed" and a.final is None):  # a try that was given back still says why
        return None
    grading = a.status in ("queued", "working")
    over = qs.done(spec, a.correct, a.tries)
    problem = (VOICE_PROBLEM.get(a.error or "") or "Chưa chấm được câu trả lời, em gửi lại nhé.") if a.status == "failed" else None
    return {"answer": a.answer, "correct": a.correct, "tries": a.tries, "done": over, "solution": qs.solution(spec, qid) if over else None,
            "grade": a.final if not grading else None, "grading": grading, "problem": problem}


async def _answers(s: Any, round_id: UUID) -> dict[int, m.PracticeAnswer]:
    return {a.n: a for a in (await s.execute(select(m.PracticeAnswer).where(m.PracticeAnswer.round_id == round_id))).scalars()}


def _done_count(r: m.PracticeRound, got: dict[int, m.PracticeAnswer]) -> int:
    return sum(1 for x in r.items if x["n"] in got and got[x["n"]].tries and qs.done(qs.Spec.model_validate(x["spec"]), got[x["n"]].correct, got[x["n"]].tries))


@router.get("/practice")
async def my_practice(sess: StudentSession = STUDENT) -> dict[str, Any]:
    """Today's practice round of each of the student's classes: how long, how far along. None: nothing to practise today."""
    now = datetime.now(UTC)
    out = []
    async with tenant_session(sess.tenant_id) as s:
        for st, c in await _mine(s, sess):
            r = await rounds.today(s, sess.tenant_id, st, now)
            got = await _answers(s, r.id) if r else {}
            out.append({"id": str(c.id), "name": c.name, "round": {"id": str(r.id), "total": len(r.items), "done": _done_count(r, got),
                                                                   "minutes": max(1, round(_cost(r.items) / 60))} if r else None})
    return {"classes": out}


@router.get("/practice/{class_id}")
async def class_practice(class_id: UUID, sess: StudentSession = STUDENT) -> dict[str, Any]:
    """Today's round in one of the student's classes: its questions as a student may see them, where they stand on each, and which lesson
    days it draws on most."""
    now = datetime.now(UTC)
    async with tenant_session(sess.tenant_id) as s:
        mine = next(((st, c) for st, c in await _mine(s, sess) if c.id == class_id), None)
        if mine is None:
            raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có lớp này"})
        st, c = mine
        r = await rounds.today(s, sess.tenant_id, st, now)
        got = await _answers(s, r.id) if r else {}
        days = {d.id: d for d in (await s.execute(select(m.ClassSession).where(m.ClassSession.class_id == c.id))).scalars()}
        _, tz = await rounds.business_day(s, sess.tenant_id, now)
        rates = await rounds.rates_of(s, st, now, tz)
    items = []
    for x in r.items if r else []:
        spec, qid, d = qs.Spec.model_validate(x["spec"]), UUID(x["id"]), days.get(UUID(x["session_id"]))
        items.append({"n": x["n"], **qs.public(spec, qid), "lead": "", "day": {"id": x["session_id"], "title": d.title if d else ""}, "state": _p_state(spec, qid, got.get(x["n"]))})
    need = sorted(((sid, v) for sid, v in rates.items() if sid in days), key=lambda kv: -kv[1])[:3]
    return {"class": {"id": str(c.id), "name": c.name}, "round": {"id": str(r.id), "minutes": max(1, round(_cost(r.items) / 60)), "done": _done_count(r, got)} if r else None,
            "items": items, "days": [{"id": str(sid), "title": days[sid].title, "rate": round(v, 2)} for sid, v in need]}


async def _round_item(s: Any, sess: StudentSession, round_id: UUID, n: int) -> tuple[m.Student, m.Class, m.PracticeRound, dict[str, Any], qs.Spec]:
    """The student's own round (S2: a roster row of theirs in a running class) and its item n. Anything else: the same 404."""
    r = await s.get(m.PracticeRound, round_id)
    mine = next(((st, c) for st, c in await _mine(s, sess) if r is not None and st.id == r.student_id), None)
    item = next((x for x in r.items if x["n"] == n), None) if r is not None and mine is not None else None
    if item is None or mine is None or r is None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Không có câu hỏi này"})
    return mine[0], mine[1], r, item, qs.Spec.model_validate(item["spec"])


async def _open_practice(s: Any, sess: StudentSession, st: m.Student, r: m.PracticeRound, item: dict[str, Any], spec: qs.Spec) -> m.PracticeAnswer:
    """The answer row of this item, made and locked, if the student may still answer it."""
    src_id = UUID(item["id"])
    await s.execute(insert(m.PracticeAnswer).values(
        id=uuid7(), tenant_id=sess.tenant_id, round_id=r.id, n=item["n"], class_id=r.class_id, student_id=st.id, session_id=UUID(item["session_id"]),
        practice_question_id=src_id if item["src"] == "set" else None, lesson_question_id=src_id if item["src"] == "video" else None,
        spec=item["spec"], answer={}, tries=0, answered_at=datetime.now(UTC)).on_conflict_do_nothing())
    a = (await s.execute(select(m.PracticeAnswer).where(m.PracticeAnswer.round_id == r.id, m.PracticeAnswer.n == item["n"]).with_for_update())).scalar_one()
    if a.tries and qs.done(spec, a.correct, a.tries):
        raise HTTPException(409, {"code": "ALREADY_DONE", "message": "Em đã làm xong câu này"})
    if a.status in ("queued", "working"):
        raise HTTPException(409, {"code": "GRADING", "message": "AI đang chấm câu trả lời trước của em"})
    return a


async def _grader(s: Any, cls: m.Class, item: dict[str, Any]) -> UUID:
    """The sandbox whose live `lesson.voice` skill grades this answer: the recording's for a question inside one, else the class's."""
    sandbox_id = cls.recap_sandbox_id
    if item["src"] == "video":
        sandbox_id = (await s.execute(select(m.Lesson.sandbox_id).join(m.LessonQuestion, m.LessonQuestion.lesson_id == m.Lesson.id).where(
            m.LessonQuestion.id == UUID(item["id"])))).scalar_one_or_none() or sandbox_id
    if sandbox_id is None:
        raise HTTPException(409, {"code": "NO_GRADER", "message": "Lớp chưa bật AI chấm câu tự luận, em làm câu khác nhé"})
    return sandbox_id


def _queue(a: m.PracticeAnswer, sandbox_id: UUID, *, text: str | None, audio: bytes | None, seconds: float) -> None:
    a.sandbox_id, a.audio, a.seconds, a.transcript, a.status, a.attempts, a.error = sandbox_id, audio, seconds, text, "queued", 0, None
    a.claimed_at = a.finished_at = None
    a.proposal = a.final = None
    a.correct = None  # not passed nor failed until the AI has graded it


@router.post("/practice/rounds/{round_id}/items/{n}/answer")
async def practice_answer(round_id: UUID, n: int, body: qs.Answer, sess: StudentSession = STUDENT) -> dict[str, Any]:
    """Marked by code against the spec the round was made with; an open answer goes to the worker (S5)."""
    async with tenant_session(sess.tenant_id) as s:
        st, cls, r, item, spec = await _round_item(s, sess, round_id, n)
        qid = UUID(item["id"])
        try:
            right = qs.mark(spec, qid, body)
        except qs.BadAnswer:
            raise HTTPException(422, {"code": "BAD_ANSWER", "message": "Em chưa trả lời câu này"}) from None
        sandbox_id = await _grader(s, cls, item) if spec.kind == "open" else None
        a = await _open_practice(s, sess, st, r, item, spec)
        if a.tries == 0:
            a.first_correct = right
        a.answer, a.correct, a.tries, a.answered_at = body.model_dump(), right, a.tries + 1, datetime.now(UTC)
        if sandbox_id is not None:
            _queue(a, sandbox_id, text=body.text.strip(), audio=None, seconds=0)
        return {"state": _p_state(spec, qid, a)}


@router.post("/practice/rounds/{round_id}/items/{n}/voice")
async def practice_aloud(round_id: UUID, n: int, request: Request, sess: StudentSession = STUDENT) -> dict[str, Any]:
    """The body is the recording. Checked before anything is read, re-encoded, graded later by the worker (S5)."""
    async with tenant_session(sess.tenant_id) as s:
        _, cls, r, item, spec = await _round_item(s, sess, round_id, n)
        if spec.kind != "speak":
            raise HTTPException(422, {"code": "BAD_ANSWER", "message": "Câu này không trả lời bằng ghi âm"})
        await _grader(s, cls, item)
        prior = (await _answers(s, r.id)).get(n)
    if prior is not None and prior.tries and qs.done(spec, prior.correct, prior.tries):
        raise HTTPException(409, {"code": "ALREADY_DONE", "message": "Em đã làm xong câu này"})
    if prior is not None and prior.status in ("queued", "working"):
        raise HTTPException(409, {"code": "GRADING", "message": "AI đang chấm câu trả lời trước của em"})
    raw = bytearray()
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > MAX_VOICE_BYTES:
            raise HTTPException(413, {"code": "TOO_LARGE", "message": "Bản ghi âm quá lớn"})
    try:
        audio, seconds = await voice_m4a(bytes(raw), spec.max_s)
    except CortexError:
        raise HTTPException(422, {"code": "BAD_AUDIO", "message": "Không nghe được bản ghi âm, em ghi lại nhé"}) from None
    async with tenant_session(sess.tenant_id) as s:
        st, cls, r, item, spec = await _round_item(s, sess, round_id, n)
        sandbox_id = await _grader(s, cls, item)
        a = await _open_practice(s, sess, st, r, item, spec)
        a.answer, a.tries, a.answered_at = qs.Answer().model_dump(), a.tries + 1, datetime.now(UTC)
        _queue(a, sandbox_id, text=None, audio=audio, seconds=seconds)
        return {"state": _p_state(spec, UUID(item["id"]), a)}
