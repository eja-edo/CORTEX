"""Recordings uploaded in the console (WP35, WP37): what may be sent and what it may be called. The bytes go from the browser straight
to Drive; this module only judges the request that opens that upload."""
import re
from pathlib import Path

from cortex_leads.config import get_settings
from cortex_leads.connectors.lesson_sources import MEDIA_SUFFIXES
from cortex_leads.core.errors import CortexError

MEDIA_TYPES = {".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mkv": "video/x-matroska", ".mp3": "audio/mpeg",
               ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg"}
LANGUAGES = {"vi", "en", "auto"}
MAX_NAME = 200


class UploadRefused(CortexError):
    """`.code`: TOO_LARGE | BAD_TYPE | EMPTY"""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def max_bytes() -> int:
    return get_settings().UPLOAD_MAX_MB * 1024 * 1024


def suffix_of(name: str) -> str:
    suffix = Path(name.lower()).suffix
    if suffix not in MEDIA_SUFFIXES:
        raise UploadRefused("BAD_TYPE")
    return suffix


def clean_name(raw: str) -> str:
    """A label for the list: the last part of what the browser sent, no control characters, not absurdly long."""
    name = re.sub(r"[\x00-\x1f\x7f]", "", raw.replace("\\", "/").rsplit("/", 1)[-1]).strip()
    return name[:MAX_NAME] or "bản ghi"


# --- into Cortex's own store (WP64) ----------------------------------------------------------------------------------------------------------
MIN_PART = 16 * 1024 * 1024  # S3 wants 5 MB at least for every part but the last; bigger parts mean fewer requests
MAX_PARTS = 1000  # one listing of the parts reads them all
STALE_AFTER_H = 24  # an upload not finished by then is aborted by the worker (the part URLs live 6 hours)


def part_bytes(size: int) -> int:
    """How big each part is, so that a file of `size` takes at most MAX_PARTS parts (whole MB)."""
    need = -(-size // MAX_PARTS)
    mb = 1024 * 1024
    return max(MIN_PART, -(-need // mb) * mb)


def object_key(tenant_id: object, class_id: object, kind: str, upload_id: object, suffix: str) -> str:
    """Where a file goes in the bucket. Every part is chosen by the server (tenant, class, a fresh id), never by the uploader: the name the
    person gave is kept in the database only."""
    return f"t/{tenant_id}/class/{class_id}/{'lessons' if kind == 'lesson' else 'materials'}/{upload_id}/original{suffix}"


def sibling(key: str, name: str) -> str:
    """Another file of the same upload (the version made for the player, a PDF): next to the original."""
    return key.rsplit("/", 1)[0] + "/" + name


def ticket(store, row) -> dict:  # type: ignore[no-untyped-def]
    """What the browser needs to send the file: one signed URL per part, each good for one part of this one upload."""
    size = part_bytes(row.size)
    count = max(1, -(-row.size // size))
    return {"upload_id": str(row.id), "name": row.name, "part_bytes": size,
            "parts": [{"n": n, "url": store.part_url(row.object_key, row.upload_ref, n)} for n in range(1, count + 1)]}


async def finish(store, row) -> None:  # type: ignore[no-untyped-def]
    """Puts the parts the browser sent together, after checking they are exactly the file that was declared: as many parts as the ticket
    had, adding up to the declared size. Raises StoreError("INCOMPLETE") otherwise; the upload stays open so the browser can send what is missing."""
    from cortex_leads.connectors.object_store import StoreError

    parts = await store.parts(row.object_key, row.upload_ref)
    size = part_bytes(row.size)
    want = list(range(1, max(1, -(-row.size // size)) + 1))
    if [p.number for p in parts] != want or sum(p.size for p in parts) != row.size:
        raise StoreError("INCOMPLETE")
    await store.finish_upload(row.object_key, row.upload_ref, parts)
