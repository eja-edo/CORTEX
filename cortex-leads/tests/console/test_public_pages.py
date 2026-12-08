"""The public pages (WP67): read without signing in, saying what this deployment really does with data."""
import re

import pytest
from httpx import ASGITransport, AsyncClient

from cortex_leads.config import get_settings
from cortex_leads.public.pages import POLICY_VERSION, processors


@pytest.fixture
def configure(monkeypatch):
    def set_(**env: str) -> None:
        for k, v in env.items():
            monkeypatch.setenv(f"CL_{k}", v)
        get_settings.cache_clear()
    yield set_
    get_settings.cache_clear()


async def _get(path: str):
    from cortex_leads.app import create_app

    async with AsyncClient(transport=ASGITransport(app=create_app()), base_url="http://test") as c:
        return await c.get(path)


@pytest.mark.parametrize("path", ["/", "/privacy", "/terms"])
async def test_each_page_opens_without_signing_in_and_runs_no_script(path):
    r = await _get(path)
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/html")
    assert "default-src 'none'" in r.headers["content-security-policy"]  # nothing loads from elsewhere, nothing runs
    assert "<script" not in r.text
    assert 'href="/privacy"' in r.text and 'href="/terms"' in r.text


async def test_the_privacy_policy_carries_what_google_asks_for():
    r = await _get("/privacy")
    assert "Limited Use" in r.text and "https://developers.google.com/terms/api-services-user-data-policy" in r.text
    assert POLICY_VERSION in r.text
    for scope_use in ("Đọc tệp học viên đính kèm", "Đăng bản tổng kết buổi học", "ghi điểm giáo viên đã duyệt"):
        assert scope_use in r.text


async def test_the_contact_and_operator_come_from_configuration_and_are_escaped(configure):
    configure(OPERATOR_NAME="Trung <b>tâm</b>", CONTACT_EMAIL="lien-he@vi-du.vn")
    r = await _get("/privacy")
    assert "mailto:lien-he@vi-du.vn" in r.text
    assert "Trung &lt;b&gt;tâm&lt;/b&gt;" in r.text and "<b>tâm</b>" not in r.text


async def test_without_a_contact_the_pages_send_people_to_their_centre(configure, monkeypatch):
    monkeypatch.delenv("CL_CONTACT_EMAIL", raising=False)
    configure()
    r = await _get("/privacy")
    assert "mailto:" not in r.text and "liên hệ qua trung tâm" in r.text


async def test_the_list_of_processors_is_what_this_deployment_calls(configure):
    configure(TRANSCRIBER="api", WHISPER_BASE_URL="https://api.groq.com/openai/v1", LLM_BASE_URL="https://llm.example.net/v1",
              STORAGE_ENDPOINT="https://abc123.r2.cloudflarestorage.com", HOSTING_PROVIDER="Amazon Web Services (Singapore)")
    names = [p.name for p in processors(get_settings())]
    assert names == ["Amazon Web Services (Singapore)", "Cloudflare R2", "Groq", "llm.example.net"]
    r = await _get("/privacy")
    assert "gửi nguyên trạng tới dịch vụ chép lời" in r.text  # the voice cannot be masked, and the page says so
    for name in names:
        assert name in r.text


async def test_speech_on_this_machine_and_a_local_store_are_not_called_processors(configure):
    configure(TRANSCRIBER="local", STORAGE_ENDPOINT="http://localhost:9544", LLM_BASE_URL="http://127.0.0.1:8400/v1")
    assert processors(get_settings()) == []
    r = await _get("/privacy")
    assert "chạy ngay trên máy chủ của Cortex" in r.text
    assert not re.search(r"localhost|127\.0\.0\.1", r.text)


async def test_photos_sent_as_they_are_are_named_when_turned_on(configure):
    configure(LLM_BASE_URL="https://api.openai.com/v1", GRADER_SEND_IMAGES="true")
    (llm,) = [p for p in processors(get_settings()) if p.name == "OpenAI"]
    assert "ảnh chụp bài làm" in llm.gets
