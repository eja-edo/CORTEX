"""The public pages (WP67): what Cortex is, its privacy policy and its terms, at `/`, `/privacy`, `/terms`. No sign-in, no JavaScript: Google's
OAuth consent screen links to them, and a centre reads them before it connects anything. They say what the code does, so the list of who
handles data on Cortex's behalf is read from this deployment's configuration, never written by hand. The operator's name and contact address
come from configuration too (`CL_OPERATOR_NAME`, `CL_CONTACT_EMAIL`): the repository is public.

Changing how data is handled (a new provider, a new kind of data, a new retention) means changing these pages and POLICY_VERSION together
(DESIGN §6)."""
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import APIRouter
from fastapi.responses import HTMLResponse
from jinja2 import Environment, FileSystemLoader, select_autoescape

from cortex_leads.config import Settings, get_settings

POLICY_VERSION = "2026-12-07"  # what a person agreed to; raise it with any change of substance
UPDATED = "7/12/2026"
CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

router = APIRouter(include_in_schema=False)
_env = Environment(loader=FileSystemLoader(Path(__file__).parent / "templates"), autoescape=select_autoescape(["html"]))

# Hosts a reader would not recognise, by the company behind them. Anything else is shown as its host name.
_NAMES = {"api.groq.com": "Groq", "api.openai.com": "OpenAI", "api.anthropic.com": "Anthropic", "generativelanguage.googleapis.com": "Google (Gemini)",
          "api.deepgram.com": "Deepgram", "api.telegram.org": "Telegram"}
_SUFFIXES = {".r2.cloudflarestorage.com": "Cloudflare R2", ".amazonaws.com": "Amazon Web Services", ".openai.azure.com": "Microsoft Azure OpenAI"}


@dataclass(frozen=True)
class Processor:
    name: str
    does: str
    gets: str


def _who(url: str | None) -> str | None:
    """The company behind an address; None for this machine (nothing leaves it) or no address."""
    host = (urlsplit(url or "").hostname or "").lower()
    if not host or host in ("localhost", "::1") or host.startswith("127.") or url.startswith("memory://"):  # type: ignore[union-attr]
        return None
    return _NAMES.get(host) or next((name for suffix, name in _SUFFIXES.items() if host.endswith(suffix)), host)


def processors(s: Settings) -> list[Processor]:
    """Who handles data on Cortex's behalf on this deployment, read from what it is configured to call."""
    out = []
    if s.HOSTING_PROVIDER:
        out.append(Processor(s.HOSTING_PROVIDER, "Máy chủ chạy Cortex và cơ sở dữ liệu", "Mọi dữ liệu mô tả trong chính sách này"))
    if store := _who(s.STORAGE_ENDPOINT):
        out.append(Processor(store, "Lưu tệp", "Bản ghi buổi học, âm thanh tách từ bản ghi, tài liệu buổi học, câu trả lời bằng giọng nói"))
    if s.TRANSCRIBER == "api" and (speech := _who(s.WHISPER_BASE_URL)):
        out.append(Processor(speech, "Chép lời", "Âm thanh của bản ghi buổi học và câu trả lời bằng giọng nói, nguyên trạng (giọng nói không che được)"))
    if llm := _who(s.LLM_BASE_URL):
        gets = "Chữ đã che tên, số điện thoại, email: bản chép lời, bài làm, đề bài"
        if s.GRADER_SEND_IMAGES:
            gets += "; ảnh chụp bài làm, nguyên trạng"
        out.append(Processor(llm, "Mô hình AI viết tổng kết, câu hỏi, gợi ý chấm điểm", gets))
    if mail := _who(f"smtp://{s.SMTP_HOST}" if s.SMTP_HOST else None):
        out.append(Processor(mail, "Gửi email", "Địa chỉ email, đường dẫn đặt lại mật khẩu hoặc lời mời"))
    return out


def _page(name: str) -> HTMLResponse:
    s = get_settings()
    html = _env.get_template(name).render(
        operator=s.OPERATOR_NAME, contact=s.CONTACT_EMAIL, updated=UPDATED, version=POLICY_VERSION, processors=processors(s),
        keep_days=s.KEEP_ORIGINAL_DAYS, local_speech=s.TRANSCRIBER != "api", page=name.removesuffix(".html"))
    return HTMLResponse(html, headers={"Content-Security-Policy": CSP, "Cache-Control": "public, max-age=600"})


@router.get("/")
async def home() -> HTMLResponse:
    return _page("home.html")


@router.get("/privacy")
async def privacy() -> HTMLResponse:
    return _page("privacy.html")


@router.get("/terms")
async def terms() -> HTMLResponse:
    return _page("terms.html")
