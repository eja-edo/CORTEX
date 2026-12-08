"""Serves the built console (`web/dist`) at /app so the whole product is one service on one origin: the session cookie
and the CSRF header need no CORS. Anything under /app that is not a real file is the SPA's own route (client-side
routing), so a reload on /app/inbox/<id> works. The page is never cached; hashed assets are cached for a year."""
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

DEFAULT_DIST = Path(__file__).resolve().parents[2] / "web" / "dist"
from cortex_leads.config import get_settings

CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; "
       "connect-src 'self' https://www.googleapis.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
# What Google's own file dialog (the Picker) needs on top: its loader and scripts, its frame, its thumbnails. Added only when the Picker is configured.
PICKER_CSP = ("default-src 'self'; script-src 'self' https://apis.google.com https://www.gstatic.com; style-src 'self' 'unsafe-inline' https://www.gstatic.com; "
              "img-src 'self' data: https://*.googleusercontent.com https://*.gstatic.com https://*.google.com; "
              "connect-src 'self' https://www.googleapis.com https://content.googleapis.com https://apis.google.com; "
              "media-src 'self' blob:; frame-src 'self' https://docs.google.com https://drive.google.com https://content.googleapis.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")


def store_origin() -> str | None:
    """Where the browser sends the parts of an upload (WP64): the origin of Cortex's bucket, as the browser reaches it."""
    s = get_settings()
    u = urlsplit(s.STORAGE_PUBLIC_ENDPOINT or s.STORAGE_ENDPOINT or "")
    return f"{u.scheme}://{u.netloc}" if u.scheme in ("http", "https") and u.netloc else None


def csp() -> str:
    s = get_settings()
    base = PICKER_CSP if s.GOOGLE_PICKER_API_KEY and s.GOOGLE_PROJECT_NUMBER else CSP
    origin = store_origin()
    return base.replace("connect-src 'self'", f"connect-src 'self' {origin}", 1) if origin else base


def mount_spa(app: FastAPI, dist: Path | None = None) -> bool:
    """False (and nothing mounted) when there is no build: the API still works without the UI."""
    dist = dist or DEFAULT_DIST
    index = dist / "index.html"
    if not index.is_file():
        return False
    app.mount("/app/assets", StaticFiles(directory=dist / "assets", check_dir=False), name="console-assets")

    @app.get("/app", include_in_schema=False)
    async def bare() -> RedirectResponse:
        return RedirectResponse("/app/")

    @app.get("/app/{path:path}", include_in_schema=False)
    async def spa(path: str) -> Response:
        target = (dist / path).resolve()
        if path and target.is_file() and dist.resolve() in target.parents:  # a real file (favicon…), never outside dist
            return FileResponse(target)
        if path.startswith("assets/") or "." in path.rsplit("/", 1)[-1]:  # a missing file is a 404, not the app
            raise HTTPException(404, "not found")
        return FileResponse(index, headers={"Cache-Control": "no-store", "Content-Security-Policy": csp(),
                                            "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff"})

    return True
