# ruff: noqa: F811
"""Cài đặt AI of a page: the owner changes a skill's instructions and numbers from the page that uses it; the AI then runs with them."""
from sqlalchemy import select
from support import PASSWORD, h
from test_lesson_notes import owner, room  # noqa: F401

import pytest

from cortex_leads.auth.users import create_user
from cortex_leads.config import get_settings
from cortex_leads.core.context import RunContext, Scope, SystemPrincipal
from cortex_leads.llm.gateway import LLMGateway
from cortex_leads.llm.providers import FakeProvider
from cortex_leads.llm.types import LLMResult
from cortex_leads.skills import tuning
from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.skills.registry import live_skills_for

URL = "/api/v1/ai-settings/lessons"
MINE = "Bạn đọc bản ghi buổi học tiếng Anh và soạn câu hỏi trắc nghiệm ngắn, luôn bằng tiếng Việt, mỗi câu một ý."


async def test_the_lesson_page_lists_its_own_skills_with_their_numbers(app_client, world, api_key_factory, room):
    await owner(app_client, world, api_key_factory)
    r = (await app_client.get(URL)).json()
    names = [x["name"] for x in r["items"]]
    assert names == ["tom-tat-buoi-hoc", "nhan-xet-hoc-sinh", "cau-hoi-trong-video"]  # a spoken answer is graded by its question's own text
    quiz = next(x for x in r["items"] if x["name"] == "cau-hoi-trong-video")
    assert quiz["title"] == "Câu hỏi trong video" and quiz["status"] == "live" and quiz["changed"] is False
    assert quiz["body"] == quiz["shipped_body"] and len(quiz["body"]) > 200
    assert {p["key"]: p["value"] for p in quiz["params"]} == {"chunk_chars": 10000, "ask_tries": 2, "max_cut_s": 300}
    assert (await app_client.get("/api/v1/ai-settings/assignments")).json()["items"] == []  # no grader in this world
    assert (await app_client.get("/api/v1/ai-settings/inbox")).status_code == 422


