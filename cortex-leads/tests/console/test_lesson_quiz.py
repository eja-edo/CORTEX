# ruff: noqa: F811
"""WP61: questions inside a recording, on the console and on the student page."""
import pytest
from sqlalchemy import select
from support import PASSWORD, h, sign_in
from test_lesson_notes import owner, room  # noqa: F401
from test_student_portal import google, google_sign_in, roster, school  # noqa: F401

from cortex_leads.auth.users import create_user
from cortex_leads.core.ids import uuid7
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session

SINGLE = {"kind": "single", "prompt": "He đi với từ nào?", "options": ["go", "goes", "going"], "correct": [1], "explanation": "Ngôi ba số ít."}


def put(**over):
    return {"at": 10, "cut_to": 20, "spec": SINGLE} | over


async def test_a_teacher_asks_edits_approves_and_lets_out(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    url = f"/api/v1/lessons/{room['lesson'].id}/quiz"
    r = (await app_client.get(url)).json()
    assert r["ai"] is True and r["items"] == [] and r["status"] == "done" and r["drafted"] is False
    assert (await app_client.post(url, json={"max_items": 0}, headers=h(csrf))).status_code == 422
    assert (await app_client.post(url, json={"max_items": 5}, headers=h(csrf))).status_code == 202
    assert (await app_client.post(url, json={}, headers=h(csrf))).json()["detail"]["code"] == "BUSY"
    assert (await app_client.post(f"{url}/publish", json={"on": True}, headers=h(csrf))).json()["detail"]["code"] == "NOTHING_APPROVED"
    q = (await app_client.post(f"{url}/questions", json=put(), headers=h(csrf))).json()
    assert q["status"] == "approved" and q["origin"] == "teacher"
    r = await app_client.post(f"{url}/questions", json=put(at=15, cut_to=30), headers=h(csrf))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "OVERLAP"
    assert (await app_client.post(f"{url}/questions", json=put(at=15, cut_to=None), headers=h(csrf))).status_code == 409
    assert (await app_client.post(f"{url}/questions", json=put(at=20, cut_to=30), headers=h(csrf))).status_code == 201  # one right after the other is fine
    r = await app_client.put(f"/api/v1/lesson-questions/{q['id']}", json=put(spec=SINGLE | {"correct": []}), headers=h(csrf))
    assert r.status_code == 422 and r.json()["detail"]["message"] == "Hãy đánh dấu đáp án đúng"
    assert (await app_client.put(f"/api/v1/lesson-questions/{q['id']}", json=put(cut_to=5), headers=h(csrf))).json()["detail"]["code"] == "BAD_CUT"
    assert (await app_client.post(f"{url}/publish", json={"on": True}, headers=h(csrf))).json()["published_at"]
    assert (await app_client.post(f"/api/v1/lesson-questions/{q['id']}/decision", json={"action": "reject"}, headers=h(csrf))).status_code == 200
    assert len((await app_client.get(url)).json()["items"]) == 1


async def test_a_teacher_of_another_class_finds_nothing(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    q = (await app_client.post(f"/api/v1/lessons/{room['lesson'].id}/quiz/questions", json=put(), headers=h(csrf))).json()
    async with tenant_session(world.t.id) as s:
        u = await create_user(s, world.t.id, email="mai@x.vn", name="Cô Mai", role="teacher", password=PASSWORD, created_by="test")
        s.add(m.ClassTeacher(tenant_id=world.t.id, class_id=room["other"].id, user_id=u.id, assigned_by="owner"))
    app_client.cookies.clear()
    r = await app_client.post("/api/v1/session/login", json={"email": "mai@x.vn", "password": PASSWORD})
    csrf = r.json()["csrf"]
    base = f"/api/v1/lessons/{room['lesson'].id}/quiz"
    for got in (await app_client.get(base), await app_client.get(f"{base}/results"), await app_client.post(f"{base}/publish", json={"on": False}, headers=h(csrf)),
                await app_client.put(f"/api/v1/lesson-questions/{q['id']}", json=put(), headers=h(csrf)),
                await app_client.post(f"/api/v1/lesson-questions/{q['id']}/decision", json={"action": "reject"}, headers=h(csrf))):
        assert got.status_code == 404


@pytest.fixture
async def asked(school, seed):
    t, a = school["t"], school["a"]
    async with tenant_session(t.id) as s:
        lesson = (await s.execute(select(m.Lesson).where(m.Lesson.class_id == a.id))).scalar_one()
    await seed(m.LessonQuiz(id=uuid7(), tenant_id=t.id, lesson_id=lesson.id, class_id=a.id, sandbox_id=lesson.sandbox_id, published_at=lesson.created_at))
    out = {"lesson": lesson}
    for key, status, spec in (("single", "approved", SINGLE), ("draft", "draft", SINGLE), ("open", "approved", {"kind": "open", "prompt": "Vì sao?", "sample": "Vì thế."})):
        out[key] = await seed(m.LessonQuestion(id=uuid7(), tenant_id=t.id, lesson_id=lesson.id, class_id=a.id, at_s=30 if key == "open" else 10, cut_to=20 if key != "open" else None,
                                               quote="Hà ơi he đi với gì?", spec=spec, origin="ai", status=status))
    return out


async def student(client, google, sub="u1"):
    await google_sign_in(client, google, sub=sub)
    return (await client.get("/api/student/session")).json()["csrf"]


async def test_a_student_is_asked_the_approved_ones_without_the_answer(app_client, google, school, asked):
    await student(app_client, google)
    r = await app_client.get(f"/api/student/lessons/{asked['lesson'].id}/quiz")
    items = r.json()["items"]
    assert [x["id"] for x in items] == [str(asked["single"].id), str(asked["open"].id)]
    assert "correct" not in items[0] and "Ngôi ba" not in r.text and "Vì thế" not in r.text and "Hà ơi" not in r.text
    d = (await app_client.get(f"/api/student/classes/{school['a'].id}")).json()
    assert [x["questions"] for x in d["lessons"]] == [2]


async def test_two_tries_then_the_answer_and_the_first_try_is_what_counts(app_client, google, school, asked, world, api_key_factory):
    csrf = await student(app_client, google)
    base = f"/api/student/lessons/{asked['lesson'].id}"
    options = (await app_client.get(f"{base}/quiz")).json()["items"][0]["options"]
    url = f"{base}/questions/{asked['single'].id}/answer"
    wrong, right = {"choice": [options.index("go")]}, {"choice": [options.index("goes")]}
    assert (await app_client.post(url, json=right)).status_code == 403  # no CSRF token
    assert (await app_client.post(url, json={"choice": [9]}, headers=h(csrf))).status_code == 422
    one = (await app_client.post(url, json=wrong, headers=h(csrf))).json()["state"]
    assert one["correct"] is False and one["done"] is False and one["solution"] is None
    two = (await app_client.post(url, json=right, headers=h(csrf))).json()["state"]
    assert two["correct"] is True and two["done"] is True and two["solution"]["choice"] == right["choice"] and two["solution"]["explanation"]
    assert (await app_client.post(url, json=right, headers=h(csrf))).status_code == 409
    o = (await app_client.post(f"{base}/questions/{asked['open'].id}/answer", json={"text": "Vì em nghĩ vậy"}, headers=h(csrf))).json()["state"]
    assert o["correct"] is None and o["done"] is False and o["grading"] is True and o["solution"] is None  # the AI grades it, in the worker
    app_client.cookies.clear()
    csrf = await owner(app_client, world, api_key_factory)
    r = (await app_client.get(f"/api/v1/lessons/{asked['lesson'].id}/quiz/results")).json()
    an = next(s for s in r["students"] if s["name"] == "Nguyễn An")
    assert (an["answered"], an["right_first"], r["marked"]) == (2, 0, 2)
    assert [x["text"] for x in an["answers"]] == ["goes", "Vì em nghĩ vậy"]
    # moving the cut keeps the answers; asking something else drops them
    q = f"/api/v1/lesson-questions/{asked['single'].id}"
    async with tenant_session(school["t"].id) as s:  # the draft lies at the same place: out of the way
        (await s.get(m.LessonQuestion, asked["draft"].id)).status = "rejected"
    full = (await app_client.put(q, json=put(cut_to=22), headers=h(csrf))).json()["spec"]
    assert (await app_client.put(q, json=put(spec=full | {"prompt": "Câu khác?"}), headers=h(csrf))).json()["dropped"] == 1


async def test_nothing_is_asked_when_it_is_not_theirs_or_not_let_out(app_client, google, school, asked):
    csrf = await student(app_client, google)
    base = f"/api/student/lessons/{asked['lesson'].id}"
    r = await app_client.post(f"{base}/questions/{asked['draft'].id}/answer", json={"choice": [0]}, headers=h(csrf))
    assert r.status_code == 404
    assert (await app_client.get(f"/api/student/lessons/{uuid7()}/quiz")).status_code == 404
    async with tenant_session(school["t"].id) as s:
        (await s.execute(select(m.LessonQuiz))).scalar_one().published_at = None
    assert (await app_client.get(f"{base}/quiz")).json()["items"] == []
    r = await app_client.post(f"{base}/questions/{asked['single'].id}/answer", json={"choice": [0]}, headers=h(csrf))
    assert r.status_code == 404
    async with tenant_session(school["t"].id) as s:  # no longer in the class
        (await s.get(m.Student, school["u1"].id)).active = False
    assert (await app_client.get(f"{base}/quiz")).status_code == 404


async def _sound(*args):
    import subprocess
    return subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "sine=duration=3", *args, "pipe:1"], capture_output=True, check=True).stdout


