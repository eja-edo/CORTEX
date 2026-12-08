"""Documents of a lesson day (WP62): what may be put there, and how one is read back. Since WP64 a document is in Cortex's store, and a Word,
PowerPoint or Excel file gets a PDF made by the worker (LibreOffice) so it is read in the page; older ones stay in the class's Drive folder and
are still read from there. What a browser could run (HTML, SVG) is not taken at all, and the type a file is served under comes from this
table, never from what the uploader claimed."""
from pathlib import Path
from typing import Any
from urllib.parse import quote

from fastapi.responses import StreamingResponse

from cortex_leads.connectors.drive_store import DriveError, open_uploader
from cortex_leads.connectors.google_accounts import secret_of_account
from cortex_leads.connectors.object_store import get_store
from cortex_leads.core.timefmt import wire
from cortex_leads.db import models as m
from cortex_leads.lessons.uploads import UploadRefused

FOLDER = "Tài liệu buổi học"  # inside the class's folder: the watcher reads only that folder's own files, so nothing in here becomes a recording
MARK = "cortex_material"  # the property that says which lesson day a file was uploaded for
PER_DAY = 50  # documents in one lesson day
GDOC, GSLIDE, GSHEET = (f"application/vnd.google-apps.{k}" for k in ("document", "presentation", "spreadsheet"))
OOXML = "application/vnd.openxmlformats-officedocument."
TYPES: dict[str, tuple[str, str, str | None]] = {  # suffix -> (how it is shown, its type, what Google turns it into for a PDF to show)
    ".pdf": ("pdf", "application/pdf", None), ".txt": ("text", "text/plain; charset=utf-8", None),
    ".png": ("image", "image/png", None), ".jpg": ("image", "image/jpeg", None), ".jpeg": ("image", "image/jpeg", None),
    ".webp": ("image", "image/webp", None), ".gif": ("image", "image/gif", None),
    ".mp3": ("audio", "audio/mpeg", None), ".m4a": ("audio", "audio/mp4", None), ".wav": ("audio", "audio/wav", None), ".mp4": ("video", "video/mp4", None),
    ".doc": ("office", "application/msword", GDOC), ".docx": ("office", OOXML + "wordprocessingml.document", GDOC),
    ".ppt": ("office", "application/vnd.ms-powerpoint", GSLIDE), ".pptx": ("office", OOXML + "presentationml.presentation", GSLIDE),
    ".xls": ("office", "application/vnd.ms-excel", GSHEET), ".xlsx": ("office", OOXML + "spreadsheetml.sheet", GSHEET),
}


def suffix_of(name: str) -> str:
    suffix = Path(name.lower()).suffix
    if suffix not in TYPES:
        raise UploadRefused("BAD_TYPE")
    return suffix


def needs_pdf(name: str) -> bool:
    """A Word, PowerPoint or Excel file: the worker makes a PDF of it to be read in the page."""
    return TYPES.get(Path(name.lower()).suffix, ("file",))[0] == "office"


def kind_of(x: m.ClassMaterial) -> str:
    """How the page shows it: pdf | image | audio | video | text, or `file` (only downloaded)."""
    kind = TYPES.get(Path(x.name.lower()).suffix, ("file",))[0]
    return ("pdf" if (x.preview_key or x.preview_file_id) else "file") if kind == "office" else kind


def material_row(x: m.ClassMaterial) -> dict[str, Any]:
    return {"id": str(x.id), "name": x.name, "size": x.size, "kind": kind_of(x), "at": wire(x.created_at),
            "preparing": x.status in ("queued", "working")}  # a PDF is being made: shown as a download until it is there


def drive_of(cls: m.Class) -> Any:
    """The class's Drive, with the sign-in it is linked to. Raises DriveError."""
    return open_uploader(secret_of_account(cls.drive_account, DriveError("UNAUTHENTICATED")))


async def serve(x: m.ClassMaterial, cls: m.Class, range_header: str | None, download: bool) -> StreamingResponse:
    """The file as it was uploaded (`download`), or as the page shows it. The caller has decided that this person may. Raises StoreError or DriveError."""
    _, media, _ = TYPES.get(Path(x.name.lower()).suffix, ("file", "application/octet-stream", None))
    kind = kind_of(x)
    shown = not download and kind != "file"
    if x.object_key:
        stream = await get_store().open_stream(x.preview_key if shown and x.preview_key else x.object_key, None if shown and x.preview_key else range_header)
        media = "application/pdf" if shown and x.preview_key else media
        return _respond(stream, x.name, media, shown)
    drive = drive_of(cls)
    if shown and x.preview_file_id:
        stream, media = await drive.open_export(x.preview_file_id, "application/pdf"), "application/pdf"
    else:
        stream = await drive.open_stream(x.file_id, range_header)
    return _respond(stream, x.name, media, shown)


def _respond(stream: Any, name: str, media: str, shown: bool) -> StreamingResponse:
    return StreamingResponse(stream.chunks(), status_code=stream.status, media_type=media if shown else "application/octet-stream", headers={
        **stream.headers, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; frame-ancestors 'none'",
        "Content-Disposition": f"{'inline' if shown else 'attachment'}; filename*=UTF-8''{quote(name, safe='')}"})
