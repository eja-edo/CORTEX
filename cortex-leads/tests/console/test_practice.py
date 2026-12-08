# ruff: noqa: F811
"""WP69 (docs/PHIEU-ontap.md): a teacher writes question sets and ties them to lesson days; a student gets one practice round a day per class,
drawn more from the days they get wrong, and answers it. The answer is never sent before the student is done with a question (S3); a round
is the student's own (S2); an edit never changes what was already asked; a set in use in another teacher's class is not theirs to edit."""
from datetime import timedelta

import pytest
from sqlalchemy import select
from support import h
from test_lesson_quiz import SINGLE, asked, student  # noqa: F401
from test_student_portal import google, google_sign_in, roster, school  # noqa: F401
from test_teacher import login, make_teacher, owner

from cortex_leads.core.ids import uuid7
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session

FILL = {"kind": "fill", "prompt": "She ___ to school every day.", "accept": ["goes"], "explanation": "Ngôi ba số ít thêm -es."}
OPEN = {"kind": "open", "prompt": "Đặt một câu với thì hiện tại đơn.", "sample": "He plays football.", "grade_prompt": "BÍ MẬT CHẤM"}


async def _set(client, csrf, name="Hiện tại đơn", *specs):
    x = (await client.post("/api/v1/question-sets", json={"name": name}, headers=h(csrf))).json()
    ids = [(await client.post(f"/api/v1/question-sets/{x['id']}/questions", json={"spec": sp}, headers=h(csrf))).json()["id"] for sp in specs]
    return x["id"], ids


@pytest.fixture
async def ready(app_client, world, api_key_factory, school):
    """The owner wrote a set of two questions and tied it to Lớp A's first day."""
    csrf = await owner(app_client, world, api_key_factory)
    set_id, ids = await _set(app_client, csrf, "Hiện tại đơn", SINGLE, FILL)
    r = await app_client.post(f"/api/v1/sessions/{school['day'].id}/practice/sets", json={"set_id": set_id}, headers=h(csrf))
    assert r.status_code == 201
    app_client.cookies.clear()
    return {"set": set_id, "q": ids, "owner_csrf": csrf}


async def test_a_student_practises_the_questions_tied_to_their_lesson_day(app_client, google, school, ready):
    csrf = await student(app_client, google)
    mine = (await app_client.get("/api/student/practice")).json()["classes"]
    a = next(c for c in mine if c["name"] == "Lớp A")
    assert a["round"]["total"] == 2 and a["round"]["done"] == 0 and a["round"]["minutes"] == 1
    r = await app_client.get(f"/api/student/practice/{school['a'].id}")
    d = r.json()
    assert [x["kind"] for x in d["items"]] == ["single", "fill"] and d["items"][0]["day"]["title"] == "Buổi 1: Thì hiện tại"
    assert '"accept"' not in r.text and '"spec"' not in r.text and "Ngôi ba" not in r.text  # neither the fill's answers nor the explanation
    assert "Ngôi ba" not in r.text and "correct" not in d["items"][0]
    url = f"/api/student/practice/rounds/{d['round']['id']}/items"
    assert (await app_client.post(f"{url}/1/answer", json={"text": "goes"})).status_code == 403  # no CSRF token
    one = (await app_client.post(f"{url}/1/answer", json={"text": "go"}, headers=h(csrf))).json()["state"]
    assert one["correct"] is False and one["done"] is False and one["solution"] is None
    two = (await app_client.post(f"{url}/1/answer", json={"text": "Goes."}, headers=h(csrf))).json()["state"]
    assert two["correct"] is True and two["done"] is True and two["solution"]["text"] == "goes"
    assert (await app_client.post(f"{url}/1/answer", json={"text": "goes"}, headers=h(csrf))).status_code == 409
    assert (await app_client.post(f"{url}/9/answer", json={"text": "goes"}, headers=h(csrf))).status_code == 404
    assert (await app_client.get("/api/student/practice")).json()["classes"][0]["round"]["done"] == 1
    async with tenant_session(school["t"].id) as s:
        (a,) = (await s.execute(select(m.PracticeAnswer))).scalars().all()
    assert (a.first_correct, a.correct, a.tries, a.session_id) == (False, True, 2, school["day"].id)


