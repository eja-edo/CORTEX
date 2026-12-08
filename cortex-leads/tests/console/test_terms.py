"""The business agrees to the terms and the privacy policy before any Google account comes in (WP67, DESIGN 2026-12-07)."""
from sqlalchemy import select
from support import h, sign_in

from cortex_leads.db import models as m
from cortex_leads.db.session import tenant_session
from cortex_leads.public import pages


async def _as(app_client, world, api_key_factory, role="owner", ref=None):
    _, key = await api_key_factory(world.t, role, ref)
    app_client.cookies.clear()
    return await sign_in(app_client, key)


def _agree(version=pages.POLICY_VERSION, confirmed=True):
    return {"version": version, "consent_confirmed": confirmed}


async def test_an_owner_who_has_not_agreed_is_asked_and_nobody_can_bring_google_in(app_client, world, api_key_factory):
    csrf = await _as(app_client, world, api_key_factory)
    terms = (await app_client.get("/api/v1/session")).json()["terms"]
    assert terms == {"version": pages.POLICY_VERSION, "agreed": False, "must_agree": True, "agreed_at": None}
    r = await app_client.post("/api/v1/google/accounts/connect", json={"label": "Cô Lan", "kinds": ["classroom"]}, headers=h(csrf))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "TERMS_NEEDED"


async def test_agreeing_takes_the_version_shown_and_the_consent_box_and_is_logged_once(app_client, world, api_key_factory):
    csrf = await _as(app_client, world, api_key_factory)
    r = await app_client.post("/api/v1/terms/accept", json=_agree(confirmed=False), headers=h(csrf))
    assert r.status_code == 422 and r.json()["detail"]["code"] == "CONSENT_NOT_CONFIRMED"
    r = await app_client.post("/api/v1/terms/accept", json=_agree(version="2000-01-01"), headers=h(csrf))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "TERMS_CHANGED"  # a page left open over a change agrees to nothing
    for _ in range(2):
        r = await app_client.post("/api/v1/terms/accept", json=_agree(), headers=h(csrf))
        assert r.status_code == 200
    assert r.json()["agreed"] is True and r.json()["must_agree"] is False and r.json()["agreed_at"].endswith("Z")
    async with tenant_session(world.t.id) as s:
        t = await s.get(m.Tenant, world.t.id)
        lines = (await s.execute(select(m.AuditEvent).where(m.AuditEvent.action == "terms.accepted"))).scalars().all()
    assert t.terms_version == pages.POLICY_VERSION and t.terms_accepted_by.startswith("staff:")
    assert len(lines) == 1 and pages.POLICY_VERSION in lines[0].summary
    assert (await app_client.get("/api/v1/session")).json()["terms"]["agreed"] is True


async def test_a_new_version_asks_again(app_client, world, api_key_factory, monkeypatch):
    csrf = await _as(app_client, world, api_key_factory)
    assert (await app_client.post("/api/v1/terms/accept", json=_agree(), headers=h(csrf))).status_code == 200
    from cortex_leads.console import terms

    monkeypatch.setattr(pages, "POLICY_VERSION", "2099-01-01")
    monkeypatch.setattr(terms, "POLICY_VERSION", "2099-01-01")
    got = (await app_client.get("/api/v1/session")).json()["terms"]
    assert got["agreed"] is False and got["must_agree"] is True and got["version"] == "2099-01-01"


async def test_only_the_owner_agrees_and_others_are_not_asked(app_client, world, api_key_factory):
    csrf = await _as(app_client, world, api_key_factory, "staff", "nv1")
    assert (await app_client.get("/api/v1/session")).json()["terms"]["must_agree"] is False  # they agreed at the sign-in line; the owner is the one to ask
    r = await app_client.post("/api/v1/terms/accept", json=_agree(), headers=h(csrf))
    assert r.status_code == 403
