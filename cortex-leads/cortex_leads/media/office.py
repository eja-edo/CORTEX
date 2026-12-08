"""A Word, PowerPoint or Excel document -> a PDF to read in the page (WP64), made by LibreOffice on the worker instead of by Google. Each run
has a profile of its own (LibreOffice will not run twice on one) and a time limit; macros never run in headless conversion. Needs `soffice`."""
import asyncio
import shutil
import tempfile
from pathlib import Path

from cortex_leads.core.errors import CortexError

TIMEOUT_S = 180
_converting = asyncio.Semaphore(1)


def available() -> bool:
    return shutil.which("soffice") is not None


async def to_pdf(src: Path, out_dir: Path) -> Path:
    """The PDF next to nothing else in `out_dir`. CortexError when LibreOffice is missing, too slow, or cannot read the file."""
    exe = shutil.which("soffice")
    if exe is None:
        raise CortexError("soffice not installed")
    async with _converting:
        with tempfile.TemporaryDirectory() as profile:
            proc = await asyncio.create_subprocess_exec(
                exe, f"-env:UserInstallation=file://{profile}", "--headless", "--norestore", "--nolockcheck", "--convert-to", "pdf",
                "--outdir", str(out_dir), str(src), stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE)
            try:
                _, err = await asyncio.wait_for(proc.communicate(), TIMEOUT_S)
            except TimeoutError:
                proc.kill()
                await proc.wait()
                raise CortexError("soffice took too long") from None
    made = out_dir / (src.stem + ".pdf")
    if proc.returncode != 0 or not made.exists() or made.stat().st_size == 0:
        raise CortexError(f"soffice failed: {err.decode(errors='replace')[-200:]}")
    return made
