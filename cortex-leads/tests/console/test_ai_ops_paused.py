"""The paused "Vận hành AI" API (DESIGN 2026-12-07): off unless CL_AI_OPS_API, while Cài đặt AI, where skills are tuned now, stays."""
import pytest
from httpx import ASGITransport, AsyncClient

from cortex_leads.config import get_settings

PAUSED = ["/api/v1/skills", "/api/v1/tools", "/api/v1/sources", "/api/v1/sandboxes", "/api/v1/proposals"]


async def _status(path: str) -> int:
    from cortex_leads.app import create_app

    async with AsyncClient(transport=ASGITransport(app=create_app()), base_url="http://test") as c:
        return (await c.get(path)).status_code


@pytest.fixture
def ai_ops(monkeypatch):
    def set_(on: bool) -> None:
        monkeypatch.setenv("CL_AI_OPS_API", "true" if on else "false")
        get_settings.cache_clear()
    yield set_
    get_settings.cache_clear()


async def test_off_the_ai_ops_paths_do_not_exist_and_the_skill_settings_still_do(ai_ops):
    ai_ops(False)
    for path in PAUSED:
        assert await _status(path) == 404, path  # not mounted: the same answer as an address that never existed
    assert await _status("/api/v1/ai-settings/lessons") == 401  # mounted: it asks for a sign-in
    assert await _status("/api/v1/session") == 401


async def test_on_they_come_back_behind_the_sign_in(ai_ops):
    ai_ops(True)
    for path in PAUSED:
        assert await _status(path) == 401, path


def test_the_default_is_off():
    from cortex_leads.config import Settings

    assert Settings.model_fields["AI_OPS_API"].default is False
