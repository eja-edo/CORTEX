"""A teacher grades by hand in Cortex (WP57): what the student handed in, read for the teacher's eyes only. No model and no speech model is
ever called here: text that can be read as text (the short answer, a Google Doc, a text file, a PDF's text layer, a Word file) is read; every
attachment is listed so the teacher opens the original (a photo, a recording, slides) through Cortex. A file that cannot be read as text
does not stop the others, unlike the AI's reading, which grades nothing on the part it could read."""
import asyncio
import tempfile
from pathlib import Path
from typing import Any

from cortex_leads.connectors.classroom import ClassroomClient, ClassroomError, Submission
from cortex_leads.grader.extract import MAX_FILE_BYTES, MAX_TEXT, ExtractError, docx_text, kind_of, pdf_text

GOOGLE_APPS = "application/vnd.google-apps."
WHY = {"NO_TEXT_LAYER": "là bản scan hoặc ảnh, không có chữ để đọc: mở tệp gốc để xem", "FILE_UNREADABLE": "không mở được (hỏng hoặc có mật khẩu)",
       "TOO_LARGE": "quá lớn để đọc thành chữ: mở tệp gốc để xem", "EMPTY_SUBMISSION": "không có chữ"}


def file_kind(mime: str, title: str) -> str:
    """How the page shows it: text | pdf | docx | image | audio | video | google (Slides, Sheets: shown as a PDF) | other (download only)."""
    kind = kind_of(mime, title)
    if kind:
        return kind
    return "google" if mime.startswith(GOOGLE_APPS) else "other"


async def read_for_teacher(client: ClassroomClient, sub: Submission) -> tuple[str, list[dict[str, Any]], list[str]]:
    """(the text that could be read, the attachments, notes on what could not be read). Raises ClassroomError only when the submission
    itself cannot be had; one file failing is a note."""
    parts = [sub.answer.strip()] if sub.answer and sub.answer.strip() else []
    files: list[dict[str, Any]] = []
    notes: list[str] = []
    for n, a in enumerate(sub.attachments, 1):
        label = a.title or f"Tệp {n}"
        if a.kind == "link":
            files.append({"kind": "link", "url": a.id, "title": label})
            continue
        if a.kind != "drive" or not a.id:
            files.append({"kind": "other", "title": label})
            notes.append(f"{label}: tệp đính kèm loại này chưa mở được trong Cortex, hãy mở trên Classroom")
            continue
        try:
            meta = await client.drive_meta(a.id)
        except ClassroomError:
            files.append({"id": a.id, "kind": "other", "mime": "", "size": 0, "title": label})
            notes.append(f"{label}: không đọc được thông tin tệp từ Drive")
            continue
        kind = file_kind(meta["mimeType"], a.title)
        files.append({"id": a.id, "kind": kind, "mime": meta["mimeType"], "size": meta["size"], "title": label})
        try:
            if kind == "text":
                if not meta["mimeType"].startswith(GOOGLE_APPS) and meta["size"] > MAX_FILE_BYTES:
                    raise ExtractError("TOO_LARGE")
                parts.append(await client.drive_text(a.id, meta["mimeType"] or "text/plain"))
            elif kind in ("pdf", "docx"):
                if meta["size"] > MAX_FILE_BYTES:
                    raise ExtractError("TOO_LARGE")
                with tempfile.TemporaryDirectory() as tmp:
                    path = Path(tmp) / "student-file"
                    await client.download(a.id, path, MAX_FILE_BYTES)
                    parts.append(await asyncio.to_thread(pdf_text if kind == "pdf" else docx_text, path))
        except ExtractError as e:
            notes.append(f"{label}: {WHY.get(e.code, 'không đọc được thành chữ')}")
        except ClassroomError as e:
            notes.append(f"{label}: {WHY['TOO_LARGE'] if e.code == 'TOO_LARGE' else 'không tải được từ Drive'}")
    text = "\n\n".join(p.strip() for p in parts if p and p.strip())
    if len(text) > MAX_TEXT:
        text = text[:MAX_TEXT]
        notes.append(f"Bài rất dài, chỉ hiện {MAX_TEXT:,} ký tự đầu.".replace(",", "."))
    return text, files, notes
