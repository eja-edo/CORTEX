"""Reading back a recording or a document for a person the caller has already let in (WP64). From Cortex's store when the file is there; an older
one that is still only in the class's Drive folder is read from Drive, until the worker has copied it over. Nothing is kept on this server."""
from typing import Any
from urllib.parse import quote

from fastapi.responses import StreamingResponse

from cortex_leads.connectors.drive_store import DriveError, open_uploader
from cortex_leads.connectors.google_accounts import secret_of_account
from cortex_leads.connectors.object_store import get_store
from cortex_leads.db import models as m

PRIVATE = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}


def has_media(x: m.Lesson, cls: m.Class | None) -> bool:
    return bool(x.object_key) or (cls is not None and cls.source_kind == "drive")


async def lesson_stream(x: m.Lesson, cls: m.Class, range_header: str | None) -> StreamingResponse:
    """The recording for the player (Range works, so it can seek). Raises StoreError or DriveError."""
    if x.object_key:
        stream = await get_store().open_stream(x.play_key or x.object_key, range_header)
    else:
        stream = await open_uploader(secret_of_account(cls.drive_account, DriveError("UNAUTHENTICATED"))).open_stream(x.file_id, range_header)
    return StreamingResponse(stream.chunks(), status_code=stream.status, media_type=stream.media_type, headers={**stream.headers, **PRIVATE})


def attachment(name: str, shown: bool) -> dict[str, Any]:
    return {"Content-Disposition": f"{'inline' if shown else 'attachment'}; filename*=UTF-8''{quote(name, safe='')}"}