async def _graded(tid, score, *, passed):
    """What the worker writes once the AI has graded the latest try (`lessons.voice`)."""
    async with tenant_session(tid) as s:
        v = (await s.execute(select(m.LessonVoice))).scalar_one()
        v.proposal, v.status, v.decided_by = {"score": score, "feedback": "x", "quote": "", "concerns": [], "match": None}, "done", "ai"
        v.final = {"score": score, "points": 10, "feedback": "Em nói thêm lý do nhé.", "passed": passed, "pass_at": 6}
        (await s.get(m.LessonAnswer, v.answer_id)).correct = passed
        return v.id


async def test_a_spoken_answer_is_graded_by_the_ai_and_tried_again_until_it_passes(app_client, google, school, asked, world, api_key_factory, seed):
    q = await seed(m.LessonQuestion(id=uuid7(), tenant_id=school["t"].id, lesson_id=asked["lesson"].id, class_id=school["a"].id, at_s=40, quote="", origin="teacher", status="approved",
                                    spec={"kind": "speak", "prompt": "Nói thử", "grade_prompt": "BÍ MẬT", "points": 10, "pass_at": 6, "max_s": 10}))
    csrf = await student(app_client, google)
    base = f"/api/student/lessons/{asked['lesson'].id}"
    url = f"{base}/questions/{q.id}/voice"
    sound = await _sound("-c:a", "libopus", "-f", "webm")
    hdr = h(csrf) | {"Content-Type": "audio/webm"}
    assert (await app_client.post(url, content=sound)).status_code == 403
    for junk in (b"not sound", b"#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n", b""):
        assert (await app_client.post(url, content=junk, headers=hdr)).status_code == 422
    assert (await app_client.post(url, content=b"0" * (9 * 1024 * 1024), headers=hdr)).status_code == 413
    assert (await app_client.post(f"{base}/questions/{asked['open'].id}/voice", content=sound, headers=hdr)).status_code == 422
    r = (await app_client.post(url, content=sound, headers=hdr)).json()["state"]
    assert (r["grading"], r["done"], r["grade"], r["tries"]) == (True, False, None, 1)
    r = await app_client.post(url, content=sound, headers=hdr)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "GRADING"  # one try at a time
    async with tenant_session(school["t"].id) as s:
        assert 2.5 < (await s.execute(select(m.LessonVoice))).scalar_one().seconds < 3.6
    await _graded(school["t"].id, 4, passed=False)
    seen = await app_client.get(f"{base}/quiz")
    item = seen.json()["items"][-1]
    assert "BÍ MẬT" not in seen.text and item["pass_at"] == 6 and item["max_tries"] == 3
    assert item["state"]["grade"]["score"] == 4 and item["state"]["correct"] is False and item["state"]["done"] is False and item["state"]["solution"] is None
    r = (await app_client.post(url, content=sound, headers=hdr)).json()["state"]  # below the pass mark: again
    assert (r["grading"], r["tries"], r["grade"]) == (True, 2, None)
    vid = await _graded(school["t"].id, 8, passed=True)
    item = (await app_client.get(f"{base}/quiz")).json()["items"][-1]
    assert item["state"]["done"] is True and item["state"]["correct"] is True and item["state"]["grade"]["score"] == 8 and item["state"]["solution"] is not None
    assert (await app_client.post(url, content=sound, headers=hdr)).status_code == 409
    app_client.cookies.clear()
    csrf = await owner(app_client, world, api_key_factory)
    con = f"/api/v1/lessons/{asked['lesson'].id}/quiz"
    an = next(x for x in (await app_client.get(f"{con}/results")).json()["students"] if x["name"] == "Nguyễn An")
    voice = an["answers"][0]["voice"]
    assert voice["final"]["score"] == 8 and voice["final"]["passed"] is True and voice["pass_at"] == 6 and voice["has_audio"] is True
    assert an["answers"][0]["correct"] is True and an["answers"][0]["tries"] == 2
    heard = await app_client.get(f"{con}/voices/{vid}/audio")
    assert heard.headers["content-type"] == "audio/mp4" and heard.content[4:8] == b"ftyp"
    assert (await app_client.put(f"{con}/voices/{vid}", json={"score": 9}, headers=h(csrf))).status_code in (404, 405)  # no teacher step on a grade
    assert (await app_client.post(f"{con}/voices/{vid}/ai", headers=h(csrf))).status_code in (404, 405)
    assert (await app_client.get(f"/api/v1/lessons/{uuid7()}/quiz/voices/{vid}/audio")).status_code == 404
    assert (await app_client.delete(f"{con}/voices/{vid}/audio", headers=h(csrf))).status_code == 200
    assert (await app_client.get(f"{con}/voices/{vid}/audio")).status_code == 404