async def test_a_change_is_what_the_ai_runs_with_and_can_be_put_back(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    sb = room["lesson"].sandbox_id
    async with tenant_session(world.t.id) as s:
        before = (await live_skills_for(s, sb, "lesson.quiz"))[0]
    r = await app_client.put(f"{URL}/cau-hoi-trong-video", json={"body": MINE, "limits": {"max_cut_s": 120, "ask_tries": 2}}, headers=h(csrf))
    assert r.status_code == 200
    got = r.json()
    assert got["changed"] and got["body_changed"] and got["body"] == MINE and got["shipped_body"] != MINE
    assert {p["key"]: p["value"] for p in got["params"]}["max_cut_s"] == 120
    async with tenant_session(world.t.id) as s:
        now = (await live_skills_for(s, sb, "lesson.quiz"))[0]
        row = (await s.execute(select(m.SkillTuning))).scalar_one()
        e = (await s.execute(select(m.AuditEvent).where(m.AuditEvent.action == "skill.tuned"))).scalar_one()
        shipped = (await s.execute(select(m.SkillVersion).where(m.SkillVersion.name == "cau-hoi-trong-video"))).scalar_one()
    assert now.body == MINE and now.manifest.limits["max_cut_s"] == 120 and now.manifest.limits["chunk_chars"] == 10000
    assert now.checksum != before.checksum and now.version == before.version
    assert row.limits == {"max_cut_s": 120}  # the shipped value is not kept as a change
    assert shipped.body == before.body  # the shipped row is never touched
    assert "hướng dẫn cho AI" in e.summary and e.metadata_["before"] == {"body": None, "limits": {}, "model": None, "choices": {}}
    # only the numbers now: the instructions go back to the shipped ones
    r = await app_client.put(f"{URL}/cau-hoi-trong-video", json={"body": got["shipped_body"], "limits": {"max_cut_s": 120}}, headers=h(csrf))
    assert r.json()["body_changed"] is False and r.json()["changed"] is True
    r = await app_client.delete(f"{URL}/cau-hoi-trong-video", headers=h(csrf))
    assert r.json()["changed"] is False
    async with tenant_session(world.t.id) as s:
        back = (await live_skills_for(s, sb, "lesson.quiz"))[0]
        assert (await s.execute(select(m.SkillTuning))).first() is None
    assert back.body == before.body and back.checksum == before.checksum and "max_cut_s" not in back.manifest.limits


async def test_out_of_bounds_and_foreign_numbers_are_refused(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    for body in ({"limits": {"max_cut_s": 5}}, {"limits": {"ask_tries": 9}}, {"limits": {"max_cut_s": 120.5}}, {"body": "ngắn"},
                 {"limits": {"temperature": 1}}):
        r = await app_client.put(f"{URL}/cau-hoi-trong-video", json=body, headers=h(csrf))
        assert r.status_code == 422, body
    r = await app_client.put(f"{URL}/tom-tat-buoi-hoc", json={"limits": {"max_cut_s": 120}}, headers=h(csrf))
    assert r.status_code == 422 and "không chỉnh được" in r.json()["detail"]["message"]  # a number of another skill
    assert (await app_client.put(f"{URL}/tra-loi-khach", json={}, headers=h(csrf))).status_code == 404
    assert (await app_client.put(f"{URL}/cham-ghi-am", json={"limits": {"ask_tries": 3}}, headers=h(csrf))).status_code == 404
    assert (await app_client.put("/api/v1/ai-settings/assignments/cham-ghi-am", json={}, headers=h(csrf))).status_code == 404  # not that page's skill


async def test_a_teacher_cannot_change_what_every_class_runs_with(app_client, world, room):
    async with tenant_session(world.t.id) as s:
        u = await create_user(s, world.t.id, email="mai@x.vn", name="Cô Mai", role="teacher", password=PASSWORD, created_by="test")
        s.add(m.ClassTeacher(tenant_id=world.t.id, class_id=room["class"].id, user_id=u.id, assigned_by="owner"))
    app_client.cookies.clear()
    csrf = (await app_client.post("/api/v1/session/login", json={"email": "mai@x.vn", "password": PASSWORD})).json()["csrf"]
    assert (await app_client.get(URL)).status_code == 403
    assert (await app_client.put(f"{URL}/cau-hoi-trong-video", json={"body": MINE}, headers=h(csrf))).status_code == 403


@pytest.fixture
def cleared(monkeypatch):
    s = get_settings().model_copy(update={"LLM_MODEL_LITE": "base-flash", "LLM_MODELS": "big-pro, base-flash ,small-lite"})
    monkeypatch.setattr(tuning, "get_settings", lambda: s)


async def test_the_owner_picks_a_cleared_model_and_the_skill_runs_on_it(app_client, world, api_key_factory, room, cleared, monkeypatch):
    csrf = await owner(app_client, world, api_key_factory)
    quiz = next(x for x in (await app_client.get(URL)).json()["items"] if x["name"] == "cau-hoi-trong-video")
    assert quiz["model"] == {"value": None, "default": "base-flash", "choices": ["big-pro", "small-lite"], "dropped": None}
    r = await app_client.put(f"{URL}/cau-hoi-trong-video", json={"model": "gpt-anything"}, headers=h(csrf))
    assert r.status_code == 422 and "không có trong danh sách" in r.json()["detail"]["message"]  # only what the operator cleared
    r = await app_client.put(f"{URL}/cau-hoi-trong-video", json={"model": "big-pro"}, headers=h(csrf))
    assert r.json()["model"]["value"] == "big-pro" and r.json()["changed"] and r.json()["body_changed"] is False
    sb = room["lesson"].sandbox_id
    async with tenant_session(world.t.id) as s:
        skill = (await live_skills_for(s, sb, "lesson.quiz"))[0]
        other = (await live_skills_for(s, sb, "lesson.recorded"))[0]
    assert skill.model == "big-pro" and other.model is None
    fake = FakeProvider([LLMResult(content="{}", tokens_in=1, tokens_out=1, model="big-pro")] * 2)
    ctx = RunContext(run_id=room["lesson"].id, tenant_id=world.t.id, sandbox_id=sb, profile="p", profile_version=1, principal=SystemPrincipal(job="t"), scope=Scope(), model=skill.model)
    await LLMGateway(fake).complete(ctx, [{"role": "user", "content": "x"}])
    await LLMGateway(fake).complete(ctx, [{"role": "user", "content": "x"}], model="asked-for")
    assert [c["model"] for c in fake.calls] == ["big-pro", "asked-for"]
    # the operator takes it off the list: the skill is back on the default, and the page says what was dropped
    s2 = get_settings().model_copy(update={"LLM_MODEL_LITE": "base-flash", "LLM_MODELS": "small-lite"})
    monkeypatch.setattr(tuning, "get_settings", lambda: s2)
    async with tenant_session(world.t.id) as s:
        assert (await live_skills_for(s, sb, "lesson.quiz"))[0].model is None
    quiz = next(x for x in (await app_client.get(URL)).json()["items"] if x["name"] == "cau-hoi-trong-video")
    assert quiz["model"]["value"] is None and quiz["model"]["dropped"] == "big-pro"


async def test_the_kinds_of_question_are_chosen_once_for_the_business_in_the_ai_settings(app_client, world, api_key_factory, room):
    csrf = await owner(app_client, world, api_key_factory)
    quiz = next(x for x in (await app_client.get(URL)).json()["items"] if x["name"] == "cau-hoi-trong-video")
    assert quiz["kinds"]["prefer"] == [] and "speak" not in quiz["kinds"]["kinds"] and quiz["kinds"] == {**quiz["kinds"]["shipped"], "shipped": quiz["kinds"]["shipped"]}
    url = f"{URL}/cau-hoi-trong-video"
    for bad in ({"kinds": []}, {"kinds": ["essay"]}, {"kinds": ["single"], "prefer": ["open"]}):
        r = await app_client.put(url, json={"body": quiz["shipped_body"], **bad}, headers=h(csrf))
        assert r.status_code == 422 and r.json()["detail"]["code"] == "BAD_TUNING"
    r = await app_client.put(f"{URL}/tom-tat-buoi-hoc", json={"kinds": ["single"]}, headers=h(csrf))
    assert r.status_code == 422  # only «Câu hỏi trong video» drafts questions
    r = await app_client.put(url, json={"body": quiz["shipped_body"], "kinds": ["speak", "open", "fill"], "prefer": ["speak"]}, headers=h(csrf))
    assert r.status_code == 200 and r.json()["kinds"]["kinds"] == ["fill", "open", "speak"] and r.json()["kinds"]["prefer"] == ["speak"] and r.json()["changed"]
    async with tenant_session(world.t.id) as s:
        row = (await s.execute(select(m.SkillTuning))).scalar_one()
        e = (await s.execute(select(m.AuditEvent).where(m.AuditEvent.action == "skill.tuned"))).scalar_one()
    assert row.choices == {"kinds": ["fill", "open", "speak"], "prefer": ["speak"]} and row.body is None
    assert "dạng câu hỏi" in e.summary and e.metadata_["after"]["choices"] == row.choices
    # saving the instructions alone keeps the kinds; picking the shipped kinds again leaves nothing of the business's own
    assert (await app_client.put(url, json={"body": quiz["shipped_body"]}, headers=h(csrf))).json()["kinds"]["prefer"] == ["speak"]
    r = await app_client.put(url, json={"body": quiz["shipped_body"], **quiz["kinds"]["shipped"]}, headers=h(csrf))
    assert r.json()["changed"] is False
    async with tenant_session(world.t.id) as s:
        assert (await s.execute(select(m.SkillTuning))).scalar_one_or_none() is None