async def test_the_round_is_kept_for_the_day_and_a_wrong_question_comes_back_first_the_next_day(app_client, google, school, ready):
    csrf = await student(app_client, google)
    d = (await app_client.get(f"/api/student/practice/{school['a'].id}")).json()
    url = f"/api/student/practice/rounds/{d['round']['id']}/items"
    await app_client.post(f"{url}/1/answer", json={"text": "go"}, headers=h(csrf))
    again = (await app_client.get(f"/api/student/practice/{school['a'].id}")).json()
    assert again["round"]["id"] == d["round"]["id"] and [x["n"] for x in again["items"]] == [0, 1]
    async with tenant_session(school["t"].id) as s:  # a day goes by
        r = (await s.execute(select(m.PracticeRound))).scalar_one()
        r.day -= timedelta(days=1)
        for a in (await s.execute(select(m.PracticeAnswer))).scalars():
            a.answered_at -= timedelta(days=1)
    nxt = (await app_client.get(f"/api/student/practice/{school['a'].id}")).json()
    assert nxt["round"]["id"] != d["round"]["id"]
    assert nxt["items"][0]["kind"] == "fill"  # the one answered wrong first time, due again after one day
    assert len(nxt["items"]) == 2  # the other was never answered: still new


async def test_the_questions_inside_the_days_recordings_count_too(app_client, google, school, asked):
    csrf = await student(app_client, google)
    d = (await app_client.get(f"/api/student/practice/{school['a'].id}")).json()
    assert [x["kind"] for x in d["items"]] == ["single", "open"]  # the approved ones of a recording let out; never the draft
    assert all(x["lead"] == "" for x in d["items"])  # the lead-in belongs to the recording
    opts = d["items"][0]["options"]
    s = (await app_client.post(f"/api/student/practice/rounds/{d['round']['id']}/items/0/answer", json={"choice": [opts.index("goes")]}, headers=h(csrf))).json()
    assert s["state"]["correct"] is True
    async with tenant_session(school["t"].id) as ss:
        a = (await ss.execute(select(m.PracticeAnswer))).scalar_one()
    assert a.lesson_question_id == asked["single"].id and a.practice_question_id is None


async def test_an_open_answer_goes_to_the_ai_and_the_grading_stays_hidden(app_client, google, school, world, api_key_factory):
    csrf = await owner(app_client, world, api_key_factory)
    set_id, _ = await _set(app_client, csrf, "Viết câu", OPEN)
    await app_client.post(f"/api/v1/sessions/{school['day'].id}/practice/sets", json={"set_id": set_id}, headers=h(csrf))
    app_client.cookies.clear()
    csrf = await student(app_client, google)
    r = await app_client.get(f"/api/student/practice/{school['a'].id}")
    assert "BÍ MẬT" not in r.text and "He plays" not in r.text
    rid = r.json()["round"]["id"]
    st = (await app_client.post(f"/api/student/practice/rounds/{rid}/items/0/answer", json={"text": "I go to school."}, headers=h(csrf))).json()["state"]
    assert (st["grading"], st["correct"], st["done"], st["solution"]) == (True, None, False, None)
    r = await app_client.post(f"/api/student/practice/rounds/{rid}/items/0/answer", json={"text": "again"}, headers=h(csrf))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "GRADING"
    async with tenant_session(school["t"].id) as s:
        a = (await s.execute(select(m.PracticeAnswer))).scalar_one()
    assert (a.status, a.sandbox_id, a.transcript) == ("queued", school["a"].recap_sandbox_id, "I go to school.")


async def test_a_round_is_only_its_students_and_a_class_only_its_students(app_client, google, school, ready):
    csrf = await student(app_client, google, sub="u2")
    rid = (await app_client.get(f"/api/student/practice/{school['a'].id}")).json()["round"]["id"]
    app_client.cookies.clear()
    csrf = await student(app_client, google, sub="u1")
    assert (await app_client.post(f"/api/student/practice/rounds/{rid}/items/0/answer", json={"choice": [0]}, headers=h(csrf))).status_code == 404
    assert (await app_client.get(f"/api/student/practice/{school['b'].id}")).status_code == 404  # u1 is not in Lớp B
    assert (await app_client.get(f"/api/student/practice/{uuid7()}")).status_code == 404


async def test_nothing_due_means_no_round(app_client, google, school):
    await student(app_client, google)
    assert (await app_client.get("/api/student/practice")).json()["classes"][0]["round"] is None
    d = (await app_client.get(f"/api/student/practice/{school['a'].id}")).json()
    assert d["round"] is None and d["items"] == []