async def test_three_tries_below_the_pass_mark_end_with_the_sample_answer(app_client, google, school, asked):
    csrf = await student(app_client, google)
    url = f"/api/student/lessons/{asked['lesson'].id}/questions/{asked['open'].id}/answer"
    for n in (1, 2, 3):
        r = (await app_client.post(url, json={"text": f"Lần {n}"}, headers=h(csrf))).json()["state"]
        assert r["tries"] == n and r["grading"] is True
        await _graded(school["t"].id, 2, passed=False)
    st = next(x for x in (await app_client.get(f"/api/student/lessons/{asked['lesson'].id}/quiz")).json()["items"] if x["id"] == str(asked["open"].id))["state"]
    assert st["done"] is True and st["correct"] is False and st["solution"]["text"] == "Vì thế."
    assert (await app_client.post(url, json={"text": "Lần 4"}, headers=h(csrf))).status_code == 409


async def test_a_phones_recording_is_taken_too(app_client):
    from cortex_leads.media.audio import voice_m4a
    for args in (("-c:a", "aac", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4"), ("-c:a", "libopus", "-f", "ogg")):
        data, seconds = await voice_m4a(await _sound(*args), 2)
        assert data[4:8] == b"ftyp" and 1.8 < seconds < 2.2  # no longer than allowed


async def test_the_kinds_come_from_the_ai_settings_and_how_many_is_kept_for_the_class(app_client, world, api_key_factory, room, seed):
    """Which kinds of question, and which first, is the business's one choice in Cài đặt AI; how many and how to ask again stay with the class."""
    csrf = await owner(app_client, world, api_key_factory)
    url = f"/api/v1/lessons/{room['lesson'].id}/quiz"
    first = (await app_client.get(url)).json()["setup"]
    assert first["prefer"] == [] and "speak" not in first["kinds"]  # nothing chosen yet: a child's voice is opted into
    settings = (await app_client.get("/api/v1/ai-settings/lessons")).json()["items"]
    shipped = next(x for x in settings if x["name"] == "cau-hoi-trong-video")["shipped_body"]
    r = await app_client.put("/api/v1/ai-settings/lessons/cau-hoi-trong-video", json={"body": shipped, "kinds": ["open", "speak", "fill"], "prefer": ["speak"]},
                             headers=h(csrf))
    assert r.status_code == 200
    body = {"kinds": ["single"], "prefer": ["single"], "max_items": 5, "mode": "same"}  # kinds sent by an old page are not what decides
    assert (await app_client.post(url, json=body, headers=h(csrf))).status_code == 202
    assert (await app_client.get(url)).json()["setup"] == {"kinds": ["fill", "open", "speak"], "prefer": ["speak"], "mode": "same", "max_items": 5}
    async with tenant_session(world.t.id) as s:
        quiz = (await s.execute(select(m.LessonQuiz).where(m.LessonQuiz.lesson_id == room["lesson"].id))).scalar_one()
    assert quiz.kinds == ["fill", "open", "speak"] and quiz.prefer == ["speak"]  # what this drafting was asked for, kept on the row
    later = await seed(m.Lesson(tenant_id=world.t.id, sandbox_id=room["lesson"].sandbox_id, class_id=room["class"].id, file_id="f2", name="Buổi 6.mp4",
                                status="done", transcript="...", recap={"summary": "x"}))
    assert (await app_client.get(f"/api/v1/lessons/{later.id}/quiz")).json()["setup"]["max_items"] == 5  # the next lesson of the class starts from it
    other = await seed(m.Lesson(tenant_id=world.t.id, sandbox_id=room["lesson"].sandbox_id, class_id=room["other"].id, file_id="f3", name="B.mp4",
                                status="done", transcript="...", recap={"summary": "x"}))
    got = (await app_client.get(f"/api/v1/lessons/{other.id}/quiz")).json()["setup"]
    assert got["prefer"] == ["speak"] and got["max_items"] == 10  # the kinds are the business's; how many is that class's own



EVERY = {  # one question of each kind, as a teacher approved it, and an answer a student gets wrong first, then right (by the text of the options)
    "single": ({"kind": "single", "prompt": "He đi với?", "options": ["go", "goes", "going"], "correct": [1]}, ["go"], ["goes"]),
    "multi": ({"kind": "multi", "prompt": "Chủ ngữ nào đi với has?", "options": ["he", "she", "they", "I"], "correct": [0, 1]}, ["he"], ["he", "she"]),
    "true_false": ({"kind": "true_false", "prompt": "They has finished là câu đúng.", "truth": False}, True, False),
    "fill": ({"kind": "fill", "prompt": "She ___ finished.", "accept": ["has", "'s"]}, "have", " Has. "),
    "order": ({"kind": "order", "prompt": "Xếp thành câu", "options": ["She", "has", "finished", "her homework"]}, ["has", "She", "finished", "her homework"], ["She", "has", "finished", "her homework"]),
    "match": ({"kind": "match", "prompt": "Nối chủ ngữ với trợ động từ", "pairs": [["I", "have"], ["she", "has"], ["it", "has been"]]}, ["has", "have", "has been"], ["have", "has", "has been"]),
    "open": ({"kind": "open", "prompt": "Đặt một câu với thì hiện tại hoàn thành.", "sample": "I have visited Hue.", "grade_prompt": "BÍ MẬT CHẤM", "ai_grade": True, "points": 5}, None, "We have lived here for years."),
    "speak": ({"kind": "speak", "prompt": "Nói một câu với have.", "grade_prompt": "BÍ MẬT NÓI", "points": 10, "max_s": 10}, None, None),
}


def _answer(kind, shown, said):
    if kind == "true_false":
        return {"truth": said}
    if kind in ("fill", "open"):
        return {"text": said}
    return {"choice": [shown["options"].index(x) for x in said]}


async def test_a_student_answers_every_kind_of_question(app_client, google, school, asked, world, api_key_factory, seed):
    t, lesson = school["t"], asked["lesson"]
    async with tenant_session(t.id) as s:
        for q in (await s.execute(select(m.LessonQuestion).where(m.LessonQuestion.lesson_id == lesson.id))).scalars():
            q.status = "rejected"  # only the eight below are asked
    ids = {}
    for i, (kind, (spec, _, _)) in enumerate(EVERY.items()):
        ids[kind] = (await seed(m.LessonQuestion(id=uuid7(), tenant_id=t.id, lesson_id=lesson.id, class_id=school["a"].id, at_s=100 + 20 * i, cut_to=110 + 20 * i,
                                                 quote="", spec=spec, origin="teacher", status="approved"))).id
    csrf = await student(app_client, google)
    base = f"/api/student/lessons/{lesson.id}"
    got = await app_client.get(f"{base}/quiz")
    shown = {x["id"]: x for x in got.json()["items"]}
    assert [shown[str(ids[k])]["kind"] for k in EVERY] == list(EVERY) and "BÍ MẬT" not in got.text and "I have visited Hue" not in got.text
    assert shown[str(ids["match"])]["left"] == ["I", "she", "it"] and shown[str(ids["open"])]["points"] == 5
    for kind, (_, wrong, right) in EVERY.items():
        if kind == "speak":
            continue
        q, url = shown[str(ids[kind])], f"{base}/questions/{ids[kind]}/answer"
        if wrong is not None:
            first = (await app_client.post(url, json=_answer(kind, q, wrong), headers=h(csrf))).json()["state"]
            assert first["correct"] is False, kind
            assert first["done"] is (kind == "true_false") and (first["solution"] is None) is (kind != "true_false"), kind  # true/false has one try
            if kind == "true_false":
                continue
        last = (await app_client.post(url, json=_answer(kind, q, right), headers=h(csrf))).json()["state"]
        if kind == "open":  # waits for the AI's grade
            assert (last["done"], last["correct"], last["grading"]) == (False, None, True)
        else:
            assert last["done"] is True and last["correct"] is True, kind
        assert (await app_client.post(url, json=_answer(kind, q, right), headers=h(csrf))).status_code == 409, kind  # done, or still being graded
    sound = await _sound("-c:a", "libopus", "-f", "webm")
    spoke = (await app_client.post(f"{base}/questions/{ids['speak']}/voice", content=sound, headers=h(csrf) | {"Content-Type": "audio/webm"})).json()["state"]
    assert spoke["done"] is False and spoke["grading"] is True and spoke["grade"] is None
    async with tenant_session(t.id) as s:
        written = (await s.execute(select(m.LessonVoice).where(m.LessonVoice.audio.is_(None)))).scalar_one()
        assert (written.transcript, written.status, written.seconds) == ("We have lived here for years.", "queued", 0)  # every written answer goes to the AI
        written.proposal, written.status, written.decided_by = {"score": 4.5, "feedback": "Đúng.", "quote": "We have lived", "concerns": [], "match": None}, "done", "ai"
        written.final = {"score": 4.5, "points": 5, "feedback": "Câu đúng, thêm dấu chấm nhé.", "passed": True, "pass_at": 3}
        (await s.get(m.LessonAnswer, written.answer_id)).correct = True
    app_client.cookies.clear()
    csrf = await owner(app_client, world, api_key_factory)
    con = f"/api/v1/lessons/{lesson.id}/quiz"
    r = (await app_client.get(f"{con}/results")).json()
    an = next(x for x in r["students"] if x["name"] == "Nguyễn An")
    texts = {x["question_id"]: x for x in an["answers"]}
    assert an["answered"] == 8 and r["marked"] == 8 and an["right_first"] == 0  # every first try above was the wrong one
    assert texts[str(ids["order"])]["text"] == "She → has → finished → her homework" and texts[str(ids["match"])]["text"] == "I – have; she – has; it – has been"
    assert texts[str(ids["open"])]["voice"]["has_audio"] is False and texts[str(ids["open"])]["voice"]["final"]["score"] == 4.5 and texts[str(ids["open"])]["voice"]["pass_at"] == 3
    app_client.cookies.clear()
    await student(app_client, google)
    mine = {x["id"]: x["state"] for x in (await app_client.get(f"{base}/quiz")).json()["items"]}
    assert mine[str(ids["open"])]["grade"] == {"score": 4.5, "points": 5, "feedback": "Câu đúng, thêm dấu chấm nhé.", "passed": True, "pass_at": 3}
    assert mine[str(ids["open"])]["done"] is True
    assert mine[str(ids["fill"])]["solution"]["text"] == "has" and mine[str(ids["speak"])]["grade"] is None
