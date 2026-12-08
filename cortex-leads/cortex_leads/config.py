from functools import lru_cache

from cryptography.fernet import Fernet
from pydantic import ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict

from cortex_leads.core.errors import ConfigError

# DESIGN §10: values that leaked into the old repo; refuse them everywhere.
KNOWN_LEAKED = {"cortex-internal-key-2024", "change-this-in-production-super-secret-key"}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="CL_", env_file=".env", extra="ignore")

    DATABASE_URL: str  # app role (subject to RLS)
    DATABASE_OWNER_URL: str | None = None  # migrations only
    CONNECTOR_SECRET_KEY: str  # Fernet key
    LLM_BASE_URL: str | None = None
    LLM_API_KEY: str | None = None
    LLM_MODEL_LITE: str | None = None
    LLM_MODELS: str = ""  # other models (comma separated, same endpoint) an owner may pick per skill; list only models covered by the endpoint's DPA
    TELEGRAM_BOT_TOKEN: str | None = None  # staff push (WP17); unset = notifications are skipped
    TRANSCRIBER: str = "local"  # lesson_recap (WP31): "local" = faster-whisper on this machine, "api" = a Whisper endpoint
    WHISPER_BASE_URL: str = "https://api.openai.com/v1"  # only for TRANSCRIBER=api: the audio leaves the machine (DESIGN §6)
    WHISPER_API_KEY: str | None = None
    WHISPER_MODEL: str = "whisper-1"
    WHISPER_LANGUAGE: str | None = "vi"  # the language of lesson recordings (a sandbox that knows better passes its own; empty = detect)
    WHISPER_LOCAL_MODEL: str = "small"  # faster-whisper model size; `pip install faster-whisper`
    # WP66: what Whisper reads before a lesson that is not in English only, so it writes the English a teacher mixes in as English, not as
    # Vietnamese sounds. The class's and the day's names are added in front. Empty: none
    WHISPER_PROMPT: str = ("Buổi học: thầy cô giảng bằng tiếng Việt, xen từ và câu tiếng Anh. Ví dụ: Hôm nay mình học present perfect, "
                           "chẳng hạn \"I have finished my homework.\" Các em ghi lại vocabulary này nhé: schedule, deadline, improve.")
    WEBHOOK_ALLOW_HOSTS: str = "webhook.mezon.ai"  # hosts a push target may name (comma separated); anything else is refused
    WEBHOOK_ALLOW_LOCAL: bool = False  # development only: also allow http://localhost and 127.0.0.1
    CLASSROOM_API_BASE: str = "https://classroom.googleapis.com/v1"  # dev: http://127.0.0.1:8302/v1 (dev/local/fake_classroom.py)
    DRIVE_API_BASE: str = "https://www.googleapis.com/drive/v3"
    DRIVE_UPLOAD_BASE: str = "https://www.googleapis.com/upload/drive/v3"  # dev: the fake Classroom serves it too
    GOOGLE_TOKEN_URL: str = "https://oauth2.googleapis.com/token"  # dev: the fake Classroom answers at http://127.0.0.1:8302/token
    GOOGLE_OAUTH_CLIENT_ID: str | None = None  # the OAuth client of this deployment (Google Cloud console, type "Web application"); redirect URI: <PUBLIC_BASE_URL>/api/v1/google/callback
    GOOGLE_OAUTH_CLIENT_SECRET: str | None = None
    STUDENT_GOOGLE_CLIENT_ID: str | None = None  # the student page's own OAuth client (WP58, only `openid email profile`; redirect URI <PUBLIC_BASE_URL>/api/student/auth/callback). Unset: the one above is used
    STUDENT_GOOGLE_CLIENT_SECRET: str | None = None
    GOOGLE_PICKER_API_KEY: str | None = None  # browser API key (Google Cloud, "Google Picker API" enabled, restricted to this site's address): lets teachers pick Drive files in a Google-hosted dialog
    GOOGLE_PROJECT_NUMBER: str | None = None  # the Cloud project's NUMBER (not its id): the Picker's "app id", so a file picked there is granted to this app under `drive.file`
    GRADER_SEND_IMAGES: bool = False  # photos of a student's work go to the model AS THEY ARE (names in a picture cannot be masked): turn on only with a model under a DPA, or for invented data
    UPLOAD_PER_USER_DAY: int = 20  # recordings one person may start sending to Drive per 24 hours (the bytes no longer pass here, so this is the brake)
    UPLOAD_PER_TENANT_DAY: int = 100
    MATERIAL_MAX_MB: int = 100  # one document of a lesson day (WP62)
    MATERIAL_PER_USER_DAY: int = 100
    UPLOAD_MAX_MB: int = 1024
    KEEP_ORIGINAL_DAYS: int = 7  # WP66: a video's original leaves the store this long after its player's version, sound and words are done
    # Cortex's own file store (WP64): recordings and lesson documents. Cloudflare R2 for real (https://<account>.r2.cloudflarestorage.com, region
    # "auto"), MinIO locally (docker compose, http://localhost:9544). Unset: nothing can be uploaded. "memory://" is the tests' in-process store.
    STORAGE_ENDPOINT: str | None = None
    STORAGE_PUBLIC_ENDPOINT: str | None = None  # where a browser reaches the bucket, when not the address above; part URLs are signed for it
    STORAGE_BUCKET: str | None = None
    STORAGE_REGION: str = "auto"
    STORAGE_ACCESS_KEY: str | None = None
    STORAGE_SECRET_KEY: str | None = None
    AI_OPS_API: bool = False  # the paused "Vận hành AI" pages' API (skills, tools, sources, assistant, sandboxes; DESIGN 2026-12-07). Off: those paths are 404
    # WP67, the public pages (/, /privacy, /terms): who runs this deployment and how to reach them. Set them before Google's consent screen links there
    OPERATOR_NAME: str = "Cortex"
    CONTACT_EMAIL: str | None = None
    HOSTING_PROVIDER: str | None = None  # e.g. "Amazon Web Services (Singapore)": listed among who handles data on Cortex's behalf
    # WP72, browser push. Make a key with `cli vapid-key`. Unset: the bell in the page still works, nothing is pushed
    VAPID_PRIVATE_KEY: str | None = None
    VAPID_SUBJECT: str | None = None  # "mailto:..." or an https URL the push services may contact; unset: from CONTACT_EMAIL or PUBLIC_BASE_URL
    PUBLIC_BASE_URL: str | None = None  # link in the push, e.g. https://cortex.example.vn
    TRUST_PROXY_HEADERS: bool = False  # read the client address from X-Forwarded-For (only behind a proxy you control)
    CELL: str = "c1"  # which cell this process serves (own database, own workers); see cells/router.py
    SESSION_ABSOLUTE_HOURS: int = 720  # a sign-in ends this long after it began (30 days), however often its refresh token was renewed
    ACCESS_TOKEN_MINUTES: int = 15  # the access token (cookie `cl_session`): short, so what it says about a person is never old
    REFRESH_TOKEN_DAYS: int = 7  # the refresh token (cookie `cl_refresh`): good this long from its last use; each use swaps it for a new one
    REFRESH_REUSE_GRACE_SECONDS: int = 10  # an old refresh token seen again within this long is two tabs racing, not a theft
    JWT_SECRET: str | None = None  # signs the sign-in token; unset = derived from CONNECTOR_SECRET_KEY. Changing it signs everyone out
    REDIS_URL: str | None = None  # e.g. redis://localhost:6390/0. Unset = one process remembers sign-outs in memory (development, tests)
    REDIS_PREFIX: str = "cl"
    VERSION_CACHE_SECONDS: int = 300  # how long a cached token version may be believed if a write to Redis was lost; the database is the truth
    LOGIN_MAX_FAILURES: int = 5  # wrong passwords for one account before it is locked
    LOGIN_LOCK_MINUTES: int = 15
    LOGIN_IP_MAX_FAILURES: int = 30  # wrong passwords from one address in LOGIN_IP_WINDOW_MINUTES before it is locked
    LOGIN_IP_WINDOW_MINUTES: int = 10
    # Password reset by email. Off until a mail server (or, for development, a directory to write mails into) is set.
    SMTP_HOST: str | None = None
    SMTP_PORT: int = 587
    SMTP_USER: str | None = None
    SMTP_PASSWORD: str | None = None
    SMTP_STARTTLS: bool = True  # False = implicit TLS (port 465)
    MAIL_FROM: str | None = None  # e.g. "Cortex <no-reply@cortex.example.vn>"
    MAIL_DIR: str | None = None  # development: write each mail as a file here instead of sending it
    RESET_LINK_MINUTES: int = 30
    INVITE_LINK_HOURS: int = 72  # how long the link in an invitation to a new account stays valid
    RESET_MAX_PER_EMAIL_HOUR: int = 3
    RESET_MAX_PER_IP_HOUR: int = 10
    ADMIN_IDLE_MINUTES: int = 30  # the platform admin page (WP47): signed out after this long without a request
    ADMIN_SESSION_HOURS: int = 8  # ...and this long after signing in, however busy
    INGEST_MAX_SKEW_S: int = 300
    INGEST_MAX_BATCH: int = 100


@lru_cache
def get_settings() -> Settings:
    try:
        s = Settings()  # type: ignore[call-arg]
    except ValidationError as e:
        missing = [".".join(map(str, err["loc"])) for err in e.errors()]
        raise ConfigError(f"invalid or missing configuration: {missing}") from e
    for name, value in s.model_dump().items():
        if isinstance(value, str) and any(bad in value for bad in KNOWN_LEAKED):
            raise ConfigError(f"CL_{name} uses a known leaked secret; generate a new one")
    try:
        Fernet(s.CONNECTOR_SECRET_KEY)
    except ValueError as e:
        raise ConfigError("CL_CONNECTOR_SECRET_KEY is not a valid Fernet key") from e
    return s