async def test_an_edit_is_for_the_next_round_and_never_changes_what_was_asked(app_client, google, school, ready, world, api_key_factory):
    csrf = await student(app_client, google)
    d = (await app_client.get(f"/api/student/practice/{school['a'].id}")).json()
    await app_client.post(f"/api/student/practice/rounds/{d['round']['id']}/items/1/answer", json={"text": "goes"}, headers=h(csrf))
    app_client.cookies.clear()
    csrf = await owner(app_client, world, api_key_factory)
    r = await app_client.put(f"/api/v1/practice-questions/{ready['q'][1]}", json={"spec": FILL | {"prompt": "He ___ football.", "accept": ["plays"]}}, headers=h(csrf))
    assert r.status_code == 200 and r.json()["version"] == 2
    async with tenant_session(school["t"].id) as s:
        a = (await s.execute(select(m.PracticeAnswer))).scalar_one()
        rd = (await s.execute(select(m.PracticeRound))).scalar_one()
    assert a.spec["prompt"] == FILL["prompt"] and rd.items[1]["spec"]["prompt"] == FILL["prompt"]
    assert (await app_client.put(f"/api/v1/practice-questions/{ready['q'][1]}", json={"spec": {"kind": "fill", "prompt": "Không có chỗ trống"}},
                                 headers=h(csrf))).status_code == 422
    assert (await app_client.delete(f"/api/v1/practice-questions/{ready['q'][0]}", headers=h(csrf))).status_code == 200
    got = (await app_client.get(f"/api/v1/question-sets/{ready['set']}")).json()
    assert [q["id"] for q in got["questions"]] == [ready["q"][1]] and got["questions"][0]["rate"] == {"asked": 1, "right": 1, "pct": 100}


async def test_a_teacher_edits_a_set_only_while_it_is_used_in_their_own_classes(app_client, world, school, ready, seed):
    other_day = await seed(m.ClassSession(tenant_id=school["t"].id, class_id=school["b"].id, title="Buổi 1: Thì hiện tại"))
    await seed(m.SessionQuestionSet(tenant_id=school["t"].id, class_id=school["b"].id, session_id=other_day.id, set_id=ready["set"]))
    await make_teacher(world, school["a"])
    csrf = await login(app_client)
    got = (await app_client.get(f"/api/v1/question-sets/{ready['set']}")).json()
    assert got["editable"] is False and [u["class"]["name"] for u in got["used_in"]] == ["Lớp A"] and got["other_classes"] == 1
    r = await app_client.put(f"/api/v1/practice-questions/{ready['q'][0]}", json={"spec": SINGLE}, headers=h(csrf))
    assert r.status_code == 403 and r.json()["detail"]["code"] == "SHARED"
    mine = (await app_client.post(f"/api/v1/question-sets/{ready['set']}/copy", json={}, headers=h(csrf))).json()
    assert mine["name"].endswith("(bản riêng)") and mine["questions"] == 2
    copy = (await app_client.get(f"/api/v1/question-sets/{mine['id']}")).json()
    assert copy["editable"] is True
    assert (await app_client.put(f"/api/v1/practice-questions/{copy['questions'][0]['id']}", json={"spec": SINGLE}, headers=h(csrf))).status_code == 200
    day = f"/api/v1/sessions/{school['day'].id}/practice"
    assert (await app_client.delete(f"{day}/sets/{ready['set']}", headers=h(csrf))).status_code == 200
    assert (await app_client.post(f"{day}/sets", json={"set_id": mine["id"]}, headers=h(csrf))).status_code == 201
    assert [x["id"] for x in (await app_client.get(day)).json()["sets"]] == [mine["id"]]
    assert (await app_client.get(f"/api/v1/sessions/{other_day.id}/practice")).status_code == 404  # Lớp B is not hers


async def test_a_day_suggests_the_sets_of_days_of_the_same_name_and_a_recording_question_is_saved_into_a_set(app_client, world, api_key_factory, school, ready, asked, seed):
    other = await seed(m.ClassSession(tenant_id=school["t"].id, class_id=school["b"].id, title="  buổi 1: thì hiện tại "))
    csrf = await owner(app_client, world, api_key_factory)
    d = (await app_client.get(f"/api/v1/sessions/{other.id}/practice")).json()
    assert [x["id"] for x in d["suggested"]] == [ready["set"]] and d["sets"] == []
    here = (await app_client.get(f"/api/v1/sessions/{school['day'].id}/practice")).json()
    assert here["video_questions"] == 2 and here["suggested"] == [] and len(here["sets"][0]["questions"]) == 2
    r = await app_client.post(f"/api/v1/lesson-questions/{asked['single'].id}/to-set", json={"set_id": ready["set"]}, headers=h(csrf))
    assert r.status_code == 201 and r.json()["origin"] == "video" and r.json()["spec"]["lead"] == ""
    assert (await app_client.get(f"/api/v1/question-sets/{ready['set']}")).json()["questions"][-1]["origin"] == "video"
    listed = (await app_client.get("/api/v1/question-sets", params={"q": "hiện tại"})).json()["sets"]
    assert [(x["name"], x["questions"], x["classes"]) for x in listed] == [("Hiện tại đơn", 3, 1)]
    assert (await app_client.patch(f"/api/v1/question-sets/{ready['set']}", json={"archived": True}, headers=h(csrf))).json()["archived"] is True
    assert (await app_client.get("/api/v1/question-sets")).json()["sets"] == []
